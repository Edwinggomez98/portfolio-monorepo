/**
 * Excepciones de dominio. No dependen de NestJS; el filtro/controller traduce
 * cada una a un status HTTP concreto.
 */

/** Se lanza cuando un producto no tiene stock suficiente para un pedido (ERP.md §5.1). */
export class InsufficientStockError extends Error {
  constructor(
    public readonly productId: number,
    public readonly requested: number,
    public readonly available: number,
  ) {
    super(`Stock insuficiente para el producto ${productId}: solicitado ${requested}, disponible ${available}`);
    this.name = 'InsufficientStockError';
  }
}

/** Se lanza ante una transición de estado de pedido no permitida (ERP.md §5.2). */
export class InvalidOrderTransitionError extends Error {
  constructor(
    public readonly from: string,
    public readonly to: string,
  ) {
    super(`Transición inválida: ${from} → ${to}`);
    this.name = 'InvalidOrderTransitionError';
  }
}

/** El recurso no existe. */
export class DomainNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainNotFoundError';
  }
}

/** El recurso ya existe (SKU duplicado, factura duplicada...). */
export class DomainConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainConflictError';
  }
}
