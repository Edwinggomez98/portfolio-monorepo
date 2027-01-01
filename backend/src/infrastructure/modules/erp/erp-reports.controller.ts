import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { ReportsUseCase } from '../../../application/use-cases/reports/reports.use-case';

export class ReportSummaryQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Fecha inicial inclusive (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from debe tener formato YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-30', description: 'Fecha final inclusive (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to debe tener formato YYYY-MM-DD' })
  to?: string;
}

@ApiTags('erp/reports')
@ApiBearerAuth()
@Controller('erp/reports')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpReportsController {
  constructor(private readonly reports: ReportsUseCase) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Resumen de negocio por rango de fechas (Europe/Madrid, máx. 90 días)',
  })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  summary(@Query() query: ReportSummaryQueryDto, @CurrentUser() user: ErpUserContext) {
    return this.reports.getSummary({
      from: query.from,
      to: query.to,
      role: user.role,
    });
  }
}
