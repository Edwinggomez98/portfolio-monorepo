import { Injectable } from '@nestjs/common';
import {
  LlmClient,
  LlmCompletion,
  LlmCompletionRequest,
  LlmMessage,
  LlmToolCall,
  LlmUnavailableError,
} from '../../../../application/ports/output/llm-client.port';

const DEFAULT_BASE_URL = 'https://api.z.ai/api/paas/v4';
/** Modelo por defecto (sin razonamiento). Configurable con LLM_MODEL. */
const DEFAULT_MODEL = 'glm-4.7-flash';
/** Reintentos ante 429/5xx del proveedor (backoff exponencial). */
const MAX_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 500;
/**
 * Timeout por llamada al proveedor (ms). Vercel corta las conexiones ociosas
 * a los 120 s y el asistente hace hasta 5 llamadas; con modelos con "thinking"
 * (p. ej. Gemini 3) una sola llamada puede tardar decenas de segundos.
 * Configurable con LLM_TIMEOUT_MS. 0 desactiva el timeout.
 */
const DEFAULT_TIMEOUT_MS = 25_000;
/** Tope de tokens de salida (evita respuestas/thinking eternos). Configurable con LLM_MAX_TOKENS. */
const DEFAULT_MAX_TOKENS = 600;

interface ProviderToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
  /** Gemini devuelve aquí `{ google: { thought_signature } }`; debe reenviarse. */
  extra_content?: Record<string, unknown>;
  thought_signature?: string;
}

interface ProviderResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: ProviderToolCall[];
    };
  }>;
  error?: { message?: string };
}

/**
 * Adaptador LLM compatible con la API de chat de OpenAI usando `fetch`
 * (sin SDK, F5-01/F5-02). Env: `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`
 * (por defecto https://api.z.ai/api/paas/v4 y glm-4.7-flash) y
 * `ASSISTANT_ENABLED`. La clave se lee en cada llamada para que el ERP
 * arranque aunque no esté configurada.
 */
@Injectable()
export class OpenAiCompatibleLlmClient implements LlmClient {
  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    if (process.env.ASSISTANT_ENABLED !== 'true') {
      throw new LlmUnavailableError('El asistente está deshabilitado');
    }
    const apiKey = process.env.LLM_API_KEY;
    if (!apiKey) {
      throw new LlmUnavailableError('El asistente no tiene clave configurada');
    }

    const baseUrl = (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const model = process.env.LLM_MODEL || DEFAULT_MODEL;
    const maxTokens = this.numberEnv('LLM_MAX_TOKENS', DEFAULT_MAX_TOKENS);
    const body: Record<string, unknown> = {
      model,
      messages: request.messages.map((m) => this.toOpenAiMessage(m)),
      stream: false,
    };
    if (maxTokens > 0) {
      body.max_tokens = maxTokens;
    }
    if (request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          // Gemini (endpoint OpenAI-compatible) rechaza con 400 `additionalProperties`
          // en el schema de las herramientas; el resto de proveedores lo ignoran.
          parameters: this.sanitizeToolParameters(tool.parameters),
        },
      }));
      body.tool_choice = 'auto';
    }

    const response = await this.requestWithRetry(baseUrl, apiKey, body);

    if (!response.ok) {
      const retryAfter = response.headers?.get?.('retry-after');
      const detail = await this.providerErrorDetail(response);
      throw new LlmUnavailableError(
        response.status === 429
          ? `El proveedor LLM respondió 429 (límite de cuota${retryAfter ? `, reintentar en ${retryAfter}s` : ''}${detail ? `: ${detail}` : ''})`
          : `El proveedor LLM respondió ${response.status}${detail ? `: ${detail}` : ` (revisa LLM_MODEL/LLM_BASE_URL)`}`,
      );
    }

    let payload: ProviderResponse;
    try {
      payload = (await response.json()) as ProviderResponse;
    } catch {
      throw new LlmUnavailableError('Respuesta inválida del proveedor LLM');
    }

    const message = payload.choices?.[0]?.message;
    if (!message) {
      throw new LlmUnavailableError('Respuesta incompleta del proveedor LLM');
    }
    return {
      content: message.content ?? null,
      toolCalls: (message.tool_calls ?? []).map((call) => this.toToolCall(call)),
    };
  }

  /** Lee una variable numérica de entorno con fallback (NaN/ausente → fallback). */
  private numberEnv(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const num = Number(raw);
    return Number.isFinite(num) ? num : fallback;
  }

  /** Elimina recursivamente `additionalProperties` (y valores undefined) del schema. */
  private sanitizeToolParameters(schema: Record<string, unknown>): Record<string, unknown> {
    const clean = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(clean);
      if (!value || typeof value !== 'object') return value;
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        if (key === 'additionalProperties' || val === undefined) continue;
        out[key] = clean(val);
      }
      return out;
    };
    return clean(schema) as Record<string, unknown>;
  }

  /**
   * Extrae un detalle breve del cuerpo de error del proveedor. Cubre los dos
   * formatos habituales:
   *  - OpenAI/OpenCode: `{ error: { type, message } }`
   *  - Google Gemini:   `{ error: { code, message, status } }`
   * Acotado a 200 chars.
   */
  private async providerErrorDetail(response: Response): Promise<string> {
    try {
      if (typeof response.text !== 'function') return '';
      const text = await response.text();
      if (!text) return '';
      let message = '';
      try {
        const parsed = JSON.parse(text) as {
          error?: { type?: string; status?: string; message?: string };
        };
        const tag = parsed.error?.type || parsed.error?.status;
        const msg = parsed.error?.message;
        message = tag && msg ? `${tag}: ${msg}` : msg || tag || text;
      } catch {
        message = text;
      }
      const clean = message.replace(/\s+/g, ' ').trim().slice(0, 200);
      return clean;
    } catch {
      return '';
    }
  }

  /**
   * Llamada HTTP con reintentos ante 429 y 5xx (el proveedor puede limitar la cuota
   * o estar saturado de forma transitoria). Respeta `Retry-After` si viene.
   */
  private async requestWithRetry(
    baseUrl: string,
    apiKey: string,
    body: Record<string, unknown>,
  ): Promise<Response> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      let response: Response;
      const timeoutMs = this.numberEnv('LLM_TIMEOUT_MS', DEFAULT_TIMEOUT_MS);
      const controller = new AbortController();
      const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch {
        const timedOut = controller.signal.aborted;
        if (attempt === MAX_ATTEMPTS - 1) {
          throw new LlmUnavailableError(
            timedOut
              ? `El proveedor LLM tardó demasiado (timeout de ${timeoutMs} ms)`
              : 'El proveedor LLM no responde',
          );
        }
        await this.delay(attempt);
        continue;
      } finally {
        if (timer) clearTimeout(timer);
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS - 1) {
        return response;
      }
      await this.delay(attempt, response);
    }
    throw new LlmUnavailableError('El proveedor LLM no responde');
  }

  /** Backoff exponencial con jitter, respetando `Retry-After` si existe. */
  private async delay(attempt: number, response?: Response): Promise<void> {
    const retryAfter = response?.headers?.get?.('retry-after');
    const retryAfterMs = retryAfter ? Number(retryAfter) * 1000 : NaN;
    const backoffMs = Number.isFinite(retryAfterMs)
      ? Math.min(retryAfterMs, 5_000)
      : BASE_RETRY_DELAY_MS * 2 ** attempt;
    const jitterMs = Math.floor(Math.random() * 100);
    await new Promise((resolve) => {
      const t = setTimeout(resolve, backoffMs + jitterMs);
      (t as { unref?: () => void }).unref?.();
    });
  }

  private toOpenAiMessage(message: LlmMessage): Record<string, unknown> {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content ?? '',
      };
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      return {
        role: 'assistant',
        content: message.content,
        tool_calls: message.toolCalls.map((call) => {
          const toolCall: Record<string, unknown> = {
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          };
          // Reenviar el extra del proveedor (p. ej. thought_signature de Gemini 3).
          if (call.providerExtra) {
            Object.assign(toolCall, call.providerExtra);
          }
          return toolCall;
        }),
      };
    }
    return { role: message.role, content: message.content ?? '' };
  }

  private toToolCall(call: ProviderToolCall): LlmToolCall {
    const args = call.function?.arguments;
    const toolCall: LlmToolCall = {
      id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: call.function?.name || '',
      arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    };
    // Preservar el extra del proveedor (Gemini 3: extra_content.google.thought_signature)
    // o una thought_signature plana, para reenviarlo tal cual en el siguiente turno.
    if (call.extra_content && typeof call.extra_content === 'object') {
      toolCall.providerExtra = { extra_content: call.extra_content };
    } else if (typeof call.thought_signature === 'string' && call.thought_signature) {
      toolCall.providerExtra = { thought_signature: call.thought_signature };
    }
    return toolCall;
  }
}
