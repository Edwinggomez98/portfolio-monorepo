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
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Orders</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Creating an order reserves stock atomically. Status flow: PENDING → PAID → SHIPPED.
          </p>
        </div>
        <button type="button" (click)="openCreate()" class="btn-primary">
          <app-icon name="plus" [size]="16" />
          New order
        </button>
      </div>

      @if (error()) {
        <div role="alert" aria-live="assertive" class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
          <span class="flex items-center gap-2"><app-icon name="alert-triangle" [size]="16" /> {{ error() }}</span>
          <button type="button" (click)="load()" class="inline-flex items-center gap-1 text-xs font-semibold underline shrink-0">
            <app-icon name="refresh" [size]="14" /> Retry
          </button>
        </div>
      }

      <div class="card overflow-x-auto p-0">
        <table class="w-full text-sm">
          <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
            <tr>
              <th class="px-4 py-3">#</th>
              <th class="px-4 py-3">Customer</th>
              <th class="px-4 py-3">Status</th>
              <th class="px-4 py-3 text-right">Total</th>
              <th class="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800" [attr.aria-busy]="loading()">
            @if (loading()) {
              @for (r of [1, 2, 3, 4, 5, 6]; track r) {
                <tr class="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-10"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-3/4"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-5 w-20"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-16 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-24 ml-auto"></div></td>
                </tr>
              }
            }
            @if (!loading()) {
              @for (o of orders(); track o.id) {
                <tr class="text-gray-700 dark:text-gray-200">
                  <td class="px-4 py-3 font-mono text-xs">#{{ o.id }}</td>
                  <td class="px-4 py-3">{{ o.customerName }}</td>
                  <td class="px-4 py-3">
                    <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full"
            [ngClass]="statusClass(o.status)">{{ o.status }}</span>
                  </td>
                  <td class="px-4 py-3 text-right font-mono">{{ o.totalCents | cents }}</td>
                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    @if (auth.isAdmin) {
                      @if (o.status === 'PENDING') {
                 <button type="button" (click)="transition(o, 'PAID')" class="text-xs font-semibold text-green-600 dark:text-green-400 hover:underline mr-3">Mark PAID</button>
          <button type="button" (click)="transition(o, 'CANCELLED')" class="text-xs text-red-600 dark:text-red-400 hover:underline mr-3">Cancel</button>
                      }
        @if (o.status === 'PAID') {
                 <button type="button" (click)="transition(o, 'SHIPPED')" class="text-xs font-semibold text-primary dark:text-accent hover:underline mr-3">Mark SHIPPED</button>
          <button type="button" (click)="transition(o, 'REFUNDED')" class="text-xs text-red-600 dark:text-red-400 hover:underline mr-3">Refund</button>
                      }
                    }
                    <button type="button" (click)="openDetail(o)" class="text-xs text-gray-500 dark:text-gray-400 hover:underline">Detail</button>
                  </td>
                </tr>
       }
              @if (!error() && orders().length === 0) {
                <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No orders yet.</td></tr>
       }
            }
          </tbody>
        </table>
      </div>

      <erp-paginator
        [page]="page()"
        [total]="total()"
        [pageSize]="pageSize()"
        [disabled]="loading()"
        (pageChange)="goToPage($event)"
      />
    </div>

    <!-- Diálogo nuevo pedido -->
    <erp-dialog
      [open]="createOpen()"
      title="New order"
      titleId="order-create-title"
      size="xl"
      (closed)="closeCreate()"
    >
      <form id="order-create-form" (ngSubmit)="create()" class="space-y-4" novalidate>
        @if (createError()) {
          <erp-alert tone="danger" title="No se pudo crear el pedido">{{ createError() }}</erp-alert>
        }
        <erp-field #customerField inputId="order-customer" label="Customer name" [required]="true" [error]="customerError()">
          <input
            id="order-customer"
            name="customerName"
            [(ngModel)]="customerName"
            required
            class="input-field"
            placeholder="Customer name"
            [attr.aria-describedby]="customerField.describedBy()"
            [attr.aria-invalid]="customerField.error() ? 'true' : null"
          />
        </erp-field>

        <fieldset class="space-y-2">
          <legend class="flex w-full items-center justify-between gap-2">
            <span class="text-sm font-medium text-erp-text">Lines</span>
            @if (!productsLoading()) {
              <button
                type="button"
                (click)="addLine()"
                class="inline-flex items-center gap-1 text-xs font-medium text-erp-action hover:underline"
              >
                <app-icon name="plus" [size]="14" />
                Add line
              </button>
            }
          </legend>
          @if (productsLoading()) {
            <div class="space-y-2" role="status" aria-busy="true" aria-label="Loading products">
              <div class="skeleton h-10 w-full"></div>
              <div class="skeleton h-10 w-full"></div>
            </div>
          } @else if (productsError()) {
            <erp-alert tone="danger" title="Error">Unable to load products.</erp-alert>
          } @else {
            @for (line of lines(); track $index) {
              <div class="flex flex-wrap sm:flex-nowrap gap-2 items-start">
                <div class="min-w-0 flex-1">
                  <erp-field
                    #lineProductField
                    [inputId]="'order-product-' + $index"
                    [label]="'Product ' + ($index + 1)"
                    [required]="true"
                    [error]="lineErrors()[$index]?.productId ?? ''"
                  >
                    <select
                      [id]="'order-product-' + $index"
                      [ngModel]="line.productId"
                      (ngModelChange)="updateLine($index, 'productId', $event)"
                      [name]="'product-' + $index"
                      class="input-field w-full"
                      [attr.aria-describedby]="lineProductField.describedBy()"
                      [attr.aria-invalid]="lineProductField.error() ? 'true' : null"
                    >
                      <option [ngValue]="null">Select product…</option>
                      @for (p of products(); track p.id) {
                        <option [ngValue]="p.id">{{ p.sku }} — {{ p.name }} ({{ p.priceCents | cents }}, stock {{ p.stock }})</option>
                      }
                    </select>
                  </erp-field>
                </div>
                <div class="w-24 shrink-0">
                  <erp-field
                    #lineQtyField
                    [inputId]="'order-qty-' + $index"
                    label="Qty"
                    [required]="true"
                    [error]="lineErrors()[$index]?.qty ?? ''"
                  >
                    <input
                      [id]="'order-qty-' + $index"
                      type="number"
                      min="1"
                      [ngModel]="line.qty"
                      (ngModelChange)="updateLine($index, 'qty', $event)"
                      [name]="'qty-' + $index"
                      class="input-field w-full"
                      [attr.aria-describedby]="lineQtyField.describedBy()"
                      [attr.aria-invalid]="lineQtyField.error() ? 'true' : null"
                    />
                  </erp-field>
                </div>
                <button
                  type="button"
                  (click)="removeLine($index)"
                  class="mt-6 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-erp-control text-erp-danger hover:bg-erp-danger/10"
                  [attr.aria-label]="'Remove line ' + ($index + 1)"
                >
                  <app-icon name="x" [size]="16" />
                </button>
              </div>
            }
            <p class="text-right text-sm text-erp-text-muted">
              Estimated total: <span class="font-semibold text-erp-text">{{ estimateTotal() | cents }}</span>
            </p>
          }
        </fieldset>
      </form>
      <div erp-dialog-footer class="flex justify-end gap-2">
        <button type="button" (click)="closeCreate()" class="btn-outline">Cancel</button>
        <button type="submit" form="order-create-form" class="btn-primary">Create order</button>
      </div>
    </erp-dialog>

    <!-- Diálogo detalle -->
    <erp-dialog
      [open]="detail() !== null"
      [title]="'Order #' + (detail()?.id ?? '')"
      titleId="order-detail-title"
      size="lg"
      (closed)="closeDetail()"
    >
      @if (detail(); as order) {
        <p class="text-sm text-erp-text-muted mb-3">{{ order.customerName }}</p>
        @if (detailLoading()) {
          <div class="space-y-3 mb-3" role="status" aria-busy="true" aria-label="Loading order details">
            @for (i of [1, 2, 3]; track i) {
              <div class="flex items-center justify-between gap-3">
                <div class="skeleton h-3.5 w-1/2"></div>
                <div class="skeleton h-3.5 w-16"></div>
              </div>
            }
          </div>
        } @else if (detailError()) {
          <erp-alert tone="danger" title="Error">{{ detailError() }}</erp-alert>
        } @else {
          <ul class="divide-y divide-erp-line mb-3">
            @for (it of order.items ?? []; track it.id) {
              <li class="py-2 flex items-center justify-between gap-3 text-sm">
                <span class="text-erp-text">{{ it.productName ?? it.productSku ?? 'Product #' + it.productId }} × {{ it.qty }}</span>
                <span class="font-mono tabular-nums">{{ it.lineTotalCents | cents }}</span>
              </li>
            }
          </ul>
        }
      }
      <div erp-dialog-footer>
        <button type="button" (click)="closeDetail()" class="btn-outline">Close</button>
      </div>
    </erp-dialog>
  `,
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
