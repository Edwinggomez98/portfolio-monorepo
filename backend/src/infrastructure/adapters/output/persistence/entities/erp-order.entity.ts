import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Pedido de venta.
 * Estado controlado por máquina de estados explícita (ERP.md §5.2).
 */
@Entity('erp_orders')
export class ErpOrderEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 200, name: 'customer_name' })
  customerName: string;

  /** PENDING | PAID | SHIPPED | CANCELLED | REFUNDED */
  @Index()
  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: string;

  @Column({ type: 'int', name: 'total_cents', default: 0 })
  totalCents: number;

  @Index()
  @Column({ type: 'int', name: 'created_by' })
  createdBy: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
