import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ErpOrdersService } from '../../../infrastructure/services/erp-orders.service';
import { ErpProductsService } from '../../../infrastructure/services/erp-products.service';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpOrder, ErpProduct } from '../../../domain/models/erp.model';

interface DraftLine {
  productId: number | null;
  qty: number;
}

@Component({
  selector: 'app-erp-orders',
  standalone: true,
  imports: [CommonModule, FormsModule, CentsPipe, IconComponent],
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
        <div class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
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
    </div>

    <!-- Modal nuevo pedido -->
    @if (createOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
        <div class="w-full max-w-2xl rounded-2xl bg-white dark:bg-darkbg-card p-6 shadow-xl max-h-[90vh] overflow-y-auto">
          <h2 class="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white mb-4">
            <app-icon name="shopping-cart" [size]="18" />
            New order
          </h2>
          <form (ngSubmit)="create()" class="space-y-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Customer name</label>
              <input name="customerName" [(ngModel)]="customerName" required class="input-field" placeholder="Customer name" />
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">Lines</label>
                @if (!productsLoading()) {
                  <button type="button" (click)="addLine()" class="inline-flex items-center gap-1 text-xs font-medium text-primary dark:text-accent hover:underline">
                    <app-icon name="plus" [size]="14" />
                    Add line
                  </button>
                }
              </div>
              @if (productsLoading()) {
                <div class="space-y-2" role="status" aria-busy="true" aria-label="Loading products">
                  <div class="skeleton h-10 w-full"></div>
                  <div class="skeleton h-10 w-full"></div>
                </div>
              } @else if (productsError()) {
                <p class="text-sm text-red-600 dark:text-red-400">Unable to load products.</p>
       } @else {
                @for (line of lines(); track $index) {
                  <div class="flex gap-2 items-center">
                    <select
               [ngModel]="line.productId"
               (ngModelChange)="updateLine($index, 'productId', $event)"
               name="product-{{ $index }}"
                      class="input-field flex-1"
                    >
               <option [ngValue]="null">Select product…</option>
               @for (p of products(); track p.id) {
          <option [ngValue]="p.id">{{ p.sku }} — {{ p.name }} ({{ p.priceCents | cents }}, stock {{ p.stock }})</option>
               }
                    </select>
                    <input
               type="number"
               min="1"
                      [ngModel]="line.qty"
               (ngModelChange)="updateLine($index, 'qty', $event)"
               name="qty-{{ $index }}"
               class="input-field w-24"
                    />
                    <button type="button" (click)="removeLine($index)"
                            class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                            [attr.aria-label]="'Remove line ' + ($index + 1)">
                      <app-icon name="x" [size]="16" />
                    </button>
                  </div>
                }
                <p class="text-right text-sm text-gray-600 dark:text-gray-300">
                  Estimated total: <span class="font-semibold">{{ estimateTotal() | cents }}</span>
                </p>
              }
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="createOpen.set(false)" class="btn-outline">Cancel</button>
              <button type="submit" class="btn-primary">Create order</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Modal detalle -->
    @if (detail()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
        <div class="w-full max-w-lg rounded-2xl bg-white dark:bg-darkbg-card p-6 shadow-xl">
          <div class="flex items-center justify-between mb-3">
            <h2 class="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
              <app-icon name="shopping-cart" [size]="18" />
              Order #{{ detail()!.id }}
            </h2>
            <button type="button" (click)="detail.set(null)"
                    class="inline-flex h-11 w-11 -mr-2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-darkbg-surface dark:hover:text-gray-200"
                    aria-label="Close order detail">
              <app-icon name="x" [size]="18" />
            </button>
          </div>
          <p class="text-sm text-gray-600 dark:text-gray-300 mb-3">{{ detail()!.customerName }}</p>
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
            <p class="text-sm text-red-600 dark:text-red-400 mb-3">{{ detailError() }}</p>
          } @else {
            <ul class="divide-y divide-gray-100 dark:divide-gray-800 mb-3">
              @for (it of detail()!.items ?? []; track it.id) {
                <li class="py-2 flex items-center justify-between text-sm">
           <span class="text-gray-700 dark:text-gray-200">{{ it.productName ?? it.productSku ?? 'Product #' + it.productId }} × {{ it.qty }}</span>
           <span class="font-mono">{{ it.lineTotalCents | cents }}</span>
                </li>
              }
            </ul>
          }
          <div class="flex justify-end">
            <button type="button" (click)="detail.set(null)" class="btn-outline">Close</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ErpOrdersComponent implements OnInit {
  auth = inject(ErpAuthService);
  private ordersSvc = inject(ErpOrdersService);
  private productsSvc = inject(ErpProductsService);

  readonly loading = signal(true);
  readonly orders = signal<ErpOrder[]>([]);
  readonly products = signal<ErpProduct[]>([]);
  readonly productsLoading = signal(true);
  readonly productsError = signal(false);
  readonly error = signal<string | null>(null);

  readonly createOpen = signal(false);
  /** UUID de idempotencia: se crea al abrir el formulario y se reutiliza en los reintentos (F0-04). */
  private createIdempotencyKey: string | null = null;
  readonly detail = signal<ErpOrder | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal<string | null>(null);

  customerName = '';
  readonly lines = signal<DraftLine[]>([{ productId: null, qty: 1 }]);

  ngOnInit(): void {
    this.load();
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

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.ordersSvc.list().subscribe({
      next: (list) => {
        this.orders.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Unable to load orders.');
      },
    });
  }

  openCreate(): void {
    this.customerName = '';
    this.lines.set([{ productId: null, qty: 1 }]);
    this.error.set(null);
    this.createIdempotencyKey = this.newUuid();
    this.createOpen.set(true);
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
    const validLines = this.lines()
      .filter((l) => l.productId !== null && Number(l.qty) > 0)
      .map((l) => ({ productId: Number(l.productId), qty: Number(l.qty) }));

    if (!this.customerName.trim() || validLines.length === 0) {
      this.error.set('Customer name and at least one line are required.');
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
          this.error.set(err.error?.message ?? 'Insufficient stock for one of the products.');
        } else if (err.status === 404) {
          this.error.set(err.error?.message ?? 'Product not found.');
        } else if (err.status === 422) {
          // Misma clave con otro cuerpo: se genera una clave nueva para permitir corregir y reintentar.
          this.createIdempotencyKey = this.newUuid();
          this.error.set(err.error?.message ?? 'This order request conflicts with a previous attempt. Please review and submit again.');
        } else {
          this.error.set(err.error?.message ?? 'Unable to create order.');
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
    this.detail.set(o);
    this.detailLoading.set(true);
    this.detailError.set(null);
    this.ordersSvc.get(o.id).subscribe({
      next: (full) => {
        this.detail.set(full);
        this.detailLoading.set(false);
      },
      error: () => {
        this.detailLoading.set(false);
        this.detailError.set('Unable to load order details.');
      },
    });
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
