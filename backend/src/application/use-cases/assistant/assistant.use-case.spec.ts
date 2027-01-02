import {
  ASSISTANT_MAX_TOOL_RESULTS,
  ASSISTANT_MAX_TOOL_ROUNDS,
  AssistantUseCase,
} from './assistant.use-case';
import {
  AssistantRateLimiter,
  AssistantRateLimitError,
} from './assistant-rate-limiter';
import { LlmUnavailableError } from '../../ports/output/llm-client.port';
import {
  ASSISTANT_PROPOSAL_TTL_MS,
  verifyAssistantProposal,
} from './assistant-proposals';

function makeProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    sku: 'LAP-1',
    name: 'Laptop',
    description: 'Portátil de prueba',
    priceCents: 99900,
    stock: 3,
    minStock: 5,
    archivedAt: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    ...overrides,
  };
}

function setup() {
  const llm = { complete: jest.fn() };
  const products = { listPage: jest.fn() };
  const orders = { list: jest.fn(), getById: jest.fn() };
  const limiter = new AssistantRateLimiter();
  const useCase = new AssistantUseCase(
    llm as never,
    products as never,
    orders as never,
    limiter,
  );
  return { llm, products, orders, useCase };
}

describe('AssistantUseCase (F5-01/F5-02)', () => {
  beforeEach(() => {
    process.env.ASSISTANT_CONFIRM_SECRET = 'test-confirm-secret';
  });

  it('responde sin herramientas cuando el modelo no las pide', async () => {
    const { llm, products, orders, useCase } = setup();
    llm.complete.mockResolvedValue({ content: 'Hola, ¿en qué te ayudo?', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Hola' }],
      userId: 1,
    });

    expect(res).toEqual({ reply: 'Hola, ¿en qué te ayudo?', proposals: [] });
    expect(products.listPage).not.toHaveBeenCalled();
    expect(orders.list).not.toHaveBeenCalled();
    const request = llm.complete.mock.calls[0][0];
    expect(request.messages[0].role).toBe('system');
    expect(request.messages[1]).toEqual({ role: 'user', content: 'Hola' });
    expect(request.tools.map((t: { name: string }) => t.name)).toEqual([
      'buscar_productos',
      'listar_pedidos',
      'crear_producto',
      'pagar_pedido',
    ]);
  });

  it('ejecuta buscar_productos con el caso de uso y devuelve el resultado al modelo', async () => {
    const { llm, products, useCase } = setup();
    products.listPage.mockResolvedValue({
      items: [makeProduct(), makeProduct({ id: 2, sku: 'LAP-2', name: 'Laptop Pro' })],
      total: 2,
    });
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'call_1', name: 'buscar_productos', arguments: '{"query":"laptop","limit":99}' }],
      })
      .mockResolvedValueOnce({ content: 'Hay 2 laptops.', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Busca laptops' }],
      userId: 7,
    });

    expect(res.reply).toBe('Hay 2 laptops.');
    expect(products.listPage).toHaveBeenCalledWith({
      search: 'laptop',
      limit: ASSISTANT_MAX_TOOL_RESULTS,
      offset: 0,
      includeArchived: false,
    });
    expect(llm.complete).toHaveBeenCalledTimes(2);
    const secondMessages = llm.complete.mock.calls[1][0].messages;
    const toolMessage = secondMessages.find((m: { role: string }) => m.role === 'tool');
    expect(toolMessage.toolCallId).toBe('call_1');
    expect(toolMessage.name).toBe('buscar_productos');
    const payload = JSON.parse(toolMessage.content);
    expect(payload.total).toBe(2);
    expect(payload.items[0]).toMatchObject({ sku: 'LAP-1', name: 'Laptop', stock: 3, minStock: 5 });
  });

  it('limita a 10 los resultados de una herramienta', async () => {
    const { llm, products, useCase } = setup();
    const many = Array.from({ length: 15 }, (_, i) => makeProduct({ id: i + 1, sku: `SKU-${i + 1}` }));
    products.listPage.mockResolvedValue({ items: many, total: 15 });
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c1', name: 'buscar_productos', arguments: '{}' }],
      })
      .mockResolvedValueOnce({ content: 'ok', toolCalls: [] });

    await useCase.chat({ messages: [{ role: 'user', content: 'Lista' }], userId: 1 });

    const toolMessage = llm.complete.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === 'tool',
    );
    const payload = JSON.parse(toolMessage.content);
    expect(payload.items.length).toBe(ASSISTANT_MAX_TOOL_RESULTS);
    expect(payload.total).toBe(15);
  });

  it('listar_pedidos no envía nombres de clientes ni emails de la BD', async () => {
    const { llm, orders, useCase } = setup();
    orders.list.mockResolvedValue({
      items: [
        {
          id: 5,
          customerName: 'Cliente Secreto SL',
          status: 'PENDING',
          totalCents: 12300,
          createdBy: 2,
          createdAt: new Date('2026-12-30T12:00:00Z'),
          items: [{ id: 1 }, { id: 2 }],
        },
      ],
      total: 1,
    });
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c2', name: 'listar_pedidos', arguments: '{"limit":3}' }],
      })
      .mockResolvedValueOnce({ content: 'Hay 1 pedido pendiente.', toolCalls: [] });

    await useCase.chat({ messages: [{ role: 'user', content: 'Pedidos' }], userId: 1 });

    expect(orders.list).toHaveBeenCalledWith({ limit: 3, offset: 0 });
    const toolMessage = llm.complete.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === 'tool',
    );
    const raw = toolMessage.content as string;
    expect(raw).not.toContain('Cliente Secreto');
    expect(raw).not.toMatch(/@/);
    expect(JSON.parse(raw).items[0]).toEqual({
      id: 5,
      status: 'PENDING',
      totalCents: 12300,
      createdAt: '2026-12-30T12:00:00.000Z',
      itemCount: 2,
    });
  });

  it('se detiene tras 4 vueltas de herramientas y fuerza una respuesta final sin herramientas', async () => {
    const { llm, products, useCase } = setup();
    products.listPage.mockResolvedValue({ items: [], total: 0 });
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'r0', name: 'buscar_productos', arguments: '{}' }],
      })
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'r1', name: 'buscar_productos', arguments: '{}' }],
      })
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'r2', name: 'buscar_productos', arguments: '{}' }],
      })
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'r3', name: 'buscar_productos', arguments: '{}' }],
      })
      .mockResolvedValueOnce({ content: 'No he podido terminar la consulta.', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Bucle' }],
      userId: 1,
    });

    expect(res.reply).toBe('No he podido terminar la consulta.');
    expect(llm.complete).toHaveBeenCalledTimes(ASSISTANT_MAX_TOOL_ROUNDS + 1);
    expect(llm.complete.mock.calls[ASSISTANT_MAX_TOOL_ROUNDS][0].tools).toEqual([]);
  });

  it('devuelve error controlado si la herramienta falla o es desconocida', async () => {
    const { llm, products, useCase } = setup();
    products.listPage.mockRejectedValue(new Error('db'));
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [
          { id: 'c1', name: 'buscar_productos', arguments: 'not-json' },
          { id: 'c2', name: 'borrar_todo', arguments: '{}' },
        ],
      })
      .mockResolvedValueOnce({ content: 'Ha fallado la búsqueda.', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Algo' }],
      userId: 1,
    });

    expect(res.reply).toBe('Ha fallado la búsqueda.');
    const toolMessages = llm.complete.mock.calls[1][0].messages.filter(
      (m: { role: string }) => m.role === 'tool',
    );
    expect(JSON.parse(toolMessages[0].content)).toEqual({
      error: 'tool_failed',
      tool: 'buscar_productos',
    });
    expect(JSON.parse(toolMessages[1].content)).toEqual({
      error: 'unknown_tool',
      tool: 'borrar_todo',
    });
  });

  it('propaga LlmUnavailableError si el proveedor está caído', async () => {
    const { llm, useCase } = setup();
    llm.complete.mockRejectedValue(new LlmUnavailableError('caído'));

    await expect(
      useCase.chat({ messages: [{ role: 'user', content: 'Hola' }], userId: 1 }),
    ).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it('aplica el límite de 10 mensajes/min por usuario sin llamar al LLM de más', async () => {
    const { llm, useCase } = setup();
    llm.complete.mockResolvedValue({ content: 'ok', toolCalls: [] });

    for (let i = 0; i < 10; i += 1) {
      await useCase.chat({
        messages: [{ role: 'user', content: `msg ${i}` }],
        userId: 3,
        now: 1_000 + i,
      });
    }
    await expect(
      useCase.chat({ messages: [{ role: 'user', content: 'extra' }], userId: 3, now: 2_000 }),
    ).rejects.toBeInstanceOf(AssistantRateLimitError);
    expect(llm.complete).toHaveBeenCalledTimes(10);

    // Otro usuario no queda bloqueado por el límite del primero.
    await expect(
      useCase.chat({ messages: [{ role: 'user', content: 'hola' }], userId: 4, now: 2_000 }),
    ).resolves.toEqual({ reply: 'ok', proposals: [] });
  });

  it('crear_producto solo devuelve una propuesta firmada y no crea el producto', async () => {
    const { llm, products, useCase } = setup();
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [
          {
            id: 'c1',
            name: 'crear_producto',
            arguments: JSON.stringify({
              sku: ' nuevo-1 ',
              name: ' Producto Nuevo ',
              description: ' desc ',
              priceCents: 1234,
              stock: 7,
            }),
          },
        ],
      })
      .mockResolvedValueOnce({ content: 'Propuesta lista para confirmar.', toolCalls: [] });

    const now = 1_000_000;
    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Crea el producto' }],
      userId: 5,
      now,
    });

    expect(res.reply).toBe('Propuesta lista para confirmar.');
    expect(res.proposals).toHaveLength(1);
    const proposal = res.proposals[0];
    expect(proposal.action).toBe('crear_producto');
    expect(proposal.arguments).toEqual({
      sku: 'NUEVO-1',
      name: 'Producto Nuevo',
      description: 'desc',
      priceCents: 1234,
      stock: 7,
      minStock: 0,
    });
    expect(proposal.expiresAt).toBe(new Date(now + ASSISTANT_PROPOSAL_TTL_MS).toISOString());
    expect((products as unknown as { create?: unknown }).create).toBeUndefined();
    const payload = verifyAssistantProposal(proposal.token, { userId: 5, now });
    expect(payload.action).toBe('crear_producto');
    expect(payload.uid).toBe(5);
    expect(payload.args).toEqual(proposal.arguments);

    // El resultado de la herramienta no expone el token al modelo.
    const toolMessage = llm.complete.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === 'tool',
    );
    expect(JSON.parse(toolMessage.content)).toEqual({
      proposal: {
        action: 'crear_producto',
        arguments: proposal.arguments,
        expiresAt: proposal.expiresAt,
      },
      requiresConfirmation: true,
    });
    expect(toolMessage.content).not.toContain(proposal.token);
  });

  it('crear_producto rechaza argumentos inválidos sin generar propuesta', async () => {
    const { llm, useCase } = setup();
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c1', name: 'crear_producto', arguments: '{"sku":"bad sku","name":""}' }],
      })
      .mockResolvedValueOnce({ content: 'Faltan datos.', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Crea algo' }],
      userId: 1,
    });

    expect(res.proposals).toEqual([]);
    const toolMessage = llm.complete.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === 'tool',
    );
    const payload = JSON.parse(toolMessage.content);
    expect(payload.error).toBe('invalid_arguments');
    expect(payload.details.sku).toBeTruthy();
    expect(payload.details.name).toBeTruthy();
  });

  it('pagar_pedido solo propone pedidos PENDING existentes y no cambia el estado', async () => {
    const { llm, orders, useCase } = setup();
    orders.getById.mockResolvedValueOnce({ id: 8, status: 'PENDING' });
    llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c1', name: 'pagar_pedido', arguments: '{"orderId":8}' }],
      })
      .mockResolvedValueOnce({ content: 'Propuesta de pago lista.', toolCalls: [] });

    const res = await useCase.chat({
      messages: [{ role: 'user', content: 'Paga el pedido 8' }],
      userId: 2,
    });

    expect(res.proposals).toHaveLength(1);
    expect(res.proposals[0].action).toBe('pagar_pedido');
    expect(res.proposals[0].arguments).toEqual({ orderId: 8 });
    expect((orders as unknown as { transition?: unknown }).transition).toBeUndefined();

    // Pedido no PENDING: no se propone.
    const second = setup();
    second.orders.getById.mockResolvedValue({ id: 9, status: 'PAID' });
    second.llm.complete
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c1', name: 'pagar_pedido', arguments: '{"orderId":9}' }],
      })
      .mockResolvedValueOnce({ content: 'Ya está pagado.', toolCalls: [] });
    const res2 = await second.useCase.chat({
      messages: [{ role: 'user', content: 'Paga el 9' }],
      userId: 2,
    });
    expect(res2.proposals).toEqual([]);
    const toolMessage = second.llm.complete.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === 'tool',
    );
    expect(JSON.parse(toolMessage.content)).toEqual({
      error: 'order_not_pending',
      orderId: 9,
      status: 'PAID',
    });
  });
});

describe('AssistantRateLimiter (F5-01)', () => {
  it('limita 2/min por usuario y 3/día global; el rechazo global no consume cuota', () => {
    const limiter = new AssistantRateLimiter(2, 3);
    const now = 10_000;

    limiter.consume(1, now);
    limiter.consume(1, now + 1);
    expect(() => limiter.consume(1, now + 2)).toThrow(AssistantRateLimitError);
    // Tras la ventana de 1 minuto vuelve a poder.
    limiter.consume(1, now + 60_001);

    // Global: 3 mensajes en el día (2 de user 1 + 1 de user 1 pasado el minuto).
    expect(() => limiter.consume(2, now + 60_002)).toThrow(AssistantRateLimitError);
    try {
      limiter.consume(2, now + 60_002);
    } catch (e) {
      expect((e as AssistantRateLimitError).retryAfterSeconds).toBeGreaterThan(0);
    }
    // user 2 no gastó cuota: pasada la ventana de 24 h entra.
    limiter.consume(2, now + 24 * 60 * 60_000 + 60_003);
  });

  it('por defecto son 10/min por usuario y 100/día global', () => {
    const limiter = new AssistantRateLimiter();
    const now = 50_000;
    for (let user = 1; user <= 10; user += 1) {
      for (let i = 0; i < 10; i += 1) {
        limiter.consume(user, now + i);
      }
    }
    expect(() => limiter.consume(11, now + 10)).toThrow(AssistantRateLimitError);
  });
});
