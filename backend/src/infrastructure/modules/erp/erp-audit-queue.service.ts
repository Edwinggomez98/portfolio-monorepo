import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AUDIT_LOG, AuditEntry, AuditLogRepository } from '../../../application/ports/output/audit-log.port';
import { AUDIT_OUTBOX, AuditOutbox, OutboxRow } from '../../../application/ports/output/audit-outbox.port';
import { JOB_QUEUE, JobQueue } from '../../../application/ports/output/job-queue.port';
import { recordAuditOutboxAge } from '../../../telemetry';

export const AUDIT_JOB = 'erp.audit.record';

/** F2-04: barrido lento por defecto (10 min) y recogida de huérfanos. */
const DEFAULT_SWEEP_MS = 600_000;
const DEFAULT_STALE_PENDING_MS = 120_000;

/**
 * Auditoría con patrón transactional outbox + relay a BullMQ.
 *
 * Flujo:
 * 1. La operación de negocio llama a `record(entry, tx)` o el controlador a
 *    `record(entry)`. El evento se inserta en `erp_audit_outbox` (dentro de la
 *    transacción si se pasa `tx`). Si la operación hace commit, el evento
 *    existe aunque el proceso muera justo después → **cero pérdida**.
 * 2. Tras el commit, el llamador invoca `kick()` (no `flush()`): despierta al
 *    relay para volcar los pendientes sin esperar al barrido. NUNCA dentro de
 *    la petición HTTP: si Redis está caído, el cliente recibe su 201 sin
 *    pagar el timeout del encolado.
 * 3. El barrido lento (cada `ERP_OUTBOX_SWEEP_MS`, default 10 min) retoma lo
 *    que haya quedado pendiente y refresca la cola. `flush()` sigue siendo el
 *    volcado completo (lo usan verify y el barrido).
 * 4. El worker (`procesar`) escribe la fila en `erp_audit_log` con `event_id`
 *    único (idempotente).
 * 5. F2-04 (H11): si el relay no puede encolar una fila (Redis caído), la fila
 *    se queda en el outbox; el barrido la reintenta y, al volver Redis, se
 *    completa.
 *
 * Fallback: si no hay Redis (cola en memoria), el relay procesa los eventos
 * directamente contra `erp_audit_log` y marca el outbox, manteniendo la misma
 * semántica en dev/tests.
 */
@Injectable()
export class ErpAuditQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ErpAuditQueueService.name);
  private sweepTimer?: NodeJS.Timeout;
  private kickScheduled = false;
  private closing = false;
  private flushing = false;

  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(AUDIT_OUTBOX) private readonly outbox: AuditOutbox,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) { }

  onModuleInit(): void {
    this.queue.register(AUDIT_JOB, (payload) => this.procesar(payload));
    // F2-04: al volver Redis se retoma lo pendiente sin esperar al barrido.
    this.queue.onOnline?.(() => void this.flush());
    // F2-04 (H10): sin sondeo cada 2 s. El barrido lento es la red de seguridad
    // (recoge lo que quedó pendiente y refresca la cola); el camino normal es
    // `kick()` tras el commit. En reposo solo hay un barrido vacío cada 10 min,
    // sin consultas SQL.
    const sweepMs = Number(process.env.ERP_OUTBOX_SWEEP_MS ?? DEFAULT_SWEEP_MS);
    const interval = Number.isFinite(sweepMs) && sweepMs > 0 ? sweepMs : DEFAULT_SWEEP_MS;
    this.sweepTimer = setInterval(() => void this.sweep(), interval);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    this.closing = true;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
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

  /**
   * F2-04: aviso tras el commit. Programa un `flush()` en el siguiente tick
   * y despierta al worker si estaba esperando en `drainDelay`. No se espera:
   * la petición HTTP no paga el encolado.
   */
  kick(): void {
    if (this.closing) return;
    if (this.kickScheduled) return;
    this.kickScheduled = true;
    void Promise.resolve()
      .then(() => this.flush())
      .catch((err) => this.logger.warn(`Kick de auditoría falló: ${(err as Error).message}`))
      .finally(() => {
        this.kickScheduled = false;
      });
    // Despertar al worker si está dormido en el bloqueo largo.
    void this.queue.kick?.().catch(() => undefined);
  }

  /**
   * F2-04: barrido lento. Reintenta pendientes huérfanos (por si un fallo
   * dejó filas sin `sent_at`) y agita la cola. Sin tráfico, un barrido vacío
   * es una sola consulta barata cada 10 min.
   */
  async sweep(): Promise<void> {
    if (this.closing) return;
    // F2-04 (H11): el barrido lento es la red de seguridad. Las filas que un
    // fallo de Redis dejó PENDING se reintentan aquí (y con el kick tras el
    // siguiente commit). Se registra la antigüedad del más viejo para el
    // runbook de "outbox atascado", pero no se bloquea el volcado.
    const staleMs = Number(process.env.ERP_OUTBOX_STALE_PENDING_MS ?? DEFAULT_STALE_PENDING_MS);
    try {
      const pending = await this.outbox.takePending(100);
      if (pending.length > 0 && Number.isFinite(staleMs) && staleMs > 0) {
        const now = Date.now();
        const oldest = pending.reduce((min, r) => {
          const t = r.createdAt ? new Date(r.createdAt).getTime() : now;
          return Math.min(min, t);
        }, now);
        const ageMs = now - oldest;
        // F2-05: métrica de antigüedad del pendiente más viejo (no-op sin OTel).
        recordAuditOutboxAge(ageMs / 1000);
        if (ageMs >= staleMs) {
          this.logger.warn(
            `Barrido de auditoría: ${pending.length} evento(s) pendientes, el más antiguo hace ${Math.round(ageMs / 1000)} s`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(`Barrido de auditoría falló: ${(err as Error).message}`);
      return;
    }
    await this.flush();
  }

  /** Relay: empuja los eventos pendientes del outbox a BullMQ. */
  async flush(): Promise<void> {
    if (this.closing) return;
    // Si hay un flush en curso (kick, barrido o llamada previa) se espera a
    // que termine en lugar de volver sin hacer nada: llamadas concurrentes
    // no deben perder el volcado.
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
            await this.queue.enqueue(AUDIT_JOB, this.jobPayload(row), row.eventId);
            sent.push(row.id);
          } catch (err) {
            this.logger.warn(`Relay no pudo encolar outbox #${row.id}: ${(err as Error).message}`);
            break; // reintenta en el siguiente ciclo (barrido o kick)
          }
        }
        await this.outbox.markSent(sent);
        // Si encolamos algo, despertar al worker (puede estar en drainDelay).
        if (sent.length > 0) void this.queue.kick?.().catch(() => undefined);
        return;
      }

      // Sin Redis: procesar directamente contra erp_audit_log.
      const sent: number[] = [];
      for (const row of pending) {
        try {
          await this.procesar(this.jobPayload(row));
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

  /** Payload del job (mismo contrato que espera el worker). */
  private jobPayload(row: OutboxRow): Record<string, unknown> {
    return {
      entry: {
        userId: row.userId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        payload: row.payloadJson,
        eventId: row.eventId,
      } satisfies AuditEntry,
      eventId: row.eventId,
    };
  }

  /** Handler del worker. Idempotente por eventId. */
  private async procesar(payload: Record<string, unknown>): Promise<void> {
    const entry = payload['entry'] as AuditEntry | undefined;
    if (!entry) return;
    const eventId = payload['eventId'] as string | undefined;
    const requestId = typeof payload['requestId'] === 'string' ? payload['requestId'] : undefined;
    if (eventId && await this.audit.existsByEventId(eventId)) return;
    try {
      await this.audit.record({ ...entry, eventId });
    } catch (err) {
      this.logger.error(
        { eventId, requestId, err: err instanceof Error ? err : undefined },
        'No se pudo persistir el evento de auditoría',
      );
      throw err;
    }
  }
}