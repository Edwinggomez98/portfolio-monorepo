/**
 * Parser CSV en el navegador (RFC 4180 + BOM + comillas + saltos CRLF/LF).
 * Sin dependencias: para 60.000 filas (~6 MB) parsea en ~200 ms.
 */

export interface ParsedTable {
  header: string[];
  rows: string[][];
}

export function detectDelimiter(firstLine: string): string {
  const candidates = [';', ',', '\t', '|'];
  let best = ',';
  let bestCount = -1;
  for (const c of candidates) {
    const count = firstLine.split(c).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = c;
    }
  }
  // Si no hay ningún separador, el CSV de plantilla usa coma.
  return bestCount > 0 ? best : ',';
}

/** Parsea texto CSV a matriz (respetando comillas dobles y saltos de línea dentro de comillas). */
export function parseCsvMatrix(input: string, delimiter?: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = delimiter ?? detectDelimiter(text.split(/\r?\n/, 1)[0] ?? '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  // última celda / fila sin salto final
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Eliminar filas totalmente vacías al final
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === '')) {
    rows.pop();
  }
  return rows;
}

export function parseCsvTable(content: string): ParsedTable {
  const matrix = parseCsvMatrix(content);
  if (matrix.length === 0) return { header: [], rows: [] };
  const header = matrix[0].map((h) => h.trim());
  const rows = matrix.slice(1);
  return { header, rows };
}
