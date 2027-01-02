import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ErpOrdersService } from '../../../infrastructure/services/erp-orders.service';
import { ErpProductsService } from '../../../infrastructure/services/erp-products.service';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import {
  pageQueryParam,
  parsePageParam,
} from '../../../infrastructure/http/erp-pagination';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpPaginatorComponent } from '../ui/erp-paginator.component';
import { ErpDialogComponent } from '../ui/erp-dialog.component';
import { ErpFieldComponent } from '../ui/erp-field.component';
import { ErpAlertComponent } from '../ui/erp-alert.component';
import { ErpOrder, ErpProduct } from '../../../domain/models/erp.model';

interface DraftLine {
  productId: number | null;
  qty: number;
}

interface DraftLineErrors {
  productId?: string;
  qty?: string;
}

@Component({
  selector: 'app-erp-orders',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    CentsPipe,
    IconComponent,
    ErpPaginatorComponent,
    ErpDialogComponent,
    ErpFieldComponent,
    ErpAlertComponent,
  ],
  templateUrl: './erp-orders.component.html',
})
export class ErpOrdersComponent implements OnInit, OnDestroy {
  auth = inject(ErpAuthService);
  private ordersSvc = inject(ErpOrdersService);
  private productsSvc = inject(ErpProductsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private pageSub?: Subscription;

  readonly loading = signal(true);
  readonly orders = signal<ErpOrder[]>([]);
  readonly page = signal(0);
  readonly pageSize = signal(50);
  readonly total = signal(0);
  readonly products = signal<ErpProduct[]>([]);
  readonly productsLoading = signal(true);
  readonly productsError = signal(false);
  readonly error = signal<string | null>(null);

  readonly createOpen = signal(false);
  readonly createError = signal<string | null>(null);
  readonly customerError = signal('');
  readonly lineErrors = signal<Record<number, DraftLineErrors>>({});
  /** UUID de idempotencia: se crea al abrir el formulario y se reutiliza en los reintentos (F0-04). */
  private createIdempotencyKey: string | null = null;
  readonly detail = signal<ErpOrder | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal<string | null>(null);
  private detailSeq = 0;

  customerName = '';
  readonly lines = signal<DraftLine[]>([{ productId: null, qty: 1 }]);

  ngOnInit(): void {
    this.pageSub = this.route.queryParamMap.subscribe((params) => {
      this.page.set(parsePageParam(params.get('page')));
      this.load();
    });
    this.productsLoading.set(true);
    this.productsError.set(false);
    this.productsSvc.list({ limit: 200 }).subscribe({
      next: (page) => {
        this.products.set(page.items);
        this.productsLoading.set(false);
      },
      error: () => {
        this.products.set([]);
        this.productsLoading.set(false);
        this.productsError.set(true);
      },
    });
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.ordersSvc
      .list({ limit: this.pageSize(), offset: this.page() * this.pageSize() })
      .subscribe({
        next: (page) => {
          this.orders.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Unable to load orders.');
        },
      });
  }

  goToPage(next: number): void {
    const totalPages = Math.max(1, Math.ceil(this.total() / this.pageSize()));
    if (next < 0 || next >= totalPages || next === this.page()) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: pageQueryParam(next) },
      queryParamsHandling: 'merge',
    });
  }

  openCreate(): void {
    this.customerName = '';
    this.lines.set([{ productId: null, qty: 1 }]);
    this.error.set(null);
    this.createError.set(null);
    this.customerError.set('');
    this.lineErrors.set({});
    this.createIdempotencyKey = this.newUuid();
    this.createOpen.set(true);
  }

  closeCreate(): void {
    this.createOpen.set(false);
    this.createError.set(null);
    this.customerError.set('');
    this.lineErrors.set({});
  }

  private newUuid(): string {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    // Fallback para navegadores sin crypto.randomUUID.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const r = (Math.random() * 16) | 0;
      return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  addLine(): void {
    this.lines.update((l) => [...l, { productId: null, qty: 1 }]);
  }

  removeLine(index: number): void {
    this.lines.update((l) => l.filter((_, i) => i !== index));
  }

  updateLine(index: number, field: 'productId' | 'qty', value: number | null): void {
    this.lines.update((l) =>
      l.map((line, i) => (i === index ? { ...line, [field]: value } : line)),
    );
  }

  estimateTotal(): number {
    return this.lines().reduce((sum, line) => {
      const product = this.products().find((p) => p.id === line.productId);
      return sum + (product ? product.priceCents * Number(line.qty || 0) : 0);
    }, 0);
  }

  create(): void {
    this.error.set(null);
    this.createError.set(null);

    const lines = this.lines();
    const customerError = this.customerName.trim() ? '' : 'Customer name is required.';
    const errors: Record<number, DraftLineErrors> = {};
    lines.forEach((line, index) => {
      const lineError: DraftLineErrors = {};
      if (line.productId === null) {
        lineError.productId = 'Select a product.';
      }
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty < 1) {
        lineError.qty = 'Quantity must be a positive integer.';
      }
      if (Object.keys(lineError).length > 0) errors[index] = lineError;
    });
    this.customerError.set(customerError);
    this.lineErrors.set(errors);

    const validLines = lines
      .filter((l) => l.productId !== null && Number(l.qty) > 0)
      .map((l) => ({ productId: Number(l.productId), qty: Number(l.qty) }));

    if (validLines.length === 0) {
      this.createError.set('Add at least one product line with quantity 1 or more.');
    }
    if (customerError || Object.keys(errors).length > 0 || validLines.length === 0) {
      return;
    }

    this.ordersSvc
      .create({
        customerName: this.customerName.trim(),
        lines: validLines,
        idempotencyKey: this.createIdempotencyKey ?? undefined,
      })
      .subscribe({
      next: () => {
        this.createIdempotencyKey = null;
        this.createOpen.set(false);
        this.load();
        this.productsSvc.list({ limit: 200 }).subscribe({
          next: (page) => this.products.set(page.items),
          error: () => undefined,
        });
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 409) {
          this.createError.set(err.error?.message ?? 'Insufficient stock for one of the products.');
        } else if (err.status === 404) {
          this.createError.set(err.error?.message ?? 'Product not found.');
        } else if (err.status === 422) {
          // Misma clave con otro cuerpo: se genera una clave nueva para permitir corregir y reintentar.
          this.createIdempotencyKey = this.newUuid();
          this.createError.set(err.error?.message ?? 'This order request conflicts with a previous attempt. Please review and submit again.');
        } else {
          this.createError.set(err.error?.message ?? 'Unable to create order.');
        }
      },
    });
  }

  transition(order: ErpOrder, status: string): void {
    this.error.set(null);
    this.ordersSvc.transition(order.id, status).subscribe({
      next: () => this.load(),
      error: (err: HttpErrorResponse) => {
        this.error.set(err.error?.message ?? `Unable to change status to ${status}.`);
      },
    });
  }

  openDetail(o: ErpOrder): void {
    const seq = ++this.detailSeq;
    this.detail.set(o);
    this.detailLoading.set(true);
    this.detailError.set(null);
    this.ordersSvc.get(o.id).subscribe({
      next: (full) => {
        if (seq !== this.detailSeq) return;
        this.detail.set(full);
        this.detailLoading.set(false);
      },
      error: () => {
        if (seq !== this.detailSeq) return;
        this.detailLoading.set(false);
        this.detailError.set('Unable to load order details.');
      },
    });
  }

  closeDetail(): void {
    this.detailSeq++;
    this.detail.set(null);
    this.detailLoading.set(false);
    this.detailError.set(null);
  }

  statusClass(status: string): string {
    switch (status) {
      case 'PENDING':
        return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
      case 'PAID':
        return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400';
      case 'SHIPPED':
        return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
      case 'CANCELLED':
      case 'REFUNDED':
        return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
      default:
        return 'bg-gray-100 text-gray-600 dark:bg-darkbg-surface dark:text-gray-300';
    }
  }
}
