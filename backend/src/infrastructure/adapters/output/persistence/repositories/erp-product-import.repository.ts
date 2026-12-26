import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { ErpProductEntity } from '../entities/erp-product.entity';
import { ErpInventoryMoveEntity } from '../entities/erp-inventory-move.entity';
import {
  BulkInsertResult,
  ProductImportRepository,
} from '../../../../../application/ports/output/product-import-repository.port';
import { ValidatedProductRow } from '../../../../../application/use-cases/catalog/product-bulk.validator';

const DEFAULT_CHUNK_SIZE = 500;
const MAX_CHUNK_SIZE = 1000;

/**
 * Inserción masiva de productos (importación XLSX/CSV).
 *
 * Por qué no se reutiliza `create()` fila a fila:
 * - 60.000 productos = 60.000 transacciones y 120.000 statements; inviable.
 * - Aquí se hace UNA transacción y, dentro, lotes de hasta 1000 filas:
 *   1 SELECT de SKU existentes + 1 INSERT multi-fila de productos +
 *   1 INSERT multi-fila de movimientos IN. ~O(n/500) round-trips.
 *
 * Coherencia (ERP.md §4): cada producto con stock > 0 recibe su movimiento IN
 * inicial con `created_by` = usuario autenticado, en la MISMA transacción.
 * Si un lote choca con un SKU creado en paralelo (carrera), se reintenta ese
 * lote fila a fila marcando los conflictos como `skipped` en lugar de abortar
 * toda la importación.
 */
@Injectable()
export class TypeOrmProductImportRepository implements ProductImportRepository {
  constructor(private readonly dataSource: DataSource) { }

  async bulkCreate(
    rows: ValidatedProductRow[],
    createdBy: number,
    options?: { chunkSize?: number; reason?: string },
  ): Promise<BulkInsertResult> {
    const chunkSize = Math.min(
      Math.max(options?.chunkSize ?? DEFAULT_CHUNK_SIZE, 1),
      MAX_CHUNK_SIZE,
    );
    const reason = options?.reason ?? 'Importación masiva';
    const result: BulkInsertResult = { inserted: 0, skipped: 0, invalid: 0 };

    if (rows.length === 0) return result;

    return this.dataSource.transaction(async (manager) => {
      // La importación de 60k filas puede tardar > 15 s (statement_timeout del
      // pool). Se amplía SOLO para esta transacción (SET LOCAL).
      const importTimeoutMs = Number(process.env.ERP_IMPORT_TXN_TIMEOUT_MS ?? 300_000);
      if (Number.isFinite(importTimeoutMs) && importTimeoutMs > 0) {
        try {
          await manager.query(`SET LOCAL statement_timeout = ${Math.trunc(importTimeoutMs)}`);
        } catch {
          // pg-mem no soporta SET LOCAL statement_timeout; en Postgres sí.
        }
      }
      for (let start = 0; start < rows.length; start += chunkSize) {
        const chunk = rows.slice(start, start + chunkSize);
        await this.insertChunk(manager, chunk, createdBy, reason, result);
      }
      return result;
    });
  }

  private async insertChunk(
    manager: EntityManager,
    chunk: ValidatedProductRow[],
    createdBy: number,
    reason: string,
    result: BulkInsertResult,
  ): Promise<void> {
    const productRepo = manager.getRepository(ErpProductEntity);
    const moveRepo = manager.getRepository(ErpInventoryMoveEntity);

    // Deduplicar dentro del lote (por si el llamador no lo hizo) y descartar
    // SKU ya existentes en la base.
    const bySku = new Map<string, ValidatedProductRow>();
    for (const row of chunk) {
      if (bySku.has(row.sku)) result.skipped += 1;
      else bySku.set(row.sku, row);
    }
    const skus = [...bySku.keys()];
    if (skus.length === 0) return;

    const existing = await productRepo.find({
      where: { sku: In(skus) },
      select: ['id', 'sku'],
    });
    for (const e of existing) {
      bySku.delete(e.sku);
      result.skipped += 1;
    }
    if (bySku.size === 0) return;

    const toInsert = [...bySku.values()];
    let inserted: Array<{ id: number; stock: number }>;
    try {
      inserted = await this.insertProducts(manager, toInsert);
    } catch (err) {
      // Carrera con otra importación/creación: puede ser un unique violation.
      // Se reintenta fila a fila para no abortar todo el lote.
      if (this.isUniqueViolation(err)) {
        inserted = [];
        for (const row of toInsert) {
          try {
            const [one] = await this.insertProducts(manager, [row]);
            inserted.push(one);
          } catch (inner) {
            if (this.isUniqueViolation(inner)) {
              result.skipped += 1;
            } else {
              throw inner;
            }
          }
        }
      } else {
        throw err;
      }
    }

    result.inserted += inserted.length;

    const moves = inserted
      .filter((p) => p.stock > 0)
      .map((p) =>
        moveRepo.create({
          productId: p.id,
          type: 'IN',
          qty: p.stock,
          reason,
          refOrderId: null,
          createdBy,
        }),
      );
    if (moves.length > 0) {
      await moveRepo.insert(moves);
    }
  }

  /** INSERT multi-fila con RETURNING id, stock (vía QueryBuilder, portable pg/pg-mem). */
  private async insertProducts(
    manager: EntityManager,
    rows: ValidatedProductRow[],
  ): Promise<Array<{ id: number; stock: number }>> {
    const values = rows.map((r) => ({
      sku: r.sku,
      name: r.name,
      description: r.description,
      priceCents: r.priceCents,
      stock: r.stock,
      minStock: r.minStock,
    }));
    const res = await manager
      .createQueryBuilder()
      .insert()
      .into(ErpProductEntity)
      .values(values)
      .returning(['id', 'stock'])
      .execute();
    const raw = (res.raw ?? res.generatedMaps ?? []) as Array<{ id: number | string; stock: number | string }>;
    return raw.map((r) => ({ id: Number(r.id), stock: Number(r.stock) }));
  }

  private isUniqueViolation(err: unknown): boolean {
    const e = err as { code?: string; driverError?: { code?: string }; message?: string };
    const code = e?.code ?? e?.driverError?.code;
    if (code === '23505') return true;
    return /duplicate key|unique constraint/i.test(e?.message ?? '');
  }
}
