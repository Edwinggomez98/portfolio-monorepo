import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Factura (ERP.md §5.3).
 * - order_id es UNIQUE: una factura por pedido.
 * - number es consecutivo y no reutilizable (secuencia). El service lo asigna
 *   con una consulta a la secuencia `erp_invoice_number_seq` dentro de la
 *   transacción de la orden, por lo que nunca hay huecos por fallos.
 * - Los totales se congelan al emitir.
 */
@Entity('erp_invoices')
export class ErpInvoiceEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'int', name: 'order_id', unique: true })
  orderId: number;

  @Index({ unique: true })
  @Column({ type: 'int', name: 'number', unique: true })
  number: number;

  @Column({ type: 'int', name: 'subtotal_cents' })
  subtotalCents: number;

  @Column({ type: 'int', name: 'tax_cents' })
  taxCents: number;

  @Column({ type: 'int', name: 'total_cents' })
  totalCents: number;

  @Column({ type: 'int', name: 'tax_rate_bps' })
  taxRateBps: number;

  @Column({ type: 'date', name: 'issued_at' })
  issuedAt: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
