import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpInvoice, ErpOrder } from '../../domain/models/erp.model';
import { ErpAuthService } from './erp-auth.service';

export interface CreateOrderPayload {
  customerName: string;
  lines: Array<{ productId: number; qty: number }>;
  /** UUID de idempotencia generado al abrir el formulario (F0-04). */
  idempotencyKey?: string;
}

@Injectable({ providedIn: 'root' })
export class ErpOrdersService {
  private http = inject(HttpClient);
  private auth = inject(ErpAuthService);
  private apiUrl = `${environment.apiUrl}/erp/orders`;

  list(): Observable<ErpOrder[]> {
    return this.http.get<ErpOrder[]>(this.apiUrl, { headers: this.auth.authHeaders() });
  }

  get(id: number): Observable<ErpOrder> {
    return this.http.get<ErpOrder>(`${this.apiUrl}/${id}`, { headers: this.auth.authHeaders() });
  }

  create(payload: CreateOrderPayload): Observable<ErpOrder> {
    const { idempotencyKey, ...body } = payload;
    return this.http.post<ErpOrder>(this.apiUrl, body, {
      headers: {
        ...this.auth.authHeaders(),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
    });
  }

  transition(id: number, status: string): Observable<ErpOrder> {
    return this.http.post<ErpOrder>(`${this.apiUrl}/${id}/status`, { status }, { headers: this.auth.authHeaders() });
  }

  invoice(orderId: number): Observable<ErpInvoice | null> {
    return this.http.get<ErpInvoice | null>(`${this.apiUrl}/${orderId}/invoice`, { headers: this.auth.authHeaders() });
  }
}
