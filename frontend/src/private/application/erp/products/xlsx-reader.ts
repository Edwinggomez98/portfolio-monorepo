/**
 * Lector mínimo de XLSX/CSV 100% en el navegador (sin dependencias).
 *
 * Un .xlsx es un ZIP con XML dentro. Para validar LOCALMENTE el archivo antes
 * de subirlo no necesitamos un Excel completo: basta con:
 *   1. Leer el ZIP con la CompressionStream('deflate-raw') nativa del browser
 *      (Chrome/Edge 80+, Firefox 113+, Safari 16.4+) para descomprimir el XML.
 *   2. Parsear xl/workbook.xml + xl/_rels/workbook.xml.rels + xl/sharedStrings.xml
 *      + la primera hoja de datos (xl/worksheets/sheetN.xml).
 *   3. Devolver { header, rows, links } donde `links` lleva la referencia
 *      original de cada fila (hoja/fila) para poder señalar el error exacto.
 *
 * Si el navegador no soporta DecompressionStream (muy antiguo), se muestra un
 * error pidiendo usar Chrome/Edge/Firefox o exportar a CSV/descargar la
 * plantilla.
 */

export interface ParsedSheet {
  /** Cabeceras de la hoja (primera fila). */
  header: string[];
  /** Filas de datos como texto (sin la cabecera). */
  rows: string[][];
  /** Referencia original de cada fila de datos (hoja + número de fila 1-based). */
  links: Array<{ sheet: string; row: number }>;
  sheetName: string;
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const enc = new TextDecoder('utf-8');

/** Localiza el End Of Central Directory (firma 0x06054b50). */
function findEocd(view: DataView, length: number): number {
  const min = Math.max(0, length - 0xffff - 22);
  for (let i = length - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

function readZipEntries(buffer: ArrayBuffer): Map<string, ZipEntry> {
  const view = new DataView(buffer);
  const length = buffer.byteLength;
  const eocd = findEocd(view, length);
  if (eocd < 0) throw new Error('Archivo no es un XLSX/ZIP válido');
  const total = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map<string, ZipEntry>();

  for (let i = 0; i < total; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('Directorio central del ZIP corrupto');
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const name = enc.decode(new Uint8Array(buffer, offset + 46, nameLen));
    entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Extrae el contenido descomprimido de una entrada (método 0 = stored, 8 = deflate). */
async function extractEntry(buffer: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const view = new DataView(buffer);
  const off = entry.localHeaderOffset;
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const raw = new Uint8Array(buffer, dataStart, entry.compressedSize);

  if (entry.method === 0) {
    return enc.decode(raw);
  }
  if (entry.method !== 8) {
    throw new Error('Método de compresión XLSX no soportado');
  }
  const DS = (globalThis as unknown as { DecompressionStream?: new (format: string) => unknown })
    .DecompressionStream as (new (format: string) => { readable: ReadableStream<Uint8Array> }) | undefined;
  if (!DS) {
    throw new Error(
      'Tu navegador no puede descomprimir XLSX en local. Usa Chrome/Edge/Firefox actualizados o exporta a CSV.',
    );
  }
  const stream = new Blob([raw]).stream().pipeThrough(new DS('deflate-raw') as never);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array);
    total += (value as Uint8Array).length;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return enc.decode(out);
}

/** Parseo XML a DOM (DOMParser nativo). */
function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('XML interno del XLSX inválido');
  }
  return doc;
}

function readSharedStrings(doc: Document | null): string[] {
  if (!doc) return [];
  const out: string[] = [];
  const sis = doc.getElementsByTagName('si');
  for (let i = 0; i < sis.length; i++) {
    const si = sis[i];
    const texts = si.getElementsByTagName('t');
    let value = '';
    for (let t = 0; t < texts.length; t++) value += texts[t].textContent ?? '';
    out.push(value);
  }
  return out;
}

/** Convierte "BC12" → { col: 54, row: 12 (1-based) }. */
function parseCellRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase());
  if (!m) return { col: 0, row: 0 };
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

function colLetter(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

interface SheetRoute {
  name: string;
  path: string;
}

function resolveSheets(workbookDoc: Document, relsDoc: Document): SheetRoute[] {
  const rels = new Map<string, string>();
  const relEls = relsDoc.getElementsByTagName('Relationship');
  for (let i = 0; i < relEls.length; i++) {
    const id = relEls[i].getAttribute('Id');
    const target = relEls[i].getAttribute('Target');
    if (id && target) {
      // Target puede ser relativo ("worksheets/sheet1.xml") o absoluto ("/xl/worksheets/sheet1.xml")
      const normalized = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
      rels.set(id, normalized);
    }
  }
  const sheets: SheetRoute[] = [];
  const sheetEls = workbookDoc.getElementsByTagName('sheet');
  for (let i = 0; i < sheetEls.length; i++) {
    const el = sheetEls[i];
    const name = el.getAttribute('name') ?? `Sheet${i + 1}`;
    const rid =
      el.getAttribute('r:id') ??
      el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ??
      '';
    const path = rels.get(rid);
    if (path) sheets.push({ name, path });
  }
  return sheets;
}

interface SheetData {
  name: string;
  cells: Map<number, Map<number, string>>; // row(1-based) → col(0-based) → value
  maxRow: number;
}

function readSheet(doc: Document, name: string, shared: string[]): SheetData {
  const cells = new Map<number, Map<number, string>>();
  let maxRow = 0;
  const rowEls = doc.getElementsByTagName('row');
  for (let r = 0; r < rowEls.length; r++) {
    const rowEl = rowEls[r];
    const rowNum = Number(rowEl.getAttribute('r') ?? 0);
    const map = new Map<number, string>();
    const cellEls = rowEl.getElementsByTagName('c');
    for (let c = 0; c < cellEls.length; c++) {
      const cell = cellEls[c];
      const ref = cell.getAttribute('r');
      const type = cell.getAttribute('t');
      let value = '';
      if (type === 'inlineStr') {
        const is = cell.getElementsByTagName('t');
        for (let t = 0; t < is.length; t++) value += is[t].textContent ?? '';
      } else {
        const v = cell.getElementsByTagName('v')[0];
        const raw = v?.textContent ?? '';
        if (type === 's') {
          const idx = Number(raw);
          value = Number.isFinite(idx) ? (shared[idx] ?? '') : '';
        } else {
          value = raw;
        }
      }
      const { col } = ref ? parseCellRef(ref) : { col: map.size };
      if (value !== '') map.set(col, value);
    }
    if (map.size > 0 || rowNum > 0) {
      cells.set(rowNum, map);
      if (rowNum > maxRow) maxRow = rowNum;
    }
  }
  return { name, cells, maxRow };
}

/** Convierte la primera hoja con datos en ParsedSheet (cabecera + filas). */
function sheetToTable(sheet: SheetData): ParsedSheet {
  const headerRow = sheet.cells.get(1);
  const headerMap = headerRow ?? new Map<number, string>();
  let maxCol = 0;
  for (const c of headerMap.keys()) if (c > maxCol) maxCol = c;
  const header: string[] = [];
  for (let c = 0; c <= maxCol; c++) header.push((headerMap.get(c) ?? '').trim());

  const rows: string[][] = [];
  const links: Array<{ sheet: string; row: number }> = [];
  for (let r = 2; r <= sheet.maxRow; r++) {
    const rowMap = sheet.cells.get(r);
    if (!rowMap) continue;
    const row: string[] = [];
    for (let c = 0; c <= maxCol; c++) row.push((rowMap.get(c) ?? '').trim());
    // Ignorar filas totalmente vacías (Excel a veces deja filas con formato)
    if (row.every((v) => v === '')) continue;
    rows.push(row);
    links.push({ sheet: sheet.name, row: r });
  }
  return { header, rows, links, sheetName: sheet.name };
}

export function columnLetter(col: number): string {
  return colLetter(col);
}

/**
 * Parsea un .xlsx a matriz (cabecera + filas). Usa la primera hoja con datos
 * (normalmente "Products"); si la plantilla tiene la hoja de instrucciones
 * después, no la toca.
 */
export async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<ParsedSheet> {
  const entries = readZipEntries(buffer);
  const get = async (path: string): Promise<string | null> => {
    const e = entries.get(path);
    return e ? extractEntry(buffer, e) : null;
  };
  const workbookXml = await get('xl/workbook.xml');
  const relsXml = await get('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) {
    throw new Error('El archivo no es un XLSX válido (faltan metadatos del libro)');
  }
  const sharedXml = await get('xl/sharedStrings.xml');
  const shared = sharedXml ? readSharedStrings(parseXml(sharedXml)) : [];
  const sheets = resolveSheets(parseXml(workbookXml), parseXml(relsXml));
  if (sheets.length === 0) throw new Error('El XLSX no contiene hojas');

  // Preferir una hoja llamada "Products"; si no, la primera.
  const preferred = sheets.find((s) => /^products?$/i.test(s.name)) ?? sheets[0];
  const sheetXml = await get(preferred.path);
  if (!sheetXml) throw new Error(`No se pudo leer la hoja "${preferred.name}"`);
  const sheet = readSheet(parseXml(sheetXml), preferred.name, shared);
  return sheetToTable(sheet);
}
