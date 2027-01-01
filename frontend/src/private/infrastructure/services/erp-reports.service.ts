import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpReportSummary } from '../../domain/models/erp.model';

export type ReportPeriodDays = 7 | 30 | 90;

const MADRID_TIMEZONE = 'Europe/Madrid';

/** Fecha actual (YYYY-MM-DD) en Europe/Madrid, la zona del backend de reportes. */
export function todayInMadrid(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: MADRID_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Resta días a una fecha YYYY-MM-DD (sin depender de la zona local). */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}-${mm}-${dd}`;
}

/** Rango inclusivo de `days` días terminando hoy en Europe/Madrid. */
export function reportRangeForDays(
  days: ReportPeriodDays,
  now: Date = new Date(),
): { from: string; to: string } {
  const to = todayInMadrid(now);
  return { from: shiftIsoDate(to, -(days - 1)), to };
}

@Injectable({ providedIn: 'root' })
export class ErpReportsService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/reports/summary`;

  /** Una única petición `GET /api/erp/reports/summary` para el periodo. */
  summary(periodDays: ReportPeriodDays = 30, now: Date = new Date()): Observable<ErpReportSummary> {
    const { from, to } = reportRangeForDays(periodDays, now);
    const params = new HttpParams().set('from', from).set('to', to);
    return this.http.get<ErpReportSummary>(this.apiUrl, { params });
  }
}
