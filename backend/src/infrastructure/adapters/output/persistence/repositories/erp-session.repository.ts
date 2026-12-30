import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ErpSessionEntity } from '../entities/erp-session.entity';
import {
  RefreshRotationResult,
  SessionRepository,
} from '../../../../../application/ports/output/session-repository.port';
import { REFRESH_RACE_WINDOW_MS, Session } from '../../../../../domain/models/session.model';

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
  ) { }

  async createSession(input: {
    id: string;
    userId: number;
    refreshHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }> {
    const manager = this.dataSource.manager;
    const repository = manager.getRepository(ErpSessionEntity);
    await repository.save(
      repository.create({
        id: input.id,
        userId: input.userId,
        refreshHash: input.refreshHash,
        previousHash: null,
        rotatedAt: null,
        expiresAt: input.expiresAt,
        revokedAt: null,
      }),
    );
    return { id: input.id };
  }

  async findSession(sid: string): Promise<Session | null> {
    const row = await this.repo.findOneBy({ id: sid });
    if (!row) return null;
    return this.toDomain(row);
  }

  async rotateRefresh(
    sid: string,
    incomingHash: string,
    newRefreshHash: string,
  ): Promise<RefreshRotationResult> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ErpSessionEntity);
      const row = await repository.findOne({
        where: { id: sid },
        lock: { mode: 'pessimistic_write' },
      });
      const now = new Date();

      if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= now.getTime()) {
        return { status: 'INVALID' };
      }

      if (incomingHash === row.refreshHash) {
        row.previousHash = row.refreshHash;
        row.refreshHash = newRefreshHash;
        row.rotatedAt = now;
        await repository.save(row);
        return { status: 'OK', userId: row.userId };
      }

      if (
        row.previousHash !== null &&
        incomingHash === row.previousHash &&
        row.rotatedAt !== null &&
        now.getTime() - row.rotatedAt.getTime() < REFRESH_RACE_WINDOW_MS
      ) {
        return { status: 'RACE' };
      }

      // Reutilización de un token antiguo o hash no reconocido: revocar y
      // hacer commit ANTES de responder 401 (plan §5.2).
      row.revokedAt = now;
      await repository.save(row);
      return { status: 'INVALID' };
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
