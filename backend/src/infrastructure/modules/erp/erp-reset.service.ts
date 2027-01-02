import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { ErpUserEntity } from '../../adapters/output/persistence/entities/erp-user.entity';
import { ErpProductEntity } from '../../adapters/output/persistence/entities/erp-product.entity';
import { ErpInventoryMoveEntity } from '../../adapters/output/persistence/entities/erp-inventory-move.entity';
import { ErpOrderEntity } from '../../adapters/output/persistence/entities/erp-order.entity';
import { ErpOrderItemEntity } from '../../adapters/output/persistence/entities/erp-order-item.entity';
import { ErpInvoiceEntity } from '../../adapters/output/persistence/entities/erp-invoice.entity';
import { ErpJobRunEntity } from '../../adapters/output/persistence/entities/erp-job-run.entity';
import { buildErpConfig, ErpConfig } from '../../config/erp.config';
import { JOB_QUEUE, JobQueue } from '../../../application/ports/output/job-queue.port';

export interface SeedSummary {
  users: number;
  products: number;
  orders: number;
}

export const SELLER_EMAIL = 'seller@erp.demo';

const RESET_LOCK_KEY = 718281;

const SEED_CATEGORIES = [
  { code: 'LAP', name: 'Portátiles', description: 'Equipos portátiles para trabajo y movilidad', basePriceCents: 69900 },
  { code: 'MON', name: 'Monitores', description: 'Pantallas y monitores para oficina', basePriceCents: 12900 },
  { code: 'KEY', name: 'Teclados', description: 'Teclados mecánicos, inalámbricos y de oficina', basePriceCents: 1900 },
  { code: 'MOU', name: 'Ratones', description: 'Ratones y dispositivos apuntadores', basePriceCents: 900 },
  { code: 'HEA', name: 'Audio', description: 'Auriculares, micrófonos y audio profesional', basePriceCents: 2400 },
  { code: 'DOC', name: 'Docking y hubs', description: 'Estaciones de acoplamiento y conectividad', basePriceCents: 2900 },
  { code: 'CAM', name: 'Cámaras', description: 'Webcams y cámaras para videoconferencia', basePriceCents: 3900 },
  { code: 'NET', name: 'Redes', description: 'Routers, switches y accesorios de red', basePriceCents: 1500 },
  { code: 'STO', name: 'Almacenamiento', description: 'Discos, SSD y unidades externas', basePriceCents: 1200 },
  { code: 'CAB', name: 'Cables', description: 'Cables y adaptadores de conectividad', basePriceCents: 300 },
  { code: 'POW', name: 'Energía', description: 'Cargadores, baterías y protección eléctrica', basePriceCents: 900 },
  { code: 'PRI', name: 'Impresión', description: 'Impresoras y consumibles de impresión', basePriceCents: 5900 },
  { code: 'TAB', name: 'Tablets', description: 'Tablets y accesorios móviles', basePriceCents: 12900 },
  { code: 'ACC', name: 'Accesorios', description: 'Accesorios informáticos y de oficina', basePriceCents: 500 },
  { code: 'LIC', name: 'Software', description: 'Licencias y soluciones digitales', basePriceCents: 1900 },
  { code: 'OFF', name: 'Oficina', description: 'Equipamiento y periféricos de oficina', basePriceCents: 1500 },
  { code: 'SEC', name: 'Seguridad', description: 'Accesorios y dispositivos de seguridad', basePriceCents: 2900 },
  { code: 'GAM', name: 'Gaming', description: 'Periféricos y equipamiento gaming', basePriceCents: 1900 },
  { code: 'MOB', name: 'Mobiliario', description: 'Soportes y mobiliario ergonómico', basePriceCents: 2500 },
  { code: 'CON', name: 'Consumibles', description: 'Consumibles y material de reposición', basePriceCents: 400 },
] as const;

const PRODUCT_VARIANTS = [
  'Essential', 'Business', 'Pro', 'Advanced', 'Compact', 'Wireless', 'Plus', 'Premium',
  'Gen 2', 'Ergonomic', 'USB-C', 'Dual', 'Studio', 'Travel', 'Enterprise',
  'Ultra', 'Smart', 'Standard', 'Creator', 'Eco', 'Max', 'Slim', 'Performance', 'Flex', 'Office',
  'Connect', 'Touch', 'Wireless Pro', 'Gen 3', 'Value',
] as const;

const SEED_PRODUCT_COUNT = 600;
const SEED_ORDER_COUNT = 180;
const SEED_ORDER_STATUSES = ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED', 'REFUNDED'] as const;

function buildSeedProducts() {
  const generated = SEED_CATEGORIES.flatMap((category, categoryIndex) =>
    PRODUCT_VARIANTS.map((variant, variantIndex) => {
      const sequence = categoryIndex * PRODUCT_VARIANTS.length + variantIndex + 1;
      const stock = 1 + ((sequence * 17) % 120);
      const minStock = 4 + ((sequence * 7) % 13);
      const priceCents = category.basePriceCents + ((sequence * 7919) % 95000);
      return {
        sku: `${category.code}-${String(sequence).padStart(4, '0')}`,
        name: `${category.name} ${variant} ${String(variantIndex + 1).padStart(2, '0')}`,
        description: `${category.description}. Línea ${variant}; referencia de catálogo ${category.code}-${String(sequence).padStart(4, '0')}.`,
        priceCents,
        stock,
        minStock,
      };
    }),
  );

  // Mantener los SKU y valores del set inicial ayuda a los checks, demos y búsquedas existentes.
  const products = generated.slice(0, SEED_PRODUCT_COUNT);
  products[0] = {
    sku: 'LAP-001', name: 'Laptop Pro 14" 16GB', description: 'Portátil de trabajo',
    priceCents: 189900, stock: 12, minStock: 3,
  };
  products[1] = {
    sku: 'MON-002', name: 'Monitor 27" 4K', description: 'Monitor IPS 4K',
    priceCents: 64900, stock: 8, minStock: 2,
  };
  products[2] = {
    sku: 'KEY-003', name: 'Teclado mecánico', description: 'Teclado inalámbrico',
    priceCents: 12500, stock: 25, minStock: 5,
  };
  products[3] = {
    sku: 'MOU-004', name: 'Mouse ergonómico', description: 'Mouse inalámbrico',
    priceCents: 6900, stock: 30, minStock: 5,
  };
  products[4] = {
    sku: 'HEA-005', name: 'Auriculares studio', description: 'Auriculares con cancelación',
    priceCents: 24900, stock: 15, minStock: 4,
  };
  return products;
}

const SEED_PRODUCTS = buildSeedProducts();

/**
 * Reset y seed de datos de demo (ERP.md §8).
 * - Nunca hace DROP DATABASE: TRUNCATE + re-seed idempotente.
 * - Guardrails: se niega en NODE_ENV=production y si ALLOW_RESET!=true.
 * - Registra cada ejecución en erp_job_runs.
 * - Lock transaccional (pg_try_advisory_xact_lock) para evitar solapamientos.
 * - Al arrancar en una DB vacía hace seed inicial automático.
 */
@Injectable()
export class ErpResetService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ErpResetService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    @InjectRepository(ErpJobRunEntity)
    private readonly jobRunsRepo: Repository<ErpJobRunEntity>,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.seedIfEmpty();
  }

  /**
   * Guardrail (ERP.md §8): nunca en producción y solo con ALLOW_RESET=true.
   */
  assertCanReset(): void {
    const nodeEnv = this.config.get<string>('NODE_ENV') || process.env.NODE_ENV || 'development';
    const erp = buildErpConfig(this.config);

    if (nodeEnv === 'production') {
      throw new ForbiddenException('Reset bloqueado: NODE_ENV=production');
    }
    if (!erp.allowReset) {
      throw new ForbiddenException('Reset bloqueado: ALLOW_RESET!=true');
    }
  }

  /**
   * Seed inicial cuando la base está vacía (deploy/primer arranque).
   * No trunca nada y no requiere ALLOW_RESET; solo siembra si no hay usuarios.
   */
  async seedIfEmpty(): Promise<void> {
    try {
      const rows: Array<{ count: string | number }> = await this.dataSource.query(
        'SELECT COUNT(*) AS count FROM "erp_users"',
      );
      if (Number(rows[0]?.count ?? 0) > 0) return;

      const erp = buildErpConfig(this.config);
      if (!erp.demoPassword) {
        this.logger.warn('DB sin usuarios y DEMO_PASSWORD no configurado: seed inicial omitido');
        return;
      }

      const summary = await this.dataSource.transaction((manager) => this.seed(manager, erp));
      this.logger.log(`Seed inicial del ERP aplicado: ${JSON.stringify(summary)}`);
    } catch (err) {
      this.logger.warn(`Auto-seed omitido: ${(err as Error).message}`);
    }
  }

  async reset(): Promise<{ ok: boolean; summary?: SeedSummary; error?: string }> {
    this.assertCanReset();

    const erp = buildErpConfig(this.config);
    if (!erp.demoPassword) {
      throw new ForbiddenException('DEMO_PASSWORD no configurado: no se puede sembrar la demo');
    }

    const jobRun = await this.jobRunsRepo.save(
      this.jobRunsRepo.create({
        jobName: 'reset-demo',
        startedAt: new Date(),
        status: 'RUNNING',
      }),
    );

    try {
      const summary = await this.dataSource.transaction(async (manager) => {
        const lockRows: Array<{ locked: boolean }> = await manager.query(
          'SELECT pg_try_advisory_xact_lock($1) AS locked',
          [RESET_LOCK_KEY],
        );
        if (!lockRows[0]?.locked) {
          throw new ConflictException('Ya hay un reset de demo en ejecución');
        }

        // 1) TRUNCATE de todas las tablas de datos (NO DROP DATABASE).
        //    Se hace tabla por tabla para máxima portabilidad (Postgres/pg-mem).
        //    erp_job_runs se conserva como historial de ejecuciones.
        const tables = [
          'erp_import_job_rows',
          'erp_import_jobs',
          'erp_idempotency_keys',
          'erp_sessions',
          'erp_audit_outbox',
          'erp_invoices',
          'erp_order_items',
          'erp_inventory_moves',
          'erp_orders',
          'erp_audit_log',
          'erp_products',
          'erp_users',
        ];
        for (const table of tables) {
          await manager.query(`TRUNCATE TABLE "${table}" RESTART IDENTITY CASCADE`);
        }
        await manager.query(`ALTER SEQUENCE IF EXISTS "erp_invoice_number_seq" RESTART WITH 1`);
        // Nota: el backup lógico opcional previo al reset lo ejecuta el job de
        // cron (src/jobs/backup-demo.ts) antes de abrir esta transacción.

        // 2) Re-seed completo e idempotente.
        return this.seed(manager, erp);
      });

      jobRun.finishedAt = new Date();
      jobRun.status = 'SUCCESS';
      await this.jobRunsRepo.save(jobRun);
      // F2-04: el TRUNCATE reinicia los ids (import_jobs, audit outbox...). Si
      // Redis conserva jobs completados con el mismo `jobId` (import-1), el
      // siguiente import no se ejecutaría. Se limpia la cola tras el commit.
      try {
        await this.queue.clear?.();
      } catch (err) {
        this.logger.warn(`Reset: no se pudo limpiar la cola: ${(err as Error).message}`);
      }
      this.logger.log(`Reset de demo completado: ${JSON.stringify(summary)}`);
      return { ok: true, summary };
    } catch (err) {
      jobRun.finishedAt = new Date();
      jobRun.status = 'FAILED';
      jobRun.error = (err as Error).message;
      await this.jobRunsRepo.save(jobRun);
      this.logger.error(`Reset de demo falló: ${(err as Error).message}`);
      // El lock ocupado es un conflicto real de concurrencia: debe llegar 409.
      if (err instanceof ConflictException) throw err;
      return { ok: false, error: (err as Error).message };
    }
  }

  async jobRuns(): Promise<ErpJobRunEntity[]> {
    return this.jobRunsRepo.find({ order: { startedAt: 'DESC' }, take: 50 });
  }

  /** Inserta usuarios, productos, movimientos IN y una venta de ejemplo coherente. */
  private async seed(manager: EntityManager, erp: ErpConfig): Promise<SeedSummary> {
    const hash = await bcrypt.hash(erp.demoPassword, 10);

    const userRepo = manager.getRepository(ErpUserEntity);
    const admin = await userRepo.save(
      userRepo.create({
        email: erp.adminEmail.toLowerCase(),
        passwordHash: hash,
        role: 'admin',
        active: true,
      }),
    );
    await userRepo.save(
      userRepo.create({
        email: SELLER_EMAIL,
        passwordHash: hash,
        role: 'seller',
        active: true,
      }),
    );

    // Productos + movimientos IN iniciales.
    const productRepo = manager.getRepository(ErpProductEntity);
    const moveRepo = manager.getRepository(ErpInventoryMoveEntity);
    const products = await productRepo.save(
      SEED_PRODUCTS.map((p) => productRepo.create(p)),
    );

    await moveRepo.insert(
      products.map((product) => ({
        productId: product.id,
        type: 'IN',
        qty: product.stock,
        reason: 'Stock inicial (seed)',
        refOrderId: null,
        createdBy: admin.id,
      })),
    );

    // Historial demo de 90 días: varios clientes y ambos roles, pedidos con líneas
    // múltiples, todos los estados y facturas. Las fechas se anclan al seed para que
    // el dashboard no quede vacío; las cancelaciones tienen salida y reposición.
    const orderRepo = manager.getRepository(ErpOrderEntity);
    const itemRepo = manager.getRepository(ErpOrderItemEntity);
    const invoiceRepo = manager.getRepository(ErpInvoiceEntity);
    const seller = await userRepo.findOneByOrFail({ email: SELLER_EMAIL });
    const now = new Date();
    const windowStart = now.getTime() - 89 * 24 * 60 * 60 * 1000;
    const orders: ErpOrderEntity[] = [];
    const items: ErpOrderItemEntity[] = [];
    const moves: ErpInventoryMoveEntity[] = [];
    const invoices: ErpInvoiceEntity[] = [];

    for (let index = 0; index < SEED_ORDER_COUNT; index += 1) {
      const orderIndex = index + 1;
      const status = SEED_ORDER_STATUSES[(orderIndex - 1) % SEED_ORDER_STATUSES.length];
      const dayOffset = (orderIndex * 17) % 90;
      const createdAt = new Date(windowStart + dayOffset * 24 * 60 * 60 * 1000);
      const customerIndex = ((orderIndex * 13) % 48) + 1;
      const lineCount = orderIndex === 1 ? 2 : 1 + (orderIndex % 3);
      const selected: Array<{ product: ErpProductEntity; qty: number }> = [];
      for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
        const qty = orderIndex === 1 ? 1 : 1 + ((orderIndex + lineIndex) % 2);
        const productIndex = orderIndex === 1
          ? lineIndex
          : 2 + ((orderIndex * 17 + lineIndex * 53) % (products.length - 2));
        let product = products[productIndex];
        if (status !== 'CANCELLED' && product.stock < qty) {
          product = products.find((candidate) => candidate.stock >= qty) ?? product;
        }
        selected.push({ product, qty });
        product.stock -= qty;
      }
      const totalCents = selected.reduce((sum, line) => sum + line.product.priceCents * line.qty, 0);
      const savedOrder = await orderRepo.save(orderRepo.create({
        customerName: `Cliente ${String(customerIndex).padStart(3, '0')}`,
        status,
        totalCents,
        createdBy: orderIndex % 2 === 0 ? seller.id : admin.id,
        createdAt,
      }));
      orders.push(savedOrder);

      for (const line of selected) {
        items.push(itemRepo.create({
          orderId: savedOrder.id,
          productId: line.product.id,
          qty: line.qty,
          unitPriceCents: line.product.priceCents,
          lineTotalCents: line.product.priceCents * line.qty,
        }));
        moves.push(moveRepo.create({
          productId: line.product.id,
          type: 'OUT',
          qty: line.qty,
          reason: `Venta demo pedido #${savedOrder.id}`,
          refOrderId: savedOrder.id,
          createdBy: admin.id,
          createdAt,
        }));
        if (status === 'CANCELLED') {
          line.product.stock += line.qty;
          moves.push(moveRepo.create({
            productId: line.product.id,
            type: 'IN',
            qty: line.qty,
            reason: `Cancelación demo pedido #${savedOrder.id}`,
            refOrderId: savedOrder.id,
            createdBy: admin.id,
            createdAt,
          }));
        }
      }

      if (status === 'PAID' || status === 'SHIPPED' || status === 'REFUNDED') {
        const sequenceRows: Array<{ nextval: string }> = await manager.query(
          `SELECT nextval('erp_invoice_number_seq') AS nextval`,
        );
        const subtotalCents = totalCents;
        const taxRateBps = Math.round(erp.taxRate * 100);
        const taxCents = Math.round((subtotalCents * taxRateBps) / 10_000);
        invoices.push(invoiceRepo.create({
          orderId: savedOrder.id,
          number: Number(sequenceRows[0].nextval),
          subtotalCents,
          taxCents,
          totalCents: subtotalCents + taxCents,
          taxRateBps,
          issuedAt: createdAt.toISOString().slice(0, 10),
        }));
      }
    }

    if (items.length) await itemRepo.insert(items);
    if (moves.length) await moveRepo.insert(moves);
    if (invoices.length) await invoiceRepo.insert(invoices);
    await productRepo.save(products);

    return { users: 2, products: products.length, orders: orders.length };
  }
}
