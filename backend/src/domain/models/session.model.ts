/**
 * Ventana de gracia (10 s) para reintento de rotación simultánea (RACE).
 * ERP.md §5.2: `hash == previous_hash y < 10 s -> RACE`.
 */
export const REFRESH_RACE_WINDOW_MS = 10_000;

/**
 * Sesión de usuario del ERP (ERP.md §5.2).
 * Representa una sesión activa: access cookie de corta vida y refresh
 * rotativo de larga vida. No depende de NestJS ni TypeORM.
 */
export class Session {
  constructor(
    public readonly id: string,            // sid (uuid)
    public readonly userId: number,
    public readonly refreshHash: string,   // SHA-256 del refresh token
    public readonly previousHash: string | null,
    public readonly rotatedAt: Date | null,
    public readonly expiresAt: Date,       // 7 días, no se prolonga
    public readonly revokedAt: Date | null,
    public readonly createdAt: Date,
  ) { }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get isRevoked(): boolean {
    return this.revokedAt !== null;
  }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get isExpired(): boolean {
    return this.expiresAt.getTime() <= Date.now();
  }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get isValid(): boolean {
    return !this.isRevoked && !this.isExpired;
  }
}
