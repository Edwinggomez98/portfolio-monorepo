import { ValidatedProductRow } from '../../use-cases/catalog/product-bulk.validator';

export const PRODUCT_IMPORT_REPOSITORY = Symbol('PRODUCT_IMPORT_REPOSITORY');

/**
 * Resultado de una importación masiva.
 * - `inserted`: filas nuevas creadas (producto + movimiento IN).
 * - `skipped`: SKU que ya existían en la base (no se tocan: la importación
 *   nunca sobrescribe catálogo existente; `onConflict: 'skip'`).
 * - `invalid`: filas descartadas por validación (solo cuando `partial=true`).
 */
export interface BulkInsertResult {
  inserted: number;
  skipped: number;
  invalid: number;
}

/**
 * Crea productos en lote a partir de filas YA validadas.
 * Contrato de implementación:
 * - Todo ocurre en una transacción (o por chunks si `partial=true`): cada
 *   producto se inserta con su movimiento IN inicial (stock > 0) en la misma
 *   transacción para que el libro mayor sea coherente (ERP.md §4).
 * - `created_by` del movimiento es el usuario autenticado.
 * - `onConflict: 'skip'` ignora SKU ya existentes (existente → skipped).
 * - `chunkSize` limita el tamaño de cada INSERT batch (60k filas no caben en
 *   un único statement; se hace en lotes de ~500-1000).
 */
export interface ProductImportRepository {
  bulkCreate(
    rows: ValidatedProductRow[],
    createdBy: number,
    options?: { chunkSize?: number; reason?: string },
  ): Promise<BulkInsertResult>;
}
