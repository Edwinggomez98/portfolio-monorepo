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

const SEED_PRODUCTS = [
  { sku: 'LAP-001', name: 'Laptop Pro 14" 16GB', description: 'Portátil de trabajo', priceCents: 189900, stock: 12, minStock: 3 },
  { sku: 'MON-002', name: 'Monitor 27" 4K', description: 'Monitor IPS 4K', priceCents: 64900, stock: 8, minStock: 2 },
  { sku: 'KEY-003', name: 'Teclado mecánico', description: 'Teclado inalámbrico', priceCents: 12500, stock: 25, minStock: 5 },
  { sku: 'MOU-004', name: 'Mouse ergonómico', description: 'Mouse inalámbrico', priceCents: 6900, stock: 30, minStock: 5 },
  { sku: 'HEA-005', name: 'Auriculares studio', description: 'Auriculares con cancelación', priceCents: 24900, stock: 15, minStock: 4 },
];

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

    for (const product of products) {
      await moveRepo.save(
        moveRepo.create({
          productId: product.id,
          type: 'IN',
          qty: product.stock,
          reason: 'Stock inicial (seed)',
          refOrderId: null,
          createdBy: admin.id,
        }),
      );
    }

    // Venta de ejemplo PENDING; descuenta stock y registra movimientos OUT
    // para que el libro mayor y products.stock sean coherentes.
    const sample = products.slice(0, 2);
    const totalCents = sample.reduce((sum, p) => sum + p.priceCents, 0);
    const orderRepo = manager.getRepository(ErpOrderEntity);
    const itemRepo = manager.getRepository(ErpOrderItemEntity);
    const order = await orderRepo.save(
      orderRepo.create({
        customerName: 'Cliente Demo SAS',
        status: 'PENDING',
        totalCents,
        createdBy: admin.id,
      }),
    );

    await itemRepo.save(
      sample.map((p) =>
        itemRepo.create({
          orderId: order.id,
          productId: p.id,
          qty: 1,
          unitPriceCents: p.priceCents,
          lineTotalCents: p.priceCents,
        }),
      ),
    );

    for (const p of sample) {
      p.stock -= 1;
      await productRepo.save(p);
      await moveRepo.save(
        moveRepo.create({
          productId: p.id,
          type: 'OUT',
          qty: 1,
          reason: `Venta demo pedido #${order.id}`,
          refOrderId: order.id,
          createdBy: admin.id,
        }),
      );
    }

    return { users: 2, products: products.length, orders: 1 };
  }
}
