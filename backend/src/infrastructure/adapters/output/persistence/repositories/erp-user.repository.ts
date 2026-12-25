import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErpUserEntity } from '../entities/erp-user.entity';
import { CreateUserInput, UserRepository } from '../../../../../application/ports/output/user-repository.port';
import { Role, User } from '../../../../../domain/models/user.model';

@Injectable()
export class TypeOrmUserRepository implements UserRepository {
  constructor(
    @InjectRepository(ErpUserEntity)
    private readonly repo: Repository<ErpUserEntity>,
  ) {}

  async findById(id: number): Promise<User | null> {
    const row = await this.repo.findOneBy({ id });
    return row ? this.toDomain(row) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.repo.findOneBy({ email: email.toLowerCase() });
    return row ? this.toDomain(row) : null;
  }

  /**
   * Login con email o usuario (ERP.md §2). El usuario es la parte local del
   * email (admin@erp.demo → `admin`). La tabla de usuarios de la demo es
   * pequeña; el fallback por usuario filtra en memoria para ser portable.
   */
  async findByLogin(identifier: string): Promise<User | null> {
    const normalized = identifier.trim().toLowerCase();
    const byEmail = await this.findByEmail(normalized);
    if (byEmail || normalized.includes('@')) return byEmail;

    const rows = await this.repo.find();
    const row = rows.find(
      (u) => u.email.toLowerCase().split('@')[0] === normalized,
    );
    return row ? this.toDomain(row) : null;
  }

  async create(input: CreateUserInput): Promise<User> {
    const row = this.repo.create({
      email: input.email.toLowerCase(),
      passwordHash: input.passwordHash,
      role: input.role,
      active: input.active ?? true,
    });
    const saved = await this.repo.save(row);
    return this.toDomain(saved);
  }

  private toDomain(row: ErpUserEntity): User {
    return new User(row.id, row.email, row.passwordHash, row.role as Role, row.active);
  }
}
