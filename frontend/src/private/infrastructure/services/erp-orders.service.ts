import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice, ErpOrder } from '../../domain/models/erp.model';

export interface CreateOrderPayload {
  customerName: string;
  lines: Array<{ productId: number; qty: number }>;
  /** UUID de idempotencia generado al abrir el formulario (F0-04). */
  idempotencyKey?: string;
}

@Injectable({ providedIn: 'root' })
export class ErpOrdersService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/orders`;

  list(): Observable<ErpOrder[]> {
    return this.http.get<ErpOrder[]>(this.apiUrl);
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
