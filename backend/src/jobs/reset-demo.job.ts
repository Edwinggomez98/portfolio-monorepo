/**
 * Job de reset semanal de la demo del ERP (ERP.md §8).
 *
 * Se ejecuta con:
 *   - desarrollo: `npm run erp:reset` (ts-node scripts/reset-demo.ts)
 *   - producción local/compilado: `node dist/jobs/reset-demo.job.js`
 *   - cron: ver backend/scripts/reset-demo.cron
 *
 * Reutiliza ErpResetService (mismo TRUNCATE + seed que el botón del admin),
 * por lo que el comportamiento es idéntico y no hay SQL duplicado.
 * Guardrails: se niega en NODE_ENV=production y si ALLOW_RESET!=true.
 */
import 'reflect-metadata';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { createBackupIfEnabled } from './backup-demo';

function loadEnv(): void {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const dotenv = require('dotenv') as { config: (opts?: { path?: string }) => void };
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
}

export interface ResetJobResult {
  ok: boolean;
  summary?: { users: number; products: number; orders: number };
  error?: string;
}

export async function runResetJob(): Promise<ResetJobResult> {
  loadEnv();

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Reset bloqueado: NODE_ENV=production');
  }
  if (process.env.ALLOW_RESET !== 'true') {
    throw new Error('Reset bloqueado: ALLOW_RESET!=true');
  }

  // 1) Backup lógico opcional ANTES de tocar la DB (si falla, no se resetea).
  const backup = await createBackupIfEnabled();
  if (!backup.skipped) {
    console.log(`Backup lógico creado: ${backup.path}`);
  }

  // Import tardío para que los guardrails corran antes de inicializar Nest/DB.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { AppModule } = require('../app.module');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { ErpResetService } = require('../infrastructure/modules/erp/erp-reset.service');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const reset = app.get(ErpResetService);
    return await reset.reset();
  } finally {
    await app.close();
  }
}

async function main(): Promise<void> {
  try {
    const result = await runResetJob();
    if (result.ok) {
      console.log(`Reset semanal de demo completado: ${JSON.stringify(result.summary ?? {})}`);
      process.exit(0);
    }
    console.error(`Reset semanal falló: ${result.error ?? 'error desconocido'}`);
    process.exit(1);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
}

if (require.main === module) {
  void main();
}
