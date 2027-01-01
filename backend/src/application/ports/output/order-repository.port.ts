import { CreateOrderLineInput, Order } from '../../../domain/models/order.model';
import { Invoice } from '../../../domain/models/invoice.model';

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

export interface CreateOrderInput {
  customerName: string;
  lines: CreateOrderLineInput[];
  createdBy: number;
  /** Tasa de impuesto en basis points (ej. 16% = 1600). */
  taxRateBps: number;
  /** Si se pasa, la creación es idempotente por (scope, key). */
  idempotency?: { scope: string; key: string; requestHash?: string };
}

export interface OrderListOptions {
  limit?: number;
  offset?: number;
}

export interface OrderPage {
  items: Order[];
  total: number;
}

export interface InvoiceListOptions {
  limit?: number;
  offset?: number;
}

export interface InvoicePage {
  items: Invoice[];
  total: number;
}

export interface OrderRepository {
  /** Listado paginado con orden estable por (created_at DESC, id DESC). */
  findPage(options?: OrderListOptions): Promise<OrderPage>;
  findById(id: number): Promise<Order | null>;
  /**
   * Crea un pedido de forma ATÓMICA (ERP.md §5.1):
   * - bloquea las filas de productos con SELECT ... FOR UPDATE
   * - valida stock, descuenta stock, inserta inventory_moves OUT,
   *   inserta orders y order_items, y solo si todo va bien hace COMMIT
   * - si falta stock lanza InsufficientStockError y hace ROLLBACK
   */
  createAtomically(input: CreateOrderInput): Promise<Order>;
  /**
   * Cambia el estado validando la máquina de estados (ERP.md §5.2) de forma
   * ATÓMICA: bloquea la fila del pedido, revierte stock si se cancela un
   * PENDING y emite la factura dentro de la misma transacción si pasa a PAID
   * (ERP.md §5.3). Si cualquier paso falla, no queda estado a medias.
   */
  updateStatus(
    id: number,
    nextStatus: string,
    taxRateBps: number,
    actorUserId: number,
  ): Promise<Order>;
  findInvoiceByOrder(orderId: number): Promise<Invoice | null>;
  findInvoiceById(id: number): Promise<Invoice | null>;
  /** Listado paginado con orden estable por (number DESC, id DESC). */
  findInvoicePage(options?: InvoiceListOptions): Promise<InvoicePage>;
}
