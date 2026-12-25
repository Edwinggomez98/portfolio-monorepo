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
import * as path from 'path';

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

  const backupDir = path.resolve(
    process.env.ERP_BACKUP_DIR || path.join(process.cwd(), 'backups'),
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
    args.push('--dbname', databaseUrl);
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
          `Backup lógico falló (pg_dump exit ${code}): ${stderr.trim() || 'sin detalle'}`,
        ),
      );
    });
  });

  return { skipped: false, path: outputPath };
}
