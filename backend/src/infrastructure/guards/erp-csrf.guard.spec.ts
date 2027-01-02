import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHmac } from 'crypto';
import { ErpCsrfGuard } from './erp-csrf.guard';
import { IS_PUBLIC_KEY } from './public.decorator';

const SECRET = 'csrf-secret-test';

interface TestRequest {
  method: string;
  path?: string;
  url?: string;
  headers: Record<string, string>;
}

const hmac = (sid: string) => createHmac('sha256', SECRET).update(sid).digest('hex');

function makeReflector(isPublic = false): Reflector {
  return {
    getAllAndOverride: jest.fn((key: string) => (key === IS_PUBLIC_KEY ? isPublic : undefined)),
  } as unknown as Reflector;
}

function makeContext(request: TestRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => () => undefined,
    getClass: () => class TestController {},
  } as unknown as ExecutionContext;
}

describe('ErpCsrfGuard', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NODE_ENV = 'development';
    process.env.CORS_ORIGIN = 'https://app.example.com';
    process.env.ERP_CSRF_SECRET = SECRET;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function setup(isPublic = false) {
    const tokens = { sign: jest.fn(), verify: jest.fn() };
    tokens.verify.mockImplementation((token: string) => {
      if (token === 'access-ok') return Promise.resolve({ sid: 'sid-1' });
      return Promise.reject(new Error('jwt expired'));
    });
    const guard = new ErpCsrfGuard(makeReflector(isPublic), tokens as never);
    return { guard, tokens };
  }

  describe('métodos y rutas no protegidas', () => {
    it.each(['GET', 'HEAD', 'OPTIONS'])('%s no requiere CSRF', async (method) => {
      const { guard } = setup();
      const request: TestRequest = { method, path: '/api/erp/products', headers: {} };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it.each(['/api/devices', '/api/saved-quotes', '/api/erp-otra-cosa', '/'])(
      'POST fuera de /api/erp no se toca (%s)',
      async (path) => {
        const { guard } = setup();
        const request: TestRequest = { method: 'POST', path, headers: {} };
        await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
      },
    );

    it('usa url si la request no expone path', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        url: '/api/erp/products?limit=10',
        headers: { origin: 'https://app.example.com' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('Origin', () => {
    const validSessionHeaders = () => ({
      origin: 'https://app.example.com',
      cookie: 'erp_access=access-ok',
      'x-csrf-token': hmac('sid-1'),
    });

    it('sin Origin → 403', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { cookie: 'erp_access=access-ok', 'x-csrf-token': hmac('sid-1') },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('Origin ajeno → 403', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { ...validSessionHeaders(), origin: 'https://evil.example' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('acepta cualquier origen de la lista exacta de CORS_ORIGIN', async () => {
      process.env.CORS_ORIGIN = ' https://app.example.com , https://preview.example.com/ ';
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { ...validSessionHeaders(), origin: 'https://preview.example.com' },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('los comodines de CORS_ORIGIN no valen para CSRF', async () => {
      process.env.CORS_ORIGIN = 'https://*.vercel.app';
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { ...validSessionHeaders(), origin: 'https://preview.vercel.app' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('sin CORS_ORIGIN usa http://localhost:4200 por defecto', async () => {
      delete process.env.CORS_ORIGIN;
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { ...validSessionHeaders(), origin: 'http://localhost:4200' },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });
  });

  describe('login (público)', () => {
    it('con Origin válido pasa sin sesión ni CSRF', async () => {
      const { guard, tokens } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/login',
        headers: { origin: 'https://app.example.com' },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
      expect(tokens.verify).not.toHaveBeenCalled();
    });

    it('con Origin ajeno → 403', async () => {
      const { guard } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/login',
        headers: { origin: 'https://evil.example' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('sesión autenticada (cookie httpOnly)', () => {
    it('cookie de access + X-CSRF-Token correcto → pasa', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'PATCH',
        path: '/api/erp/products/1',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('sin X-CSRF-Token → 403', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { origin: 'https://app.example.com', cookie: 'erp_access=access-ok' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('X-CSRF-Token de otra sesión → 403', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok',
          'x-csrf-token': hmac('sid-otra'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('X-CSRF-Token con longitud distinta (p. ej. "invalido") → 403, no 500', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok',
          'x-csrf-token': 'invalido',
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('sin sesión en una ruta autenticada → 401', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { origin: 'https://app.example.com', 'x-csrf-token': hmac('sid-1') },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('cookie de access expirada en una ruta normal → 401', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-caducado',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('en producción lee la cookie __Host-erp_access', async () => {
      process.env.NODE_ENV = 'production';
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: '__Host-erp_access=access-ok',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });
  });

  describe('Bearer', () => {
    it('con ERP_AUTH_BEARER_ENABLED=true las peticiones con Bearer quedan exentas de CSRF', async () => {
      process.env.ERP_AUTH_BEARER_ENABLED = 'true';
      const { guard, tokens } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          authorization: 'Bearer cualquier-token',
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
      expect(tokens.verify).not.toHaveBeenCalled();
      delete process.env.ERP_AUTH_BEARER_ENABLED;
    });

    it('con BRearer retirado, un Authorization: Bearer no evita el CSRF', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          authorization: 'Bearer cualquier-token',
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('sin ERP_CSRF_SECRET falla cerrado (403), no usa un secreto por defecto', async () => {
      delete process.env.ERP_CSRF_SECRET;
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('acepta el HMAC de la clave anterior durante la rotación', async () => {
      process.env.ERP_CSRF_SECRET = 'csrf-secret-nueva';
      process.env.ERP_CSRF_SECRET_PREVIOUS = SECRET;
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('Bearer sigue exigiendo Origin válido', async () => {
      const { guard } = setup();
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/products',
        headers: { origin: 'https://evil.example', authorization: 'Bearer token' },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('refresh y logout (públicos con cookie)', () => {
    it('refresh sin cookies → pasa (no hay sesión que proteger)', async () => {
      const { guard } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/refresh',
        headers: { origin: 'https://app.example.com' },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('refresh con access caducado toma el sid del refresh token y exige HMAC', async () => {
      const { guard } = setup(true);
      const base = {
        method: 'POST',
        path: '/api/erp/auth/refresh',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-caducado; erp_refresh=sid-2.aleatorio',
        },
      };

      await expect(guard.canActivate(makeContext(base))).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      const withCsrf: TestRequest = {
        ...base,
        headers: { ...base.headers, 'x-csrf-token': hmac('sid-2') },
      };
      await expect(guard.canActivate(makeContext(withCsrf))).resolves.toBe(true);
    });

    it('refresh con access válido exige el CSRF de su sid', async () => {
      const { guard } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/refresh',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_access=access-ok; erp_refresh=sid-1.aleatorio',
          'x-csrf-token': hmac('sid-1'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('refresh en producción lee __Secure-erp_refresh', async () => {
      process.env.NODE_ENV = 'production';
      const { guard } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/refresh',
        headers: {
          origin: 'https://app.example.com',
          cookie: '__Secure-erp_refresh=sid-3.aleatorio',
          'x-csrf-token': hmac('sid-3'),
        },
      };
      await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    });

    it('logout con refresh cookie exige CSRF', async () => {
      const { guard } = setup(true);
      const request: TestRequest = {
        method: 'POST',
        path: '/api/erp/auth/logout',
        headers: {
          origin: 'https://app.example.com',
          cookie: 'erp_refresh=sid-4.aleatorio',
        },
      };
      await expect(guard.canActivate(makeContext(request))).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      const withCsrf: TestRequest = {
        ...request,
        headers: { ...request.headers, 'x-csrf-token': hmac('sid-4') },
      };
      await expect(guard.canActivate(makeContext(withCsrf))).resolves.toBe(true);
    });
  });
});
