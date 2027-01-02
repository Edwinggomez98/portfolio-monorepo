import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ErpAssistantController } from './erp-assistant.controller';
import { AssistantRateLimitError } from '../../../application/use-cases/assistant/assistant-rate-limiter';
import {
  AssistantForbiddenError,
  ProposalInvalidError,
} from '../../../application/use-cases/assistant/assistant-proposals';
import { LlmUnavailableError } from '../../../application/ports/output/llm-client.port';

const user = { id: 9, email: 'admin@erp.demo', role: 'admin' as const };
const config = { get: () => undefined };

function makeController(assistant: unknown, confirmAction: unknown = {}, audit?: unknown) {
  const auditMock = audit ?? { record: jest.fn().mockResolvedValue(undefined), kick: jest.fn() };
  return {
    controller: new ErpAssistantController(
      assistant as never,
      confirmAction as never,
      auditMock as never,
      config as never,
    ),
    audit: auditMock as { record: jest.Mock; kick: jest.Mock },
  };
}

describe('ErpAssistantController (F5-01/F5-02)', () => {
  it('chat devuelve reply + proposals del caso de uso con el userId autenticado', async () => {
    const assistant = {
      chat: jest.fn().mockResolvedValue({ reply: 'Hola', proposals: [] }),
    };
    const { controller } = makeController(assistant);

    const res = await controller.chat({ messages: [{ role: 'user', content: 'Hola' }] }, user);

    expect(res).toEqual({ reply: 'Hola', proposals: [] });
    expect(assistant.chat).toHaveBeenCalledWith({
      messages: [{ role: 'user', content: 'Hola' }],
      userId: 9,
    });
  });

  it('chat: proveedor caído o asistente deshabilitado → 503', async () => {
    const assistant = {
      chat: jest.fn().mockRejectedValue(new LlmUnavailableError('El asistente está deshabilitado')),
    };
    const { controller } = makeController(assistant);

    await expect(
      controller.chat({ messages: [{ role: 'user', content: 'Hola' }] }, user),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('chat: límite superado → 429 con retryAfterSeconds', async () => {
    const assistant = {
      chat: jest.fn().mockRejectedValue(new AssistantRateLimitError('Demasiados mensajes', 42)),
    };
    const { controller } = makeController(assistant);

    try {
      await controller.chat({ messages: [{ role: 'user', content: 'Hola' }] }, user);
      fail('debería lanzar 429');
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((e as HttpException).getResponse()).toMatchObject({
        statusCode: 429,
        error: 'TooManyRequests',
        retryAfterSeconds: 42,
      });
    }
  });

  it('confirm: crear_producto audita PRODUCT_CREATE con source assistant', async () => {
    const product = { id: 21, sku: 'NUEVO-1', priceCents: 1000, stock: 2 };
    const confirmAction = {
      confirm: jest.fn().mockResolvedValue({ action: 'crear_producto', product }),
    };
    const { controller, audit } = makeController({}, confirmAction);

    const res = await controller.confirm({ token: 'signed-token' }, user);

    expect(res).toEqual({ action: 'crear_producto', product });
    expect(confirmAction.confirm).toHaveBeenCalledWith({
      token: 'signed-token',
      userId: 9,
      role: 'admin',
      taxRateBps: 1600,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PRODUCT_CREATE',
        entity: 'product',
        entityId: 21,
        payload: expect.objectContaining({ source: 'assistant', sku: 'NUEVO-1' }),
      }),
    );
    expect(audit.kick).toHaveBeenCalled();
  });

  it('confirm: pagar_pedido devuelve el pedido sin auditar producto', async () => {
    const order = { id: 8, status: 'PAID' };
    const confirmAction = {
      confirm: jest.fn().mockResolvedValue({ action: 'pagar_pedido', order }),
    };
    const { controller, audit } = makeController({}, confirmAction);

    const res = await controller.confirm({ token: 'signed-token' }, user);

    expect(res).toEqual({ action: 'pagar_pedido', order });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('confirm: firma inválida/caducada → 400, otro usuario/rol → 403, sin secreto → 503', async () => {
    const invalid = makeController({}, {
      confirm: jest.fn().mockRejectedValue(new ProposalInvalidError('La propuesta ha caducado')),
    });
    await expect(invalid.controller.confirm({ token: 'x' }, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    const forbidden = makeController({}, {
      confirm: jest.fn().mockRejectedValue(new AssistantForbiddenError()),
    });
    await expect(forbidden.controller.confirm({ token: 'x' }, user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const unavailable = makeController({}, {
      confirm: jest.fn().mockRejectedValue(new LlmUnavailableError('Falta secreto')),
    });
    await expect(unavailable.controller.confirm({ token: 'x' }, user)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
