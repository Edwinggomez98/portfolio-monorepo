import { Inject, Injectable } from '@nestjs/common';
import {
  AUDIT_LOG,
  AuditListOptions,
  AuditLogPage,
  AuditLogRepository,
} from '../../ports/output/audit-log.port';

@Injectable()
export class AuditUseCase {
  constructor(@Inject(AUDIT_LOG) private readonly audit: AuditLogRepository) {}

  list(options: AuditListOptions = {}): Promise<AuditLogPage> {
    return this.audit.findPage(options);
  }
}
