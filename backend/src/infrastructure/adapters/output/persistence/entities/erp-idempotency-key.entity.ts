import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Clave de idempotencia de una operación HTTP (p. ej. POST /erp/orders).
 * PK compuesta (scope, key) → un reintento del mismo cliente no duplica.
 */
@Entity('erp_idempotency_keys')
export class ErpIdempotencyKeyEntity {
  @PrimaryColumn({ type: 'varchar', length: 120 })
  key: string;

  @PrimaryColumn({ type: 'varchar', length: 120 })
  scope: string;

  @Column({ type: 'int', name: 'order_id' })
  orderId: number;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
