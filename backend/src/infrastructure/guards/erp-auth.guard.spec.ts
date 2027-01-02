import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErpAuthGuard, AuthenticatedRequest } from './erp-auth.guard';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ROLES_KEY } from './roles.decorator';
import { Role } from '../../domain/models/user.model';

interface TestRequest {
  headers: Record<string, string>;
  erpUser?: { id: number; email: string; role: Role };
  accessCookieName?: string;
}

function makeReflector(options: { isPublic?: boolean; roles?: Role[] } = {}): Reflector {
  const metadata: Record<string, unknown> = {
    [IS_PUBLIC_KEY]: options.isPublic ?? false,
    [ROLES_KEY]: options.roles,
  };
  return {
    getAllAndOverride: jest.fn((key: string) => metadata[key]),
  } as unknown as Reflector;
}

function makeContext(request: TestRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => () => undefined,
    getClass: () => class TestController {},
  } as unknown as ExecutionContext;
}

const payload = {
  sub: 7,
  email: 'admin@erp.demo',
  role: 'admin' as Role,
  sid: 'sid-1',
  aud: 'erp-frontend',
};

describe('ErpAuthGuard', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NODE_ENV = 'development';
    delete process.env.ERP_AUTH_BEARER_ENABLED;
    delete process.env.ERP_AUTH_AUDIENCE;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function setup(options: { isPublic?: boolean; roles?: Role[] } = {}) {
    const tokens = { sign: jest.fn(), verify: jest.fn() };
    const guard = new ErpAuthGuard(makeReflector(options), tokens as never);
    return { guard, tokens };
  }

  it('ruta pública pasa sin token y no verifica nada', async () => {
    const { guard, tokens } = setup({ isPublic: true });
    await expect(guard.canActivate(makeContext({ headers: {} }))).resolves.toBe(true);
    expect(tokens.verify).not.toHaveBeenCalled();
  });

  it('sin cookie ni Bearer → 401', async () => {
    const { guard } = setup();
    await expect(guard.canActivate(makeContext({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('cookie erp_access válida autentica y adjunta el usuario a la request', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);
    const request: TestRequest = { headers: { cookie: 'otra=1; erp_access=token-valido' } };

    await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);

    expect(tokens.verify).toHaveBeenCalledWith('token-valido');
    expect(request.erpUser).toEqual({ id: 7, email: 'admin@erp.demo', role: 'admin' });
    expect(request.accessCookieName).toBe('erp_access');
  });

  it('token inválido o expirado → 401', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockRejectedValue(new Error('jwt expired'));

    await expect(
      guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token-roto' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('aud distinta de la esperada → 401', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue({ ...payload, aud: 'otro-frontend' });

    await expect(
      guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('usa ERP_AUTH_AUDIENCE como audiencia esperada', async () => {
    process.env.ERP_AUTH_AUDIENCE = 'erp-admin';
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue({ ...payload, aud: 'erp-admin' });

    await expect(
      guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
    ).resolves.toBe(true);
  });

  it('un token sin aud se rechaza (401): la audiencia es obligatoria', async () => {
    const { guard, tokens } = setup();
    const { aud: _aud, ...withoutAud } = payload;
    void _aud;
    tokens.verify.mockResolvedValue(withoutAud);

    await expect(
      guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('en producción lee __Host-erp_access e ignora la cookie de desarrollo', async () => {
    process.env.NODE_ENV = 'production';
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);

    await expect(
      guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token-dev' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const request: TestRequest = { headers: { cookie: '__Host-erp_access=token-prod' } };
    await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);
    expect(tokens.verify).toHaveBeenCalledWith('token-prod');
    expect(request.accessCookieName).toBe('__Host-erp_access');
  });

  it('Bearer se ignora si ERP_AUTH_BEARER_ENABLED no es "true" → 401', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);

    await expect(
      guard.canActivate(makeContext({ headers: { authorization: 'Bearer token-valido' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tokens.verify).not.toHaveBeenCalled();
  });

  it('Bearer se acepta con ERP_AUTH_BEARER_ENABLED=true', async () => {
    process.env.ERP_AUTH_BEARER_ENABLED = 'true';
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);
    const request: TestRequest = { headers: { authorization: 'Bearer token-bearer' } };

    await expect(guard.canActivate(makeContext(request))).resolves.toBe(true);

    expect(tokens.verify).toHaveBeenCalledWith('token-bearer');
    expect(request.erpUser?.id).toBe(7);
  });

  it('prefiere la cookie al Bearer cuando ambos están presentes', async () => {
    process.env.ERP_AUTH_BEARER_ENABLED = 'true';
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);

    await guard.canActivate(
      makeContext({ headers: { cookie: 'erp_access=token-cookie', authorization: 'Bearer token-bearer' } }),
    );

    expect(tokens.verify).toHaveBeenCalledWith('token-cookie');
  });

  describe('revocación de sesión', () => {
    function setupWithSession(session: unknown) {
      const tokens = { sign: jest.fn(), verify: jest.fn() };
      tokens.verify.mockResolvedValue(payload);
      const sessions = { findSession: jest.fn().mockResolvedValue(session) };
      const guard = new ErpAuthGuard(makeReflector(), tokens as never, sessions as never);
      return { guard, sessions };
    }

    it('una sesión revocada invalida el access token aunque no haya caducado', async () => {
      const { guard } = setupWithSession({ isRevoked: true, isExpired: false });

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('una sesión inexistente invalida el token', async () => {
      const { guard } = setupWithSession(null);

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('una sesión válida deja pasar y la busca por el sid del token', async () => {
      const { guard, sessions } = setupWithSession({ isRevoked: false, isExpired: false });

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).resolves.toBe(true);
      expect(sessions.findSession).toHaveBeenCalledWith('sid-1');
    });
  });

  describe('roles', () => {
    it('seller en una ruta de admin → 403', async () => {
      const { guard, tokens } = setup({ roles: ['admin'] });
      tokens.verify.mockResolvedValue({ ...payload, role: 'seller' });

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('admin en una ruta de admin pasa', async () => {
      const { guard, tokens } = setup({ roles: ['admin'] });
      tokens.verify.mockResolvedValue(payload);

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).resolves.toBe(true);
    });

    it('una ruta sin roles declarados acepta cualquier rol autenticado', async () => {
      const { guard, tokens } = setup();
      tokens.verify.mockResolvedValue({ ...payload, role: 'seller' });

      await expect(
        guard.canActivate(makeContext({ headers: { cookie: 'erp_access=token' } })),
      ).resolves.toBe(true);
    });
  });

  it('el guard no muta la request de un AuthenticatedRequest', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(payload);
    const request = { headers: { cookie: 'erp_access=token' } } as AuthenticatedRequest;

    await guard.canActivate(makeContext(request as unknown as TestRequest));

    expect(request.erpUser).toEqual({ id: 7, email: 'admin@erp.demo', role: 'admin' });
  });
});
