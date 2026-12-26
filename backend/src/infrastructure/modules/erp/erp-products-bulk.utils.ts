/**
 * Generación de la plantilla XLSX de importación de productos SIN dependencias.
 *
 * Un .xlsx es un ZIP con XML adentro. Aquí se escribe un ZIP "stored" (sin
 * compresión) con las 3 partes mínimas que Excel/LibreOffice/Google Sheets
 * abren sin protestar:
 *   - [Content_Types].xml
 *   - _rels/.rels
 *   - xl/workbook.xml
 *   - xl/_rels/workbook.xml.rels
 *   - xl/styles.xml (negrita para cabecera)
 *   - xl/worksheets/sheet1.xml (datos)
 *   - xl/worksheets/sheet2.xml (instrucciones)
 *
 * Motivo de hacerlo a mano: la plantilla se descarga como blob estático; no
 * vale la pena traer `exceljs` (≈1 MB + deps nativas) al backend por 1 sheet.
 * Si en el futuro se necesita formato condicional/validación de datos se
 * cambia a exceljs manteniendo el mismo endpoint.
 */

const enc = new TextEncoder();

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** CRC32 (IEEE 802.3) para el ZIP. */
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    let c = (crc ^ data[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** ZIP mínimo (método 0 = stored), suficiente para XLSX. */
function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.forEach((b, i) => local.writeUInt8(b, 30 + i));

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.forEach((b, i) => central.writeUInt8(b, 46 + i));

    locals.push(local, Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength));
    centrals.push(central);
    offset += local.length + size;
  }

  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, end]);
}

function colLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

interface Cell {
  /** string, number o null (vacío). */
  value: string | number | null;
  style?: number;
}

function sheetXml(rows: Cell[][], widths: number[] = []): string {
  const colsXml = widths.length
    ? `<cols>${widths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('')}</cols>`
    : '';
  const rowsXml = rows
    .map((cells, r) => {
      const cellsXml = cells
        .map((cell, c) => {
          const ref = `${colLetter(c)}${r + 1}`;
          const style = cell.style ? ` s="${cell.style}"` : '';
          if (cell.value === null || cell.value === undefined || cell.value === '') {
            return `<c r="${ref}"${style}/>`;
          }
          if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
            return `<c r="${ref}"${style}><v>${cell.value}</v></c>`;
          }
          return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(
            String(cell.value),
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cellsXml}</row>`;
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetViews><sheetView workbookViewId="0"/></sheetViews>` +
    colsXml +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  '</Types>';

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '</Relationships>';

const WORKBOOK =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<sheets>' +
  '<sheet name="Products" sheetId="1" r:id="rId1"/>' +
  '<sheet name="Instructions" sheetId="2" r:id="rId2"/>' +
  '</sheets>' +
  '</workbook>';

const WORKBOOK_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
  '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  '</Relationships>';

// Estilo 0 = normal, estilo 1 = negrita (cabecera).
const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/** Cabecera de la hoja "Products" — debe coincidir con lo que lee el frontend. */
export const PRODUCT_TEMPLATE_HEADERS = [
  'SKU',
  'NAME',
  'DESCRIPTION',
  'PRICE_CENTS',
  'STOCK',
  'MIN_STOCK',
  'PRICE',
] as const;

const SAMPLE_ROWS: Array<Array<string | number>> = [
  ['SKU-0001', 'Sample product A', 'Optional description', 125000, 10, 2, 1250.0],
  ['SKU-0002', 'Sample product B', '', 4599, 0, 1, 45.99],
];

const INSTRUCTIONS_ROWS: Cell[][] = [
  [{ value: 'Product bulk import — template instructions', style: 1 }],
  [{ value: '' }],
  [{ value: 'Sheet "Products": one product per row, starting at row 2 (row 1 is the header).', style: 1 }],
  [{ value: 'Do NOT rename or reorder the header columns.' }],
  [{ value: '' }],
  [{ value: 'Column', style: 1 }, { value: 'Required', style: 1 }, { value: 'Rules', style: 1 }],
  [{ value: 'SKU' }, { value: 'Yes' }, { value: '1–40 chars. Letters, numbers, dot, hyphen, underscore. Uppercased. Must be unique (in file and catalog).' }],
  [{ value: 'NAME' }, { value: 'Yes' }, { value: '1–200 chars.' }],
  [{ value: 'DESCRIPTION' }, { value: 'No' }, { value: 'Up to 2000 chars.' }],
  [{ value: 'PRICE_CENTS' }, { value: 'Yes*' }, { value: 'Integer >= 0, in cents (e.g. 125000 = 1250.00). *Or fill PRICE instead.' }],
  [{ value: 'STOCK' }, { value: 'Yes' }, { value: 'Integer >= 0. Recorded as initial IN movement in inventory ledger.' }],
  [{ value: 'MIN_STOCK' }, { value: 'No' }, { value: 'Integer >= 0. Default 0.' }],
  [{ value: 'PRICE' }, { value: 'No' }, { value: 'Decimal amount (e.g. 1250.00). If provided and PRICE_CENTS is blank, used as cents = round(PRICE x 100).' }],
  [{ value: '' }],
  [{ value: 'Limits', style: 1 }],
  [{ value: 'Max rows per import: 60,000 (expandable to 100,000). Rows are validated locally in your browser first.' }],
  [{ value: 'Existing SKUs are skipped (never overwritten). All-or-nothing mode: if any row is invalid, nothing is imported.' }],
];

/** Construye el XLSX de plantilla (cabecera + 2 filas de ejemplo + instrucciones). */
export function buildProductsTemplateXlsx(): Buffer {
  const header: Cell[] = PRODUCT_TEMPLATE_HEADERS.map((h) => ({ value: h, style: 1 }));
  const dataRows: Cell[][] = [
    header,
    ...SAMPLE_ROWS.map((r) => r.map((v) => ({ value: v as string | number }))),
  ];
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: enc.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: enc.encode(ROOT_RELS) },
    { name: 'xl/workbook.xml', data: enc.encode(WORKBOOK) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(WORKBOOK_RELS) },
    { name: 'xl/styles.xml', data: enc.encode(STYLES) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheetXml(dataRows, [14, 30, 30, 14, 10, 12, 12])) },
    { name: 'xl/worksheets/sheet2.xml', data: enc.encode(sheetXml(INSTRUCTIONS_ROWS, [24, 10, 100])) },
  ];
  return buildZip(entries);
}

/** CSV mínimo (descarga alternativa si el navegador no maneja XLSX). */
export function buildProductsTemplateCsv(): string {
  const lines = [PRODUCT_TEMPLATE_HEADERS.join(','), ...SAMPLE_ROWS.map((r) => r.join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
