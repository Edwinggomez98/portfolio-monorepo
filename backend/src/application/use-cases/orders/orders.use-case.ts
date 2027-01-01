import { Inject, Injectable } from '@nestjs/common';
import {
  InvoiceListOptions,
  InvoicePage,
  ORDER_REPOSITORY,
  OrderListOptions,
  OrderPage,
  OrderRepository,
} from '../../ports/output/order-repository.port';
import { CreateOrderLineInput, Order } from '../../../domain/models/order.model';
import { Invoice } from '../../../domain/models/invoice.model';
import { DomainNotFoundError } from '../../../domain/exceptions/domain.exceptions';

@Injectable()
export class OrdersUseCase {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
  ) {}

  list(options: OrderListOptions = {}): Promise<OrderPage> {
    return this.orders.findPage(options);
  }

  async getById(id: number): Promise<Order> {
    const order = await this.orders.findById(id);
    if (!order) throw new DomainNotFoundError(`Pedido ${id} no encontrado`);
    return order;
  }

  create(input: {
    customerName: string;
    lines: CreateOrderLineInput[];
    createdBy: number;
    taxRateBps: number;
    idempotency?: { scope: string; key: string; requestHash?: string };
  }): Promise<Order> {
    return this.orders.createAtomically(input);
  }

  /**
   * Transición de estado atómica: el repositorio valida la máquina de estados,
   * ajusta inventario (cancelación) y emite la factura si pasa a PAID dentro
   * de la misma transacción.
   */
  transition(
    orderId: number,
    nextStatus: string,
    taxRateBps: number,
    actorUserId: number,
  ): Promise<Order> {
    return this.orders.updateStatus(orderId, nextStatus, taxRateBps, actorUserId);
  }

  async getInvoiceForOrder(orderId: number): Promise<Invoice | null> {
    return this.orders.findInvoiceByOrder(orderId);
  }

  async getInvoiceById(id: number): Promise<Invoice> {
    const invoice = await this.orders.findInvoiceById(id);
    if (!invoice) throw new DomainNotFoundError(`Factura ${id} no encontrada`);
    return invoice;
  }

  listInvoices(options: InvoiceListOptions = {}): Promise<InvoicePage> {
    return this.orders.findInvoicePage(options);
  }
}
