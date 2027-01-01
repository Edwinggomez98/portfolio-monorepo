import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice, ErpOrder, ErpPage } from '../../domain/models/erp.model';
import { normalizePage } from '../http/erp-pagination';

export interface CreateOrderPayload {
  customerName: string;
  lines: Array<{ productId: number; qty: number }>;
  /** UUID de idempotencia generado al abrir el formulario (F0-04). */
  idempotencyKey?: string;
}

export interface PageQuery {
  limit?: number;
  offset?: number;
}

@Injectable({ providedIn: 'root' })
export class ErpOrdersService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/orders`;

  list(query: PageQuery = {}): Observable<ErpPage<ErpOrder>> {
    let params = new HttpParams();
    if (query.limit != null) params = params.set('limit', query.limit);
    if (query.offset != null) params = params.set('offset', query.offset);
    return this.http
      .get<ErpOrder[] | ErpPage<ErpOrder>>(this.apiUrl, { params })
      .pipe(map((res) => normalizePage(res)));
  }

  get(id: number): Observable<ErpOrder> {
    return this.http.get<ErpOrder>(`${this.apiUrl}/${id}`);
  }

  create(payload: CreateOrderPayload): Observable<ErpOrder> {
    const { idempotencyKey, ...body } = payload;
    return this.http.post<ErpOrder>(this.apiUrl, body, {
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    });
  }

  transition(id: number, status: string): Observable<ErpOrder> {
    return this.http.post<ErpOrder>(`${this.apiUrl}/${id}/status`, { status });
  }

  invoice(orderId: number): Observable<ErpInvoice | null> {
    return this.http.get<ErpInvoice | null>(`${this.apiUrl}/${orderId}/invoice`);
  }
}
