import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Outbox de auditoría (patrón transactional outbox).
 * La fila se inserta en la MISMA transacción que la operación de negocio,
 * de modo que si la operación hace commit, el evento de auditoría existe
 * aunque el proceso muera justo después. Un relay lo empuja a BullMQ y marca
 * `sent_at`; si el API se reinicia, el relay retoma los pendientes.
 */
@Entity('erp_audit_outbox')
export class ErpAuditOutboxEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100, name: 'event_id' })
  eventId: string;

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

  /** null = pendiente de enviar a la cola. */
  @Column({ type: 'timestamp', name: 'sent_at', nullable: true })
  sentAt: Date | null;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
