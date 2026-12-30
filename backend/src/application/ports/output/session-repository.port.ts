import { Session } from '../../../domain/models/session.model';

export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');

export interface SessionRepository {
  /** Crea una sesión y devuelve su identificador (sid). */
  createSession(input: {
    userId: number;
    refreshHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;

  /** Busca una sesión por su sid. Devuelve null si no existe. */
  findSession(sid: string): Promise<Session | null>;

  /**
   * Rota el refresh hash de una sesión.
   * Guarda el hash anterior en `previousHash` y marca `rotatedAt`.
   */
  rotateSession(sid: string, newRefreshHash: string): Promise<void>;

  /** Revoca una sesión (marca revoked_at). No lanza si ya no existe. */
  revokeSession(sid: string): Promise<void>;

  /** Revoca todas las sesiones de un usuario (logout global / secreto filtrado). */
  revokeAllSessions(userId: number): Promise<void>;
}
