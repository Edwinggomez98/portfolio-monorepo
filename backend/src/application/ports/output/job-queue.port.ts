export const JOB_QUEUE = Symbol('JOB_QUEUE');

/**
 * Puerto de salida para encolar trabajos asíncronos no críticos.
 * La implementación real usa BullMQ (Redis) cuando REDIS_URL está definido;
 * si no hay Redis (dev/tests) se usa un adaptador en proceso.
 *
 * Regla de diseño: la petición HTTP NUNCA depende de que la cola esté
 * disponible. Si `enqueue` falla, el caso de uso debe poder degradar
 * (ver ErpAuditLogQueue).
 */
export interface JobQueue {
  /** true si hay un broker real (Redis) configurado y conectado. */
  readonly isDistributed: boolean;
  /** Registra el handler que procesa un tipo de job (nombre del job). */
  register(name: string, handler: (payload: Record<string, unknown>, attempt: number) => Promise<void>): void;
  enqueue(name: string, payload: Record<string, unknown>, jobId?: string, opts?: { timeoutMs?: number }): Promise<void>;
  /**
   * F2-04: despierta al worker si está esperando en `drainDelay` (no bloquea
   * más de un tick) y empuja los jobs `delayed` (backoff) que ya vencieron.
   * Barato: sin Redis no hace nada.
   */
  kick?(): Promise<void>;
  /**
   * F2-04: aviso cuando la cola pasa de caída a conectada. Permite que el
   * outbox y el barrido de importaciones retomen lo que quedó pendiente sin
   * esperar al barrido lento de 10 min. Sin Redis (memoria) no aplica.
   */
  onOnline?(callback: () => void): void;
  /**
   * F2-04: vacía la cola de esta instancia (jobs completados/fallidos pendientes
   * y contador de jobs). Lo usa el reset de la demo: al TRUNCATE de tablas, los
   * `jobId` como `import-<id>` quedarían huérfanos en Redis y un import nuevo
   * reutilizaría un id ya existente que BullMQ no vuelve a ejecutar.
   */
  clear?(): Promise<void>;
  /** Métricas básicas para el reporte de salud/redundancia. */
  health(): Promise<QueueHealth>;
  close(): Promise<void>;
}

export interface QueueHealth {
  mode: 'redis' | 'in-memory';
  connected: boolean;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}
