import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { RefreshUseCase } from './refresh.use-case';
import { User } from '../../../domain/models/user.model';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const user = new User(1, 'admin@erp.demo', 'hash', 'admin', true);

function makeFakes() {
  const sessions = {
    createSession: jest.fn(),
    findSession: jest.fn(),
    rotateRefresh: jest.fn(),
    revokeSession: jest.fn(),
    revokeAllSessions: jest.fn(),
  };
  const users = {
    findById: jest.fn(),
    findByEmail: jest.fn(),
    findByLogin: jest.fn(),
    create: jest.fn(),
  };
  const tokens = { sign: jest.fn(), verify: jest.fn() };
  const audit = { record: jest.fn(), existsByEventId: jest.fn(), findAll: jest.fn() };
  const useCase = new RefreshUseCase(
    sessions as never,
    users as never,
    tokens as never,
    audit as never,
  );
  return { sessions, users, tokens, audit, useCase };
}

describe('RefreshUseCase (rotación)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rotación válida: emite un refresh nuevo y firma un access con el mismo sid', async () => {
    const { sessions, users, tokens, audit, useCase } = makeFakes();
    const incoming = 'sid-1.token-viejo';
    sessions.rotateRefresh.mockResolvedValue({ status: 'OK', userId: 1 });
    users.findById.mockResolvedValue(user);
    tokens.sign.mockResolvedValue('access-nuevo');

    const result = await useCase.execute(incoming);

    expect(sessions.rotateRefresh).toHaveBeenCalledTimes(1);
    const [sidArg, incomingHashArg, newHashArg] = sessions.rotateRefresh.mock.calls[0];
    expect(sidArg).toBe('sid-1');
    expect(incomingHashArg).toBe(sha256(incoming));

    // El token nuevo conserva el sid, es distinto del viejo y el hash guardado es su SHA-256.
    expect(result.sid).toBe('sid-1');
    expect(result.refreshToken).toMatch(/^sid-1\.[A-Za-z0-9_-]{43}$/);
    expect(result.refreshToken).not.toBe(incoming);
    expect(newHashArg).toBe(sha256(result.refreshToken));
    expect(newHashArg).not.toBe(result.refreshToken);

    expect(tokens.sign).toHaveBeenCalledWith({
      sub: 1,
      email: 'admin@erp.demo',
      role: 'admin',
      sid: 'sid-1',
    });
    expect(result.accessToken).toBe('access-nuevo');
    expect(result.user).toBe(user);
    expect(audit.record).toHaveBeenCalledWith({
      userId: 1,
      action: 'TOKEN_REFRESH',
      entity: 'session',
      entityId: 1,
    });
  });

  it('RACE (mismo token en la ventana de gracia) → 409 Conflict sin firmar ni auditar', async () => {
    const { sessions, users, tokens, audit, useCase } = makeFakes();
    sessions.rotateRefresh.mockResolvedValue({ status: 'RACE' });

    await expect(useCase.execute('sid-1.token')).rejects.toBeInstanceOf(ConflictException);

    expect(users.findById).not.toHaveBeenCalled();
    expect(tokens.sign).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('INVALID (token reutilizado, sesión revocada o caducada) → 401 sin firmar ni auditar', async () => {
    const { sessions, users, tokens, audit, useCase } = makeFakes();
    sessions.rotateRefresh.mockResolvedValue({ status: 'INVALID' });

    await expect(useCase.execute('sid-1.token')).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.findById).not.toHaveBeenCalled();
    expect(tokens.sign).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('token mal formado (sin sid) → 401 sin tocar la sesión', async () => {
    const { sessions, useCase } = makeFakes();

    await expect(useCase.execute('.solo-aleatorio')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sessions.rotateRefresh).not.toHaveBeenCalled();
  });

  it('si la sesión rota pero el usuario ya no existe → revoca la sesión, 401 sin firmar ni auditar', async () => {
    const { sessions, users, tokens, audit, useCase } = makeFakes();
    sessions.rotateRefresh.mockResolvedValue({ status: 'OK', userId: 99 });
    users.findById.mockResolvedValue(null);

    await expect(useCase.execute('sid-1.token')).rejects.toBeInstanceOf(UnauthorizedException);

    expect(sessions.revokeSession).toHaveBeenCalledWith('sid-1');
    expect(tokens.sign).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('un usuario desactivado no puede renovar: se revoca la sesión y 401', async () => {
    const { sessions, users, tokens, audit, useCase } = makeFakes();
    sessions.rotateRefresh.mockResolvedValue({ status: 'OK', userId: 1 });
    users.findById.mockResolvedValue(new User(1, 'admin@erp.demo', 'hash', 'admin', false));

    await expect(useCase.execute('sid-1.token')).rejects.toBeInstanceOf(UnauthorizedException);

    expect(sessions.revokeSession).toHaveBeenCalledWith('sid-1');
    expect(tokens.sign).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
