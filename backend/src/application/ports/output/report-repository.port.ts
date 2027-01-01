import {
  ReportSummary,
} from '../../../domain/models/report.model';

export const REPORT_REPOSITORY = Symbol('REPORT_REPOSITORY');

export interface ReportQuery {
  /** Fecha inicial inclusive (YYYY-MM-DD, Europe/Madrid). */
  from: string;
  /** Fecha final inclusive (YYYY-MM-DD, Europe/Madrid). */
  to: string;
  /** Límite inferior UTC (timestamp sin zona) para `erp_orders.created_at`. */
  startUtc: string;
  /** Límite superior exclusivo UTC (timestamp sin zona) para `erp_orders.created_at`. */
  endUtc: string;
  /** false para seller: no se calculan ni devuelven importes financieros. */
  includeFinancials: boolean;
}

export interface ReportRepository {
  /** Resumen calculado en SQL (agregados, nunca listas completas). */
  findSummary(query: ReportQuery): Promise<ReportSummary>;
}
