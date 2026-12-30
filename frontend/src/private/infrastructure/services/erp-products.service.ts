import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpProduct, InventoryMove } from '../../domain/models/erp.model';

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

export interface BulkRowLink {
  sheet?: string;
  column?: string;
  row?: number;
}

export interface BulkImportFileError {
  row?: number;
  field: string;
  message: string;
}

export interface BulkImportRow {
  sku?: unknown;
  name?: unknown;
  description?: unknown;
  priceCents?: unknown;
  stock?: unknown;
  minStock?: unknown;
}

export interface BulkImportJob {
  id: number;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'DONE_WITH_ERRORS' | 'FAILED';
  mode: 'all_or_nothing' | 'valid_only';
  fileName: string | null;
  totalRows: number;
  processedRows: number;
  insertedRows: number;
  skippedRows: number;
  invalidRows: number;
  errors: Array<{ index: number; sku: string | null; errors: Array<{ field: string; message: string }>; link?: BulkRowLink }>;
  error: string | null;
  createdBy: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ServerRowValidation {
  index: number;
  sku: string | null;
  valid: boolean;
  errors: Array<{ field: string; message: string }>;
  link?: BulkRowLink;
}

export interface ServerValidationResponse {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  fileErrors: BulkImportFileError[];
  rows: ServerRowValidation[];
  ok: boolean;
}

@Injectable({ providedIn: 'root' })
export class ErpProductsService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/products`;

  list(query: ProductListQuery = {}): Observable<ProductPage> {
    let params = new HttpParams();
    if (query.limit != null) params = params.set('limit', query.limit);
    if (query.offset != null) params = params.set('offset', query.offset);
    if (query.search) params = params.set('search', query.search);
    return this.http.get<ProductPage>(this.apiUrl, { params });
  }

  summary(): Observable<ProductSummary> {
    return this.http.get<ProductSummary>(`${this.apiUrl}/summary`);
  }

  get(id: number): Observable<ErpProduct> {
    return this.http.get<ErpProduct>(`${this.apiUrl}/${id}`);
  }

  create(payload: CreateProductPayload): Observable<ErpProduct> {
    return this.http.post<ErpProduct>(this.apiUrl, payload);
  }

  update(id: number, payload: UpdateProductPayload): Observable<ErpProduct> {
    return this.http.patch<ErpProduct>(`${this.apiUrl}/${id}`, payload);
  }

  archive(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }

  adjustStock(id: number, payload: AdjustStockPayload): Observable<ErpProduct> {
    return this.http.post<ErpProduct>(`${this.apiUrl}/${id}/stock`, payload);
  }

  moves(productId: number): Observable<InventoryMove[]> {
    return this.http.get<InventoryMove[]>(`${this.apiUrl}/${productId}/moves`);
  }

  recentMoves(): Observable<InventoryMove[]> {
    return this.http.get<InventoryMove[]>(`${this.apiUrl}/moves`);
  }

  // ── Importación masiva (ERP.md §15) ─────────────────────────────────────

  /** Descarga la plantilla XLSX (blob) desde el backend. */
  bulkTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/bulk/template?format=${format}`, {
      responseType: 'blob',
    });
  }

  /** Valida el lote en el servidor (reglas + duplicados + SKU existentes) sin escribir. */
  validateBulk(payload: {
    rows: BulkImportRow[];
    links?: Array<BulkRowLink | null>;
    fileErrors?: BulkImportFileError[];
  }): Observable<ServerValidationResponse> {
    return this.http.post<ServerValidationResponse>(`${this.apiUrl}/bulk/validate`, payload);
  }

  /** Encola la importación (202 Accepted). El worker procesa; hacer polling de job(). */
  importBulk(payload: {
    rows: BulkImportRow[];
    links?: Array<BulkRowLink | null>;
    fileErrors?: BulkImportFileError[];
    fileName?: string;
    mode?: 'all_or_nothing' | 'valid_only';
  }): Observable<{ jobId: number; status: string; totalRows: number }> {
    return this.http.post<{ jobId: number; status: string; totalRows: number }>(
      `${this.apiUrl}/bulk`,
      payload,
    );
  }

  bulkJob(id: number): Observable<BulkImportJob> {
    return this.http.get<BulkImportJob>(`${this.apiUrl}/bulk/jobs/${id}`);
  }

  bulkJobs(limit = 20): Observable<BulkImportJob[]> {
    return this.http.get<BulkImportJob[]>(`${this.apiUrl}/bulk/jobs`, {
      params: new HttpParams().set('limit', limit),
    });
  }
}
