import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import {
  DomainConflictError,
  DomainNotFoundError,
  DomainValidationError,
  IdempotencyMismatchError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from '../../../domain/exceptions/domain.exceptions';
import { getRequestId } from '../../../logging';

/**
 * Filtro global de errores (F2-03: todas las respuestas de error incluyen el
 * `requestId` de la petición para poder correlacionarlas con los logs).
 *
 * Traduce las excepciones de dominio a status HTTP (ERP.md §5):
 * - Stock insuficiente → 409 Conflict
 * - Transición inválida → 422 Unprocessable Entity
 * - No encontrado → 404
 * - Conflicto (ya existe) → 409
 * El resto de HttpException conserva el status/cuerpo de Nest y cualquier
 * error no controlado responde 500 sin filtrar detalles internos.
 */
@Catch()
export class ErpDomainErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErpDomainErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const requestId = getRequestId(req);

    const reply = (status: number, body: Record<string, unknown>): void => {
      res.status(status).json(requestId ? { ...body, requestId } : body);
    };

    if (error instanceof InsufficientStockError) {
      reply(HttpStatus.CONFLICT, {
        statusCode: HttpStatus.CONFLICT,
        error: 'InsufficientStock',
        message: error.message,
        details: {
          productId: error.productId,
          requested: error.requested,
          available: error.available,
        },
      });
      return;
    }

    if (error instanceof InvalidOrderTransitionError) {
      reply(HttpStatus.UNPROCESSABLE_ENTITY, {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'InvalidOrderTransition',
        message: error.message,
        details: { from: error.from, to: error.to },
      });
      return;
    }

    if (error instanceof DomainNotFoundError) {
      reply(HttpStatus.NOT_FOUND, {
        statusCode: HttpStatus.NOT_FOUND,
        error: 'NotFound',
        message: error.message,
      });
      return;
    }

    if (error instanceof DomainConflictError) {
      reply(HttpStatus.CONFLICT, {
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: error.message,
      });
      return;
    }

    if (error instanceof DomainValidationError) {
      reply(HttpStatus.BAD_REQUEST, {
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'ValidationError',
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
      return;
    }

    if (error instanceof IdempotencyMismatchError) {
      reply(HttpStatus.UNPROCESSABLE_ENTITY, {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'IdempotencyMismatch',
        message: error.message,
      });
      return;
    }

    if (error instanceof HttpException) {
      const status = error.getStatus();
      const response = error.getResponse();
      const body =
        typeof response === 'string'
          ? { statusCode: status, message: response }
          : (response as Record<string, unknown>);
      if (status >= 500) {
        this.logger.error(
          { err: error, requestId, statusCode: status },
          `Error HTTP ${status} en la petición`,
        );
      }
      reply(status, body);
      return;
    }

    // Error no controlado: se registra con requestId (y sin datos de la request)
    // y se responde 500 genérico sin filtrar el detalle interno.
    this.logger.error(
      { err: error, requestId, statusCode: HttpStatus.INTERNAL_SERVER_ERROR },
      'Error no controlado',
    );
    reply(HttpStatus.INTERNAL_SERVER_ERROR, {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'InternalServerError',
      message: 'Error inesperado',
    });
  }
}
