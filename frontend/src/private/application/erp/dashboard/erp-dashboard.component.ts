import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ErpProductsService } from '../../../infrastructure/services/erp-products.service';
import { ErpOrdersService } from '../../../infrastructure/services/erp-orders.service';
import { ErpInvoicesService } from '../../../infrastructure/services/erp-invoices.service';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpInvoice, ErpOrder, ErpProduct } from '../../../domain/models/erp.model';

@Component({
  selector: 'app-erp-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, CentsPipe, IconComponent],
  template: `
    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Dashboard</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Live snapshot of inventory, orders and invoices.
          </p>
        </div>
        <a routerLink="/erp/orders" class="btn-primary">
          <app-icon name="plus" [size]="16" />
          New order
        </a>
      </div>

      @if (loading()) {
        <div class="space-y-6" role="status" aria-busy="true" aria-label="Loading dashboard">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            @for (i of [1, 2, 3, 4]; track i) {
              <div class="card">
         <div class="skeleton h-3 w-20"></div>
         <div class="skeleton h-8 w-12 mt-2"></div>
              </div>
            }
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            @for (i of [1, 2]; track i) {
       <section class="card">
         <div class="flex items-center justify-between mb-4">
           <div class="skeleton h-4 w-36"></div>
           <div class="skeleton h-3 w-14"></div>
         </div>
                <div class="space-y-3">
           @for (j of [1, 2, 3, 4]; track j) {
             <div class="flex items-center justify-between gap-3">
               <div class="skeleton h-3.5 w-1/2"></div>
               <div class="skeleton h-4 w-16"></div>
             </div>
           }
         </div>
              </section>
            }
          </div>
        </div>
      } @else if (error()) {
        <div class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
          <span>{{ error() }}</span>
          <button type="button" (click)="load()" class="text-xs font-semibold underline shrink-0">Retry</button>
        </div>
      } @else {
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="card">
            <p class="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <app-icon name="box" [size]="14" /> Products
            </p>
            <p class="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{{ productTotal() }}</p>
          </div>
          <div class="card">
            <p class="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <app-icon name="alert-triangle" [size]="14" /> Low stock
            </p>
            <p class="mt-1 text-2xl font-bold tabular-nums" [class.text-red-600]="lowStock().length > 0" [class.text-gray-900]="lowStock().length === 0" [class.dark:text-white]="lowStock().length === 0">
              {{ lowStock().length }}
            </p>
          </div>
          <div class="card">
            <p class="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <app-icon name="shopping-cart" [size]="14" /> Orders
            </p>
            <p class="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{{ orders().length }}</p>
          </div>
          @if (auth.isAdmin) {
            <div class="card">
              <p class="flex items-center gap-2 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                <app-icon name="receipt" [size]="14" /> Invoices
              </p>
              <p class="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{{ invoices().length }}</p>
            </div>
          }
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section class="card">
            <div class="flex items-center justify-between mb-4">
              <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
                <app-icon name="alert-triangle" [size]="16" class="text-red-600 dark:text-red-400" />
                Low stock products
              </h2>
              <a routerLink="/erp/products" class="text-sm text-primary dark:text-accent hover:underline">View all</a>
            </div>
            @if (lowStock().length === 0) {
              <p class="text-sm text-gray-500 dark:text-gray-400">All products are above the minimum stock.</p>
            } @else {
              <ul class="divide-y divide-gray-100 dark:divide-gray-800">
                @for (p of lowStock(); track p.id) {
                  <li class="py-2 flex items-center justify-between text-sm">
                    <span class="text-gray-700 dark:text-gray-200 truncate">{{ p.name }}</span>
                    <span class="font-mono text-xs px-2 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
                      {{ p.stock }} / min {{ p.minStock }}
                    </span>
                  </li>
                }
              </ul>
            }
          </section>

          <section class="card">
            <div class="flex items-center justify-between mb-4">
              <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
                <app-icon name="shopping-cart" [size]="16" />
                Recent orders
              </h2>
              <a routerLink="/erp/orders" class="text-sm text-primary dark:text-accent hover:underline">View all</a>
            </div>
            @if (orders().length === 0) {
              <p class="text-sm text-gray-500 dark:text-gray-400">No orders yet.</p>
            } @else {
              <ul class="divide-y divide-gray-100 dark:divide-gray-800">
                @for (o of orders().slice(0, 5); track o.id) {
                  <li class="py-2 flex items-center justify-between text-sm">
                    <span class="text-gray-700 dark:text-gray-200 truncate">#{{ o.id }} · {{ o.customerName }}</span>
                    <span class="flex items-center gap-2">
                      <span class="font-mono text-xs">{{ o.totalCents | cents }}</span>
                      <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-darkbg-surface text-gray-600 dark:text-gray-300">{{ o.status }}</span>
                    </span>
                  </li>
                }
              </ul>
            }
          </section>
        </div>
      }
    </div>
  `,
})
export class ErpDashboardComponent implements OnInit {
  auth = inject(ErpAuthService);
  private productsSvc = inject(ErpProductsService);
  private ordersSvc = inject(ErpOrdersService);
  private invoicesSvc = inject(ErpInvoicesService);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly products = signal<ErpProduct[]>([]);
  readonly productTotal = signal(0);
  readonly orders = signal<ErpOrder[]>([]);
  readonly invoices = signal<ErpInvoice[]>([]);

  lowStock = () => this.products().filter((p) => p.stock <= p.minStock);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const invoices$ = this.auth.isAdmin ? this.invoicesSvc.list() : of([]);

    forkJoin({
      summary: this.productsSvc.summary(),
      orders: this.ordersSvc.list(),
      invoices: invoices$,
    }).subscribe({
      next: ({ summary, orders, invoices }) => {
        this.products.set(summary.lowStock);
        this.productTotal.set(summary.total);
        this.orders.set(orders);
        this.invoices.set(invoices);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Unable to load dashboard data.');
      },
    });
  }
}
