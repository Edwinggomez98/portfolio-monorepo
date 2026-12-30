import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, JobsOptions } from 'bullmq';
import { JobQueue, QueueHealth } from '../../../../application/ports/output/job-queue.port';

type Handler = (payload: Record<string, unknown>, attempt: number) => Promise<void>;

export const ERP_QUEUE_NAME = 'erp-jobs';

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

  constructor(private readonly config: ConfigService) {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) throw new Error('REDIS_URL no configurado');
    this.connection = { url };
  }

  register(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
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
        stalledInterval: Number(this.config.get('ERP_QUEUE_STALLED_INTERVAL_MS') ?? 30_000),
        maxStalledCount: Number(this.config.get('ERP_QUEUE_MAX_STALLED') ?? 2),
      },
    );

    this.worker.on('ready', () => {
      this.connected = true;
      this.logger.log(`BullMQ conectado (cola "${ERP_QUEUE_NAME}")`);
    });
    this.worker.on('error', (err) => {
      this.connected = false;
      this.logger.warn(`BullMQ worker error: ${err.message}`);
    });
    this.worker.on('failed', (job, err) => {
      this.logger.warn(`Job ${job?.name ?? '?'} falló (intento ${job?.attemptsMade ?? '?'}): ${err.message}`);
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

  async enqueue(name: string, payload: Record<string, unknown>, jobId?: string): Promise<void> {
    if (!this.queue) throw new Error('BullMQ no inicializado');
    await this.queue.add(name, payload, {
      ...this.defaultJobOptions(),
      // jobId idempotente: un reintento del mismo evento no duplica el job.
      // BullMQ rechaza ':' en jobId ("Custom Id cannot contain :"); lo
      // normalizamos a '-' para que las filas antiguas del outbox (eventId con
      // ':' generado por versiones previas) también se procesen.
      ...(jobId ? { jobId: jobId.replace(/:/g, '-') } : {}),
    });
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
    await this.worker?.close();
    await this.queue?.close();
    this.connected = false;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
