import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { SESSION_REPOSITORY, SessionRepository } from '../../ports/output/session-repository.port';
import { USER_REPOSITORY, UserRepository } from '../../ports/output/user-repository.port';
import { TOKEN_SERVICE, TokenService } from '../../ports/output/token-service.port';
import { AUDIT_LOG, AuditLogRepository } from '../../ports/output/audit-log.port';
import { User } from '../../../domain/models/user.model';

export interface RefreshResult {
  accessToken: string;
  sid: string;
  /** Nuevo refresh token (solo se envía una vez, en cookie httpOnly). */
  refreshToken: string;
  user: User;
}

/**
 * Rotación de refresh token (ERP.md §5.2).
 *
 * El refresh token tiene formato `<sid>.<32 bytes base64url>`. El servidor
 * guarda SHA-256 del token completo (nunca el token en claro).
 *
 * La decisión (OK / RACE / INVALID) y la mutación ocurren en UNA transacción
 * con `SELECT ... FOR UPDATE` en `SessionRepository.rotateRefresh`:
 *  - sesión inexistente / revocada / caducada     -> INVALID (401)
 *  - hash == refresh_hash            -> rotar -> OK (200 + cookies)
 *  - hash == previous_hash y < 10 s         -> RACE (409, el cliente repite)
 *  - otro caso (reutilización)              -> revoke (commit) -> INVALID (401)
 */
@Injectable()
export class RefreshUseCase {
  constructor(
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) { }

  async execute(refreshToken: string): Promise<RefreshResult> {
    const [sid] = refreshToken.split('.');
    if (!sid) {
      throw new UnauthorizedException('Refresh token mal formado');
    }

    const incomingHash = this.sha256(refreshToken);
    const newRefreshToken = `${sid}.${randomBytes(32).toString('base64url')}`;
    const newRefreshHash = this.sha256(newRefreshToken);

    const rotation = await this.sessions.rotateRefresh(sid, incomingHash, newRefreshHash);
    if (rotation.status === 'RACE') {
      throw new ConflictException('RACE: reintenta la petición');
    }
    if (rotation.status === 'INVALID') {
      throw new UnauthorizedException('Refresh token reutilizado o inválido');
    }

    const user = await this.users.findById(rotation.userId);
    if (!user || !user.active) {
      // Un usuario desactivado no debe poder renovar su sesión.
      await this.sessions.revokeSession(sid);
      throw new UnauthorizedException('Usuario no disponible');
    }

    const accessToken = await this.tokens.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
      sid,
    });

    await this.audit.record({
      userId: user.id,
      action: 'TOKEN_REFRESH',
      entity: 'session',
      entityId: user.id,
    });

    return { accessToken, sid, refreshToken: newRefreshToken, user };
  }

  private sha256(input: string): string {
    return createHash('sha256').update(input).digest('hex');
  }
}
