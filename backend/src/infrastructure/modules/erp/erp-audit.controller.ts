import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Inject } from '@nestjs/common';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { AUDIT_LOG, AuditLogRepository } from '../../../application/ports/output/audit-log.port';

@ApiTags('erp/audit')
@ApiBearerAuth()
@Controller('erp/audit')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
@Roles('admin')
export class ErpAuditController {
  constructor(@Inject(AUDIT_LOG) private readonly audit: AuditLogRepository) { }

  @Get()
  @ApiOperation({ summary: 'Ver auditoría (solo admin)' })
  list() {
    return this.audit.findAll();
  }
}
