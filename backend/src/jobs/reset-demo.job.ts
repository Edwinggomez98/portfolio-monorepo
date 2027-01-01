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
 * F2-06: si `ERP_RESET_DB_HOST/PORT/NAME` están definidos, el destino de la BD
 * debe coincidir exactamente (evita resetear la BD equivocada desde el cron).
 */
import 'reflect-metadata';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { createBackupIfEnabled } from './backup-demo';
import { assertDestinationAllowed, sanitizeErrorMessage } from './backup-helpers';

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

  // 0) Destino autorizado (opcional): si se configuró, la BD del job debe ser
  //    exactamente esa. Se comprueba antes del backup y antes de tocar nada.
  if (process.env.ERP_RESET_DB_HOST || process.env.ERP_RESET_DB_PORT || process.env.ERP_RESET_DB_NAME) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('Reset bloqueado: destino no autorizado (DATABASE_URL no definida)');
    }
    assertDestinationAllowed(url, process.env);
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
    console.error(`Reset semanal falló: ${sanitizeErrorMessage(result.error ?? 'error desconocido')}`);
    process.exit(1);
  } catch (err) {
    // Nunca se imprime la URL ni credenciales en el log del cron.
    console.error(sanitizeErrorMessage((err as Error).message));
    process.exit(2);
  }
}

if (require.main === module) {
  void main();
}
