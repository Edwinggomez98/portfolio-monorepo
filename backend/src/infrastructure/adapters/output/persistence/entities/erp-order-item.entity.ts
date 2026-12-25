import {
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Línea de pedido.
 * unit_price_cents se copia del producto al crear el ítem: si luego cambia
 * el precio del producto, la factura histórica no cambia (ERP.md §4).
 */
@Entity('erp_order_items')
export class ErpOrderItemEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int', name: 'order_id' })
  orderId: number;

  @Column({ type: 'int', name: 'product_id' })
  productId: number;

  @Column({ type: 'int' })
  qty: number;

  @Column({ type: 'int', name: 'unit_price_cents' })
  unitPriceCents: number;

  @Column({ type: 'int', name: 'line_total_cents' })
  lineTotalCents: number;
}
