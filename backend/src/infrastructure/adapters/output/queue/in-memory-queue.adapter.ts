import { Injectable, Logger } from '@nestjs/common';
import { JobQueue, QueueHealth } from '../../../../application/ports/output/job-queue.port';

type Handler = (payload: Record<string, unknown>, attempt: number) => Promise<void>;

/**
 * Cola en proceso para dev/tests (sin Redis). Mantiene la misma semántica
 * mínima que la cola real: procesa en orden y registra contadores.
 * No es duradera: si el proceso muere, se pierden los trabajos pendientes.
 * En producción se usa BullMQ (Redis) que sí persiste.
 */
@Injectable()
export class InMemoryQueueAdapter implements JobQueue {
  readonly isDistributed = false;
  private readonly logger = new Logger(InMemoryQueueAdapter.name);
  private readonly handlers = new Map<string, Handler>();
  private readonly queue: Array<{ name: string; payload: Record<string, unknown>; jobId?: string }> = [];
  private draining = false;
  private stats = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
  /** Intentos por jobId en cola en memoria (emula attempts de BullMQ). */
  private readonly attempts = new Map<string, number>();
  private static readonly MAX_ATTEMPTS = Number(process.env.ERP_QUEUE_ATTEMPTS ?? 3);

  private readonly seenJobIds = new Set<string>();

  register(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
  }

  async enqueue(name: string, payload: Record<string, unknown>, jobId?: string, _opts?: { timeoutMs?: number }): Promise<void> {
    // Idempotencia básica: un jobId repetido no se encola dos veces.
    if (jobId) {
      if (this.seenJobIds.has(jobId)) return;
      this.seenJobIds.add(jobId);
    }
    this.queue.push({ name, payload, jobId });
    this.stats.waiting = this.queue.length;
    // En modo memoria procesamos de forma determinista antes de resolver para
    // que dev/test no dependan de timers (en Redis real es asíncrono).
    await this.drain();
  }

  /** F2-04: en memoria no hay `drainDelay` que interrumpir. */
  async kick(): Promise<void> {
    // No-op intencionado.
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift()!;
        this.stats.waiting = this.queue.length;
        this.stats.active += 1;
        const attempt = (this.attempts.get(job.jobId ?? '') ?? 0) + 1;
        try {
          const handler = this.handlers.get(job.name);
          const attemptNumber = job.jobId ? attempt : 1;
          if (job.jobId) this.attempts.set(job.jobId, attemptNumber);
          if (handler) await handler(job.payload, attemptNumber);
          this.stats.completed += 1;
        } catch (err) {
          const attemptNumber = job.jobId ? this.attempts.get(job.jobId) ?? 1 : 1;
          if (job.jobId && attemptNumber < InMemoryQueueAdapter.MAX_ATTEMPTS) {
            // Reintento inmediato (sin backoff real en memoria).
            this.queue.push(job);
            continue;
          }
          this.stats.failed += 1;
          this.logger.warn(`Job ${job.name} falló: ${(err as Error).message}`);
        } finally {
          this.stats.active -= 1;
        }
      }
    } finally {
      this.draining = false;
    }
  }

  async health(): Promise<QueueHealth> {
    return { mode: 'in-memory', connected: true, ...this.stats, completed: this.stats.completed };
  }

  async close(): Promise<void> {
    this.queue.length = 0;
  }

  /** F2-04: vacía cola e historial de jobIds (el reset de la demo lo usa). */
  async clear(): Promise<void> {
    this.queue.length = 0;
    this.seenJobIds.clear();
    this.attempts.clear();
    this.stats = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
  }
}
