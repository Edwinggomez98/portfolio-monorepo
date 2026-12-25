import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { ErpOrderEntity } from '../entities/erp-order.entity';
import { ErpOrderItemEntity } from '../entities/erp-order-item.entity';
import { ErpProductEntity } from '../entities/erp-product.entity';
import { ErpInventoryMoveEntity } from '../entities/erp-inventory-move.entity';
import { ErpInvoiceEntity } from '../entities/erp-invoice.entity';
import {
  CreateOrderInput,
  OrderRepository,
} from '../../../../../application/ports/output/order-repository.port';
import {
  CreateOrderLineInput,
  Order,
  OrderItem,
  ORDER_STATUS,
  OrderStatus,
  canTransition,
} from '../../../../../domain/models/order.model';
import { Invoice } from '../../../../../domain/models/invoice.model';
import {
  DomainConflictError,
  DomainNotFoundError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from '../../../../../domain/exceptions/domain.exceptions';

@Injectable()
export class TypeOrmOrderRepository implements OrderRepository {
  constructor(
    @InjectRepository(ErpOrderEntity)
    private readonly ordersRepo: Repository<ErpOrderEntity>,
    @InjectRepository(ErpOrderItemEntity)
    private readonly itemsRepo: Repository<ErpOrderItemEntity>,
    @InjectRepository(ErpInvoiceEntity)
    private readonly invoicesRepo: Repository<ErpInvoiceEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(): Promise<Order[]> {
    const rows = await this.ordersRepo.find({
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const ids = rows.map((r) => r.id);
    const items = ids.length
      ? await this.itemsRepo
        .createQueryBuilder('item')
        .leftJoin(ErpProductEntity, 'product', 'product.id = item.product_id')
        .select([
          'item.id AS id',
          'item.order_id AS order_id',
          'item.product_id AS product_id',
          'item.qty AS qty',
          'item.unit_price_cents AS unit_price_cents',
          'item.line_total_cents AS line_total_cents',
          'product.name AS product_name',
          'product.sku AS product_sku',
        ])
        .where('item.order_id IN (:...ids)', { ids })
        .getRawMany()
      : [];

    const grouped = new Map<number, OrderItem[]>();
    for (const it of items) {
      const list = grouped.get(it.order_id) ?? [];
      list.push({
        id: it.id,
        orderId: it.order_id,
        productId: it.product_id,
        qty: it.qty,
        unitPriceCents: it.unit_price_cents,
        lineTotalCents: it.line_total_cents,
        productName: it.product_name,
        productSku: it.product_sku,
      });
      grouped.set(it.order_id, list);
    }

    return rows.map((r) => this.toOrder(r, grouped.get(r.id) ?? []));
  }

  async findById(id: number): Promise<Order | null> {
    const row = await this.ordersRepo.findOneBy({ id });
    if (!row) return null;
    const items = await this.itemsRepo
      .createQueryBuilder('item')
      .leftJoin(ErpProductEntity, 'product', 'product.id = item.product_id')
      .select([
        'item.id AS id',
        'item.order_id AS order_id',
        'item.product_id AS product_id',
        'item.qty AS qty',
        'item.unit_price_cents AS unit_price_cents',
        'item.line_total_cents AS line_total_cents',
        'product.name AS product_name',
        'product.sku AS product_sku',
      ])
      .where('item.order_id = :id', { id })
      .getRawMany();

    return this.toOrder(
      row,
      items.map((it) => ({
        id: it.id,
        orderId: it.order_id,
        productId: it.product_id,
        qty: it.qty,
        unitPriceCents: it.unit_price_cents,
        lineTotalCents: it.line_total_cents,
        productName: it.product_name,
        productSku: it.product_sku,
      })),
    );
  }

  /**
   * Transacción atómica de creación de pedido (ERP.md §5.1).
   * Un único DataSource.transaction garantiza que stock, movimientos, orden
   * e items se confirmen o se reviertan juntos.
   */
  async createAtomically(input: CreateOrderInput): Promise<Order> {
    const lines = this.mergeDuplicateLines(input.lines);

    return this.dataSource.transaction(async (manager) => {
      const productRepo = manager.getRepository(ErpProductEntity);
      const itemRepo = manager.getRepository(ErpOrderItemEntity);
      const orderRepo = manager.getRepository(ErpOrderEntity);
      const moveRepo = manager.getRepository(ErpInventoryMoveEntity);

      // 1) Bloquear filas en orden ascendente de id para evitar deadlocks.
      //    SELECT ... FOR UPDATE impide que otra transacción lea y descuente
      //    el mismo stock a la vez (ERP.md §5.1).
      const sortedLines = [...lines].sort((a, b) => a.productId - b.productId);
      const lockedStock = new Map<number, number>();

      for (const line of sortedLines) {
        const rows: Array<{ id: number; stock: number }> = await manager.query(
          'SELECT id, stock FROM erp_products WHERE id = $1 FOR UPDATE',
          [line.productId],
        );
        const row = rows[0];
        if (!row) {
          throw new DomainNotFoundError(`Producto ${line.productId} no encontrado`);
        }
        lockedStock.set(line.productId, row.stock);
      }

      // 2) Validar stock y calcular totales (snapshot de precio al crear el ítem).
      let totalCents = 0;
      const prepared: Array<{ productId: number; qty: number; unitPriceCents: number; lineTotalCents: number }> = [];

      for (const line of sortedLines) {
        const product = await productRepo.findOneBy({ id: line.productId });
        if (!product || product.archivedAt) {
          throw new DomainNotFoundError(`Producto ${line.productId} no encontrado o archivado`);
        }
        const available = lockedStock.get(line.productId)!;
        if (available < line.qty) {
          throw new InsufficientStockError(line.productId, line.qty, available);
        }
        const lineTotal = product.priceCents * line.qty;
        totalCents += lineTotal;
        prepared.push({
          productId: line.productId,
          qty: line.qty,
          unitPriceCents: product.priceCents,
          lineTotalCents: lineTotal,
        });
      }

      // 3) Crear pedido.
      const order = orderRepo.create({
        customerName: input.customerName,
        status: ORDER_STATUS.PENDING,
        totalCents,
        createdBy: input.createdBy,
      });
      const savedOrder = await orderRepo.save(order);

      // 4) Descontar stock e insertar movimiento OUT por cada línea.
      for (const p of prepared) {
        await manager.query(
          'UPDATE erp_products SET stock = stock - $1::int, updated_at = now() WHERE id = $2::int',
          [p.qty, p.productId],
        );
        const move = moveRepo.create({
          productId: p.productId,
          type: 'OUT',
          qty: p.qty,
          reason: `Venta pedido #${savedOrder.id}`,
          refOrderId: savedOrder.id,
          createdBy: input.createdBy,
        });
        await moveRepo.save(move);
      }

      // 5) Insertar líneas del pedido.
      const items = prepared.map((p) =>
        itemRepo.create({
          orderId: savedOrder.id,
          productId: p.productId,
          qty: p.qty,
          unitPriceCents: p.unitPriceCents,
          lineTotalCents: p.lineTotalCents,
        }),
      );
      const savedItems = await itemRepo.save(items);

      return this.toOrder(savedOrder, savedItems.map((it) => this.toItem(it)));
    });
  }

  /**
   * Transición de estado atómica (ERP.md §5.2 y §5.3):
   * - Bloquea la fila del pedido con FOR UPDATE (evita dobles transiciones).
   * - Valida la máquina de estados.
   * - Si PENDING -> CANCELLED devuelve stock con movimientos IN.
   * - Si PENDING -> PAID emite la factura en la MISMA transacción; si algo
   *   falla no queda pedido PAID sin factura.
   */
  async updateStatus(
    orderId: number,
    nextStatus: string,
    taxRateBps: number,
    actorUserId: number,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const locked: Array<{ id: number; status: string }> = await manager.query(
        'SELECT id, status FROM erp_orders WHERE id = $1 FOR UPDATE',
        [orderId],
      );
      if (!locked[0]) throw new DomainNotFoundError(`Pedido ${orderId} no encontrado`);

      const orderRepo = manager.getRepository(ErpOrderEntity);
      const order = await orderRepo.findOneByOrFail({ id: orderId });
      const previousStatus = order.status as OrderStatus;

      if (!canTransition(previousStatus, nextStatus)) {
        throw new InvalidOrderTransitionError(previousStatus, nextStatus);
      }

      if (nextStatus === ORDER_STATUS.CANCELLED && previousStatus === ORDER_STATUS.PENDING) {
        await this.restockCancelledOrder(manager, orderId, actorUserId);
      }

      if (nextStatus === ORDER_STATUS.PAID) {
        await this.createInvoice(manager, orderId, order.totalCents, taxRateBps);
      }

      order.status = nextStatus;
      await orderRepo.save(order);
    });

    // Devolver el pedido completo (con sus líneas), igual que GET /orders/:id.
    const full = await this.findById(orderId);
    if (!full) throw new DomainNotFoundError(`Pedido ${orderId} no encontrado`);
    return full;
  }

  async findInvoiceByOrder(orderId: number): Promise<Invoice | null> {
    const row = await this.invoicesRepo.findOneBy({ orderId });
    return row ? this.toInvoice(row) : null;
  }

  async findInvoiceById(id: number): Promise<Invoice | null> {
    const row = await this.invoicesRepo.findOneBy({ id });
    return row ? this.toInvoice(row) : null;
  }

  async findAllInvoices(): Promise<Invoice[]> {
    const rows = await this.invoicesRepo.find({ order: { number: 'DESC' }, take: 200 });
    return rows.map((r) => this.toInvoice(r));
  }

  /** Devuelve stock de un pedido cancelado y deja movimientos IN trazables. */
  private async restockCancelledOrder(
    manager: EntityManager,
    orderId: number,
    actorUserId: number,
  ): Promise<void> {
    const items = await manager.getRepository(ErpOrderItemEntity).findBy({ orderId });
    const sorted = [...items].sort((a, b) => a.productId - b.productId);
    const moveRepo = manager.getRepository(ErpInventoryMoveEntity);

    for (const item of sorted) {
      await manager.query(
        'SELECT id FROM erp_products WHERE id = $1 FOR UPDATE',
        [item.productId],
      );
      await manager.query(
        'UPDATE erp_products SET stock = stock + $1::int, updated_at = now() WHERE id = $2::int',
        [item.qty, item.productId],
      );
      await moveRepo.save(
        moveRepo.create({
          productId: item.productId,
          type: 'IN',
          qty: item.qty,
          reason: `Cancelación pedido #${orderId}`,
          refOrderId: orderId,
          createdBy: actorUserId,
        }),
      );
    }
  }

  /** Emite factura consecutiva con totales congelados dentro de la transacción actual. */
  private async createInvoice(
    manager: EntityManager,
    orderId: number,
    subtotalCents: number,
    taxRateBps: number,
  ): Promise<Invoice> {
    const invoiceRepo = manager.getRepository(ErpInvoiceEntity);
    const existing = await invoiceRepo.findOneBy({ orderId });
    if (existing) {
      throw new DomainConflictError(`El pedido ${orderId} ya tiene factura (#${existing.number})`);
    }

    const taxCents = Math.round((subtotalCents * taxRateBps) / 10000);
    const totalCents = subtotalCents + taxCents;

    const seqRows: Array<{ nextval: string }> = await manager.query(
      `SELECT nextval('erp_invoice_number_seq') AS nextval`,
    );
    const number = Number(seqRows[0].nextval);

    const invoice = invoiceRepo.create({
      orderId,
      number,
      subtotalCents,
      taxCents,
      totalCents,
      taxRateBps,
      issuedAt: new Date().toISOString().slice(0, 10),
    });
    const saved = await invoiceRepo.save(invoice);
    return this.toInvoice(saved);
  }

  private mergeDuplicateLines(lines: CreateOrderLineInput[]): CreateOrderLineInput[] {
    const map = new Map<number, number>();
    for (const line of lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
    }
    return Array.from(map.entries()).map(([productId, qty]) => ({ productId, qty }));
  }

  private toOrder(row: ErpOrderEntity, items: OrderItem[]): Order {
    return {
      id: row.id,
      customerName: row.customerName,
      status: row.status as OrderStatus,
      totalCents: row.totalCents,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      items,
    };
  }

  private toItem(it: ErpOrderItemEntity): OrderItem {
    return {
      id: it.id,
      orderId: it.orderId,
      productId: it.productId,
      qty: it.qty,
      unitPriceCents: it.unitPriceCents,
      lineTotalCents: it.lineTotalCents,
    };
  }

  private toInvoice(row: ErpInvoiceEntity): Invoice {
    return {
      id: row.id,
      orderId: row.orderId,
      number: row.number,
      subtotalCents: row.subtotalCents,
      taxCents: row.taxCents,
      totalCents: row.totalCents,
      taxRateBps: row.taxRateBps,
      issuedAt: row.issuedAt,
      createdAt: row.createdAt,
    };
  }
}
