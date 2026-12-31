export type Role = 'admin' | 'seller';

/**
 * Usuario de dominio (sin decoradores ni dependencias de ORM).
 */
export class User {
  constructor(
    public readonly id: number,
    public readonly email: string,
    public readonly passwordHash: string,
    public readonly role: Role,
    public readonly active: boolean,
  ) { }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get isAdmin(): boolean {
    return this.role === 'admin';
  }

  /* istanbul ignore next -- getter trivial sin lógica (no se testea) */
  get isSeller(): boolean {
    return this.role === 'seller';
  }
}
