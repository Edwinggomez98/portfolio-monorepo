import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { ErpSessionEntity } from '../entities/erp-session.entity';
import { SessionRepository } from '../../../../../application/ports/output/session-repository.port';
import { Session } from '../../../../../domain/models/session.model';

/**
 * Adaptador de SessionRepository sobre Postgres/TypeORM.
 * Todas las operaciones usan el EntityManager inyectado (o el propio repo)
 * para que la creación/revocación de sesión participe de la transacción
 * de negocio cuando se pase un contexto transaccional.
 */
@Injectable()
export class TypeOrmSessionRepository implements SessionRepository {
  constructor(
    @InjectRepository(ErpSessionEntity)
    private readonly repo: Repository<ErpSessionEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async createSession(input: {
    userId: number;
    refreshHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }> {
    const id = randomUUID();
    const manager = this.dataSource.manager;
    await manager.getRepository(ErpSessionEntity).save(
      manager.getRepository(ErpSessionEntity).create({
        id,
        userId: input.userId,
        refreshHash: input.refreshHash,
        previousHash: null,
        rotatedAt: null,
        expiresAt: input.expiresAt,
        revokedAt: null,
      }),
    );
    return { id };
  }

  async findSession(sid: string): Promise<Session | null> {
    const row = await this.repo.findOneBy({ id: sid });
    if (!row) return null;
    return this.toDomain(row);
  }

  async rotateSession(sid: string, newRefreshHash: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(ErpSessionEntity).findOneBy({
        id: sid,
      });
      if (!row) return;
      row.previousHash = row.refreshHash;
      row.refreshHash = newRefreshHash;
      row.rotatedAt = new Date();
      await manager.getRepository(ErpSessionEntity).save(row);
    });
  }

  async revokeSession(sid: string): Promise<void> {
    await this.repo.update({ id: sid }, { revokedAt: new Date() });
  }

  async revokeAllSessions(userId: number): Promise<void> {
    await this.repo.update({ userId }, { revokedAt: new Date() });
  }

  private toDomain(row: ErpSessionEntity): Session {
    return new Session(
      row.id,
      row.userId,
      row.refreshHash,
      row.previousHash,
      row.rotatedAt,
      row.expiresAt,
      row.revokedAt,
      row.createdAt,
    );
  }
}
