import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice } from '../../domain/models/erp.model';

/** Facturas: solo admin (el backend lo verifica con @Roles('admin')). */
@Injectable({ providedIn: 'root' })
export class ErpInvoicesService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/invoices`;

  list(): Observable<ErpInvoice[]> {
    return this.http.get<ErpInvoice[]>(this.apiUrl);
  }

  get(id: number): Observable<ErpInvoice> {
    return this.http.get<ErpInvoice>(`${this.apiUrl}/${id}`);
  }
}
