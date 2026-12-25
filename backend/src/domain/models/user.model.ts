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

  get isAdmin(): boolean {
    return this.role === 'admin';
  }

  get isSeller(): boolean {
    return this.role === 'seller';
  }
}
