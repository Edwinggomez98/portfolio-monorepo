import { Inject, Injectable } from '@nestjs/common';
import {
  REPORT_REPOSITORY,
  ReportRepository,
} from '../../ports/output/report-repository.port';
import { ReportSummary } from '../../../domain/models/report.model';
import { Role } from '../../../domain/models/user.model';
import { resolveReportRange } from './report-range';

@Injectable()
export class ReportsUseCase {
  constructor(@Inject(REPORT_REPOSITORY) private readonly reports: ReportRepository) {}

  async getSummary(input: { from?: string; to?: string; role: Role }): Promise<ReportSummary> {
    const range = resolveReportRange({ from: input.from, to: input.to });
    return this.reports.findSummary({
      from: range.from,
      to: range.to,
      startUtc: range.startUtc,
      endUtc: range.endUtc,
      // El repositorio ni siquiera calcula ventas/diario para seller.
      includeFinancials: input.role === 'admin',
    });
  }
}
