import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice, ErpPage } from '../../domain/models/erp.model';
import { normalizePage } from '../http/erp-pagination';
import { PageQuery } from './erp-orders.service';

/** Facturas: solo admin (el backend lo verifica con @Roles('admin')). */
@Injectable({ providedIn: 'root' })
export class ErpInvoicesService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/invoices`;

  list(query: PageQuery = {}): Observable<ErpPage<ErpInvoice>> {
    let params = new HttpParams();
    if (query.limit != null) params = params.set('limit', query.limit);
    if (query.offset != null) params = params.set('offset', query.offset);
    return this.http
      .get<ErpInvoice[] | ErpPage<ErpInvoice>>(this.apiUrl, { params })
      .pipe(map((res) => normalizePage(res)));
  }

  get(id: number): Observable<ErpInvoice> {
    return this.http.get<ErpInvoice>(`${this.apiUrl}/${id}`);
  }
}
