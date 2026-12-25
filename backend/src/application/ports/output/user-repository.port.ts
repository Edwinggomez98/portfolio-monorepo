import { Role, User } from '../../../domain/models/user.model';

export const USER_REPOSITORY = Symbol('USER_REPOSITORY');

export class CreateUserInput {
  email!: string;
  passwordHash!: string;
  role!: Role;
  active?: boolean;
}

export interface UserRepository {
  findById(id: number): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  /** Busca por email completo o por usuario (parte local del email, ej. `admin`). */
  findByLogin(identifier: string): Promise<User | null>;
  create(input: CreateUserInput): Promise<User>;
}
