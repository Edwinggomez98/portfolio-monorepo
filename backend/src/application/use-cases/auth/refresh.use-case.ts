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
import { Role, User } from '../../../domain/models/user.model';

/** Ventana de gracia (10 s) para reintento de rotación simultánea (RACE). */
const RACE_WINDOW_MS = 10_000;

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
 * Reglas:
 *  - Sesión no existente / revocada / caducada → INVALID (401)
 *  - hash coincidente → rotar: previousHash = refreshHash anterior,
 *    refreshHash = SHA-256(nuevo token) → OK (200 + cookies nuevas)
 *  - hash coincide con previousHash y < 10 s → RACE (409, el cliente reintenta)
 *  - Otro caso → revocar sesión, INVALID (401). La revocación se hace commit
 *    ANTES de responder 401.
 */
@Injectable()
export class RefreshUseCase {
  constructor(
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) {}

  async execute(refreshToken: string): Promise<RefreshResult> {
    const [sid] = refreshToken.split('.');
    if (!sid) {
      throw new UnauthorizedException('Refresh token mal formado');
    }

    const incomingHash = createHash('sha256').update(refreshToken).digest('hex');

    const session = await this.sessions.findSession(sid);
    if (!session || session.isRevoked || session.isExpired) {
      throw new UnauthorizedException('Sesión inválida');
    }

    if (incomingHash === session.refreshHash) {
      // Rotación válida: emitir nuevo par de tokens.
      const newRandomPart = randomBytes(32).toString('base64url');
      const newRefreshToken = `${sid}.${newRandomPart}`;
      const newRefreshHash = createHash('sha256').update(newRefreshToken).digest('hex');

      await this.sessions.rotateSession(sid, newRefreshHash);

      const user = await this.users.findById(session.userId);
      if (!user) {
        throw new UnauthorizedException('Usuario no encontrado');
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

      return {
        accessToken,
        sid,
        refreshToken: newRefreshToken,
        user,
      };
    }

    // RACE: hash coincide con previousHash dentro de la ventana de gracia.
    if (
      session.previousHash &&
      incomingHash === session.previousHash &&
      session.rotatedAt &&
      Date.now() - session.rotatedAt.getTime() < RACE_WINDOW_MS
    ) {
      throw new ConflictException('RACE: reintenta la petición');
    }

    // Reutilización de token antiguo o hash no reconocido: revocar y 401.
    await this.sessions.revokeSession(sid);
    throw new UnauthorizedException('Refresh token reutilizado o inválido');
  }
}
