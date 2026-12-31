import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, JobsOptions } from 'bullmq';
import { JobQueue, QueueHealth } from '../../../../application/ports/output/job-queue.port';

type Handler = (payload: Record<string, unknown>, attempt: number) => Promise<void>;

export const ERP_QUEUE_NAME = 'erp-jobs';

/** F2-04: timeout por defecto de `enqueue` cuando Redis no responde. */
const DEFAULT_ENQUEUE_TIMEOUT_MS = 3_000;

/**
 * Adaptador BullMQ sobre Redis.
 *
 * Robustez ante caídas a media subida / procesamiento:
 * - Los jobs se persisten en Redis (AOF) antes de responder; si el proceso
 *   muere después del `enqueue`, el job sigue en la cola y otro worker lo toma.
 * - `attempts` + `backoff` reintentan fallos transitorios.
 * - `lockDuration` + `stalledInterval`: si el worker muere a mitad del job,
 *   BullMQ detecta el lock vencido y re-encola el job como "stalled" para que
 *   lo procese otro worker.
 * - Los handlers DEBEN ser idempotentes (los jobs pueden ejecutarse >1 vez).
 *
 * F2-04 (H10, H11, H15) — cola barata en reposo y que no cuelga la petición:
 * - `drainDelay` (ERP_QUEUE_DRAIN_DELAY_MS, default 60 s): el worker espera al
 *   bloqueo largo en lugar de sondear Redis cada 5 s (518k/mes en Upstash).
 * - `stalledInterval` (ERP_QUEUE_STALLED_INTERVAL_MS, default 300 s): con un
 *   solo worker en proceso no hace falta revisar locks cada 30 s.
 * - `enqueue` tiene timeout (ERP_QUEUE_ENQUEUE_TIMEOUT_MS, default 3 s): con
 *   Redis caído falla rápido y quien llama decide (degradar o dejar PENDING).
 * - `kick()` despierta al worker en `drainDelay` tras un commit: el coste en
 *   reposo es CERO (no hay tráfico ⇒ no hay kicks).
 * - El cierre (`close`) ocurre con `enableShutdownHooks()` en main.ts.
 */
@Injectable()
export class BullMqQueueAdapter implements JobQueue, OnModuleInit, OnModuleDestroy {
  readonly isDistributed = true;
  private readonly logger = new Logger(BullMqQueueAdapter.name);
  private readonly handlers = new Map<string, Handler>();
  private queue?: Queue;
  private worker?: Worker;
  private readonly connection: { url: string };
  private connected = false;
  /** F2-04: callbacks a notificar cuando la cola pasa de caída a conectada. */
  private readonly onlineCallbacks: Array<() => void> = [];
  /** Evita disparar `onOnline` en la conexión inicial (no hay nada que retomar). */
  private hasConnectedOnce = false;
  /** F2-04: si Redis está caído, evitar que cada enqueue pague el timeout. */
  private lastFailureAt = 0;

  constructor(private readonly config: ConfigService) {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) throw new Error('REDIS_URL no configurado');
    this.connection = { url };
  }

  register(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
  }

  onOnline(callback: () => void): void {
    this.onlineCallbacks.push(callback);
  }

  async onModuleInit(): Promise<void> {
    const prefix = this.config.get<string>('ERP_QUEUE_PREFIX') || 'erp';
    this.queue = new Queue(ERP_QUEUE_NAME, {
      connection: this.connection as never,
      prefix,
      defaultJobOptions: this.defaultJobOptions(),
    });

    this.worker = new Worker(
      ERP_QUEUE_NAME,
      async (job) => {
        const handler = this.handlers.get(job.name);
        if (!handler) {
          throw new Error(`Sin handler para el job "${job.name}"`);
        }
        await handler(job.data as Record<string, unknown>, (job.attemptsMade ?? 0) + 1);
      },
      {
        connection: this.connection as never,
        prefix,
        concurrency: Number(this.config.get('ERP_QUEUE_CONCURRENCY') ?? 5),
        // Si el worker muere a mitad del job, el lock vence y BullMQ lo re-encola.
        lockDuration: Number(this.config.get('ERP_QUEUE_LOCK_MS') ?? 30_000),
        // F2-04 (H10): con un único worker en proceso, revisar locks cada 30 s
        // mantiene Redis despierto sin necesidad. 300 s por defecto.
        stalledInterval: Number(this.config.get('ERP_QUEUE_STALLED_INTERVAL_MS') ?? 300_000),
        maxStalledCount: Number(this.config.get('ERP_QUEUE_MAX_STALLED') ?? 2),
        // F2-04 (H10): espera blocking larga entre ciclos (default 60 s).
        // En Upstash esto reduce las esperas de ~518k/mes a ~43k/mes.
        drainDelay: Number(this.config.get('ERP_QUEUE_DRAIN_DELAY_MS') ?? 60_000),
      },
    );

    this.worker.on('ready', () => {
      this.connected = true;
      if (!this.hasConnectedOnce) {
        this.hasConnectedOnce = true;
        this.logger.log(`BullMQ conectado (cola "${ERP_QUEUE_NAME}")`);
        return;
      }
      // F2-04: reconexión tras caída → hay outbox/importaciones pendientes
      // que retomar YA, sin esperar al barrido lento de 10 min.
      this.logger.log('BullMQ reconectado');
      for (const cb of this.onlineCallbacks) {
        try {
          cb();
        } catch (err) {
          this.logger.warn(`Callback de reconexión BullMQ falló: ${(err as Error).message}`);
        }
      }
    });
    // F2-04: estos eventos son ruidosos si Redis cae; log a warn una vez
    // (con `error` el Worker ya reintenta la conexión por su cuenta).
    let warnedDown = false;
    this.worker.on('error', (err) => {
      this.connected = false;
      if (!warnedDown) {
        warnedDown = true;
        this.logger.warn(`BullMQ worker error: ${err.message}`);
      }
    });
    this.queue.on('error', (err) => {
      if (this.connected) {
        this.connected = false;
        this.logger.warn(`BullMQ queue error: ${err.message}`);
      }
    });
    this.worker.on('failed', (job, err) => {
      const data = (job?.data ?? {}) as Record<string, unknown>;
      const requestId = typeof data['requestId'] === 'string' ? data['requestId'] : undefined;
      this.logger.warn(
        { jobName: job?.name, jobId: job?.id, attempt: job?.attemptsMade, requestId, err },
        `Job ${job?.name ?? '?'} falló (intento ${job?.attemptsMade ?? '?'}): ${err.message}`,
      );
    });

    // Espera breve a que el worker conecte para que el reporte sea realista.
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 2000);
      this.worker!.once('ready', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private defaultJobOptions(): JobsOptions {
    return {
      attempts: Number(this.config.get('ERP_QUEUE_ATTEMPTS') ?? 3),
      backoff: { type: 'exponential', delay: Number(this.config.get('ERP_QUEUE_BACKOFF_MS') ?? 2_000) },
      removeOnComplete: { age: 3_600, count: 1_000 },
      removeOnFail: { age: 24 * 3_600, count: 5_000 },
    };
  }

  async enqueue(
    name: string,
    payload: Record<string, unknown>,
    jobId?: string,
    opts?: { timeoutMs?: number },
  ): Promise<void> {
    if (!this.queue) throw new Error('BullMQ no inicializado');
    // F2-04 (H11): si Redis está caído, `add` puede quedar colgado hasta que
    // ioredis agote reintentos. Con timeout de 3 s la petición HTTP decide:
    // la importación deja el job PENDING y el barrido lo reencola al volver.
    const timeoutMs = this.resolveTimeout(opts?.timeoutMs);
    if (this.connected === false && this.lastFailureAt > 0 && Date.now() - this.lastFailureAt < 5_000) {
      // Fallo reciente: no esperamos otro timeout completo.
      throw new Error('Redis no disponible (cola en pausa por fallo reciente)');
    }
    const addPromise = this.queue.add(name, payload, {
      ...this.defaultJobOptions(),
      // jobId idempotente: un reintento del mismo evento no duplica el job.
      // BullMQ rechaza ':' en jobId ("Custom Id cannot contain :"); lo
      // normalizamos a '-' para que las filas antiguas del outbox (eventId con
      // ':' generado por versiones previas) también se procesen.
      ...(jobId ? { jobId: jobId.replace(/:/g, '-') } : {}),
    });
    try {
      await Promise.race([
        addPromise,
        new Promise<never>((_, reject) => {
          const t = setTimeout(() => reject(new Error(`Timeout encolando job (${timeoutMs} ms)`)), timeoutMs);
          t.unref?.();
        }),
      ]);
      this.lastFailureAt = 0;
      // F2-04: el worker está durmiendo en `drainDelay` (60 s). Encolar no lo
      // despierta por sí solo; sin este kick el job esperaría hasta esa ventana.
      // Se llama sin await: el encolado ya está hecho y el 201/202 no espera.
      void this.kick().catch(() => undefined);
    } catch (err) {
      this.lastFailureAt = Date.now();
      this.connected = false;
      throw err;
    }
  }

  private resolveTimeout(explicit?: number): number {
    const n = explicit ?? Number(this.config.get('ERP_QUEUE_ENQUEUE_TIMEOUT_MS') ?? DEFAULT_ENQUEUE_TIMEOUT_MS);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : DEFAULT_ENQUEUE_TIMEOUT_MS;
  }

  /**
   * F2-04: despierta al Worker para que no espere `drainDelay` cuando hay
   * trabajo recién encolado (kick tras commit).
   *
   * BullMQ 6 no expone un `drain()` público: el worker bloquea en
   * `BZPOPMIN <prefix>:<queue>:marker <drainDelay>`, y los markers `"0"`/
   * `"1"` en ese zset son el mecanismo oficial para despertarlo (los
   * escriben las propias Lua de BullMQ). Aquí hacemos un `ZADD ... 0 "0"`
   * con su score en el pasado: si el worker está esperando, regresa y reclama
   * el job en el siguiente tick; si no, no cuesta nada y no activa nada.
   * Se usa la conexión del propio Queue para no abrir un socket extra.
   */
  async kick(): Promise<void> {
    if (!this.queue) return;
    try {
      // `backend` es público en Queue (QueueBase); su `client` es el
      // ioredis compartido del Queue (sin abrir sockets extra).
      const sqlLike = this.queue as unknown as {
        backend: { client: Promise<{ zadd: (k: string, score: number, member: string) => Promise<unknown> }> };
        keys: { marker: string };
      };
      const client = await sqlLike.backend.client;
      await client.zadd(sqlLike.keys.marker, 0, '0');
    } catch (err) {
      this.logger.warn(`BullMQ kick falló: ${(err as Error).message}`);
    }
  }

  /**
   * F2-04: vacía la cola (obliterate) para que el reset de la demo no deje
   * `jobId` huérfanos en Redis (ver JobQueue.clear). Con timeout: si Redis está
   * caído el reset sigue, el siguiente barrido reencola lo pendiente.
   */
  async clear(): Promise<void> {
    if (!this.queue) return;
    try {
      await Promise.race([
        this.queue.obliterate({ force: true }),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 5_000);
          t.unref?.();
        }),
      ]);
    } catch (err) {
      this.logger.warn(`BullMQ clear falló: ${(err as Error).message}`);
    }
  }

  async health(): Promise<QueueHealth> {
    if (!this.queue) {
      return { mode: 'redis', connected: false, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
    }
    try {
      const counts = await this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
      return {
        mode: 'redis',
        connected: this.connected,
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        delayed: counts.delayed ?? 0,
      };
    } catch (err) {
      this.connected = false;
      this.logger.warn(`BullMQ health falló: ${(err as Error).message}`);
      return { mode: 'redis', connected: false, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
    }
  }

  async close(): Promise<void> {
    // F2-04 (H15): cierre ordenado con timeout para no colgar el SIGTERM si
    // Redis está caído (close esperaría a la reconexión).
    const closeWithTimeout = async (fn: () => Promise<void>, label: string): Promise<void> => {
      try {
        await Promise.race([
          fn(),
          new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 5_000);
            t.unref?.();
          }),
        ]);
      } catch (err) {
        this.logger.warn(`Error cerrando ${label}: ${(err as Error).message}`);
      }
    };
    if (this.worker) await closeWithTimeout(() => this.worker!.close(), 'worker');
    if (this.queue) await closeWithTimeout(() => this.queue!.close(), 'queue');
    this.connected = false;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}