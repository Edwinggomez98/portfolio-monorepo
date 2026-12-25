import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErpAuditLogEntity } from '../entities/erp-audit-log.entity';
import { AuditEntry, AuditLogRecord, AuditLogRepository } from '../../../../../application/ports/output/audit-log.port';

@Injectable()
export class TypeOrmAuditLogRepository implements AuditLogRepository {
  constructor(
    @InjectRepository(ErpAuditLogEntity)
    private readonly repo: Repository<ErpAuditLogEntity>,
  ) { }

  async record(entry: AuditEntry): Promise<void> {
    const row = this.repo.create({
      userId: entry.userId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      payloadJson: entry.payload ?? {},
    });
    await this.repo.save(row);
  }

  async findAll(limit = 200): Promise<AuditLogRecord[]> {
    const rows = await this.repo.find({
      order: { createdAt: 'DESC' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      payloadJson: r.payloadJson,
      createdAt: r.createdAt,
    }));
  }
}
