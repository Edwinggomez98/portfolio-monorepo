import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { LoginUseCase } from './login.use-case';
import { User } from '../../../domain/models/user.model';

const activeUser = new User(1, 'admin@erp.demo', 'hash-guardado', 'admin', true);

function makeFakes() {
  const users = {
    findById: jest.fn(),
    findByEmail: jest.fn(),
    findByLogin: jest.fn(),
    create: jest.fn(),
  };
  const hasher = { hash: jest.fn(), compare: jest.fn() };
  const tokens = { sign: jest.fn(), verify: jest.fn() };
  const sessions = {
    createSession: jest.fn(),
    findSession: jest.fn(),
    rotateRefresh: jest.fn(),
    revokeSession: jest.fn(),
    revokeAllSessions: jest.fn(),
  };
  const audit = { record: jest.fn(), existsByEventId: jest.fn(), findAll: jest.fn() };
  const useCase = new LoginUseCase(
    users as never,
    hasher as never,
    tokens as never,
    sessions as never,
    audit as never,
  );
  return { users, hasher, tokens, sessions, audit, useCase };
}

describe('LoginUseCase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('crea la sesión con el mismo sid que firma en el access token y devuelve el refresh', async () => {
    const { users, hasher, tokens, sessions, audit, useCase } = makeFakes();
    users.findByLogin.mockResolvedValue(activeUser);
    hasher.compare.mockResolvedValue(true);
    sessions.createSession.mockResolvedValue({ id: 'x' });
    tokens.sign.mockResolvedValue('access-jwt');
    const before = Date.now();

    const result = await useCase.execute('admin', 'correcta', true);

    // Identidad del token y de la sesión: el sid es un UUID y coincide en los tres sitios.
    expect(result.sid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(tokens.sign).toHaveBeenCalledWith({
      sub: 1,
      email: 'admin@erp.demo',
      role: 'admin',
      sid: result.sid,
    });
    expect(result.accessToken).toBe('access-jwt');

    // Refresh token = <sid>.<32 bytes base64url>; solo se guarda el hash SHA-256.
    expect(result.refreshToken).toMatch(new RegExp(`^${result.sid}\\.[A-Za-z0-9_-]{43}$`));
    expect(sessions.createSession).toHaveBeenCalledTimes(1);
    const sessionInput = sessions.createSession.mock.calls[0][0];
    expect(sessionInput.id).toBe(result.sid);
    expect(sessionInput.userId).toBe(1);
    expect(sessionInput.refreshHash).toBe(createHash('sha256').update(result.refreshToken).digest('hex'));
    expect(sessionInput.refreshHash).not.toContain(result.refreshToken.split('.')[1]);
    const sessionTtlDays = (sessionInput.expiresAt.getTime() - before) / (24 * 60 * 60 * 1000);
    expect(sessionTtlDays).toBeGreaterThan(6.99);
    expect(sessionTtlDays).toBeLessThan(7.01);

    expect(audit.record).toHaveBeenCalledWith({
      userId: 1,
      action: 'LOGIN',
      entity: 'user',
      entityId: 1,
    });
    expect(result).toMatchObject({
      userId: 1,
      email: 'admin@erp.demo',
      role: 'admin',
      demoMode: true,
    });
    });

    it('dos logins generan sesiones y refresh tokens distintos', async () => {
      const { users, hasher, tokens, sessions, audit, useCase } = makeFakes();
      users.findByLogin.mockResolvedValue(activeUser);
      hasher.compare.mockResolvedValue(true);
      sessions.createSession.mockResolvedValue({ id: 'x' });
      tokens.sign.mockResolvedValue('jwt');

      const first = await useCase.execute('admin', 'correcta', false);
      const second = await useCase.execute('admin', 'correcta', false);

      expect(first.sid).not.toBe(second.sid);
      expect(first.refreshToken).not.toBe(second.refreshToken);
      expect(audit.record).toHaveBeenCalledTimes(2);
    });

    it('usuario inexistente → 401 sin crear sesión ni auditar', async () => {
      const { users, hasher, tokens, sessions, audit, useCase } = makeFakes();
      users.findByLogin.mockResolvedValue(null);

      await expect(useCase.execute('nadie', 'x', true)).rejects.toBeInstanceOf(UnauthorizedException);

      expect(hasher.compare).not.toHaveBeenCalled();
      expect(tokens.sign).not.toHaveBeenCalled();
      expect(sessions.createSession).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('usuario inactivo → 401 sin comprobar contraseña', async () => {
      const { users, hasher, sessions, useCase } = makeFakes();
      users.findByLogin.mockResolvedValue(new User(2, 'seller@erp.demo', 'h', 'seller', false));

      await expect(useCase.execute('seller', 'x', true)).rejects.toBeInstanceOf(UnauthorizedException);

      expect(hasher.compare).not.toHaveBeenCalled();
      expect(sessions.createSession).not.toHaveBeenCalled();
    });

    it('contraseña incorrecta → 401 sin crear sesión ni auditar', async () => {
      const { users, hasher, tokens, sessions, audit, useCase } = makeFakes();
      users.findByLogin.mockResolvedValue(activeUser);
      hasher.compare.mockResolvedValue(false);

      await expect(useCase.execute('admin', 'mala', true)).rejects.toBeInstanceOf(UnauthorizedException);

      expect(hasher.compare).toHaveBeenCalledWith('mala', 'hash-guardado');
      expect(tokens.sign).not.toHaveBeenCalled();
      expect(sessions.createSession).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });
  });
