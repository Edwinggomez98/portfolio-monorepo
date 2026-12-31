import { AuditEntry, AuditTxContext } from './audit-log.port';

export const AUDIT_OUTBOX = Symbol('AUDIT_OUTBOX');

/**
 * Puerto del patrón transactional outbox para auditoría.
 * - `enqueue(entry, tx)`: inserta el evento en la tabla outbox. Si se le pasa
 *   el contexto transaccional de la operación de negocio, la fila se confirma
 *   o se revierte JUNTO con la operación → cero pérdida de auditoría.
 * - `takePending` / `markSent`: usados por el relay que empuja a BullMQ.
 */
export interface AuditOutbox {
  enqueue(entries: AuditEntry[], tx?: AuditTxContext): Promise<void>;
  takePending(limit?: number): Promise<OutboxRow[]>;
  markSent(ids: number[]): Promise<void>;
}

export interface OutboxRow {
  id: number;
  eventId: string;
  userId: number;
  action: string;
  entity: string;
  entityId: number | null;
  payloadJson: Record<string, unknown>;
  /** F2-04: cuándo se creó la fila (para el barrido de huérfanos). */
  createdAt?: Date | null;
}
