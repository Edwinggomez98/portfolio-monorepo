/**
 * Puerto de salida para un proveedor LLM compatible con chat + herramientas
 * (F5-01). La aplicación no conoce el proveedor ni el SDK: solo este contrato.
 */
export const LLM_CLIENT = Symbol('LLM_CLIENT');

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmToolCall {
  id: string;
  name: string;
  /** Argumentos JSON en texto tal y como los devuelve el proveedor. */
  arguments: string;
}

export interface LlmMessage {
  role: LlmRole;
  content: string | null;
  /** Solo en mensajes del asistente que piden herramientas. */
  toolCalls?: LlmToolCall[];
  /** Solo en mensajes `tool`: id de la llamada que responden. */
  toolCallId?: string;
  /** Solo en mensajes `tool`: nombre de la herramienta. */
  name?: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  tools: LlmToolDefinition[];
}

export interface LlmCompletion {
  content: string | null;
  toolCalls: LlmToolCall[];
}

export interface LlmClient {
  complete(request: LlmCompletionRequest): Promise<LlmCompletion>;
}

/** El proveedor LLM está caído, deshabilitado o mal configurado (→ 503). */
export class LlmUnavailableError extends Error {
  constructor(message = 'El proveedor LLM no está disponible') {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}
