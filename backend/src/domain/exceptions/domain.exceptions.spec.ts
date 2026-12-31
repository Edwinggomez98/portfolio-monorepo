import {
  DomainConflictError,
  DomainNotFoundError,
  IdempotencyMismatchError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from './domain.exceptions';

describe('excepciones de dominio', () => {
  it('InsufficientStockError expone productId, requested y available en el mensaje', () => {
    const error = new InsufficientStockError(7, 99, 3);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('InsufficientStockError');
    expect(error.productId).toBe(7);
    expect(error.requested).toBe(99);
    expect(error.available).toBe(3);
    expect(error.message).toBe('Stock insuficiente para el producto 7: solicitado 99, disponible 3');
  });

  it('InvalidOrderTransitionError expone from y to en el mensaje', () => {
    const error = new InvalidOrderTransitionError('PENDING', 'SHIPPED');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('InvalidOrderTransitionError');
    expect(error.from).toBe('PENDING');
    expect(error.to).toBe('SHIPPED');
    expect(error.message).toBe('Transición inválida: PENDING → SHIPPED');
  });

  it('DomainNotFoundError conserva el mensaje recibido', () => {
    const error = new DomainNotFoundError('Pedido 42 no encontrado');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DomainNotFoundError');
    expect(error.message).toBe('Pedido 42 no encontrado');
  });

  it('DomainConflictError conserva el mensaje recibido', () => {
    const error = new DomainConflictError('SKU duplicado');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DomainConflictError');
    expect(error.message).toBe('SKU duplicado');
  });

  it('IdempotencyMismatchError usa un mensaje por defecto y permite personalizarlo', () => {
    const byDefault = new IdempotencyMismatchError();
    expect(byDefault).toBeInstanceOf(Error);
    expect(byDefault.name).toBe('IdempotencyMismatchError');
    expect(byDefault.message).toContain('Idempotency-Key');

    const custom = new IdempotencyMismatchError('cuerpo distinto');
    expect(custom.message).toBe('cuerpo distinto');
  });
});
