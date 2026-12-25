import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Producto del ERP.
 * - price_cents es entero: nunca float para dinero (ERP.md §4).
 * - La baja es lógica: se usa archived_at/deleted_at en lugar de DELETE físico (ERP.md §5.4).
 */
@Entity('erp_products')
export class ErpProductEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 40, unique: true })
  sku: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** Precio unitario en centavos (entero). */
  @Column({ type: 'int', name: 'price_cents' })
  priceCents: number;

  /** Stock actual (derivado de los movimientos, se mantiene por transacción). */
  @Column({ type: 'int', default: 0 })
  stock: number;

  /** Stock mínimo para alertas de reposición. */
  @Column({ type: 'int', name: 'min_stock', default: 0 })
  minStock: number;

  /** Baja lógica: null = activo. */
  @Column({ type: 'timestamp', name: 'archived_at', nullable: true })
  archivedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
