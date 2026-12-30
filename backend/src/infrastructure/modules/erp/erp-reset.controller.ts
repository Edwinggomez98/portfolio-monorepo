import { Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { ErpResetService } from './erp-reset.service';

/**
 * Endpoint para ejecutar el reset de demo manualmente (y ver el historial de job_runs).
 * El cron semanal usa el mismo servicio (ver scripts/reset-demo.ts).
 * Solo admin (ERP.md §2).
 */
@ApiTags('erp/reset')
@ApiBearerAuth()
@Controller('erp/reset')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
@Roles('admin')
export class ErpResetController {
  constructor(private readonly reset: ErpResetService) { }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ejecutar reset de demo (TRUNCATE + seed, solo admin)' })
  run() {
    return this.reset.reset();
  }

  @Get('job-runs')
  @ApiOperation({ summary: 'Historial de ejecuciones del reset (solo admin)' })
  jobRuns() {
    return this.reset.jobRuns();
  }
}
