import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpJobRun, ErpPage } from '../../domain/models/erp.model';
import { normalizePage } from '../http/erp-pagination';
import { PageQuery } from './erp-orders.service';

export interface AuditRow {
  id: number;
  userId: number;
  action: string;
  entity: string;
  entityId: number | null;
  payloadJson: Record<string, unknown>;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class ErpAdminService {
  private http = inject(HttpClient);
  private base = `${environment.erpApiUrl}/erp`;

  runReset(): Observable<{ ok: boolean; summary?: unknown; error?: string }> {
    return this.http.post<{ ok: boolean; summary?: unknown; error?: string }>(
      `${this.base}/reset`,
      {},
    );
  }

  resetJobRuns(): Observable<ErpJobRun[]> {
    return this.http.get<ErpJobRun[]>(`${this.base}/reset/job-runs`);
  }

  audit(query: PageQuery = {}): Observable<ErpPage<AuditRow>> {
    let params = new HttpParams();
    if (query.limit != null) params = params.set('limit', query.limit);
    if (query.offset != null) params = params.set('offset', query.offset);
    return this.http
      .get<AuditRow[] | ErpPage<AuditRow>>(`${this.base}/audit`, { params })
      .pipe(map((res) => normalizePage(res)));
  }
}
