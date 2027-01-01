import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { AuditUseCase } from '../../../application/use-cases/audit/audit.use-case';
import { PaginationQueryDto } from './erp-pagination.dto';

@ApiTags('erp/audit')
@ApiBearerAuth()
@Controller('erp/audit')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
@Roles('admin')
export class ErpAuditController {
  constructor(private readonly audit: AuditUseCase) { }

  @Get()
  @ApiOperation({ summary: 'Ver auditoría paginada (solo admin)' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  list(@Query() query: PaginationQueryDto) {
    return this.audit.list({ limit: query.limit, offset: query.offset });
  }
}
