import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import {
  DomainConflictError,
  DomainNotFoundError,
  IdempotencyMismatchError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from '../../../domain/exceptions/domain.exceptions';

/**
 * Traduce las excepciones de dominio a status HTTP (ERP.md §5):
 * - Stock insuficiente → 409 Conflict
 * - Transición inválida → 422 Unprocessable Entity
 * - No encontrado → 404
 * - Conflicto (ya existe) → 409
 */
@Catch(
  InsufficientStockError,
  InvalidOrderTransitionError,
  DomainNotFoundError,
  DomainConflictError,
  IdempotencyMismatchError,
)
export class ErpDomainErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (error instanceof InsufficientStockError) {
      res.status(HttpStatus.CONFLICT).json({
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
      res.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'InvalidOrderTransition',
        message: error.message,
        details: { from: error.from, to: error.to },
      });
      return;
    }

    if (error instanceof DomainNotFoundError) {
      res.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        error: 'NotFound',
        message: error.message,
      });
      return;
    }

    if (error instanceof DomainConflictError) {
      res.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: error.message,
      });
      return;
    }

    if (error instanceof IdempotencyMismatchError) {
      res.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'IdempotencyMismatch',
        message: error.message,
      });
      return;
    }

    if (error instanceof HttpException) {
      const status = error.getStatus();
      res.status(status).json(error.getResponse());
      return;
    }

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'InternalServerError',
      message: 'Error inesperado',
    });
  }
}
