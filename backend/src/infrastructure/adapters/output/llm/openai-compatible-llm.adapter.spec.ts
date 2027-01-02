import { OpenAiCompatibleLlmClient } from './openai-compatible-llm.adapter';
import { LlmUnavailableError } from '../../../../application/ports/output/llm-client.port';

const ENV_KEYS = [
  'ASSISTANT_ENABLED',
  'LLM_API_KEY',
  'LLM_BASE_URL',
  'LLM_MODEL',
  'LLM_TIMEOUT_MS',
  'LLM_MAX_TOKENS',
] as const;

describe('OpenAiCompatibleLlmClient (F5-01/F5-02)', () => {
  const saved: Record<string, string | undefined> = {};
  const originalFetch = global.fetch;

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    delete process.env.ASSISTANT_ENABLED;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;
    delete process.env.LLM_TIMEOUT_MS;
    delete process.env.LLM_MAX_TOKENS;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('sin clave o deshabilitado lanza LlmUnavailableError sin llamar a fetch', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    await expect(client.complete({ messages: [], tools: [] })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );

    process.env.ASSISTANT_ENABLED = 'true';
    await expect(client.complete({ messages: [], tools: [] })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('usa por defecto z.ai + glm-4.7-flash y parsea tool_calls', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test-secret';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  function: { name: 'buscar_productos', arguments: '{"query":"lap"}' },
                },
              ],
            },
          },
        ],
      }),
    });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    const result = await client.complete({
      messages: [{ role: 'user', content: 'Busca laptops' }],
      tools: [
        {
          name: 'buscar_productos',
          description: 'Busca productos',
          parameters: { type: 'object', properties: {} },
        },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.z.ai/api/paas/v4/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer llm-test-secret');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('glm-4.7-flash');
    expect(body.stream).toBe(false);
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.messages).toEqual([{ role: 'user', content: 'Busca laptops' }]);
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: {
        name: 'buscar_productos',
        description: 'Busca productos',
        parameters: { type: 'object', properties: {} },
      },
    });
    expect(result.content).toBeNull();
    expect(result.toolCalls).toEqual([
      { id: 'call_1', name: 'buscar_productos', arguments: '{"query":"lap"}' },
    ]);
  });

  it('envía max_tokens (LLM_MAX_TOKENS) y respeta LLM_TIMEOUT_MS con abort', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    process.env.LLM_MAX_TOKENS = '321';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'ok' } }] }),
    });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    await client.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [] });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(321);

    // Con un timeout de 1 ms, el fetch que nunca resuelve debe terminar en timeout.
    process.env.LLM_TIMEOUT_MS = '1';
    process.env.LLM_MAX_TOKENS = '0';
    global.fetch = jest.fn(
      (_url: string, init: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as never;

    await expect(
      client.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [] }),
    ).rejects.toThrow(/timeout de 1 ms/);
  });

  it('preserva y reenvía extra_content (thought_signature) de Gemini en el siguiente turno', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    const signature = 'CiQBEAEaDkEXa2V5U2lnbmF0dXJlPQ==';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'buscar_productos', arguments: '{}' },
                  extra_content: { google: { thought_signature: signature } },
                },
              ],
            },
          },
        ],
      }),
    });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    const first = await client.complete({
      messages: [{ role: 'user', content: 'busca' }],
      tools: [{ name: 'buscar_productos', description: 'd', parameters: { type: 'object' } }],
    });
    expect(first.toolCalls[0].providerExtra).toEqual({
      extra_content: { google: { thought_signature: signature } },
    });

    // Segundo turno: el mensaje assistant con tool_calls debe llevar el extra_content.
    await client.complete({
      messages: [
        { role: 'user', content: 'busca' },
        { role: 'assistant', content: null, toolCalls: first.toolCalls },
        { role: 'tool', content: '{}', toolCallId: 'call_1', name: 'buscar_productos' },
      ],
      tools: [{ name: 'buscar_productos', description: 'd', parameters: { type: 'object' } }],
    });
    const body2 = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body2.messages[1].tool_calls[0].extra_content).toEqual({
      google: { thought_signature: signature },
    });
  });

  it('elimina additionalProperties de los schemas de las tools (compat Gemini)', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'ok' } }] }),
    });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    await client.complete({
      messages: [{ role: 'user', content: 'busca' }],
      tools: [
        {
          name: 'buscar_productos',
          description: 'Busca',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string' },
              nested: {
                type: 'object',
                properties: { a: { type: 'string' } },
                additionalProperties: false,
              },
            },
            additionalProperties: false,
          },
        },
      ],
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const params = body.tools[0].function.parameters;
    expect(params.additionalProperties).toBeUndefined();
    expect(params.properties.nested.additionalProperties).toBeUndefined();
    expect(params.properties.query).toEqual({ type: 'string' });
  });

  it('incluye status: message del error de Gemini en el detalle', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    const fetch400 = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          error: { code: 400, message: "Invalid value at 'tools[0].function.parameters'", status: 'INVALID_ARGUMENT' },
        }),
    });
    global.fetch = fetch400 as never;
    const client = new OpenAiCompatibleLlmClient();

    await expect(
      client.complete({
        messages: [],
        tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }],
      }),
    ).rejects.toThrow(/INVALID_ARGUMENT: Invalid value at/);
    expect(fetch400).toHaveBeenCalledTimes(1);
  });

  it('respeta LLM_BASE_URL y LLM_MODEL y mapea mensajes assistant/tool', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    process.env.LLM_BASE_URL = 'https://llm.test/v4/';
    process.env.LLM_MODEL = 'modelo-custom';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'Listo' } }] }),
    });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    const result = await client.complete({
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 'listar_pedidos', arguments: '{}' }] },
        { role: 'tool', content: '{"ok":true}', toolCallId: 'c1', name: 'listar_pedidos' },
      ],
      tools: [],
    });

    expect(fetchMock.mock.calls[0][0]).toBe('https://llm.test/v4/chat/completions');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('modelo-custom');
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
    expect(body.messages[1]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'listar_pedidos', arguments: '{}' } }],
    });
    expect(body.messages[2]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' });
    expect(result).toEqual({ content: 'Listo', toolCalls: [] });
  });

  it('reintenta ante 429 y 5xx y devuelve la respuesta cuando el reintento tiene éxito', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ choices: [{ message: { content: 'hola' } }] }),
      });
    global.fetch = fetchMock as never;
    const client = new OpenAiCompatibleLlmClient();

    const result = await client.complete({ messages: [], tools: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ content: 'hola', toolCalls: [] });
  });

  it('proveedor caído (fetch rechaza), HTTP no-2xx o JSON inválido → LlmUnavailableError', async () => {
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.LLM_API_KEY = 'llm-test';
    const client = new OpenAiCompatibleLlmClient();

    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as never;
    await expect(client.complete({ messages: [], tools: [] })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );

    const fetch429 = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => null },
      json: async () => ({}),
    });
    global.fetch = fetch429 as never;
    await expect(client.complete({ messages: [], tools: [] })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
    // 3 intentos (2 reintentos con backoff) ante 429.
    expect(fetch429).toHaveBeenCalledTimes(3);

    // El detalle del proveedor (p. ej. FreeUsageLimitError de OpenCode) viaja en el mensaje.
    const fetch429Detail = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ error: { type: 'FreeUsageLimitError', message: 'Free usage limit reached.' } }),
    });
    global.fetch = fetch429Detail as never;
    await expect(client.complete({ messages: [], tools: [] })).rejects.toThrow(
      /FreeUsageLimitError: Free usage limit reached/,
    );

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json');
      },
    }) as never;
    await expect(client.complete({ messages: [], tools: [] })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
  });
});
