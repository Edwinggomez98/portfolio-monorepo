import { Injectable } from '@nestjs/common';
import {
  LlmClient,
  LlmCompletion,
  LlmCompletionRequest,
  LlmMessage,
  LlmToolCall,
  LlmUnavailableError,
} from '../../../application/ports/output/llm-client.port';

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
/** Modelo fijo del plan F5-01: sin razonamiento. */
const DEFAULT_MODEL = 'deepseek-flash';

interface DeepSeekToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface DeepSeekResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: DeepSeekToolCall[];
    };
  }>;
  error?: { message?: string };
}

/**
 * Adaptador LLM compatible con la API de chat de OpenAI usando `fetch`
 * (sin SDK, F5-01). Lee `ASSISTANT_ENABLED` y `DEEPSEEK_API_KEY` en cada
 * llamada para que el ERP arranque aunque no haya clave configurada.
 */
@Injectable()
export class DeepSeekLlmClient implements LlmClient {
  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    if (process.env.ASSISTANT_ENABLED !== 'true') {
      throw new LlmUnavailableError('El asistente está deshabilitado');
    }
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      throw new LlmUnavailableError('El asistente no tiene clave configurada');
    }

    const baseUrl = (process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const body: Record<string, unknown> = {
      model: DEFAULT_MODEL,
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

    let payload: DeepSeekResponse;
    try {
      payload = (await response.json()) as DeepSeekResponse;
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

  private toToolCall(call: DeepSeekToolCall): LlmToolCall {
    const args = call.function?.arguments;
    return {
      id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: call.function?.name || '',
      arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    };
  }
}
