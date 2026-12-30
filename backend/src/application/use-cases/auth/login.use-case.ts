import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PASSWORD_HASHER, PasswordHasher } from '../../ports/output/password-hasher.port';
import { TOKEN_SERVICE, TokenService } from '../../ports/output/token-service.port';
import { USER_REPOSITORY, UserRepository } from '../../ports/output/user-repository.port';
import { SESSION_REPOSITORY, SessionRepository } from '../../ports/output/session-repository.port';
import { AUDIT_LOG, AuditLogRepository } from '../../ports/output/audit-log.port';
import { Role } from '../../../domain/models/user.model';
import { addDays } from '../../../domain/utils/date.utils';

export interface LoginResult {
  accessToken: string;
  sid: string;
  userId: number;
  email: string;
  role: Role;
  demoMode: boolean;
  /** Refresh token en claro (sólo se envía una vez, en la cookie httpOnly). */
  refreshToken: string;
}

const SESSION_TTL_DAYS = 7;

/**
 * Caso de uso de login del ERP.
 * Autentica al usuario, crea una sesión (erp_sessions), firma el JWT con
 * `iss`, `aud` y `sid`, y devuelve el refresh token para que el controller
 * lo emita en una cookie httpOnly.
 */
@Injectable()
export class LoginUseCase {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) {}

  async execute(identifier: string, password: string, demoMode: boolean): Promise<LoginResult> {
    const user = await this.users.findByLogin(identifier);
    if (!user || !user.active) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const ok = await this.hasher.compare(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const sid = randomUUID();
    const randomPart = randomBytes(32).toString('base64url');
    const refreshToken = `${sid}.${randomPart}`;
    const refreshHash = this.sha256(refreshToken);
    const expiresAt = addDays(new Date(), SESSION_TTL_DAYS);

    // Crear la sesión en BD (fuera de transacción de negocio; el login no
    // modifica otros datos). Si falla, no se emiten cookies. El id de la fila
    // es el mismo `sid` que viaja en el JWT y en el refresh token.
    await this.sessions.createSession({ id: sid, userId: user.id, refreshHash, expiresAt });

    const accessToken = await this.tokens.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
      sid,
    });

    await this.audit.record({
      userId: user.id,
      action: 'LOGIN',
      entity: 'user',
      entityId: user.id,
    });

    return {
      accessToken,
      sid,
      userId: user.id,
      email: user.email,
      role: user.role,
      demoMode,
      // El refresh token es sid + 32 bytes aleatorios en base64url.
      // El servidor sólo guarda su hash SHA-256; nunca el token en claro.
      refreshToken,
    };
  }

  private sha256(input: string): string {
    return createHash('sha256').update(input).digest('hex');
  }
}
