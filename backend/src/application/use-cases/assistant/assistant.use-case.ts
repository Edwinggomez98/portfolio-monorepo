import { Inject, Injectable } from '@nestjs/common';
import {
  LLM_CLIENT,
  LlmClient,
  LlmCompletion,
  LlmMessage,
  LlmToolCall,
  LlmToolDefinition,
} from '../../ports/output/llm-client.port';
import { ProductsUseCase } from '../catalog/products.use-case';
import { OrdersUseCase } from '../orders/orders.use-case';
import { AssistantRateLimiter } from './assistant-rate-limiter';

/** Máximo de vueltas con herramientas antes de pedir una respuesta final. */
export const ASSISTANT_MAX_TOOL_ROUNDS = 4;
/** Máximo de resultados devueltos por herramienta. */
export const ASSISTANT_MAX_TOOL_RESULTS = 10;

export interface AssistantChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const SYSTEM_PROMPT = [
  'Eres el asistente de solo lectura del ERP.',
  'Solo puedes consultar productos y pedidos con las herramientas disponibles.',
  'No tienes herramientas para crear, modificar ni borrar datos: nunca afirmes haber hecho cambios.',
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
   * Flujo de chat de solo lectura: hasta 4 vueltas de herramientas; si tras
   * ellas el modelo sigue pidiendo herramientas, se fuerza una respuesta final
   * sin herramientas. Nunca ejecuta escrituras.
   */
  async chat(input: {
    messages: AssistantChatMessage[];
    userId: number;
    now?: number;
  }): Promise<{ reply: string }> {
    this.limiter.consume(input.userId, input.now ?? Date.now());

    const messages: LlmMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    for (let round = 0; round < ASSISTANT_MAX_TOOL_ROUNDS; round += 1) {
      const completion = await this.llm.complete({ messages, tools: ASSISTANT_TOOLS });
      if (completion.toolCalls.length === 0) {
        return { reply: completion.content ?? '' };
      }
      messages.push({
        role: 'assistant',
        content: completion.content ?? null,
        toolCalls: completion.toolCalls,
      });
      for (const call of completion.toolCalls) {
        const result = await this.executeTool(call);
        messages.push({
          role: 'tool',
          content: JSON.stringify(result),
          toolCallId: call.id,
          name: call.name,
        });
      }
    }

    const final: LlmCompletion = await this.llm.complete({ messages, tools: [] });
    return { reply: final.content ?? '' };
  }

  private async executeTool(call: LlmToolCall): Promise<unknown> {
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
      return { error: 'unknown_tool', tool: call.name };
    } catch {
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
