import { AssistantConfirmUseCase } from './assistant-confirm.use-case';
import {
  AssistantForbiddenError,
  ProposalInvalidError,
  createAssistantProposal,
} from './assistant-proposals';

const product = { id: 21, sku: 'NUEVO-1', name: 'Nuevo', priceCents: 1000, stock: 2 };
const order = { id: 8, status: 'PAID', totalCents: 1234 };

function setup() {
  const products = { create: jest.fn() };
  const orders = { transition: jest.fn() };
  const useCase = new AssistantConfirmUseCase(products as never, orders as never);
  return { products, orders, useCase };
}

describe('AssistantConfirmUseCase (F5-02)', () => {
  beforeEach(() => {
    process.env.ASSISTANT_CONFIRM_SECRET = 'confirm-test-secret';
  });

  it('admin confirma crear_producto: valida argumentos y ejecuta ProductsUseCase', async () => {
    const { products, orders, useCase } = setup();
    products.create.mockResolvedValue(product);
    const proposal = createAssistantProposal({
      action: 'crear_producto',
      args: {
        sku: 'NUEVO-1',
        name: 'Nuevo',
        description: null,
        priceCents: 1000,
        stock: 2,
        minStock: 0,
      },
      userId: 1,
    });

    const result = await useCase.confirm({
      token: proposal.token,
      userId: 1,
      role: 'admin',
      taxRateBps: 2100,
    });

    expect(result).toEqual({ action: 'crear_producto', product });
    expect(products.create).toHaveBeenCalledWith({
      sku: 'NUEVO-1',
      name: 'Nuevo',
      description: null,
      priceCents: 1000,
      stock: 2,
      minStock: 0,
      createdBy: 1,
    });
    expect(orders.transition).not.toHaveBeenCalled();
  });

  it('admin confirma pagar_pedido: llama a transition con PAID y la tasa', async () => {
    const { orders, useCase } = setup();
    orders.transition.mockResolvedValue(order);
    const proposal = createAssistantProposal({
      action: 'pagar_pedido',
      args: { orderId: 8 },
      userId: 1,
    });

    const result = await useCase.confirm({
      token: proposal.token,
      userId: 1,
      role: 'admin',
      taxRateBps: 2100,
    });

    expect(result).toEqual({ action: 'pagar_pedido', order });
    expect(orders.transition).toHaveBeenCalledWith(8, 'PAID', 2100, 1);
  });

  it('rechaza seller, firma alterada, caducada y argumentos inválidos sin ejecutar nada', async () => {
    const { products, orders, useCase } = setup();
    const proposal = createAssistantProposal({
      action: 'crear_producto',
      args: { sku: 'A-1', name: 'A', priceCents: 100, stock: 1, minStock: 0, description: null },
      userId: 1,
      now: 10_000,
    });

    await expect(
      useCase.confirm({
        token: proposal.token,
        userId: 1,
        role: 'seller',
        taxRateBps: 2100,
        now: 10_001,
      }),
    ).rejects.toBeInstanceOf(AssistantForbiddenError);

    const [body, sig] = proposal.token.split('.');
    await expect(
      useCase.confirm({
        token: `${body}.${sig.slice(0, -1)}x`,
        userId: 1,
        role: 'admin',
        taxRateBps: 2100,
        now: 10_001,
      }),
    ).rejects.toBeInstanceOf(ProposalInvalidError);

    await expect(
      useCase.confirm({
        token: proposal.token,
        userId: 1,
        role: 'admin',
        taxRateBps: 2100,
        now: 10_000 + 5 * 60_000,
      }),
    ).rejects.toBeInstanceOf(ProposalInvalidError);

    // Argumentos firmados pero inválidos (p. ej. firmados por un bug): se revalidan.
    const badProposal = createAssistantProposal({
      action: 'pagar_pedido',
      args: { orderId: -5 },
      userId: 1,
    });
    await expect(
      useCase.confirm({
        token: badProposal.token,
        userId: 1,
        role: 'admin',
        taxRateBps: 2100,
      }),
    ).rejects.toBeInstanceOf(ProposalInvalidError);

    expect(products.create).not.toHaveBeenCalled();
    expect(orders.transition).not.toHaveBeenCalled();
  });

  it('confirmar dos veces el mismo token devuelve el mismo resultado sin duplicar producto', async () => {
    const { products, useCase } = setup();
    products.create.mockResolvedValue(product);
    const proposal = createAssistantProposal({
      action: 'crear_producto',
      args: { sku: 'NUEVO-1', name: 'Nuevo', priceCents: 1000, stock: 2, minStock: 0, description: null },
      userId: 1,
    });

    const first = await useCase.confirm({
      token: proposal.token,
      userId: 1,
      role: 'admin',
      taxRateBps: 2100,
    });
    const second = await useCase.confirm({
      token: proposal.token,
      userId: 1,
      role: 'admin',
      taxRateBps: 2100,
    });

    expect(second).toEqual(first);
    expect(products.create).toHaveBeenCalledTimes(1);
  });

  it('confirmar dos veces el mismo pago no vuelve a transicionar ni duplica factura', async () => {
    const { orders, useCase } = setup();
    orders.transition.mockResolvedValue(order);
    const proposal = createAssistantProposal({
      action: 'pagar_pedido',
      args: { orderId: 8 },
      userId: 1,
    });

    await useCase.confirm({ token: proposal.token, userId: 1, role: 'admin', taxRateBps: 2100 });
    const second = await useCase.confirm({
      token: proposal.token,
      userId: 1,
      role: 'admin',
      taxRateBps: 2100,
    });

    expect(second).toEqual({ action: 'pagar_pedido', order });
    expect(orders.transition).toHaveBeenCalledTimes(1);
  });

  it('dos confirmaciones concurrentes del mismo token ejecutan una sola vez', async () => {
    const { products, useCase } = setup();
    let resolveCreate!: (value: unknown) => void;
    products.create.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const proposal = createAssistantProposal({
      action: 'crear_producto',
      args: { sku: 'NUEVO-1', name: 'Nuevo', priceCents: 1000, stock: 2, minStock: 0, description: null },
      userId: 1,
    });

    const p1 = useCase.confirm({ token: proposal.token, userId: 1, role: 'admin', taxRateBps: 2100 });
    const p2 = useCase.confirm({ token: proposal.token, userId: 1, role: 'admin', taxRateBps: 2100 });
    resolveCreate(product);

    await expect(Promise.all([p1, p2])).resolves.toEqual([
      { action: 'crear_producto', product },
      { action: 'crear_producto', product },
    ]);
    expect(products.create).toHaveBeenCalledTimes(1);
  });

  it('si la ejecución falla, el token puede reintentarse', async () => {
    const { orders, useCase } = setup();
    orders.transition.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(order);
    const proposal = createAssistantProposal({
      action: 'pagar_pedido',
      args: { orderId: 8 },
      userId: 1,
    });

    await expect(
      useCase.confirm({ token: proposal.token, userId: 1, role: 'admin', taxRateBps: 2100 }),
    ).rejects.toThrow('boom');
    await expect(
      useCase.confirm({ token: proposal.token, userId: 1, role: 'admin', taxRateBps: 2100 }),
    ).resolves.toEqual({ action: 'pagar_pedido', order });
    expect(orders.transition).toHaveBeenCalledTimes(2);
  });
});
