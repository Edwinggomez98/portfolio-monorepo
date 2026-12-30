import { Session } from '../../../domain/models/session.model';

export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');

/** Resultado de una rotación de refresh token (ERP.md §5.2). */
export type RefreshRotationResult =
  | { status: 'OK'; userId: number }
  | { status: 'RACE' }
  | { status: 'INVALID' };

export interface SessionRepository {
  /**
   * Crea una sesión y devuelve su identificador (sid).
   * El `id` lo genera la aplicación (login) para que coincida con el `sid`
   * que viaja en el JWT y en el refresh token.
   */
  createSession(input: {
    id: string;
    userId: number;
    refreshHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;

  /** Busca una sesión por su sid. Devuelve null si no existe. */
  findSession(sid: string): Promise<Session | null>;

  /**
   * Rotación atómica del refresh token (ERP.md §5.2): en una sola transacción
   * con `SELECT ... FOR UPDATE` sobre la sesión decide OK / RACE / INVALID y
   * aplica la rotación o la revocación antes del commit.
   *  - hash == refresh_hash            -> rota; previous_hash = anterior -> OK
   *  - hash == previous_hash y < 10 s         -> RACE (no muta nada)
   *  - resto (reutilización, revocada, caducada...)  -> revoked_at = now() -> INVALID
   */
  rotateRefresh(
    sid: string,
    incomingHash: string,
    newRefreshHash: string,
  ): Promise<RefreshRotationResult>;

  /** Revoca una sesión (marca revoked_at). No lanza si ya no existe. */
  revokeSession(sid: string): Promise<void>;

  /** Revoca todas las sesiones de un usuario (logout global / secreto filtrado). */
  revokeAllSessions(userId: number): Promise<void>;
}
