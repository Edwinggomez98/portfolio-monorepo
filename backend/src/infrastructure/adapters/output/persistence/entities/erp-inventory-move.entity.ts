import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Libro mayor inmutable de inventario (ERP.md §4).
 * Nunca se hace UPDATE sobre un movimiento: solo INSERT.
 */
@Entity('erp_inventory_moves')
export class ErpInventoryMoveEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int', name: 'product_id' })
  productId: number;

  /** 'IN' | 'OUT' */
  @Column({ type: 'varchar', length: 3 })
  type: string;

  @Column({ type: 'int' })
  qty: number;

  @Column({ type: 'varchar', length: 120 })
  reason: string;

  @Column({ type: 'int', name: 'ref_order_id', nullable: true })
  refOrderId: number | null;

  @Index()
  @Column({ type: 'int', name: 'created_by' })
  createdBy: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
