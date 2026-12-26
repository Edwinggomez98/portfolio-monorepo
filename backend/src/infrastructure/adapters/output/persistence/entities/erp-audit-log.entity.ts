import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Auditoría: quién hizo qué (ERP.md §4). Barato de implementar y muy visible.
 */
@Entity('erp_audit_log')
export class ErpAuditLogEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int', name: 'user_id' })
  userId: number;

  @Column({ type: 'varchar', length: 60 })
  action: string;

  @Column({ type: 'varchar', length: 60 })
  entity: string;

  @Column({ type: 'int', name: 'entity_id', nullable: true })
  entityId: number | null;

  @Column({ type: 'jsonb', name: 'payload_json', default: {} })
  payloadJson: Record<string, unknown>;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  /** Idempotencia de la cola: un reintento del mismo evento no duplica la fila. */
  @Column({ type: 'varchar', length: 100, name: 'event_id', nullable: true, unique: true })
  eventId: string | null;
}
