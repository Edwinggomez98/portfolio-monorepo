import { Injectable } from '@nestjs/common';
import { ProductsUseCase } from '../catalog/products.use-case';
import { OrdersUseCase } from '../orders/orders.use-case';
import { Product } from '../../../domain/models/product.model';
import { Order } from '../../../domain/models/order.model';
import { Role } from '../../../domain/models/user.model';
import {
  AssistantForbiddenError,
  ProposalInvalidError,
  verifyAssistantProposal,
  validateCreateProductArgs,
  validatePayOrderArgs,
} from './assistant-proposals';

export type AssistantConfirmResult =
  | { action: 'crear_producto'; product: Product }
  | { action: 'pagar_pedido'; order: Order };

/**
 * Confirmación de propuestas del asistente (F5-02).
 *
 * Verifica firma/expiración/usuario/rol, revalida argumentos y ejecuta el
 * mismo caso de uso que la UI. El nonce de cada propuesta se consume una sola
 * vez: confirmar dos veces (o dos peticiones concurrentes con el mismo token)
 * devuelve el mismo resultado sin duplicar producto ni factura. Si la
 * ejecución falla, el nonce se libera para permitir reintentar.
 */
@Injectable()
export class AssistantConfirmUseCase {
  private readonly consumed = new Map<
    string,
    { exp: number; promise: Promise<AssistantConfirmResult> }
  >();

  constructor(
    private readonly products: ProductsUseCase,
    private readonly orders: OrdersUseCase,
  ) {}

  async confirm(input: {
    token: string;
    userId: number;
    role: Role;
    taxRateBps: number;
    now?: number;
  }): Promise<AssistantConfirmResult> {
    if (input.role !== 'admin') {
      throw new AssistantForbiddenError();
    }
    const now = input.now ?? Date.now();
    const payload = verifyAssistantProposal(input.token, { userId: input.userId, now });

    const existing = this.consumed.get(payload.nonce);
    if (existing && existing.exp > now) {
      return existing.promise;
    }
    this.prune(now);

    const promise = this.execute(payload, input.userId, input.taxRateBps);
    this.consumed.set(payload.nonce, { exp: payload.exp, promise });
    try {
      return await promise;
    } catch (error) {
      this.consumed.delete(payload.nonce);
      throw error;
    }
  }

  private async execute(
    payload: ReturnType<typeof verifyAssistantProposal>,
    userId: number,
    taxRateBps: number,
  ): Promise<AssistantConfirmResult> {
    if (payload.action === 'crear_producto') {
      const validation = validateCreateProductArgs(payload.args);
      if (!validation.ok) {
        throw new ProposalInvalidError('Argumentos inválidos para crear_producto', validation.errors);
      }
      const product = await this.products.create({
        ...validation.value,
        createdBy: userId,
      });
      return { action: 'crear_producto', product };
    }
    if (payload.action === 'pagar_pedido') {
      const validation = validatePayOrderArgs(payload.args);
      if (!validation.ok) {
        throw new ProposalInvalidError('Argumentos inválidos para pagar_pedido', validation.errors);
      }
      const order = await this.orders.transition(validation.value.orderId, 'PAID', taxRateBps, userId);
      return { action: 'pagar_pedido', order };
    }
    throw new ProposalInvalidError('Acción no permitida');
  }

  private prune(now: number): void {
    if (this.consumed.size <= 511) return;
    for (const [nonce, entry] of this.consumed) {
      if (entry.exp <= now) this.consumed.delete(nonce);
    }
  }
}
