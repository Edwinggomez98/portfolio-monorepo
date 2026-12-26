import { Injectable, Logger } from '@nestjs/common';
import { JobQueue, QueueHealth } from '../../../../application/ports/output/job-queue.port';

type Handler = (payload: Record<string, unknown>) => Promise<void>;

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
  private readonly queue: Array<{ name: string; payload: Record<string, unknown> }> = [];
  private draining = false;
  private stats = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };

  private readonly seenJobIds = new Set<string>();

  register(name: string, handler: Handler): void {
    this.handlers.set(name, handler);
  }

  async enqueue(name: string, payload: Record<string, unknown>, jobId?: string): Promise<void> {
    // Idempotencia básica: un jobId repetido no se encola dos veces.
    if (jobId) {
      if (this.seenJobIds.has(jobId)) return;
      this.seenJobIds.add(jobId);
    }
    this.queue.push({ name, payload });
    this.stats.waiting = this.queue.length;
    // En modo memoria procesamos de forma determinista antes de resolver para
    // que dev/test no dependan de timers (en Redis real es asíncrono).
    await this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift()!;
        this.stats.waiting = this.queue.length;
        this.stats.active += 1;
        try {
          const handler = this.handlers.get(job.name);
          if (handler) await handler(job.payload);
          this.stats.completed += 1;
        } catch (err) {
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
}
