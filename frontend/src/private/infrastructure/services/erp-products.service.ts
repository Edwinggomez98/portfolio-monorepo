import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpProduct, InventoryMove } from '../../domain/models/erp.model';
import { ErpAuthService } from './erp-auth.service';

export interface CreateProductPayload {
  sku: string;
  name: string;
  description?: string;
  priceCents: number;
  stock: number;
  minStock?: number;
}

export interface UpdateProductPayload {
  name?: string;
  description?: string;
  priceCents?: number;
  minStock?: number;
}

export interface AdjustStockPayload {
  type: 'IN' | 'OUT';
  qty: number;
  reason: string;
}

export interface ProductListQuery {
  limit?: number;
  offset?: number;
  search?: string;
}

export interface ProductPage {
  items: ErpProduct[];
  total: number;
}

export interface ProductSummary {
  total: number;
  lowStockCount: number;
  lowStock: ErpProduct[];
}

@Injectable({ providedIn: 'root' })
export class ErpProductsService {
  private http = inject(HttpClient);
  private auth = inject(ErpAuthService);
  private apiUrl = `${environment.apiUrl}/erp/products`;

  list(query: ProductListQuery = {}): Observable<ProductPage> {
    let params = new HttpParams();
    if (query.limit != null) params = params.set('limit', query.limit);
    if (query.offset != null) params = params.set('offset', query.offset);
    if (query.search) params = params.set('search', query.search);
    return this.http.get<ProductPage>(this.apiUrl, {
      headers: this.auth.authHeaders(),
      params,
    });
  }

  summary(): Observable<ProductSummary> {
    return this.http.get<ProductSummary>(`${this.apiUrl}/summary`, {
      headers: this.auth.authHeaders(),
    });
  }

  get(id: number): Observable<ErpProduct> {
    return this.http.get<ErpProduct>(`${this.apiUrl}/${id}`, { headers: this.auth.authHeaders() });
  }

  create(payload: CreateProductPayload): Observable<ErpProduct> {
    return this.http.post<ErpProduct>(this.apiUrl, payload, { headers: this.auth.authHeaders() });
  }

  update(id: number, payload: UpdateProductPayload): Observable<ErpProduct> {
    return this.http.patch<ErpProduct>(`${this.apiUrl}/${id}`, payload, { headers: this.auth.authHeaders() });
  }

  archive(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`, { headers: this.auth.authHeaders() });
  }

  adjustStock(id: number, payload: AdjustStockPayload): Observable<ErpProduct> {
    return this.http.post<ErpProduct>(`${this.apiUrl}/${id}/stock`, payload, { headers: this.auth.authHeaders() });
  }

  moves(productId: number): Observable<InventoryMove[]> {
    return this.http.get<InventoryMove[]>(`${this.apiUrl}/${productId}/moves`, { headers: this.auth.authHeaders() });
  }

  recentMoves(): Observable<InventoryMove[]> {
    return this.http.get<InventoryMove[]>(`${this.apiUrl}/moves`, { headers: this.auth.authHeaders() });
  }
}
