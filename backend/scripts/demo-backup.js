#!/usr/bin/env node
/**
 * F2-06 · Backup lógico de la demo por conexión directa.
 *
 * Uso:
 *   DATABASE_URL=postgres://…  node backend/scripts/demo-backup.js [--out <archivo>]
 *
 * - Si `DATABASE_URL` pasa por un pooler (Neon `-pooler`, PgBouncer 6432), usa
 *   `DATABASE_URL_DIRECT` o `DB_DIRECT_HOST` para el dump (sesión directa).
 * - Sale con código 1 si `pg_dump` falla y nunca imprime la URL ni la contraseña.
 * - El dump se hace en formato «plain» (SQL) para poder restaurarlo con `psql`
 *   y validar el contenido (marcador de fin) antes de usarlo.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  buildDirectDatabaseUrl,
  sanitizeErrorMessage,
  splitUrlPassword,
} = require('../dist/jobs/backup-helpers');

const PG_DUMP_TIMEOUT_MS = Number(process.env.DEMO_BACKUP_TIMEOUT_MS || 10 * 60 * 1000);

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function main() {
  const sourceUrl = process.env.DATABASE_URL;
  if (!sourceUrl) {
    console.error('Falta DATABASE_URL (no se imprime por seguridad)');
    process.exit(2);
  }

  const outDir = path.resolve(process.env.DEMO_BACKUP_DIR || 'backups');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.resolve(arg('out') || path.join(outDir, `erp-demo-${timestamp()}.sql`));

  const directUrl = buildDirectDatabaseUrl(sourceUrl, {
    directUrl: process.env.DATABASE_URL_DIRECT,
    directHost: process.env.DB_DIRECT_HOST,
  });

  // La contraseña no viaja en argv (visible con `ps`): se pasa por PGPASSWORD.
  const { url: dbUrl, password } = splitUrlPassword(directUrl);
  const args = [
    '--format=plain',
    '--no-owner',
    '--no-privileges',
    '--no-comments',
    '--file',
    outFile,
    '--dbname',
    dbUrl,
  ];
  // `pg_dump` no lee sslmode de la query si no se le pasa por env; se respeta
  // PGSSLMODE del entorno y, si la URL lo pide, se fija.
  const env = { ...process.env };
  if (password && !env.PGPASSWORD) env.PGPASSWORD = password;
  if (!env.PGSSLMODE && /sslmode=(require|verify-ca|verify-full)/i.test(directUrl)) {
    env.PGSSLMODE = 'require';
  }
  env.PGCONNECT_TIMEOUT = env.PGCONNECT_TIMEOUT || '30';

  const result = spawnSync('pg_dump', args, {
    env,
    encoding: 'utf8',
    timeout: PG_DUMP_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) {
    console.error(sanitizeErrorMessage(`pg_dump no se pudo ejecutar: ${result.error.message}`));
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(
      sanitizeErrorMessage(`pg_dump falló (exit ${result.status}): ${(result.stderr || '').trim() || 'sin detalle'}`),
    );
    process.exit(1);
  }

  // Integridad mínima: el dump plain debe terminar con la marca de cierre.
  const stats = fs.statSync(outFile);
  const tail = fs
    .readFileSync(outFile)
    .subarray(Math.max(0, stats.size - 200))
    .toString('utf8');
  if (stats.size === 0 || !tail.includes('PostgreSQL database dump complete')) {
    console.error('El dump está incompleto (falta el marcador de fin de pg_dump)');
    process.exit(1);
  }
  if (result.stderr && result.stderr.trim()) {
    // pg_dump puede avisar de cosas no fatales; se registra sin credenciales.
    console.warn(sanitizeErrorMessage(`pg_dump avisos: ${result.stderr.trim()}`));
  }

  // Sólo se imprime la ruta del artefacto; DATABASE_URL nunca se imprime.
  console.log(`Backup OK: ${outFile} (${stats.size} bytes)`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `backup_file=${outFile}\n`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `backup_size=${stats.size}\n`);
  }
}

main();
