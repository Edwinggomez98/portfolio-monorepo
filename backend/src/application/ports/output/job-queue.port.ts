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
  enqueue(name: string, payload: Record<string, unknown>, jobId?: string): Promise<void>;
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
