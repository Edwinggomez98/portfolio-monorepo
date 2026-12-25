import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice } from '../../domain/models/erp.model';
import { ErpAuthService } from './erp-auth.service';

/** Facturas: solo admin (el backend lo verifica con @Roles('admin')). */
@Injectable({ providedIn: 'root' })
export class ErpInvoicesService {
  private http = inject(HttpClient);
  private auth = inject(ErpAuthService);
  private apiUrl = `${environment.apiUrl}/erp/invoices`;

  list(): Observable<ErpInvoice[]> {
    return this.http.get<ErpInvoice[]>(this.apiUrl, { headers: this.auth.authHeaders() });
  }

  get(id: number): Observable<ErpInvoice> {
    return this.http.get<ErpInvoice>(`${this.apiUrl}/${id}`, { headers: this.auth.authHeaders() });
  }
}
