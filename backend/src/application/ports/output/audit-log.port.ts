export const AUDIT_LOG = Symbol('AUDIT_LOG');

export interface AuditEntry {
  userId: number;
  action: string;
  entity: string;
  entityId?: number | null;
  payload?: Record<string, unknown>;
  /** Id idempotente para deduplicar reintentos desde la cola. */
  eventId?: string;
}

/**
 * Contexto opcional para que la auditoría participe de la transacción de
 * negocio (patrón transactional outbox). Sin contexto, el repositorio usa su
 * propio EntityManager.
 */
export interface AuditTxContext {
  manager: unknown;
}

export interface AuditListOptions {
  limit?: number;
  offset?: number;
}

export interface AuditLogPage {
  items: AuditLogRecord[];
  total: number;
}

export interface AuditLogRepository {
  record(entry: AuditEntry, tx?: AuditTxContext): Promise<void>;
  existsByEventId(eventId: string): Promise<boolean>;
  /** Listado paginado con orden estable por (created_at DESC, id DESC). */
  findPage(options?: AuditListOptions): Promise<AuditLogPage>;
}

export interface AuditLogRecord {
  id: number;
  userId: number;
  action: string;
  entity: string;
  entityId: number | null;
  payloadJson: Record<string, unknown>;
  createdAt: Date;
}
