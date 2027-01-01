import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  ErpImportJobEntity,
  ImportJobMode,
  ImportJobStatus,
} from '../../adapters/output/persistence/entities/erp-import-job.entity';
import { ProductsUseCase } from '../../../application/use-cases/catalog/products.use-case';
import {
  PRODUCT_BULK_MAX_ROWS,
  RawProductRow,
  RowIssueLink,
  ValidateRowsResult,
  validateProductRows,
  ValidatedProductRow,
} from '../../../application/use-cases/catalog/product-bulk.validator';
import { JOB_QUEUE, JobQueue } from '../../../application/ports/output/job-queue.port';
import { recordImportFailure } from '../../../telemetry';
import { ErpAuditQueueService } from './erp-audit-queue.service';

export const IMPORT_JOB = 'erp.products.bulk_import';

/** Job en cola (BullMQ o cola en memoria): metadata del lote a procesar. */
export interface ImportJobPayload {
  importJobId: number;
  /** F2-03: requestId de la petición HTTP que creó el job (para correlacionar logs). */
  requestId?: string;
}

/** Tamaño de chunk configurable (default 500 filas por INSERT). */
function chunkSize(): number {
  const n = Number(process.env.ERP_IMPORT_CHUNK_SIZE ?? 500);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), 1000) : 500;
}

const MAX_ERRORS_STORED = 100;

/**
 * Orquestación de la importación masiva de productos (ERP.md §15).
 *
 * Flujo:
 * 1. Frontend valida LOCALMENTE (mismas reglas que aquí) y descarga plantilla.
 * 2. `POST /erp/products/bulk/validate`: valida en servidor (reglas +
 *    duplicados online), sin escribir.
 * 3. `POST /erp/products/bulk`: guarda el lote en `erp_import_jobs` (mismo
 *    patrón que el outbox: el job nace junto al lote, sin pérdida) y lo
 *    encola. El HTTP responde 202 con el `jobId`.
 * 4. El worker importa en chunks (500 por INSERT), actualiza progreso y
 *    registra un evento `PRODUCT_BULK_IMPORT` en la auditoría.
 * 5. El frontend hace polling de `GET /erp/products/bulk/jobs/:id`.
 *
 * Si no hay Redis configurado (dev/tests) la cola en memoria procesa de forma
 * síncrona y `enqueue` vuelve con el job ya terminado; el frontend igualmente
 * hace polling y lo encuentra DONE.
 */
@Injectable()
export class ErpProductsBulkService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ErpProductsBulkService.name);
  /** F2-04: barrido de importaciones PENDING huérfanas. */
  private sweepTimer?: NodeJS.Timeout;
  private closing = false;

  constructor(
    @InjectRepository(ErpImportJobEntity)
    private readonly jobs: Repository<ErpImportJobEntity>,
    private readonly dataSource: DataSource,
    private readonly products: ProductsUseCase,
    private readonly audit: ErpAuditQueueService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {
    this.queue.register(IMPORT_JOB, (payload, attempt) => this.process(payload, attempt));
  }

  onModuleInit(): void {
    // F2-04 (H11): si `queue.add` falló tras el commit (Redis caído), el job
    // queda PENDING para siempre sin este barrido. Cada 10 min por defecto.
    const sweepMs = Number(process.env.ERP_IMPORT_SWEEP_MS ?? 600_000);
    const interval = Number.isFinite(sweepMs) && sweepMs > 0 ? sweepMs : 600_000;
    this.sweepTimer = setInterval(() => void this.sweep(), interval);
    this.sweepTimer.unref?.();
    // F2-04: al volver Redis se reencolan las PENDING sin esperar al barrido.
    this.queue.onOnline?.(() => void this.sweep());
  }

  onModuleDestroy(): void {
    this.closing = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /**
   * F2-04: reencola importaciones que quedaron PENDING > 2 min (cola caída en
   * el `enqueue` o job perdido). Idempotente: el handler salta los ya DONE.
   * Solo se usan jobs con `started_at IS NULL` para no tocar RUNNING activos.
   */
  async sweep(): Promise<void> {
    if (this.closing) return;
    const staleMs = Number(process.env.ERP_IMPORT_STALE_PENDING_MS ?? 120_000);
    const threshold = Number.isFinite(staleMs) && staleMs > 0 ? staleMs : 120_000;
    const cutoff = new Date(Date.now() - threshold);
    let orphans: ErpImportJobEntity[];
    try {
      orphans = await this.jobs
        .createQueryBuilder('j')
        .where('j.status = :status', { status: 'PENDING' })
        .andWhere('j.started_at IS NULL')
        .andWhere('j.created_at < :cutoff', { cutoff })
        .orderBy('j.id', 'ASC')
        .take(50)
        .getMany();
    } catch (err) {
      this.logger.warn(`Barrido de importaciones falló: ${(err as Error).message}`);
      return;
    }
    if (orphans.length === 0) return;
    for (const job of orphans) {
      try {
        await this.queue.enqueue(
          IMPORT_JOB,
          { importJobId: job.id } satisfies ImportJobPayload,
          `import-${job.id}`,
          { timeoutMs: Number(process.env.ERP_QUEUE_ENQUEUE_TIMEOUT_MS ?? 3_000) },
        );
        this.logger.log({ importJobId: job.id }, 'Importación PENDING huérfana reencolada');
      } catch (err) {
        // Redis sigue caído: se queda PENDING y se reintenta en el próximo barrido.
        this.logger.warn(`No se pudo reencolar importación #${job.id}: ${(err as Error).message}`);
        break;
      }
    }
    void this.queue.kick?.().catch(() => undefined);
  }

  // ── Validación ─────────────────────────────────────────────────────────

  async validate(input: {
    rows: RawProductRow[];
    links?: Array<RowIssueLink | undefined>;
    fileErrors?: Array<{ row?: number; field: string; message: string }>;
  }): Promise<ValidateRowsResult> {
    this.assertRowLimit(input.rows?.length ?? 0);
    return this.products.validateBulk({
      rows: input.rows ?? [],
      links: input.links,
      fileErrors: input.fileErrors,
    });
  }

  // ── Subida ─────────────────────────────────────────────────────────────

  async enqueueImport(input: {
    rows: RawProductRow[];
    links?: Array<RowIssueLink | undefined>;
    fileErrors?: Array<{ row?: number; field: string; message: string }>;
    fileName?: string;
    mode?: ImportJobMode;
    userId: number;
    /** F2-03: requestId de la petición HTTP que encola el job. */
    requestId?: string;
  }): Promise<{ jobId: number; status: ImportJobStatus; totalRows: number }> {
    const total = input.rows?.length ?? 0;
    this.assertRowLimit(total);
    if (total === 0) {
      throw new BadRequestException('El archivo no contiene filas de productos');
    }
    const mode: ImportJobMode = input.mode === 'valid_only' ? 'valid_only' : 'all_or_nothing';

    // El job y el contenido del lote se persisten en la MISMA transacción:
    // si el proceso muere después del commit, el job sigue en `erp_import_jobs`
    // con status PENDING y el job de la cola lo retoma.
    const created = await this.dataSource.transaction(async (manager) => {
      const jobRepo = manager.getRepository(ErpImportJobEntity);
      const job = await jobRepo.save(
        jobRepo.create({
          status: 'PENDING',
          mode,
          fileName: input.fileName?.slice(0, 200) ?? null,
          totalRows: total,
          processedRows: 0,
          createdBy: input.userId,
          errorsJson: [],
        }),
      );

      const rows = input.rows ?? [];
      // INSERT por lotes de 1000 filas: 60k filas en un único statement es
      // excesivo (memoria y tamaño de query), 500-1000 rinde bien en Postgres.
      // Se construye el SQL parametrizado por lotes (portable pg / pg-mem).
      const cols = 9;
      for (let start = 0; start < rows.length; start += 1000) {
        const part = rows.slice(start, start + 1000);
        const values: unknown[] = [];
        const tuples: string[] = [];
        part.forEach((row, k) => {
          const i = start + k;
          const base = values.length;
          values.push(
            job.id,
            i,
            typeof row.sku === 'string' ? row.sku.trim().toUpperCase().slice(0, 40) : null,
            typeof row.name === 'string' ? row.name.trim().slice(0, 200) : null,
            typeof row.description === 'string' ? row.description.trim() : null,
            this.toIntOrNull(row.priceCents),
            this.toIntOrNull(row.stock),
            this.toIntOrNull(row.minStock),
            input.links?.[i] ? JSON.stringify(input.links[i]) : null,
          );
          const ph = Array.from({ length: cols }, (_, p) => `$${base + p + 1}`);
          tuples.push(`(${ph.join(', ')})`);
        });
        await manager.query(
          `INSERT INTO erp_import_job_rows (job_id, idx, sku, name, description, price_cents, stock, min_stock, link) VALUES ${tuples.join(', ')}`,
          values,
        );
      }

      return job;
    });

    // F2-04 (H11): el job ya está persistido; encolarlo NO debe tumbar el 202.
    // Timeout de 3 s: si Redis está caído, la petición responde 202 igual y el
    // job queda PENDING; el barrido lo reencola al volver Redis.
    try {
      await this.queue.enqueue(
        IMPORT_JOB,
        {
          importJobId: created.id,
          ...(input.requestId ? { requestId: input.requestId } : {}),
        } satisfies ImportJobPayload,
        `import-${created.id}`,
        { timeoutMs: Number(process.env.ERP_QUEUE_ENQUEUE_TIMEOUT_MS ?? 3_000) },
      );
      void this.queue.kick?.().catch(() => undefined);
    } catch (err) {
      this.logger.warn(
        { importJobId: created.id, requestId: input.requestId, err: err instanceof Error ? err : undefined },
        `No se pudo encolar la importación (queda PENDING, la recupera el barrido): ${(err as Error).message}`,
      );
    }

    return { jobId: created.id, status: created.status, totalRows: total };
  }

  // ── Consulta ───────────────────────────────────────────────────────────

  async getJob(id: number, userId: number, isAdmin: boolean): Promise<Record<string, unknown>> {
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException(`Job de importación ${id} no encontrado`);
    if (!isAdmin && job.createdBy !== userId) {
      throw new ForbiddenException('No tienes acceso a este job de importación');
    }
    return this.serialize(job);
  }

  async listJobs(userId: number, isAdmin: boolean, limit = 20): Promise<Array<Record<string, unknown>>> {
    const rows = await this.jobs.find({
      where: isAdmin ? {} : { createdBy: userId },
      order: { id: 'DESC' },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map((r) => this.serialize(r));
  }

  // ── Worker ─────────────────────────────────────────────────────────────

  async process(payload: Record<string, unknown>, attempt = 1): Promise<void> {
    const importJobId = Number(payload?.['importJobId']);
    if (!Number.isFinite(importJobId)) return;
    const requestId = typeof payload?.['requestId'] === 'string' ? payload['requestId'] : undefined;
    await this.runImport(importJobId, attempt, requestId);
  }

  private maxAttempts(): number {
    const n = Number(process.env.ERP_QUEUE_ATTEMPTS ?? 3);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 3;
  }

  private async runImport(jobId: number, attempt: number, requestId?: string): Promise<void> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) {
      this.logger.warn({ importJobId: jobId, requestId }, 'Job de importación inexistente');
      return;
    }
    // Idempotencia: si el worker ya lo terminó (reintento de BullMQ), no rehace nada.
    if (job.status === 'DONE' || job.status === 'DONE_WITH_ERRORS' || job.status === 'FAILED') return;
    if (job.status === 'RUNNING' && job.startedAt && Date.now() - job.startedAt.getTime() < 60_000) {
      // Posible reintento tras caída del worker: se permite continuar (los
      // SKU ya insertados se marcarán como skipped, no duplicados).
    }

    const startedAt = new Date();
    await this.jobs.update(job.id, { status: 'RUNNING', startedAt, error: null, finishedAt: null });

    const failedRows: Array<Record<string, unknown>> = [];
    const storedErrors: Array<Record<string, unknown>> = [];
    let processed = 0;
    let inserted = 0;
    let skipped = 0;
    let invalid = 0;

    try {
      // 1) Validar el lote completo en memoria (reglas + duplicados dentro del
      //    archivo). La existencia en DB se valida por chunk dentro del worker
      //    (la importación no sobrescribe SKU existentes → skipped).
      const allRows: RawProductRow[] = [];
      const links: Array<RowIssueLink | undefined> = [];
      let offset = 0;
      const pageSize = 1000;
      for (; ;) {
        const page: Array<{ idx: number; sku: string | null; name: string | null; description: string | null; priceCents: number | null; stock: number | null; minStock: number | null; link: RowIssueLink | null }> =
          await this.dataSource.query(
            'SELECT idx, sku, name, description, price_cents AS "priceCents", stock, min_stock AS "minStock", link FROM erp_import_job_rows WHERE job_id = $1 ORDER BY idx ASC LIMIT $2 OFFSET $3',
            [job.id, pageSize, offset],
          );
        if (page.length === 0) break;
        for (const r of page) {
          allRows.push({
            sku: r.sku,
            name: r.name,
            description: r.description,
            priceCents: r.priceCents,
            stock: r.stock,
            minStock: r.minStock,
          });
          links.push(r.link ?? undefined);
        }
        offset += page.length;
        if (page.length < pageSize) break;
      }

      const validation = validateProductRows({ rows: allRows, links });
      const chunk = chunkSize();

      // 2) Insertar en chunks (un INSERT batch por chunk, producto + movimiento
      //    IN en la misma transacción).
      const validRows: ValidatedProductRow[] = validation.rows.filter((r) => r.valid && r.data).map((r) => r.data!);

      // Si el modo es all_or_nothing y hay errores de formato/duplicados, no se
      // inserta nada: el usuario corrige su archivo.
      if (job.mode === 'all_or_nothing' && !validation.ok) {
        for (const r of validation.rows.filter((x) => !x.valid)) {
          failedRows.push({
            index: r.index,
            sku: r.sku,
            errors: r.errors,
            ...(r.link ? { link: r.link } : {}),
          });
        }
        processed = allRows.length;
        invalid = validation.invalidCount;
        await this.jobs.update(job.id, {
          status: 'FAILED',
          totalRows: allRows.length,
          processedRows: processed,
          invalidRows: invalid,
          errorsJson: failedRows.slice(0, MAX_ERRORS_STORED),
          error: `Validación fallida: ${validation.invalidCount} fila(s) con errores. No se importó nada (modo all-or-nothing).`,
          finishedAt: new Date(),
        });
        return;
      }

      // F0-05 (H6): all_or_nothing usa UNA sola llamada a bulkCreate (una única
      // transacción: si falla cualquier chunk se revierte todo). valid_only va
      // por chunks para acotar memoria/tiempo y conservar progreso.
      const bulkChunks = job.mode === 'all_or_nothing'
        ? [validRows]
        : Array.from({ length: Math.ceil(validRows.length / chunk) }, (_, i) =>
            validRows.slice(i * chunk, (i + 1) * chunk),
          );
      for (const part of bulkChunks) {
        if (part.length === 0) continue;
        const res = await this.products.bulkCreate(part, job.createdBy, {
          chunkSize: part.length,
          reason: job.fileName ? `Importación masiva (${job.fileName})` : 'Importación masiva',
        });
        inserted += res.inserted;
        skipped += res.skipped;
        processed = Math.min(allRows.length, processed + part.length);
        await this.jobs.update(job.id, { processedRows: processed, insertedRows: inserted, skippedRows: skipped });
      }

      if (job.mode !== 'all_or_nothing') {
        for (const r of validation.rows.filter((x) => !x.valid)) {
          failedRows.push({
            index: r.index,
            sku: r.sku,
            errors: r.errors,
            ...(r.link ? { link: r.link } : {}),
          });
        }
        storedErrors.push(...failedRows.slice(0, MAX_ERRORS_STORED));
        invalid = validation.invalidCount;
      }
      processed = allRows.length;

      const status: ImportJobStatus =
        invalid > 0 || skipped > 0 ? 'DONE_WITH_ERRORS' : 'DONE';
      await this.jobs.update(job.id, {
        status,
        processedRows: processed,
        insertedRows: inserted,
        skippedRows: skipped,
        invalidRows: invalid,
        errorsJson: storedErrors.length ? storedErrors : failedRows.slice(0, MAX_ERRORS_STORED),
        finishedAt: new Date(),
      });

      await this.audit.record({
        userId: job.createdBy,
        action: 'PRODUCT_BULK_IMPORT',
        entity: 'product',
        entityId: null,
        payload: {
          jobId: job.id,
          fileName: job.fileName,
          mode: job.mode,
          totalRows: allRows.length,
          inserted,
          skipped,
          invalid,
        },
      });
      // F2-04: aviso al relay tras el commit de la importación (no espera al barrido).
      this.audit.kick();
      this.logger.log(
        { importJobId: job.id, requestId, attempt, status, inserted, skipped, invalid },
        'Importación masiva terminada',
      );
    } catch (err) {
      const message = (err as Error).message ?? 'Error inesperado';
      this.logger.error(
        {
          importJobId: job.id,
          requestId,
          attempt,
          maxAttempts: this.maxAttempts(),
          err: err instanceof Error ? err : undefined,
        },
        `Importación masiva #${job.id} falló (intento ${attempt}/${this.maxAttempts()}): ${message}`,
      );
      // F0-05 (H6): un error técnico NO marca FAILED si quedan reintentos:
      // vuelve a PENDING (BullMQ reencola con backoff) y el reintento reanuda
      // el trabajo (los SKU ya insertados cuentan como skipped). FAILED solo
      // para el último intento.
      const finalFailure = attempt >= this.maxAttempts();
      // F2-05: solo los fallos definitivos por causa técnica cuentan en la
      // métrica de §8 (razón acotada: sin datos del archivo ni de negocio).
      if (finalFailure) recordImportFailure(classifyImportFailure(err));
      await this.jobs.update(job.id, {
        status: finalFailure ? 'FAILED' : 'PENDING',
        processedRows: processed,
        insertedRows: inserted,
        skippedRows: skipped,
        invalidRows: invalid,
        errorsJson: storedErrors.slice(0, MAX_ERRORS_STORED),
        error: message,
        finishedAt: finalFailure ? new Date() : null,
      });
      // Lanza para que BullMQ aplique backoff/reintento.
      throw err;
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  private assertRowLimit(count: number): void {
    if (count > PRODUCT_BULK_MAX_ROWS) {
      throw new BadRequestException(
        `El archivo supera el máximo permitido de ${PRODUCT_BULK_MAX_ROWS.toLocaleString()} filas por importación`,
      );
    }
  }

  private toIntOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'boolean') return null;
    if (typeof value === 'number') return Number.isInteger(value) ? value : null;
    const raw = String(value).trim();
    if (!/^-?\d[\d.,]*$/.test(raw)) return null;
    const digitsOnly = raw.replace(/[.,](?=\d{3}(\D|$))/g, '');
    if (!/^-?\d+$/.test(digitsOnly)) return null;
    const parsed = Number(digitsOnly);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  private serialize(job: ErpImportJobEntity): Record<string, unknown> {
    return {
      id: job.id,
      status: job.status,
      mode: job.mode,
      fileName: job.fileName,
      totalRows: job.totalRows,
      processedRows: job.processedRows,
      insertedRows: job.insertedRows,
      skippedRows: job.skippedRows,
      invalidRows: job.invalidRows,
      errors: Array.isArray(job.errorsJson) ? job.errorsJson : [],
      error: job.error,
      createdBy: job.createdBy,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    };
  }
}

/**
 * F2-05: causa acotada de un fallo técnico de importación para la métrica
 * `erp.import.failures` (sin datos del archivo ni del negocio).
 */
export function classifyImportFailure(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (/statement timeout|timeout/i.test(message)) return 'timeout';
  if (/deadlock/i.test(message)) return 'deadlock';
  if (/duplicate key|unique constraint|23505/i.test(message)) return 'duplicate';
  if (/connection|ECONNREFUSED|ETIMEDOUT|ECONNRESET/i.test(message)) return 'connection';
  if (/memory|heap/i.test(message)) return 'memory';
  return 'unexpected';
}
