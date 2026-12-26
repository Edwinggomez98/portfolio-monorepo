/**
 * Validación y normalización PURA (sin Nest/TypeORM) de filas de importación
 * masiva de productos. La usan:
 * - el endpoint `POST /erp/products/bulk/validate` (validación en lote),
 * - el worker de importación (se re-valida en el servidor, nunca se confía en
 *   lo que validó el cliente),
 * - y la copia ejecutable del frontend (mismas reglas para validar localmente
 *   antes de subir; ver frontend/src/private/application/erp/products/bulk-import.validation.ts).
 *
 * Reglas (idénticas a CreateProductDto, ERP.md §4):
 * - sku: 1..40 chars, `^[A-Z0-9][A-Z0-9._-]*$` (se normaliza a MAYÚSCULAS).
 * - name: requerido, 1..200 chars.
 * - description: opcional, <= 2000 chars.
 * - priceCents: entero >= 0 (en la plantilla el usuario escribe PRECIO, no centavos).
 * - stock: entero >= 0.
 * - minStock: opcional, entero >= 0 (default 0).
 */

export const PRODUCT_SKU_REGEX = /^[A-Z0-9][A-Z0-9._-]*$/;
export const PRODUCT_BULK_MAX_ROWS = 100_000;

export interface RawProductRow {
  sku?: unknown;
  name?: unknown;
  description?: unknown;
  priceCents?: unknown;
  stock?: unknown;
  minStock?: unknown;
}

export interface ValidatedProductRow {
  sku: string;
  name: string;
  description: string | null;
  priceCents: number;
  stock: number;
  minStock: number;
}

export interface RowIssue {
  field: string;
  message: string;
}

export interface RowValidationResult {
  index: number;
  sku: string | null;
  valid: boolean;
  errors: RowIssue[];
  /** Fila normalizada cuando es válida. */
  data?: ValidatedProductRow;
  /**
   * Hipervínculo opcional de la fila en la hoja original (`archivo#Sheet1!A12`)
   * para que un XLSX puede resaltar la celda exacta con el error.
   */
  link?: RowIssueLink;
}

export interface RowIssueLink {
  sheet: string;
  column: string;
  row: number;
}

const trimStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/** Acepta entero, "1234", "1.234" (miles) o número de Excel. Devuelve null si no es entero. */
function parseIntStrict(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
    return value;
  }
  const raw = String(value).trim();
  if (!/^-?\d[\d.,]*$/.test(raw)) return null;
  // "1.234" / "1,234" como separador de miles (solo si el último grupo tiene 3 dígitos)
  const digitsOnly = raw.replace(/[.,](?=\d{3}(\D|$))/g, '');
  if (!/^-?\d+$/.test(digitsOnly)) return null;
  const parsed = Number(digitsOnly);
  if (!Number.isSafeInteger(parsed)) return null;
  return parsed;
}

/**
 * Valida una fila. `link` (si viene del parser XLSX) se adjunta a los errores.
 * Una fila sin sku/name/precio/stock (fila vacía al final de la hoja) se
 * reporta con errores para que el usuario la borre, NO se ignora en silencio.
 */
export function validateProductRow(
  raw: RawProductRow,
  index: number,
  link?: RowIssueLink,
): RowValidationResult {
  const errors: RowIssue[] = [];
  const sku = trimStr(raw.sku).toUpperCase();
  const name = trimStr(raw.name);
  const description = trimStr(raw.description);

  if (!sku) errors.push({ field: 'sku', message: 'SKU is required' });
  else if (sku.length > 40) errors.push({ field: 'sku', message: 'SKU must be at most 40 characters' });
  else if (!PRODUCT_SKU_REGEX.test(sku)) {
    errors.push({ field: 'sku', message: 'SKU only allows letters, numbers, dot, hyphen and underscore' });
  }

  if (!name) errors.push({ field: 'name', message: 'Name is required' });
  else if (name.length > 200) errors.push({ field: 'name', message: 'Name must be at most 200 characters' });

  if (description.length > 2000) {
    errors.push({ field: 'description', message: 'Description must be at most 2000 characters' });
  }

  const priceCents = parseIntStrict(raw.priceCents);
  if (priceCents === null) errors.push({ field: 'priceCents', message: 'Price must be an integer number of cents' });
  else if (priceCents < 0) errors.push({ field: 'priceCents', message: 'Price cannot be negative' });
  else if (priceCents > 2_147_483_647) errors.push({ field: 'priceCents', message: 'Price is too large' });

  const stock = parseIntStrict(raw.stock);
  if (stock === null) errors.push({ field: 'stock', message: 'Stock must be an integer' });
  else if (stock < 0) errors.push({ field: 'stock', message: 'Stock cannot be negative' });

  const minStockRaw = raw.minStock;
  const minStock =
    minStockRaw === undefined || minStockRaw === null || trimStr(minStockRaw) === ''
      ? 0
      : parseIntStrict(minStockRaw);
  if (minStock === null) errors.push({ field: 'minStock', message: 'Min stock must be an integer' });
  else if (minStock < 0) errors.push({ field: 'minStock', message: 'Min stock cannot be negative' });

  const valid = errors.length === 0;
  return {
    index,
    sku: sku || null,
    valid,
    errors,
    ...(link ? { link } : {}),
    ...(valid
      ? {
        data: {
          sku,
          name,
          description: description || null,
          priceCents: priceCents as number,
          stock: stock as number,
          minStock: minStock as number,
        },
      }
      : {}),
  };
}

export interface ValidateRowsInput {
  rows: RawProductRow[];
  /** Links opcionales por índice de fila (hoja/celda/linea original). */
  links?: Array<RowIssueLink | undefined>;
  /** Validación estructural previa (p. ej. columnas faltantes en la cabecera). */
  fileErrors?: Array<{ row?: number; field: string; message: string }>;
}

export interface ValidateRowsResult {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  fileErrors: Array<{ row?: number; field: string; message: string }>;
  rows: RowValidationResult[];
  /** true si se puede importar (`invalidCount === 0 && fileErrors.length === 0`). */
  ok: boolean;
}

/**
 * Valida un lote completo: valida cada fila y marca duplicados de SKU dentro
 * del archivo (la segunda aparición y siguientes son inválidas; la primera
 * conserva su validez). Los SKU que ya existen en la base de datos se
 * verifican aparte (requiere repositorio) en `ProductsUseCase.validateBulk`.
 */
export function validateProductRows(input: ValidateRowsInput): ValidateRowsResult {
  const rows = input.rows ?? [];
  const seen = new Map<string, number>();
  const results: RowValidationResult[] = [];
  let duplicateCount = 0;
  let validCount = 0;
  let invalidCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const result = validateProductRow(rows[i], i, input.links?.[i]);
    if (result.sku) {
      const first = seen.get(result.sku);
      if (first !== undefined) {
        duplicateCount += 1;
        result.valid = false;
        delete result.data;
        result.errors.push({
          field: 'sku',
          message: `Duplicate SKU in file (first at row ${first + 1})`,
        });
      } else {
        seen.set(result.sku, i);
      }
    }
    if (result.valid) validCount += 1;
    else invalidCount += 1;
    results.push(result);
  }

  const fileErrors = input.fileErrors ?? [];
  return {
    totalRows: rows.length,
    validCount,
    invalidCount,
    duplicateCount,
    fileErrors,
    rows: results,
    ok: results.length > 0 && invalidCount === 0 && fileErrors.length === 0,
  };
}

/**
 * Aplana las filas válidas de un lote manteniendo cada fila independiente para
 * que el worker pueda importar "lo válido" cuando el usuario lo pide.
 */
export function validRowsOf(rows: RawProductRow[]): ValidatedProductRow[] {
  const out: ValidatedProductRow[] = [];
  for (const r of validateProductRows({ rows }).rows) {
    if (r.valid && r.data) out.push(r.data);
  }
  return out;
}
