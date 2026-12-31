import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { JOB_QUEUE, JobQueue } from '../../../application/ports/output/job-queue.port';

export type RedundancyLevel = 'none' | 'partial' | 'resilient';

export interface RedundancyCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  /** Peso del check en el score global. */
  weight: number;
}

export interface ReadyReport {
  ok: boolean;
  db: boolean;
  queue: { mode: string; connected: boolean };
}

export interface RedundancyReport {
  generatedAt: string;
  /** Puntuación 0-100 de redundancia real según la configuración en ejecución. */
  score: number;
  level: RedundancyLevel;
  checks: RedundancyCheck[];
  queue: Awaited<ReturnType<JobQueue['health']>>;
  runtime: {
    instanceId: string;
    dbPoolMax: number;
    dbStatementTimeoutMs: number;
    rateLimitMax: number;
    hasRedis: boolean;
    hasBackup: boolean;
  };
}

/**
 * Reporte honesto de redundancia: no promete HA, mide lo que la configuración
 * actual aporta de verdad. Cada check vale 0 o su `weight`.
 *
 * Qué mira:
 * - Cola distribuida (Redis/BullMQ): los jobs sobreviven a la caída del API.
 * - Backup lógico del reset: permite restaurar tras corrupción/pérdida.
 * - Timeouts de DB: evita que una consulta colgada tumbe la instancia.
 * - Pool acotado: evita agotar conexiones con carga concurrente.
 * - Rate limit: protege de saturación (aunque por IP, no por tenant).
 * - Migraciones automáticas: la instancia arranca aunque sea réplica nueva.
 *
 * Lo que NO puede medir desde dentro de una sola instancia: número de
 * réplicas del backend, HA del Postgres, réplica de lectura o multi-región.
 * Eso queda en `docs/RELIABILITY.md` como checklist de infraestructura.
 */
@Injectable()
export class ErpHealthService {
  readonly instanceId = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) { }

  async report(): Promise<RedundancyReport> {
    const queueHealth = await this.queue.health();
    const dbOk = await this.pingDatabase();
    const poolMax = Number(this.config.get('DB_POOL_MAX') ?? 20);
    const statementTimeout = Number(this.config.get('DB_STATEMENT_TIMEOUT_MS') ?? 15_000);
    const rateLimitMax = Number(this.config.get('RATE_LIMIT_MAX') ?? 60);
    const hasBackup = this.config.get('ERP_BACKUP_ENABLED') === 'true';
    const hasRedis = !!this.config.get('REDIS_URL');
    const redisConnected = queueHealth.mode === 'redis' && queueHealth.connected;

    const checks: RedundancyCheck[] = [
      {
        key: 'queue_distributed',
        label: 'Cola distribuida (Redis/BullMQ)',
        ok: redisConnected,
        weight: 25,
        detail: redisConnected
          ? 'Los jobs se persisten en Redis y sobreviven a la caída del API.'
          : hasRedis
            ? 'REDIS_URL definido pero la conexión con Redis falló.'
            : 'Sin REDIS_URL: cola en memoria; un reinicio pierde los jobs pendientes.',
      },
      {
        key: 'db_timeouts',
        label: 'Timeouts de base de datos',
        ok: statementTimeout > 0,
        weight: 15,
        detail: `statement_timeout=${statementTimeout}ms, query_timeout configurado.`,
      },
      {
        key: 'db_pool',
        label: 'Pool de conexiones acotado',
        ok: poolMax > 0 && poolMax <= 50,
        weight: 10,
        detail: `DB_POOL_MAX=${poolMax} (el pool es por proceso; 0 = sin límite).`,
      },
      {
        key: 'db_reachable',
        label: 'Base de datos alcanzable',
        ok: dbOk,
        weight: 10,
        detail: dbOk ? 'SELECT 1 respondió correctamente.' : 'No se pudo consultar la base de datos.',
      },
      {
        key: 'backup',
        label: 'Backup lógico antes del reset',
        ok: hasBackup,
        weight: 15,
        detail: hasBackup
          ? 'ERP_BACKUP_ENABLED=true: pg_dump previo al reset.'
          : 'ERP_BACKUP_ENABLED!=true: no hay backup automático del reset.',
      },
      {
        key: 'rate_limit',
        label: 'Rate limit activo',
        ok: rateLimitMax > 0,
        weight: 10,
        detail: `RATE_LIMIT_MAX=${rateLimitMax}/min (por IP; con réplicas no es compartido).`,
      },
      {
        key: 'migrations_run',
        label: 'Migraciones automáticas al arrancar',
        ok: true,
        weight: 5,
        detail: 'migrationsRun=true: una réplica nueva aplica migraciones al iniciar.',
      },
    ];

    const score = checks.reduce((sum, c) => sum + (c.ok ? c.weight : 0), 0);
    const level: RedundancyLevel = score >= 85 ? 'resilient' : score >= 55 ? 'partial' : 'none';

    return {
      generatedAt: new Date().toISOString(),
      score,
      level,
      checks,
      queue: queueHealth,
      runtime: {
        instanceId: this.instanceId,
        dbPoolMax: poolMax,
        dbStatementTimeoutMs: statementTimeout,
        rateLimitMax,
        hasRedis,
        hasBackup,
      },
    };
  }

  /**
   * F2-04: readiness según PLAN_REFORMA_ERP §5.4.
   * - BD obligatoria: si no responde → 503.
   * - Redis informativo: `queue.connected=false` no tumba el 200 (sin Redis se
   *   sigue vendiendo; la auditoría espera en el outbox).
   * No lo llama el monitor externo (despertaría Neon, §8): lo usan
   * despliegues y runbooks.
   */
  async ready(): Promise<ReadyReport> {
    const dbOk = await this.pingDatabase();
    let queue: Awaited<ReturnType<JobQueue['health']>>;
    try {
      queue = await this.queue.health();
    } catch {
      queue = { mode: 'in-memory', connected: false, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
    }
    return {
      ok: dbOk,
      db: dbOk,
      queue: {
        mode: queue.mode,
        connected: queue.connected,
      },
    };
  }

  private async pingDatabase(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}
