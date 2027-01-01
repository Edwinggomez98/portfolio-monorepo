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
  InvoiceListOptions,
  InvoicePage,
  OrderListOptions,
  OrderPage,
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
import { AuditOutbox, AUDIT_OUTBOX } from '../../../../../application/ports/output/audit-outbox.port';
import { AuditEntry } from '../../../../../application/ports/output/audit-log.port';
import { Inject } from '@nestjs/common';
import {
  DomainConflictError,
  DomainNotFoundError,
  IdempotencyMismatchError,
  InsufficientStockError,
  InvalidOrderTransitionError,
} from '../../../../../domain/exceptions/domain.exceptions';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

function normalizePage(options: { limit?: number; offset?: number }): { limit: number; offset: number } {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const offset = Math.max(options.offset ?? 0, 0);
  return { limit, offset };
}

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
    @Inject(AUDIT_OUTBOX) private readonly auditOutbox: AuditOutbox,
  ) {}

  /**
   * F2-04: aviso al relay de auditoría tras el commit. El módulo ERP lo
   * engancha en el arranque sin que este repositorio dependa del servicio de
   * cola (mantiene el puerto hexagonal).
   */
  auditKick?: () => void;

  /**
   * Listado paginado con orden estable (created_at DESC, id DESC).
   * Carga las líneas SOLO de los pedidos de la página actual.
   */
  async findPage(options: OrderListOptions = {}): Promise<OrderPage> {
    const { limit, offset } = normalizePage(options);
    const [rows, total] = await this.ordersRepo.findAndCount({
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: offset,
      take: limit,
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
        .orderBy('item.id', 'ASC')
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

    return {
      items: rows.map((r) => this.toOrder(r, grouped.get(r.id) ?? [])),
      total,
    };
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
   *
   * Optimización para carga concurrente: se bloquean TODOS los productos en
   * una sola consulta (en orden ascendente de id para evitar deadlocks), se
   * reutilizan stock/precio/archived del propio SELECT FOR UPDATE (sin N+1)
   * y los movimientos/ítems se insertan en batch.
   */
  async createAtomically(input: CreateOrderInput): Promise<Order> {
    const lines = this.mergeDuplicateLines(input.lines);
    if (lines.length === 0) {
      throw new DomainNotFoundError('El pedido requiere al menos una línea');
    }

    // Idempotencia (F0-04/H3): la transacción incluye el INSERT de la clave.
    // Si otra transacción concurrente ganó la carrera con la misma (scope,key),
    // su PK provoca 23505: dejamos que ESTA transacción se revierta por completo
    // y leemos el pedido ganador FUERA de ella (en una transacción abortada
    // PostgreSQL rechaza cualquier consulta posterior).
    try {
      const created = await this.dataSource.transaction((manager) =>
        this.createInTransaction(manager, input, lines),
      );
      // F2-04: aviso al relay tras el commit (no dentro de la petición: el
      // 201 no espera a Redis; si está caído el evento queda en el outbox).
      this.auditKick?.();
      return created;
    } catch (err) {
      if (input.idempotency && (err as { code?: string }).code === '23505') {
        return this.resolveIdempotentReplay(input.idempotency);
      }
      throw err;
    }
  }

  /**
   * Tras el 23505 de una clave de idempotencia, devuelve el pedido ganador si
   * el cuerpo coincide; si la misma clave se usó con otro cuerpo → 422.
   */
  private async resolveIdempotentReplay(
    idempotency: NonNullable<CreateOrderInput['idempotency']>,
  ): Promise<Order> {
    const rows: Array<{ order_id: number; request_hash: string | null }> =
      await this.dataSource.query(
        'SELECT order_id, request_hash FROM erp_idempotency_keys WHERE scope = $1 AND key = $2',
        [idempotency.scope, idempotency.key],
      );
    const row = rows[0];
    if (!row) {
      // La fila no existe: el 23505 no venía de la clave de idempotencia.
      throw new Error('Conflicto de unicidad inesperado al crear el pedido');
    }
    if (
      idempotency.requestHash &&
      row.request_hash &&
      row.request_hash.trim() !== idempotency.requestHash
    ) {
      throw new IdempotencyMismatchError();
    }
    const prev = await this.findById(row.order_id);
    if (!prev) {
      throw new DomainNotFoundError(`Pedido ${row.order_id} no encontrado`);
    }
    return prev;
  }

  private async createInTransaction(
    manager: EntityManager,
    input: CreateOrderInput,
    lines: CreateOrderInput['lines'],
  ): Promise<Order> {
    const itemRepo = manager.getRepository(ErpOrderItemEntity);
      const orderRepo = manager.getRepository(ErpOrderEntity);
      const moveRepo = manager.getRepository(ErpInventoryMoveEntity);

      // 0) Idempotencia: si esta (scope, key) ya creó un pedido, devolverlo
      //    sin volver a descontar stock (reintento tras respuesta perdida).
      if (input.idempotency) {
        const existing: Array<{ order_id: number; request_hash: string | null }> = await manager.query(
          'SELECT order_id, request_hash FROM erp_idempotency_keys WHERE scope = $1 AND key = $2',
          [input.idempotency.scope, input.idempotency.key],
        );
        if (existing[0]) {
          const sameBody =
            !input.idempotency.requestHash ||
            existing[0].request_hash === null ||
            existing[0].request_hash.trim() === input.idempotency.requestHash;
          if (!sameBody) throw new IdempotencyMismatchError();
          const prev = await this.findById(existing[0].order_id);
          if (prev) return prev;
        }
      }

      // 1) Bloquear todas las filas en una única consulta, en orden ascendente
      //    de id para evitar deadlocks. SELECT ... FOR UPDATE dentro de la
      //    transacción impide que otra transacción descuente el mismo stock
      //    a la vez (ERP.md §5.1).
      const sortedLines = [...lines].sort((a, b) => a.productId - b.productId);
      const ids = sortedLines.map((l) => l.productId);
      const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
      const lockedRows: Array<{
        id: number;
        stock: number;
        price_cents: number;
        archived_at: Date | null;
      }> = await manager.query(
        `SELECT id, stock, price_cents, archived_at FROM erp_products WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
        ids,
      );
      const lockedById = new Map(lockedRows.map((r) => [r.id, r]));

      // 2) Validar stock y calcular totales (snapshot de precio al crear el ítem).
      let totalCents = 0;
      const prepared: Array<{ productId: number; qty: number; unitPriceCents: number; lineTotalCents: number }> = [];

      for (const line of sortedLines) {
        const row = lockedById.get(line.productId);
        if (!row || row.archived_at) {
          throw new DomainNotFoundError(`Producto ${line.productId} no encontrado o archivado`);
        }
        if (row.stock < line.qty) {
          throw new InsufficientStockError(line.productId, line.qty, row.stock);
        }
        const lineTotal = row.price_cents * line.qty;
        totalCents += lineTotal;
        prepared.push({
          productId: line.productId,
          qty: line.qty,
          unitPriceCents: row.price_cents,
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

      // Idempotencia: guardar (scope, key) → orderId en la MISMA transacción.
      // La PK (scope, key) hace que un reintento concurrente choque con 23505;
      // se propaga y createAtomically captura fuera de la transacción (H3).
      if (input.idempotency) {
        await manager.query(
          'INSERT INTO erp_idempotency_keys (scope, key, order_id, request_hash) VALUES ($1, $2, $3, $4)',
          [
            input.idempotency.scope,
            input.idempotency.key,
            savedOrder.id,
            input.idempotency.requestHash ?? null,
          ],
        );
      }

      // 4) Descontar stock por línea (los ids ya están bloqueados por esta
      //    transacción) y registrar los movimientos OUT en un solo batch.
      for (const p of prepared) {
        await manager.query(
          'UPDATE erp_products SET stock = stock - $1::int, updated_at = now() WHERE id = $2::int',
          [p.qty, p.productId],
        );
      }
      await moveRepo.save(
        prepared.map((p) =>
          moveRepo.create({
            productId: p.productId,
            type: 'OUT',
            qty: p.qty,
            reason: `Venta pedido #${savedOrder.id}`,
            refOrderId: savedOrder.id,
            createdBy: input.createdBy,
          }),
        ),
      );

      // 5) Insertar líneas del pedido en batch.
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

      // Outbox de auditoría EN LA MISMA TRANSACCIÓN: si el pedido hace commit,
      // el evento ORDER_CREATE existe aunque el proceso muera justo después.
      await this.auditOutbox.enqueue(
        [
          {
            userId: input.createdBy,
            action: 'ORDER_CREATE',
            entity: 'order',
            entityId: savedOrder.id,
            // F2-08: sin PII (customerName) en el payload de auditoría.
            payload: { totalCents: savedOrder.totalCents },
          },
        ],
        { manager },
      );

      return this.toOrder(savedOrder, savedItems.map((it) => this.toItem(it)));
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

      // Outbox de auditoría en la MISMA transacción (cero pérdida).
      const auditEntries: AuditEntry[] = [
        {
          userId: actorUserId,
          action: 'ORDER_STATUS',
          entity: 'order',
          entityId: orderId,
          payload: { status: nextStatus },
        },
      ];
      if (nextStatus === ORDER_STATUS.PAID) {
        auditEntries.push({
          userId: actorUserId,
          action: 'INVOICE_ISSUE',
          entity: 'order',
          entityId: orderId,
          payload: {},
        });
      }
      await this.auditOutbox.enqueue(auditEntries, { manager });
    });
    // F2-04: aviso al relay tras el commit (fuera de la transacción).
    this.auditKick?.();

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

  async findInvoicePage(options: InvoiceListOptions = {}): Promise<InvoicePage> {
    const { limit, offset } = normalizePage(options);
    const [rows, total] = await this.invoicesRepo.findAndCount({
      order: { number: 'DESC', id: 'DESC' },
      skip: offset,
      take: limit,
    });
    return { items: rows.map((r) => this.toInvoice(r)), total };
  }

  /** Devuelve stock de un pedido cancelado y deja movimientos IN trazables. */
  private async restockCancelledOrder(
    manager: EntityManager,
    orderId: number,
    actorUserId: number,
  ): Promise<void> {
    const items = await manager.getRepository(ErpOrderItemEntity).findBy({ orderId });
    if (items.length === 0) return;

    // Agrupar por producto y bloquear en una sola consulta ordenada por id.
    const qtyByProduct = new Map<number, number>();
    for (const item of items) {
      qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.qty);
    }
    const sortedIds = Array.from(qtyByProduct.keys()).sort((a, b) => a - b);
    const placeholders = sortedIds.map((_, i) => `$${i + 1}`).join(', ');
    await manager.query(
      `SELECT id FROM erp_products WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
      sortedIds,
    );

    const moveRepo = manager.getRepository(ErpInventoryMoveEntity);
    for (const productId of sortedIds) {
      const qty = qtyByProduct.get(productId)!;
      await manager.query(
        'UPDATE erp_products SET stock = stock + $1::int, updated_at = now() WHERE id = $2::int',
        [qty, productId],
      );
    }
    await moveRepo.save(
      sortedIds.map((productId) =>
        moveRepo.create({
          productId,
          type: 'IN',
          qty: qtyByProduct.get(productId)!,
          reason: `Cancelación pedido #${orderId}`,
          refOrderId: orderId,
          createdBy: actorUserId,
        }),
      ),
    );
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
