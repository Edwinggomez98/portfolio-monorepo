export const AUDIT_LOG = Symbol('AUDIT_LOG');

export interface AuditEntry {
  userId: number;
  action: string;
  entity: string;
  entityId?: number | null;
  payload?: Record<string, unknown>;
}

export interface AuditLogRepository {
  record(entry: AuditEntry): Promise<void>;
  findAll(limit?: number): Promise<AuditLogRecord[]>;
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
