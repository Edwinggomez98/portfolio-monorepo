/**
 * Helpers compartidos por los scripts de mantenimiento de la demo (F2-06).
 *
 * - `isDirectHost`: decide si la conexión va directa al host o pasa por un
 *   pooler. `pg_dump` necesita sesión directa porque los poolers transaccionales
 *   (Neon `-pooler`, PgBouncer) no mantienen el estado de la sesión y el dump
 *   falla o queda incompleto.
 * - `buildDirectDatabaseUrl`: si la URL apunta a un host de pooler conocido,
 *   devuelve la misma URL con el host directo (si la variable lo indica). No
 *   registra ni imprime credenciales.
 * - `countsFingerprint`: huella estable de un mapa `tabla → filas` para comparar
 *   el origen y el restaurante en un test de restauración (C5.4).
 * - `assertDestinationAllowed`: guardrail de destino del reset. Además de
 *   `NODE_ENV=production` y `ALLOW_RESET!=true` (credenciales de la app), el
 *   destino de la BD debe coincidir (mismo host, puerto y base) con los que
 *   autorizó la persona mediante variables de entorno. Nunca imprime la URL.
 * - `sanitizeErrorMessage`: elimina cualquier URL o credencial antes de escribir
 *   un error en logs o en un artefacto.
 */

export interface DirectConnectionOptions {
  /** Host directo (sin pooler) para `pg_dump`, p. ej. `DATABASE_URL_DIRECT`. */
  directUrl?: string;
  /** Host directo alternativo a partir de la URL con pooler. */
  directHost?: string;
  /** Nombre de la base (para comparar destinos). */
  database?: string;
}

export interface Destination {
  host: string;
  port: string;
  database: string;
}

function safeParseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function firstValue(value: string | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return typeof parsed[0] === 'string' ? parsed[0] : '';
      }
      if (parsed && typeof parsed === 'object') {
        const values = Object.values(parsed as Record<string, unknown>);
        return typeof values[0] === 'string' ? (values[0] as string) : '';
      }
    } catch {
      return '';
    }
  }
  return trimmed;
}

/** ¿La URL de conexión le pide al driver TLS? (`sslmode=require`/`verify-*` o `ssl=true`). */
export function isSslRequested(url: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const explicit = firstValue(env.PGSSLMODE).toLowerCase();
  if (explicit === 'require' || explicit === 'verify-full' || explicit === 'verify-ca') {
    return true;
  }
  const parsed = safeParseUrl(url);
  if (!parsed) return false;
  const sslmode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  if (sslmode === 'require' || sslmode === 'verify-full' || sslmode === 'verify-ca') {
    return true;
  }
  const ssl = (parsed.searchParams.get('ssl') || '').toLowerCase();
  return ssl === 'true' || ssl === '1';
}

/**
 * Indica si una URL de conexión apunta a un pooler que impide sesión directa.
 * Se reconoce por sufijo `-pooler` en el host (Neon) o por el puerto de
 * PgBouncer (6432).
 */
export function isPoolerUrl(url: string): boolean {
  const parsed = safeParseUrl(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return /(^|\.)[a-z0-9-]+-pooler\./.test(host) || parsed.port === '6432';
}

/**
 * Devuelve la URL a usar para `pg_dump`. Prioridad:
 *   1. `directUrl` (p. ej. `DATABASE_URL_DIRECT`) si está definido.
 *   2. Si la URL principal pasa por pooler y hay `directHost`, reemplaza el host.
 *   3. URL principal.
 * No normaliza credenciales: se devuelve la URL tal cual, solo con el host
 * cambiado en el caso 2.
 */
export function buildDirectDatabaseUrl(
  databaseUrl: string,
  options: DirectConnectionOptions = {},
): string {
  if (options.directUrl) return options.directUrl;
  if (!options.directHost || !isPoolerUrl(databaseUrl)) return databaseUrl;
  const parsed = safeParseUrl(databaseUrl);
  if (!parsed) return databaseUrl;
  const host = options.directHost.replace(/^https?:\/\//, '');
  const hostOnly = host.replace(/\/.*$/, '');
  parsed.host = parsed.port ? `${hostOnly}:${parsed.port}` : hostOnly;
  return parsed.toString();
}

/**
 * Reemplaza la contraseña de la URL por `***` para pasarla a herramientas
 * externas (`pg_dump`) en argv, donde `ps` la mostraría. El resto de la URL
 * (usuario, host, base, query) se conserva.
 */
export function maskDatabaseUrl(url: string): string {
  const parsed = safeParseUrl(url);
  if (!parsed || !parsed.password) return url;
  const masked = new URL(url);
  masked.password = '***';
  return masked.toString();
}

/**
 * Para `pg_dump`/`psql`: quita la contraseña de la URL que va en argv (se ve
 * en `ps`) y la devuelve aparte para pasarla en `PGPASSWORD`. Si la URL no
 * lleva contraseña, devuelve `{ url }`.
 */
export function splitUrlPassword(url: string): { url: string; password?: string } {
  const parsed = safeParseUrl(url);
  if (!parsed || !parsed.password) return { url };
  return {
    url: maskDatabaseUrl(url),
    password: decodeURIComponent(parsed.password),
  };
}

/** Extrae host, puerto y base de una URL de conexión. Lanza si no es una URL de Postgres. */
export function parseDestination(url: string): Destination {
  const parsed = safeParseUrl(url);
  if (!parsed || !parsed.hostname) {
    throw new Error('URL de conexión inválida (se esperaba postgres://…)');
  }
  return {
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || '5432',
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'postgres',
  };
}

/**
 * Compara dos destinos ignorando mayúsculas. Devuelve `null` si coinciden o
 * una descripción corta (sin credenciales) de la diferencia.
 */
export function describeDestinationMismatch(expected: Destination, actual: Destination): string | null {
  const diffs: string[] = [];
  if (expected.host !== actual.host) diffs.push('host');
  if (expected.port !== actual.port) diffs.push('puerto');
  if (expected.database !== actual.database) diffs.push('base de datos');
  return diffs.length > 0 ? `no coincide el ${diffs.join(', ')}` : null;
}

/**
 * Guardrail de destino del reset (F2-06). La BD sobre la que se ejecuta el
 * reset debe ser exactamente la autorizada en `ERP_RESET_DB_HOST`,
 * `ERP_RESET_DB_PORT` y `ERP_RESET_DB_NAME`. Compara solo host/puerto/base y
 * nunca incluye la URL completa en el mensaje.
 */
export function assertDestinationAllowed(
  actualUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Destination {
  const actual = parseDestination(actualUrl);
  const expectedHost = (env.ERP_RESET_DB_HOST || '').trim().toLowerCase();
  const expectedPort = (env.ERP_RESET_DB_PORT || '').trim();
  const expectedDatabase = (env.ERP_RESET_DB_NAME || '').trim().toLowerCase();

  if (!expectedHost || !expectedPort || !expectedDatabase) {
    throw new Error(
      'Reset bloqueado: destino no autorizado (faltan ERP_RESET_DB_HOST/PORT/NAME)',
    );
  }
  const expected: Destination = {
    host: expectedHost,
    port: expectedPort,
    database: expectedDatabase,
  };
  const mismatch = describeDestinationMismatch(expected, actual);
  if (mismatch) {
    throw new Error(`Reset bloqueado: el destino de la BD ${mismatch} con el autorizado`);
  }
  return actual;
}

/** Huella estable `tabla:filas` para comparar origen y restauración. */
export function countsFingerprint(counts: Record<string, number>): string {
  return Object.keys(counts)
    .sort()
    .map((table) => `${table}:${counts[table]}`)
    .join('|');
}

/**
 * Elimina URLs de conexión y credenciales de un mensaje de error antes de
 * escribirlo en logs o artefactos. Cubre `postgres://user:pass@host/...`,
 * `password=...` y parámetros de query sensibles.
 */
export function sanitizeErrorMessage(message: string): string {
  return String(message ?? '')
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, 'postgres://***')
    .replace(/(password|passwd|pwd|secret|token)=([^\s&;]+)/gi, '$1=***')
    .replace(/(PGPASSWORD|DATABASE_URL|DIRECT_URL)\s*=\s*\S+/gi, '$1=***');
}

export interface TableCounts {
  [table: string]: number;
}

/** Tablas de la demo que se comparan entre origen y restauración. */
export const DEMO_TABLES: readonly string[] = [
  'erp_users',
  'erp_products',
  'erp_orders',
  'erp_order_items',
  'erp_invoices',
  'erp_inventory_moves',
  'erp_audit_log',
  'erp_audit_outbox',
  'erp_sessions',
  'erp_import_jobs',
  'erp_import_job_rows',
  'erp_idempotency_keys',
  'erp_job_runs',
];

/**
 * Compara conteos de origen y restauración. Devuelve una lista de diferencias
 * legibles (`tabla: origen=x, restaurada=y`). Lista vacía = OK.
 */
export function diffCounts(source: TableCounts, restored: TableCounts): string[] {
  const diffs: string[] = [];
  const tables = new Set([...Object.keys(source), ...Object.keys(restored)]);
  for (const table of [...tables].sort()) {
    const a = source[table] ?? -1;
    const b = restored[table] ?? -1;
    if (a !== b) diffs.push(`${table}: origen=${a}, restaurada=${b}`);
  }
  return diffs;
}
