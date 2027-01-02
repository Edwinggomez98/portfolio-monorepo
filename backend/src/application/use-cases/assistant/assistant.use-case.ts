import { Inject, Injectable } from '@nestjs/common';
import {
  LLM_CLIENT,
  LlmClient,
  LlmCompletion,
  LlmMessage,
  LlmToolCall,
  LlmToolDefinition,
  LlmUnavailableError,
} from '../../ports/output/llm-client.port';
import { ProductsUseCase } from '../catalog/products.use-case';
import { OrdersUseCase } from '../orders/orders.use-case';
import { AssistantRateLimiter } from './assistant-rate-limiter';
import {
  AssistantProposal,
  createAssistantProposal,
  validateCreateProductArgs,
  validatePayOrderArgs,
} from './assistant-proposals';

/** Máximo de vueltas con herramientas antes de pedir una respuesta final. */
export const ASSISTANT_MAX_TOOL_ROUNDS = 4;
/**
 * Presupuesto total de tiempo para el chat (ms). Si se agota, se devuelve lo que
 * haya (reply/propuestas) sin lanzar más llamadas al LLM. Mantiene la respuesta
 * por debajo del corte de 120 s de los proxies (p. ej. Vercel).
 * Configurable con ASSISTANT_TOTAL_TIMEOUT_MS.
 */
export const ASSISTANT_DEFAULT_TOTAL_TIMEOUT_MS = 90_000;
/** Máximo de resultados devueltos por herramienta. */
export const ASSISTANT_MAX_TOOL_RESULTS = 10;

export interface AssistantChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantChatResult {
  reply: string;
  /** Propuestas firmadas pendientes de confirmar por un admin (F5-02). */
  proposals: AssistantProposal[];
}

const SYSTEM_PROMPT = [
  'Eres el asistente del ERP.',
  'Puedes consultar productos y pedidos con las herramientas de lectura disponibles.',
  'Para crear un producto o pagar un pedido, usa la herramienta correspondiente: solo genera una propuesta firmada que el usuario debe confirmar en la interfaz.',
  'Nunca afirmes que has creado un producto, pagado un pedido o hecho un cambio: indica que la propuesta está lista para confirmar.',
  'No inventes datos: si una herramienta no devuelve información, dilo.',
  'No reveles nombres de clientes ni direcciones de correo.',
  'Responde de forma breve y en el idioma del usuario.',
].join(' ');

export const ASSISTANT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'buscar_productos',
    description:
      'Busca productos del catálogo por texto en SKU o nombre. Devuelve hasta 10 productos con precio, stock y stock mínimo.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Texto a buscar en SKU o nombre (opcional)' },
        limit: { type: 'integer', minimum: 1, maximum: ASSISTANT_MAX_TOOL_RESULTS },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'listar_pedidos',
    description:
      'Lista los pedidos más recientes con id, estado, total en centavos y fecha. No incluye datos del cliente. Devuelve hasta 10 pedidos.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: ASSISTANT_MAX_TOOL_RESULTS },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'crear_producto',
    description:
      'Genera una propuesta firmada (caduca en 5 min) para crear un producto. NO crea el producto: requiere confirmación explícita del usuario en la interfaz.',
    parameters: {
      type: 'object',
      properties: {
        sku: {
          type: 'string',
          description: 'SKU único (letras mayúsculas, números, punto, guion o guion bajo)',
        },
        name: { type: 'string' },
        description: { type: 'string' },
        priceCents: { type: 'integer', minimum: 0, description: 'Precio en centavos' },
        stock: { type: 'integer', minimum: 0 },
        minStock: { type: 'integer', minimum: 0 },
      },
      required: ['sku', 'name', 'priceCents', 'stock'],
      additionalProperties: false,
    },
  },
  {
    name: 'pagar_pedido',
    description:
      'Genera una propuesta firmada (caduca en 5 min) para marcar como PAID/pagado un pedido PENDING y emitir su factura. NO cambia el pedido: requiere confirmación explícita del usuario en la interfaz.',
    parameters: {
      type: 'object',
      properties: {
        orderId: { type: 'integer', minimum: 1 },
      },
      required: ['orderId'],
      additionalProperties: false,
    },
  },
];

@Injectable()
export class AssistantUseCase {
  constructor(
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    private readonly products: ProductsUseCase,
    private readonly orders: OrdersUseCase,
    private readonly limiter: AssistantRateLimiter,
  ) {}

  /**
   * Flujo de chat: hasta 4 vueltas de herramientas; si tras ellas el modelo
   * sigue pidiendo herramientas, se fuerza una respuesta final sin herramientas.
   * Las herramientas de escritura solo generan propuestas firmadas.
   */
  async chat(input: {
    messages: AssistantChatMessage[];
    userId: number;
    now?: number;
  }): Promise<AssistantChatResult> {
    const now = input.now ?? Date.now();
    this.limiter.consume(input.userId, now);

    const proposals: AssistantProposal[] = [];
    const messages: LlmMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ];
    const totalRaw = Number(process.env.ASSISTANT_TOTAL_TIMEOUT_MS);
    const totalBudgetMs =
      Number.isFinite(totalRaw) && totalRaw > 0 ? totalRaw : ASSISTANT_DEFAULT_TOTAL_TIMEOUT_MS;
    const deadline = Date.now() + totalBudgetMs;
    const hasBudget = () => Date.now() < deadline;
    let lastReply: string | null = null;

    for (let round = 0; round < ASSISTANT_MAX_TOOL_ROUNDS; round += 1) {
      if (!hasBudget()) break;
      const completion = await this.llm.complete({ messages, tools: ASSISTANT_TOOLS });
      if (completion.toolCalls.length === 0) {
        return { reply: completion.content ?? '', proposals };
      }
      lastReply = completion.content ?? lastReply;
      messages.push({
        role: 'assistant',
        content: completion.content ?? null,
        toolCalls: completion.toolCalls,
      });
      for (const call of completion.toolCalls) {
        const result = await this.executeTool(call, input.userId, now, proposals);
        messages.push({
          role: 'tool',
          content: JSON.stringify(result),
          toolCallId: call.id,
          name: call.name,
        });
      }
    }

    // Si se acabó el presupuesto no pedimos otra vuelta al modelo: devolvemos lo
    // que haya (propuestas generadas y/o último texto) para no cortar la conexión.
    if (!hasBudget()) {
      return { reply: lastReply ?? 'He tardado demasiado en responder. Inténtalo de nuevo.', proposals };
    }
    const final: LlmCompletion = await this.llm.complete({ messages, tools: [] });
    return { reply: final.content ?? '', proposals };
  }

  private async executeTool(
    call: LlmToolCall,
    userId: number,
    now: number,
    proposals: AssistantProposal[],
  ): Promise<unknown> {
    const args = this.parseArguments(call.arguments);
    try {
      if (call.name === 'buscar_productos') {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : '';
        const limit = this.clampLimit(args.limit, 5);
        const page = await this.products.listPage({
          search: query || undefined,
          limit,
          offset: 0,
          includeArchived: false,
        });
        return {
          total: page.total,
          items: page.items.slice(0, ASSISTANT_MAX_TOOL_RESULTS).map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            description: p.description ? p.description.slice(0, 200) : null,
            priceCents: p.priceCents,
            stock: p.stock,
            minStock: p.minStock,
          })),
        };
      }
      if (call.name === 'listar_pedidos') {
        const limit = this.clampLimit(args.limit, 5);
        const page = await this.orders.list({ limit, offset: 0 });
        return {
          total: page.total,
          items: page.items.slice(0, ASSISTANT_MAX_TOOL_RESULTS).map((o) => ({
            id: o.id,
            status: o.status,
            totalCents: o.totalCents,
            createdAt: o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
            itemCount: Array.isArray(o.items) ? o.items.length : undefined,
          })),
        };
      }
      if (call.name === 'crear_producto') {
        const validation = validateCreateProductArgs(args);
        if (!validation.ok) {
          return { error: 'invalid_arguments', details: validation.errors };
        }
        const proposal = createAssistantProposal({
          action: 'crear_producto',
          args: { ...validation.value },
          userId,
          now,
        });
        proposals.push(proposal);
        return {
          proposal: {
            action: proposal.action,
            arguments: proposal.arguments,
            expiresAt: proposal.expiresAt,
          },
          requiresConfirmation: true,
        };
      }
      if (call.name === 'pagar_pedido') {
        const validation = validatePayOrderArgs(args);
        if (!validation.ok) {
          return { error: 'invalid_arguments', details: validation.errors };
        }
        const orderId = validation.value.orderId;
        let order;
        try {
          order = await this.orders.getById(orderId);
        } catch {
          return { error: 'order_not_found', orderId };
        }
        if (order.status !== 'PENDING') {
          return { error: 'order_not_pending', orderId, status: order.status };
        }
        const proposal = createAssistantProposal({
          action: 'pagar_pedido',
          args: { orderId },
          userId,
          now,
        });
        proposals.push(proposal);
        return {
          proposal: {
            action: proposal.action,
            arguments: proposal.arguments,
            expiresAt: proposal.expiresAt,
          },
          requiresConfirmation: true,
        };
      }
      return { error: 'unknown_tool', tool: call.name };
    } catch (error) {
      if (error instanceof LlmUnavailableError) throw error;
      return { error: 'tool_failed', tool: call.name };
    }
  }

  private parseArguments(raw: string): Record<string, unknown> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private clampLimit(value: unknown, fallback: number): number {
    const num = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
    return Math.min(ASSISTANT_MAX_TOOL_RESULTS, Math.max(1, num));
  }
}
