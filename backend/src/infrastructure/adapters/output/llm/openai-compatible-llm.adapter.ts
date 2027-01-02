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

interface ProviderToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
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
    const body: Record<string, unknown> = {
      model,
      messages: request.messages.map((m) => this.toOpenAiMessage(m)),
      stream: false,
    };
    if (request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
      body.tool_choice = 'auto';
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new LlmUnavailableError('El proveedor LLM no responde');
    }

    if (!response.ok) {
      throw new LlmUnavailableError(`El proveedor LLM respondió ${response.status}`);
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
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    return { role: message.role, content: message.content ?? '' };
  }

  private toToolCall(call: ProviderToolCall): LlmToolCall {
    const args = call.function?.arguments;
    return {
      id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: call.function?.name || '',
      arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    };
  }
}
