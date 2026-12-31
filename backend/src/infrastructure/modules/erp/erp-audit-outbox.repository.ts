import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { ErpAuditOutboxEntity } from '../../adapters/output/persistence/entities/erp-audit-outbox.entity';
import { AuditEntry, AuditTxContext } from '../../../application/ports/output/audit-log.port';
import { AuditOutbox, OutboxRow } from '../../../application/ports/output/audit-outbox.port';

/**
 * Implementación del outbox de auditoría sobre Postgres.
 * `enqueue` inserta las filas DENTRO de la transacción de negocio (se le pasa el
 * EntityManager vía AuditTxContext); así la auditoría es atómica con la
 * operación y solo se pierde si también se pierde la operación.
 */
@Injectable()
export class ErpAuditOutboxRepository implements AuditOutbox {
  constructor(
    @InjectRepository(ErpAuditOutboxEntity)
    private readonly repo: Repository<ErpAuditOutboxEntity>,
  ) {}

  async enqueue(entries: AuditEntry[], tx?: AuditTxContext): Promise<void> {
    if (entries.length === 0) return;
    const manager = tx?.manager as EntityManager | undefined;
    const repo = manager ? manager.getRepository(ErpAuditOutboxEntity) : this.repo;
    const rows = entries.map((entry) =>
      repo.create({
        eventId: entry.eventId ?? this.newEventId(entry),
        userId: entry.userId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        payloadJson: entry.payload ?? {},
        sentAt: null,
      }),
    );
    await repo.save(rows);
  }

  async takePending(limit = 100): Promise<OutboxRow[]> {
    const rows = await this.repo.find({
      where: { sentAt: IsNull() },
      order: { id: 'ASC' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      userId: r.userId,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      payloadJson: r.payloadJson,
      createdAt: r.createdAt ?? null,
    }));
  }

  async markSent(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.repo
      .createQueryBuilder()
      .update(ErpAuditOutboxEntity)
      .set({ sentAt: () => 'now()' })
      .where('id IN (:...ids)', { ids })
      .execute();
  }

  newEventId(_entry: AuditEntry): string {
    // UUID (sin ':') para que BullMQ lo acepte como jobId.
    return randomUUID();
  }
}
