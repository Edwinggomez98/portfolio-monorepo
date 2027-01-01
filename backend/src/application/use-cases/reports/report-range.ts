import { DomainValidationError } from '../../../domain/exceptions/domain.exceptions';

export const REPORT_TIMEZONE = 'Europe/Madrid';
export const REPORT_MAX_RANGE_DAYS = 90;
export const REPORT_DEFAULT_RANGE_DAYS = 30;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface DateParts {
  y: number;
  m: number;
  d: number;
}

function parseIsoDate(value: string): DateParts | null {
  const match = DATE_RE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return { y, m, d };
}

function formatIsoDate(parts: DateParts): string {
  const mm = String(parts.m).padStart(2, '0');
  const dd = String(parts.d).padStart(2, '0');
  return `${parts.y}-${mm}-${dd}`;
}

function addDays(value: string, delta: number): string {
  const parts = parseIsoDate(value);
  if (!parts) throw new DomainValidationError(`Fecha inválida: ${value}`);
  const date = new Date(Date.UTC(parts.y, parts.m - 1, parts.d + delta));
  return formatIsoDate({
    y: date.getUTCFullYear(),
    m: date.getUTCMonth() + 1,
    d: date.getUTCDate(),
  });
}

function diffDays(from: string, to: string): number {
  const a = parseIsoDate(from)!;
  const b = parseIsoDate(to)!;
  const start = Date.UTC(a.y, a.m - 1, a.d);
  const end = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((end - start) / 86_400_000);
}

/** Fecha actual (YYYY-MM-DD) en la zona horaria del reporte. */
export function todayInTimeZone(now: Date = new Date(), timeZone = REPORT_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Offset (ms) de la zona horaria respecto a UTC en un instante dado. */
function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Medianoche local (Europe/Madrid) de una fecha YYYY-MM-DD expresada en UTC naive. */
function localMidnightToUtcNaive(dateValue: string, timeZone = REPORT_TIMEZONE): string {
  const parts = parseIsoDate(dateValue);
  if (!parts) throw new DomainValidationError(`Fecha inválida: ${dateValue}`);
  const guess = Date.UTC(parts.y, parts.m - 1, parts.d, 0, 0, 0);
  // Dos iteraciones cubren cambios de horario de verano.
  let utcMs = guess - timeZoneOffsetMs(new Date(guess), timeZone);
  utcMs = guess - timeZoneOffsetMs(new Date(utcMs), timeZone);
  return new Date(utcMs).toISOString().slice(0, 19).replace('T', ' ');
}

export interface ResolvedReportRange {
  from: string;
  to: string;
  startUtc: string;
  endUtc: string;
  days: number;
}

/**
 * Resuelve y valida el rango del resumen:
 * - `from`/`to` en YYYY-MM-DD (Europe/Madrid), inclusivos.
 * - Por defecto: últimos 30 días terminando hoy (Europe/Madrid).
 * - Máximo 90 días; `from > to` → error de validación.
 */
export function resolveReportRange(
  input: { from?: string; to?: string },
  now: Date = new Date(),
  timeZone = REPORT_TIMEZONE,
): ResolvedReportRange {
  const to = input.to ?? todayInTimeZone(now, timeZone);
  const from = input.from ?? addDays(to, -(REPORT_DEFAULT_RANGE_DAYS - 1));

  if (!parseIsoDate(from)) {
    throw new DomainValidationError('from debe ser una fecha válida YYYY-MM-DD', { field: 'from' });
  }
  if (!parseIsoDate(to)) {
    throw new DomainValidationError('to debe ser una fecha válida YYYY-MM-DD', { field: 'to' });
  }
  if (from > to) {
    throw new DomainValidationError('from no puede ser posterior a to', { from, to });
  }
  const days = diffDays(from, to) + 1;
  if (days > REPORT_MAX_RANGE_DAYS) {
    throw new DomainValidationError(
      `El rango no puede superar ${REPORT_MAX_RANGE_DAYS} días`,
      { days, maxDays: REPORT_MAX_RANGE_DAYS },
    );
  }

  return {
    from,
    to,
    startUtc: localMidnightToUtcNaive(from, timeZone),
    endUtc: localMidnightToUtcNaive(addDays(to, 1), timeZone),
    days,
  };
}
