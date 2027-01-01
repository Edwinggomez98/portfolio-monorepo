#!/usr/bin/env node
/**
 * F2-06 · Mantenimiento semanal de la demo: reset con guardrails y backup
 * previo. Es el único punto de entrada que usa el workflow
 * `.github/workflows/demo-maintenance.yml` (y también `reset-demo.cron`).
 *
 * Uso:
 *   DATABASE_URL=postgres://…           (BD de la demo; directa o por pooler)
 *   DATABASE_URL_DIRECT=postgres://…    (opcional: conexión directa para pg_dump)
 *   ERP_RESET_DB_HOST=… ERP_RESET_DB_PORT=5432 ERP_RESET_DB_NAME=…
 *     (destino autorizado: si difiere del real, NO se resetea)
 *   DEMO_RESET_CONFIRM=confirm           (exigido por el workflow con environment protegido)
 *   ALLOW_RESET=true NODE_ENV=demo DB_SYNCHRONIZE=false
 *   node backend/scripts/demo-maintenance.js
 *
 * Nunca imprime la URL ni credenciales: los errores se sanean con
 * `sanitizeErrorMessage` antes de escribirlos.
 */
const { spawnSync } = require('child_process');
const path = require('path');
const {
  assertDestinationAllowed,
  parseDestination,
  sanitizeErrorMessage,
} = require('../dist/jobs/backup-helpers');

const BACKEND = path.resolve(__dirname, '..');
const RESET_JOB = path.join(BACKEND, 'dist', 'jobs', 'reset-demo.job.js');

function log(message) {
  // Los mensajes ya pasan por sanitizeErrorMessage antes de llegar aquí.
  console.log(sanitizeErrorMessage(message));
}

function fail(message, code = 1) {
  console.error(sanitizeErrorMessage(message));
  process.exit(code);
}

function checkGuardrails() {
  if (process.env.NODE_ENV === 'production') {
    fail('Reset bloqueado: NODE_ENV=production');
  }
  if (process.env.ALLOW_RESET !== 'true') {
    fail('Reset bloqueado: ALLOW_RESET!=true');
  }
  if (process.env.DEMO_RESET_CONFIRM !== 'confirm') {
    fail('Reset bloqueado: falta DEMO_RESET_CONFIRM=confirm');
  }
  if (process.env.DB_SYNCHRONIZE === 'true') {
    fail('Reset bloqueado: DB_SYNCHRONIZE debe ser false (la demo no debe alterar el esquema)');
  }
  const url = process.env.DATABASE_URL;
  if (!url) fail('Reset bloqueado: DATABASE_URL no definida');
  try {
    const dest = assertDestinationAllowed(url, process.env);
    // Se registra solo el destino, jamás la URL con credenciales.
    log(`Destino autorizado: ${dest.host}:${dest.port}/${dest.database}`);
  } catch (err) {
    fail(err.message);
  }
}

function runResetJob() {
  const result = spawnSync(process.execPath, [RESET_JOB], {
    cwd: BACKEND,
    env: {
      ...process.env,
      // Garantiza los flags que exige el guardrail aunque el entorno los traiga vacíos.
      ALLOW_RESET: 'true',
      NODE_ENV: process.env.NODE_ENV || 'demo',
      DB_SYNCHRONIZE: 'false',
    },
    encoding: 'utf8',
    timeout: Number(process.env.DEMO_RESET_TIMEOUT_MS || 15 * 60 * 1000),
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(sanitizeErrorMessage(result.stdout));
  if (result.stderr) process.stderr.write(sanitizeErrorMessage(result.stderr));
  if (result.error) fail(`No se pudo ejecutar el job de reset: ${result.error.message}`);
  if (result.status !== 0) {
    fail(`El job de reset falló (exit ${result.status ?? 'señal'})`);
  }
}

function main() {
  checkGuardrails();
  const dest = parseDestination(process.env.DATABASE_URL);
  log(`Reset de demo contra ${dest.host}:${dest.port}/${dest.database} (NODE_ENV=${process.env.NODE_ENV || 'demo'})`);
  runResetJob();
  log('Mantenimiento semanal completado.');
}

try {
  main();
} catch (err) {
  fail((err && err.message) || String(err));
}
