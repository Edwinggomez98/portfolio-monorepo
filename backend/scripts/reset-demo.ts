/**
 * Entrada para ejecutar el reset de demo en desarrollo:
 *   npm run erp:reset
 *
 * La lógica vive en src/jobs/reset-demo.job.ts y se compila a
 * dist/jobs/reset-demo.job.js para ejecuciones con `node` (cron).
 */
import { runResetJob } from '../src/jobs/reset-demo.job';

runResetJob()
  .then((result) => {
    if (result.ok) {
      console.log(`Reset semanal de demo completado: ${JSON.stringify(result.summary ?? {})}`);
      process.exit(0);
    }
    console.error(`Reset semanal falló: ${result.error ?? 'error desconocido'}`);
    process.exit(1);
  })
  .catch((err) => {
    console.error((err as Error).message);
    process.exit(2);
  });
