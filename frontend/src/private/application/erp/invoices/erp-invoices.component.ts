import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ErpInvoicesService } from '../../../infrastructure/services/erp-invoices.service';
import {
  pageQueryParam,
  parsePageParam,
} from '../../../infrastructure/http/erp-pagination';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpPaginatorComponent } from '../ui/erp-paginator.component';
import { ErpInvoice } from '../../../domain/models/erp.model';

@Component({
  selector: 'app-erp-invoices',
  standalone: true,
  imports: [CommonModule, CentsPipe, IconComponent, ErpPaginatorComponent],
  template: `
    <div class="space-y-5">
      <div>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Invoices</h1>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Consecutive numbering, frozen totals. Admin only.
        </p>
      </div>

      @if (error()) {
        <div class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
          <span class="flex items-center gap-2"><app-icon name="alert-triangle" [size]="16" /> {{ error() }}</span>
          <button type="button" (click)="load()" class="inline-flex items-center gap-1 text-xs font-semibold underline shrink-0">
            <app-icon name="refresh" [size]="14" /> Retry
          </button>
        </div>
      }

      @if (selected(); as inv) {
        <div class="card border-2 border-primary/20 dark:border-crimson/30">
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <p class="flex items-center gap-1.5 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                <app-icon name="receipt" [size]="14" /> Invoice
              </p>
              <h2 class="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">#{{ inv.number }}</h2>
              <p class="text-sm text-gray-500 dark:text-gray-400">Order #{{ inv.orderId }} · issued {{ inv.issuedAt }}</p>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" (click)="printInvoice(inv)" class="btn-primary text-xs px-3 py-2">
                <app-icon name="printer" [size]="14" />
                Print / PDF
              </button>
              <button type="button" (click)="selected.set(null)" class="btn-outline text-xs px-3 py-2">Close</button>
            </div>
          </div>
          <dl class="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div>
              <dt class="text-gray-500 dark:text-gray-400">Subtotal</dt>
              <dd class="font-mono">{{ inv.subtotalCents | cents }}</dd>
            </div>
            <div>
              <dt class="text-gray-500 dark:text-gray-400">Tax ({{ inv.taxRateBps / 100 }}%)</dt>
              <dd class="font-mono">{{ inv.taxCents | cents }}</dd>
            </div>
            <div>
              <dt class="text-gray-500 dark:text-gray-400">Total</dt>
              <dd class="font-mono font-bold text-lg">{{ inv.totalCents | cents }}</dd>
            </div>
          </dl>
        </div>
      }

      <div class="card overflow-x-auto p-0">
        <table class="w-full text-sm">
          <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
            <tr>
              <th class="px-4 py-3">Number</th>
              <th class="px-4 py-3">Order</th>
              <th class="px-4 py-3">Issued</th>
              <th class="px-4 py-3 text-right">Subtotal</th>
              <th class="px-4 py-3 text-right">Tax</th>
              <th class="px-4 py-3 text-right">Total</th>
              <th class="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800" [attr.aria-busy]="loading()">
            @if (loading()) {
              @for (r of [1, 2, 3, 4, 5, 6]; track r) {
                <tr class="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-14"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-10"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-28"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-16 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-14 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-16 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-20 ml-auto"></div></td>
                </tr>
              }
            }
            @if (!loading()) {
              @for (inv of invoices(); track inv.id) {
                <tr
                  (click)="selected.set(inv)"
                  class="cursor-pointer hover:bg-gray-50 dark:hover:bg-darkbg-surface text-gray-700 dark:text-gray-200"
                  [class.bg-gray-50]="selected()?.id === inv.id"
                  [class.dark:bg-darkbg-surface]="selected()?.id === inv.id"
                >
                  <td class="px-4 py-3 font-mono font-semibold">#{{ inv.number }}</td>
                  <td class="px-4 py-3 font-mono text-xs">#{{ inv.orderId }}</td>
                  <td class="px-4 py-3">{{ inv.issuedAt }}</td>
                  <td class="px-4 py-3 text-right font-mono">{{ inv.subtotalCents | cents }}</td>
                  <td class="px-4 py-3 text-right font-mono">{{ inv.taxCents | cents }}</td>
                  <td class="px-4 py-3 text-right font-mono font-semibold">{{ inv.totalCents | cents }}</td>
                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <button
               type="button"
        (click)="$event.stopPropagation(); printInvoice(inv)"
               class="inline-flex items-center gap-1 text-xs text-primary dark:text-accent hover:underline"
                    >
                      <app-icon name="printer" [size]="13" />
                      Print / PDF
                    </button>
                  </td>
                </tr>
       }
              @if (!error() && invoices().length === 0) {
                <tr><td colspan="7" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No invoices issued yet.</td></tr>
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
  `,
})
export class ErpInvoicesComponent implements OnInit, OnDestroy {
  private svc = inject(ErpInvoicesService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private pageSub?: Subscription;

  readonly loading = signal(true);
  readonly invoices = signal<ErpInvoice[]>([]);
  readonly error = signal<string | null>(null);
  readonly selected = signal<ErpInvoice | null>(null);
  readonly page = signal(0);
  readonly pageSize = signal(50);
  readonly total = signal(0);

  ngOnInit(): void {
    this.pageSub = this.route.queryParamMap.subscribe((params) => {
      this.page.set(parsePageParam(params.get('page')));
      this.selected.set(null);
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc
      .list({ limit: this.pageSize(), offset: this.page() * this.pageSize() })
      .subscribe({
        next: (page) => {
          this.invoices.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Unable to load invoices.');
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

  printInvoice(inv: ErpInvoice): void {
    this.router.navigate(['/erp/invoices', inv.id, 'print']);
  }
}
