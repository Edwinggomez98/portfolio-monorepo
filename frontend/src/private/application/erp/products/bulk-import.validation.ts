/**
 * Validación LOCAL de filas de importación masiva de productos.
 *
 * ⚠️ Copia deliberada de las reglas del backend
 * (backend/src/application/use-cases/catalog/product-bulk.validator.ts).
 * Motivación (ERP.md §15): con 60.000 filas no se puede esperar a subir todo
 * para enterarse de un SKU inválido en la fila 45.000. Las reglas se validan
 * en el navegador al momento de elegir el archivo; el backend SIEMPRE
 * re-valida (nunca se confía en el cliente).
 *
 * Si cambias una regla aquí, cámbiala también en el validator del backend
 * (ambos tienen las mismas pruebas en scripts/verify-erp.js).
 */

export const PRODUCT_SKU_REGEX = /^[A-Z0-9][A-Z0-9._-]*$/;
export const PRODUCT_BULK_MAX_ROWS = 100_000;

export interface BulkTemplateColumn {
  key: BulkColumnKey;
  header: string;
  required: boolean;
  description: string;
}

export type BulkColumnKey =
  | 'sku'
  | 'name'
  | 'description'
  | 'priceCents'
  | 'stock'
  | 'minStock'
  | 'price';

/** Columnas de la plantilla (mismo orden que PRODUCT_TEMPLATE_HEADERS del backend). */
export const BULK_TEMPLATE_COLUMNS: BulkTemplateColumn[] = [
  { key: 'sku', header: 'SKU', required: true, description: 'Unique product code. Letters, numbers, dot, hyphen, underscore (max 40).' },
  { key: 'name', header: 'NAME', required: true, description: 'Product name (1–200 chars).' },
  { key: 'description', header: 'DESCRIPTION', required: false, description: 'Optional description (max 2000 chars).' },
  { key: 'priceCents', header: 'PRICE_CENTS', required: false, description: 'Integer price in cents (125000 = 1250.00). Required unless PRICE is filled.' },
  { key: 'stock', header: 'STOCK', required: true, description: 'Initial stock, integer >= 0.' },
  { key: 'minStock', header: 'MIN_STOCK', required: false, description: 'Low-stock alert threshold, integer >= 0 (default 0).' },
  { key: 'price', header: 'PRICE', required: false, description: 'Decimal price (e.g. 1250.00). If PRICE_CENTS is blank, converted to cents.' },
];

export const BULK_REQUIRED_COLUMNS: BulkColumnKey[] = ['sku', 'name', 'stock'];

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

export interface RowIssueLink {
  sheet: string;
  column: string;
  row: number;
}

export interface RowValidationResult {
  /** Índice 0-based de la fila de datos (fila 2 de Excel cuando no hay huecos). */
  index: number;
  /** Número de fila original (1-based, incluye cabecera) si se conoce. */
  rowNumber: number;
  sku: string | null;
  name: string | null;
  valid: boolean;
  errors: RowIssue[];
  data?: ValidatedProductRow;
  link?: RowIssueLink;
}

export interface FileError {
  row?: number;
  field: string;
  message: string;
}

export interface LocalValidationResult {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  fileErrors: FileError[];
  rows: RowValidationResult[];
  ok: boolean;
  /** Errores por campo si la cabecera no trae las columnas obligatorias. */
  missingColumns: string[];
}

const trimStr = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** Acepta entero con separador de miles opcional ("1.234" / "1,234"). */
export function parseIntStrict(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && Number.isInteger(value) ? value : null;
  }
  const raw = String(value).trim();
  if (!/^-?\d[\d.,]*$/.test(raw)) return null;
  const digitsOnly = raw.replace(/[.,](?=\d{3}(\D|$))/g, '');
  if (!/^-?\d+$/.test(digitsOnly)) return null;
  const parsed = Number(digitsOnly);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Convierte un precio decimal ("12.50" o "12,50") a centavos. */
export function parsePriceToCents(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const raw = String(value).trim().replace(/\s/g, '');
  // "1.234,56" o "1,234.56" → quitar separador de miles; asumir punto o coma decimal.
  let normalized = raw;
  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // El último separador es el decimal.
    if (lastComma > lastDot) {
      normalized = raw.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = raw.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    normalized = raw.replace(',', '.');
  }
  if (!/^-?\d+(\.\d{1,4})?$/.test(normalized)) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/**
 * Mapea la cabecera del archivo a índices de columna. Acepta:
 * - el nombre exacto de la plantilla (SKU, NAME, PRICE_CENTS, PRICE, STOCK, MIN_STOCK, DESCRIPTION),
 * - alias habituales (código, nombre, precio, existencias, stock_minimo…),
 * - cualquier orden de columnas.
 * Devuelve errores estructurales si faltan columnas obligatorias o no
 * puede resolver PRICE_CENTS ni PRICE (necesita precio).
 */
export function mapHeader(header: string[]): {
  map: Partial<Record<BulkColumnKey, number>>;
  missingColumns: string[];
  fileErrors: FileError[];
} {
  const norm = (h: string) =>
    h
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^A-Z0-9_]/g, '');
  const aliases: Record<BulkColumnKey, string[]> = {
    sku: ['SKU', 'CODIGO', 'CODE', 'REFERENCIA', 'REF'],
    name: ['NAME', 'NOMBRE', 'PRODUCTO', 'PRODUCT', 'TITULO', 'TITLE', 'DESC'],
    description: ['DESCRIPTION', 'DESCRIPCION', 'DETALLE', 'DESC'],
    priceCents: ['PRICE_CENTS', 'PRECIO_CENTAVOS', 'PRICE_CENTS_'],
    stock: ['STOCK', 'EXISTENCIAS', 'CANTIDAD', 'QTY', 'INVENTORY'],
    minStock: ['MIN_STOCK', 'MINIMO', 'STOCK_MINIMO', 'MIN'],
    price: ['PRICE', 'PRECIO', 'PVP', 'COSTO', 'COST'],
  };

  const headers = header.map(norm);
  const map: Partial<Record<BulkColumnKey, number>> = {};
  const used = new Set<number>();
  const find = (candidates: string[]): number | undefined => {
    for (const cand of candidates) {
      const idx = headers.findIndex((h, i) => !used.has(i) && h === cand);
      if (idx >= 0) return idx;
    }
    return undefined;
  };

  // Primero las claves exactas de la plantilla para no confundir NAME con DESC.
  for (const key of ['sku', 'name', 'description', 'priceCents', 'stock', 'minStock', 'price'] as BulkColumnKey[]) {
    const idx = find(aliases[key]);
    if (idx !== undefined) {
      map[key] = idx;
      used.add(idx);
    }
  }

  const missingColumns: string[] = [];
  const fileErrors: FileError[] = [];

  for (const required of BULK_REQUIRED_COLUMNS) {
    if (map[required] === undefined) {
      const label = BULK_TEMPLATE_COLUMNS.find((c) => c.key === required)?.header ?? required;
      missingColumns.push(label);
      fileErrors.push({ row: 1, field: label, message: `Missing required column ${label}` });
    }
  }
  if (map.priceCents === undefined && map.price === undefined) {
    missingColumns.push('PRICE_CENTS');
    fileErrors.push({ row: 1, field: 'PRICE_CENTS', message: 'Missing required column PRICE_CENTS (or PRICE)' });
  }
  return { map, missingColumns, fileErrors };
}

/** Convierte una fila posicional (array) a objeto genérico usando el mapa de cabecera. */
export function rowArrayToRaw(row: string[], map: Partial<Record<BulkColumnKey, number>>): RawProductRow {
  const pick = (key: BulkColumnKey): string | undefined => {
    const idx = map[key];
    return idx === undefined ? undefined : row[idx];
  };
  let priceCents: unknown = pick('priceCents');
  if (priceCents === undefined || priceCents === null || trimStr(priceCents) === '') {
    const price = pick('price');
    if (price !== undefined && trimStr(price) !== '') {
      priceCents = parsePriceToCents(price) ?? price;
    }
  }
  return {
    sku: pick('sku'),
    name: pick('name'),
    description: pick('description'),
    priceCents,
    stock: pick('stock'),
    minStock: pick('minStock'),
  };
}

/** Valida una fila con las MISMAS reglas que CreateProductDto / validator del backend. */
export function validateProductRow(
  raw: RawProductRow,
  index: number,
  rowNumber: number,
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
    rowNumber,
    sku: sku || null,
    name: name || null,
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

export interface ValidateTableInput {
  header: string[];
  rows: string[][];
  /** Números de fila originales (Excel 1-based) por fila de datos. */
  rowNumbers?: number[];
  sheetName?: string;
}

/**
 * Flujo completo de validación LOCAL para el archivo elegido por el usuario:
 * 1) cabecera (columnas obligatorias), 2) cada fila, 3) duplicados dentro del archivo.
 */
export function validateTable(input: ValidateTableInput): LocalValidationResult {
  const { map, missingColumns, fileErrors } = mapHeader(input.header ?? []);
  const rows = input.rows ?? [];
  const sheetName = input.sheetName ?? 'Products';

  if (rows.length > PRODUCT_BULK_MAX_ROWS) {
    fileErrors.push({
      row: undefined,
      field: 'rows',
      message: `File has ${rows.length.toLocaleString()} rows; max is ${PRODUCT_BULK_MAX_ROWS.toLocaleString()} per import`,
    });
  }

  const results: RowValidationResult[] = [];
  const seen = new Map<string, number>();
  let duplicateCount = 0;

  if (missingColumns.length === 0) {
    for (let i = 0; i < rows.length; i++) {
      const raw = rowArrayToRaw(rows[i], map);
      const rowNumber = input.rowNumbers?.[i] ?? i + 2;
      const result = validateProductRow(raw, i, rowNumber);
      if (result.sku) {
        const first = seen.get(result.sku);
        if (first !== undefined) {
          duplicateCount += 1;
          result.valid = false;
          delete result.data;
          const firstRow = results[first]?.rowNumber ?? first + 2;
          result.errors.push({
            field: 'sku',
            message: `Duplicate SKU in file (first at row ${firstRow})`,
          });
        } else {
          seen.set(result.sku, i);
        }
      }
      const col = map['sku'];
      if (col !== undefined) {
        result.link = {
          sheet: sheetName,
          column: columnLetterFromIndex(col),
          row: rowNumber,
        };
      }
      results.push(result);
    }
  }

  const invalidCount = results.filter((r) => !r.valid).length;
  const validCount = results.length - invalidCount;
  return {
    totalRows: results.length,
    validCount,
    invalidCount,
    duplicateCount,
    fileErrors: [...fileErrors],
    rows: results,
    ok: results.length > 0 && invalidCount === 0 && fileErrors.length === 0,
    missingColumns,
  };
}

function columnLetterFromIndex(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
