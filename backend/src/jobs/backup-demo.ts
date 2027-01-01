/**
 * Backup lógico previo al reset de demo (ERP.md §8, checklist §11 Operación).
 *
 * Se ejecuta antes del TRUNCATE + seed del job de reset cuando
 * `ERP_BACKUP_ENABLED=true`. Usa `pg_dump --format=custom`, que genera un
 * archivo restaurable con `pg_restore`.
 *
 * Si el backup está habilitado y falla, el reset se aborta: nunca se destruyen
 * datos de demo sin el respaldo lógico previo.
 */
import { spawn } from 'child_process';
import { mkdirSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildDirectDatabaseUrl, sanitizeErrorMessage, splitUrlPassword } from './backup-helpers';

export interface BackupResult {
  skipped: boolean;
  path?: string;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1';
}

export async function createBackupIfEnabled(): Promise<BackupResult> {
  if (process.env.ERP_BACKUP_ENABLED !== 'true') {
    return { skipped: true };
  }

  const rawDir = process.env.ERP_BACKUP_DIR || path.join(process.cwd(), 'backups');
  const backupDir = path.resolve(
    rawDir.startsWith('~') ? path.join(os.homedir(), rawDir.slice(1)) : rawDir,
  );
  mkdirSync(backupDir, { recursive: true });
  const outputPath = path.join(backupDir, `erp-demo-${timestamp()}.dump`);

  const args = [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    '--file',
    outputPath,
  ];
  const env: NodeJS.ProcessEnv = { ...process.env };

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    // F2-06: pg_dump exige sesión directa. Si la URL principal va por un pooler
    // (Neon `-pooler`, PgBouncer 6432), se usa DATABASE_URL_DIRECT o el host
    // directo configurado; la credencial nunca se imprime.
    const direct = buildDirectDatabaseUrl(databaseUrl, {
      directUrl: process.env.DATABASE_URL_DIRECT,
      directHost: process.env.DB_DIRECT_HOST,
    });
    // La contraseña no viaja en argv (visible con `ps`): se pasa por PGPASSWORD.
    const { url, password } = splitUrlPassword(direct);
    args.push('--dbname', url);
    if (password && !process.env.PGPASSWORD) env.PGPASSWORD = password;
    const sslmode = /[?&]sslmode=([^&]+)/i.exec(direct)?.[1];
    if (!env.PGSSLMODE && sslmode) env.PGSSLMODE = sslmode;
  } else {
    const host = process.env.DB_HOST || 'localhost';
    args.push(
      '--host',
      host,
      '--port',
      process.env.DB_PORT || '5432',
      '--username',
      process.env.DB_USERNAME || 'postgres',
      '--dbname',
      process.env.DB_NAME || 'portfolio_db',
    );
    if (process.env.DB_PASSWORD) {
      env.PGPASSWORD = process.env.DB_PASSWORD;
    }
    const useSsl =
      process.env.DB_SSL === 'true' ||
      !isLocalHost(host) ||
      host.includes('neon.tech');
    if (useSsl) env.PGSSLMODE = 'require';
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn('pg_dump', args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('Backup lógico abortado: timeout de pg_dump (5 min)'));
    }, 5 * 60 * 1000);

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err.code === 'ENOENT') {
        reject(
          new Error(
            'Backup lógico falló: pg_dump no está instalado o no está en PATH',
          ),
        );
        return;
      }
      reject(new Error(`Backup lógico falló: ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Backup lógico falló (pg_dump exit ${code}): ${sanitizeErrorMessage(stderr.trim()) || 'sin detalle'}`,
        ),
      );
    });
  });

  return { skipped: false, path: outputPath };
}
