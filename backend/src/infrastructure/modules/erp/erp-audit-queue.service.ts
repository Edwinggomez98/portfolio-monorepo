import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AUDIT_LOG, AuditEntry, AuditLogRepository } from '../../../application/ports/output/audit-log.port';
import { AUDIT_OUTBOX, AuditOutbox } from '../../../application/ports/output/audit-outbox.port';
import { JOB_QUEUE, JobQueue } from '../../../application/ports/output/job-queue.port';

export const AUDIT_JOB = 'erp.audit.record';

/**
 * Auditoría con patrón transactional outbox + relay a BullMQ.
 *
 * Flujo:
 * 1. La operación de negocio llama a `record(entry, tx)` o el controlador a
 *    `record(entry)`. El evento se inserta en `erp_audit_outbox` (dentro de la
 *    transacción si se pasa `tx`). Si la operación hace commit, el evento
 *    existe aunque el proceso muera justo después → **cero pérdida**.
 * 2. Un relay periódico (`flush`) lee pendientes y los empuja a BullMQ
 *    (jobId = eventId, idempotente).
 * 3. El worker (`procesar`) escribe la fila en `erp_audit_log` con `event_id`
 *    único (idempotente) y el relay marca la fila del outbox como enviada.
 *
 * Fallback: si no hay Redis (cola en memoria), el relay procesa los eventos
 * directamente contra `erp_audit_log` y marca el outbox, manteniendo la misma
 * semántica en dev/tests.
 */
@Injectable()
export class ErpAuditQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ErpAuditQueueService.name);
  private timer?: NodeJS.Timeout;
  private flushing = false;

  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(AUDIT_OUTBOX) private readonly outbox: AuditOutbox,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) {}

  onModuleInit(): void {
    this.queue.register(AUDIT_JOB, (payload) => this.procesar(payload));
    // Relay: cada 2 s empuja pendientes a la cola (o los procesa directo).
    const intervalMs = Number(process.env.ERP_OUTBOX_INTERVAL_MS ?? 2000);
    this.timer = setInterval(() => void this.flush(), intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Registra un evento de auditoría en el outbox.
   * `tx` permite que la inserción participe de la transacción de negocio.
   * Nunca lanza hacia el llamador: la auditoría no tumba la operación.
   */
  async record(entry: AuditEntry, tx?: { manager: unknown }): Promise<void> {
    try {
      await this.outbox.enqueue([entry], tx);
    } catch (err) {
      this.logger.warn(`No se pudo encolar auditoría en outbox: ${(err as Error).message}`);
      try {
        await this.audit.record(entry);
      } catch (inner) {
        this.logger.error(`Auditoría directa falló: ${(inner as Error).message}`);
      }
    }
  }

  /** Relay: empuja los eventos pendientes del outbox a BullMQ. */
  async flush(): Promise<void> {
    // Si hay un flush en curso (temporizador o llamada previa) se espera a que
    // termine en lugar de volver sin hacer nada: llamadas concurrentes (verificación
    // o kick tras commit) no deben perder el volcado.
    if (this.flushing) {
      while (this.flushing) {
        await new Promise((r) => setTimeout(r, 25));
      }
      return;
    }
    this.flushing = true;
    try {
      const pending = await this.outbox.takePending(100);
      if (pending.length === 0) return;

      if (this.queue.isDistributed) {
        const sent: number[] = [];
        for (const row of pending) {
          try {
            await this.queue.enqueue(
              AUDIT_JOB,
              {
                entry: {
                  userId: row.userId,
                  action: row.action,
                  entity: row.entity,
                  entityId: row.entityId,
                  payload: row.payloadJson,
                  eventId: row.eventId,
                } satisfies AuditEntry,
                eventId: row.eventId,
              },
              row.eventId,
            );
            sent.push(row.id);
          } catch (err) {
            this.logger.warn(`Relay no pudo encolar outbox #${row.id}: ${(err as Error).message}`);
            break; // reintenta en el siguiente ciclo
          }
        }
        await this.outbox.markSent(sent);
        return;
      }

      // Sin Redis: procesar directamente contra erp_audit_log.
      const sent: number[] = [];
      for (const row of pending) {
        try {
          await this.procesar({
            entry: {
              userId: row.userId,
              action: row.action,
              entity: row.entity,
              entityId: row.entityId,
              payload: row.payloadJson,
              eventId: row.eventId,
            },
            eventId: row.eventId,
          });
          sent.push(row.id);
        } catch (err) {
          this.logger.warn(`Relay directo falló en outbox #${row.id}: ${(err as Error).message}`);
        }
      }
      await this.outbox.markSent(sent);
    } catch (err) {
      this.logger.warn(`Relay de auditoría falló: ${(err as Error).message}`);
    } finally {
      this.flushing = false;
    }
  }

  /** Handler del worker. Idempotente por eventId. */
  private async procesar(payload: Record<string, unknown>): Promise<void> {
    const entry = payload['entry'] as AuditEntry | undefined;
    if (!entry) return;
    const eventId = payload['eventId'] as string | undefined;
    if (eventId && await this.audit.existsByEventId(eventId)) return;
    await this.audit.record({ ...entry, eventId });
  }
}
