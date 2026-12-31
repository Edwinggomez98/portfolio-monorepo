import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import { ErpDomainErrorFilter } from './erp-error.filter';
import {
  DomainConflictError,
  DomainNotFoundError,
  IdempotencyMismatchError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from '../../../domain/exceptions/domain.exceptions';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

function makeHost(req: { id?: string; headers?: Record<string, string> } = { id: UUID, headers: {} }) {
  const res = {
    statusCode: 0,
    body: undefined as Record<string, unknown> | undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      this.body = body;
      return this;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,
      getRequest: () => req,
    }),
  };
  return { host: host as never, res };
}

describe('ErpDomainErrorFilter (F2-03: requestId en errores)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => errorSpy.mockRestore());

  it('InsufficientStockError → 409 con details y requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();

    filter.catch(new InsufficientStockError(7, 99, 3), host);

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      statusCode: 409,
      error: 'InsufficientStock',
      message: 'Stock insuficiente para el producto 7: solicitado 99, disponible 3',
      details: { productId: 7, requested: 99, available: 3 },
      requestId: UUID,
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('InvalidOrderTransitionError → 422 con from/to y requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();

    filter.catch(new InvalidOrderTransitionError('PENDING', 'SHIPPED'), host);

    expect(res.statusCode).toBe(422);
    expect(res.body).toMatchObject({
      error: 'InvalidOrderTransition',
      details: { from: 'PENDING', to: 'SHIPPED' },
      requestId: UUID,
    });
  });

  it('DomainNotFoundError → 404 con requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();

    filter.catch(new DomainNotFoundError('Pedido 5 no encontrado'), host);

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({
      statusCode: 404,
      error: 'NotFound',
      message: 'Pedido 5 no encontrado',
      requestId: UUID,
    });
  });

  it('DomainConflictError → 409 y IdempotencyMismatchError → 422', () => {
    const conflict = makeHost();
    new ErpDomainErrorFilter().catch(new DomainConflictError('SKU duplicado'), conflict.host);
    expect(conflict.res.statusCode).toBe(409);
    expect(conflict.res.body).toMatchObject({ error: 'Conflict', requestId: UUID });

    const mismatch = makeHost();
    new ErpDomainErrorFilter().catch(new IdempotencyMismatchError('clave repetida'), mismatch.host);
    expect(mismatch.res.statusCode).toBe(422);
    expect(mismatch.res.body).toMatchObject({ error: 'IdempotencyMismatch', requestId: UUID });
  });

  it('HttpException de validación conserva el cuerpo de Nest y añade requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost({
      id: UUID,
      headers: { 'x-request-id': UUID },
    });
    const exception = new BadRequestException({
      statusCode: 400,
      message: ['sku debe ser texto'],
      error: 'Bad Request',
    });

    filter.catch(exception, host);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      statusCode: 400,
      message: ['sku debe ser texto'],
      error: 'Bad Request',
      requestId: UUID,
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('HttpException con mensaje string se normaliza a { statusCode, message } + requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();

    filter.catch(new HttpException('Soy una tetera', 418), host);

    expect(res.statusCode).toBe(418);
    expect(res.body).toEqual({ statusCode: 418, message: 'Soy una tetera', requestId: UUID });
  });

  it('HttpException 5xx se registra con requestId', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();

    filter.catch(new HttpException('Fallo interno', 503), host);

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ statusCode: 503, requestId: UUID });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toMatchObject({ requestId: UUID, statusCode: 503 });
  });

  it('error no controlado → 500 genérico, sin filtrar el detalle, y se registra con requestId + err', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost();
    const boom = new Error('password=SECRETO detalle interno');

    filter.catch(boom, host);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      statusCode: 500,
      error: 'InternalServerError',
      message: 'Error inesperado',
      requestId: UUID,
    });
    expect(JSON.stringify(res.body)).not.toContain('SECRETO');
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [meta, msg] = errorSpy.mock.calls[0];
    expect(meta).toMatchObject({ requestId: UUID, statusCode: 500 });
    expect(meta.err).toBe(boom);
    expect(msg).toBe('Error no controlado');
  });

  it('sin requestId en la petición no inventa el campo', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost({ headers: {} });

    filter.catch(new DomainNotFoundError('x'), host);

    expect(res.statusCode).toBe(404);
    expect('requestId' in (res.body ?? {})).toBe(false);
  });

  it('lee el requestId de la cabecera UUID si la request no trae req.id', () => {
    const filter = new ErpDomainErrorFilter();
    const { host, res } = makeHost({ headers: { 'x-request-id': UUID } });

    filter.catch(new DomainNotFoundError('x'), host);

    expect(res.body?.requestId).toBe(UUID);
  });
});
