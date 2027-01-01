import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ErpAuditLogEntity } from '../entities/erp-audit-log.entity';
import {
  AuditEntry,
  AuditListOptions,
  AuditLogPage,
  AuditLogRepository,
  AuditTxContext,
} from '../../../../../application/ports/output/audit-log.port';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

@Injectable()
export class TypeOrmAuditLogRepository implements AuditLogRepository {
  constructor(
    @InjectRepository(ErpAuditLogEntity)
    private readonly repo: Repository<ErpAuditLogEntity>,
  ) { }

  async record(entry: AuditEntry, tx?: AuditTxContext): Promise<void> {
    // Con contexto de transacción, el INSERT ocurre DENTRO de la transacción
    // de negocio: si el negocio hace commit, la auditoría también; si falla, ambos.
    const manager = tx?.manager as EntityManager | undefined;
    const repo = manager ? manager.getRepository(ErpAuditLogEntity) : this.repo;
    const row = repo.create({
      userId: entry.userId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      payloadJson: entry.payload ?? {},
      eventId: entry.eventId ?? null,
    });
    try {
      await repo.save(row);
    } catch (err) {
      // Carrera de reintentos con el mismo event_id: unique violation → ya insertado.
      if (entry.eventId && (err as { code?: string }).code === '23505') return;
      throw err;
    }
  }

  async existsByEventId(eventId: string): Promise<boolean> {
    const count = await this.repo.count({ where: { eventId } });
    return count > 0;
  }

  async findPage(options: AuditListOptions = {}): Promise<AuditLogPage> {
    const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const offset = Math.max(options.offset ?? 0, 0);
    const [rows, total] = await this.repo.findAndCount({
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: offset,
      take: limit,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        payloadJson: r.payloadJson,
        createdAt: r.createdAt,
      })),
      total,
    };
  }
}
