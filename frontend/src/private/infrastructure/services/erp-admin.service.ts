import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpJobRun } from '../../domain/models/erp.model';
import { ErpAuthService } from './erp-auth.service';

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
  private auth = inject(ErpAuthService);
  private base = `${environment.apiUrl}/erp`;

  runReset(): Observable<{ ok: boolean; summary?: unknown; error?: string }> {
    return this.http.post<{ ok: boolean; summary?: unknown; error?: string }>(
      `${this.base}/reset`,
      {},
      { headers: this.auth.authHeaders() },
    );
  }

  resetJobRuns(): Observable<ErpJobRun[]> {
    return this.http.get<ErpJobRun[]>(`${this.base}/reset/job-runs`, { headers: this.auth.authHeaders() });
  }

  audit(): Observable<AuditRow[]> {
    return this.http.get<AuditRow[]>(`${this.base}/audit`, { headers: this.auth.authHeaders() });
  }
}
