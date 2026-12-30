import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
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
import { ErpAuditQueueService } from './erp-audit-queue.service';

export const IMPORT_JOB = 'erp.products.bulk_import';

/** Job en cola (BullMQ o cola en memoria): metadata del lote a procesar. */
export interface ImportJobPayload {
  importJobId: number;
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
export class ErpProductsBulkService {
  private readonly logger = new Logger(ErpProductsBulkService.name);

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

    await this.queue.enqueue(IMPORT_JOB, { importJobId: created.id } satisfies ImportJobPayload, `import-${created.id}`);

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
    await this.runImport(importJobId, attempt);
  }

  private maxAttempts(): number {
    const n = Number(process.env.ERP_QUEUE_ATTEMPTS ?? 3);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 3;
  }

  private async runImport(jobId: number, attempt: number): Promise<void> {
    const job = await this.jobs.findOneBy({ id: jobId });
    if (!job) {
      this.logger.warn(`Job de importación ${jobId} no existe`);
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
    } catch (err) {
      const message = (err as Error).message ?? 'Error inesperado';
      this.logger.error(`Importación masiva #${job.id} falló (intento ${attempt}/${this.maxAttempts()}): ${message}`);
      // F0-05 (H6): un error técnico NO marca FAILED si quedan reintentos:
      // vuelve a PENDING (BullMQ reencola con backoff) y el reintento reanuda
      // el trabajo (los SKU ya insertados cuentan como skipped). FAILED solo
      // para el último intento.
      await this.jobs.update(job.id, {
        status: attempt >= this.maxAttempts() ? 'FAILED' : 'PENDING',
        processedRows: processed,
        insertedRows: inserted,
        skippedRows: skipped,
        invalidRows: invalid,
        errorsJson: storedErrors.slice(0, MAX_ERRORS_STORED),
        error: message,
        finishedAt: attempt >= this.maxAttempts() ? new Date() : null,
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
