#!/usr/bin/env node
/**
 * F2-06 · Test de restauración contra un Postgres temporal y comparación de
 * conteos con el origen. Es la prueba de que el backup se puede recuperar: si
 * la restauración o los conteos no cuadran, el job de mantenimiento NO resetea.
 *
 * Uso:
 *   TARGET_URL=postgres://…restore…   (Postgres temporal, vacío o recién creado)
 *   SOURCE_DATABASE_URL=postgres://…  (BD de demo de la que se copiaron los datos)
 *   node backend/scripts/demo-restore.js --dump backups/erp-demo.sql --report backups/report.json
 *
 * - Nunca imprime las URLs ni credenciales.
 * - La comparación es por tabla (ver DEMO_TABLES en backup-helpers.ts). Se
 *   asume que el origen no cambia entre el dump y esta comparación (la demo es
 *   de un solo usuario; el test corre en segundos).
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const {
  DEMO_TABLES,
  countsFingerprint,
  diffCounts,
  sanitizeErrorMessage,
  splitUrlPassword,
} = require('../dist/jobs/backup-helpers');

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function tableCounts(url, tables) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 15000 });
  await client.connect();
  try {
    const counts = {};
    for (const table of tables) {
      const result = await client.query(
        `SELECT COUNT(*)::int AS count FROM "${table}"`,
      );
      counts[table] = Number(result.rows[0]?.count ?? 0);
    }
    return counts;
  } finally {
    await client.end();
  }
}

function restoreDump(dumpFile, targetUrl) {
  // La contraseña no viaja en argv (se ve con `ps`): se pasa por PGPASSWORD.
  const { url, password } = splitUrlPassword(targetUrl);
  const env = { ...process.env, PGOPTIONS: '--client-min-messages=warning' };
  if (password && !env.PGPASSWORD) env.PGPASSWORD = password;
  const psql = spawnSync(
    'psql',
    [
      '--no-psqlrc',
      '--quiet',
      '--set',
      'ON_ERROR_STOP=1',
      '--dbname',
      url,
      '--file',
      dumpFile,
    ],
    {
      env,
      encoding: 'utf8',
      timeout: Number(process.env.DEMO_RESTORE_TIMEOUT_MS || 10 * 60 * 1000),
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (psql.error) {
    throw new Error(`psql no se pudo ejecutar: ${psql.error.message}`);
  }
  if (psql.status !== 0) {
    throw new Error(
      `psql falló restaurando el dump (exit ${psql.status}): ${(psql.stderr || '').trim().slice(0, 2000) || 'sin detalle'}`,
    );
  }
}

async function main() {
  const dumpFile = path.resolve(arg('dump') || '');
  const targetUrl = process.env.TARGET_URL;
  const sourceUrl = process.env.SOURCE_DATABASE_URL || process.env.DATABASE_URL;
  const reportFile = arg('report');

  if (!targetUrl || !sourceUrl || !arg('dump')) {
    console.error(
      'Uso: TARGET_URL=… SOURCE_DATABASE_URL=… node scripts/demo-restore.js --dump <archivo.sql> [--report <json>]',
    );
    process.exit(2);
  }
  if (!fs.existsSync(dumpFile)) {
    console.error(`No existe el dump: ${dumpFile}`);
    process.exit(2);
  }

  // 1) Restaurar el dump en el Postgres temporal.
  restoreDump(dumpFile, targetUrl);

  // 2) Comparar conteos origen vs restaurado.
  const source = await tableCounts(sourceUrl, DEMO_TABLES);
  const restored = await tableCounts(targetUrl, DEMO_TABLES);
  const diffs = diffCounts(source, restored);
  const fingerprint = countsFingerprint(restored);

  const report = {
    ok: diffs.length === 0,
    generatedAt: new Date().toISOString(),
    tables: DEMO_TABLES,
    source,
    restored,
    diffs,
    fingerprint,
  };

  if (reportFile) {
    fs.mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  }

  if (diffs.length > 0) {
    console.error('Conteos distintos tras restaurar (no se debe resetear):');
    for (const diff of diffs) console.error(` - ${diff}`);
    process.exit(1);
  }

  console.log(
    `Restauración verificada: ${DEMO_TABLES.length} tablas coinciden. Huella (tabla:filas): ${fingerprint}`,
  );
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `fingerprint=${fingerprint}\n`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `report_file=${path.resolve(reportFile || '')}\n`);
  }
}

main().catch((err) => {
  console.error(sanitizeErrorMessage((err && err.message) || String(err)));
  process.exit(1);
});
