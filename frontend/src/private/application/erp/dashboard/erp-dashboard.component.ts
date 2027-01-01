import { Component, computed, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import {
  ErpReportsService,
  ReportPeriodDays,
} from '../../../infrastructure/services/erp-reports.service';
import { ErpReportSummary } from '../../../domain/models/erp.model';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpKpiComponent } from '../ui/erp-kpi.component';
import { ErpAlertComponent } from '../ui/erp-alert.component';
import { ErpEmptyComponent } from '../ui/erp-empty.component';
import { ErpDailySalesChartComponent } from './erp-daily-sales-chart.component';

const STATUS_ORDER = ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED', 'REFUNDED'];

/**
 * Dashboard ejecutivo del ERP (F4-04, PLAN_REFORMA_ERP §6.3).
 * Una sola petición a `reports/summary`; `seller` no ve importes.
 */
@Component({
  selector: 'app-erp-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    CentsPipe,
    IconComponent,
    ErpKpiComponent,
    ErpAlertComponent,
    ErpEmptyComponent,
    ErpDailySalesChartComponent,
  ],
  template: `
    <div class="space-y-6">
      <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-bold text-erp-text">Dashboard</h1>
          <p class="text-sm text-erp-text-muted">
            Business summary for the selected period (Europe/Madrid).
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
          <span class="text-xs font-medium uppercase tracking-wide text-erp-text-muted">Period</span>
          @for (days of periods; track days) {
            <button
              type="button"
              (click)="selectPeriod(days)"
              [attr.aria-pressed]="period() === days"
              [disabled]="loading()"
              class="inline-flex min-h-9 items-center rounded-erp-control border px-3 py-1.5 text-xs font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
              [ngClass]="
                period() === days
                  ? 'border-erp-action bg-erp-action/10 text-erp-action'
                  : 'border-erp-control-border bg-erp-surface text-erp-text hover:bg-erp-surface-muted'
              "
            >
              {{ days }} days
            </button>
          }
        </div>
      </div>

      @if (loading()) {
        <div class="space-y-6" role="status" aria-busy="true" aria-label="Loading dashboard">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            @for (i of [1, 2, 3, 4]; track i) {
              <div class="rounded-erp-surface border border-erp-line bg-erp-surface p-4">
                <div class="skeleton h-3 w-24"></div>
                <div class="skeleton mt-2 h-8 w-20"></div>
              </div>
            }
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4 lg:col-span-2">
              <div class="skeleton h-4 w-36"></div>
              <div class="skeleton mt-4 h-48 w-full"></div>
            </div>
            <div class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4">
              <div class="skeleton h-4 w-28"></div>
              <div class="skeleton mt-3 h-9 w-16"></div>
              <div class="skeleton mt-4 h-24 w-full"></div>
            </div>
          </div>
        </div>
      } @else if (error()) {
        <erp-alert tone="danger" title="Unable to load dashboard">
          <span class="block">{{ error() }}</span>
          <button type="button" (click)="load()" class="mt-1 text-xs font-semibold underline">
            Retry
          </button>
        </erp-alert>
      } @else {
        @if (summary(); as s) {
        <div class="space-y-6">
          <!-- KPIs: admin ve importes; seller solo pedidos, pendientes y stock -->
          @if (isAdmin()) {
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <erp-kpi
                label="Net sales"
                [value]="(s.sales?.netCents ?? 0) | cents"
                hint="Issued invoices, excluding refunds"
              >
                <app-icon erpKpiIcon name="receipt" [size]="14" />
              </erp-kpi>
              <erp-kpi
                label="Average ticket"
                [value]="(s.sales?.averageCents ?? 0) | cents"
                hint="Per issued invoice"
              >
                <app-icon erpKpiIcon name="trending-up" [size]="14" />
              </erp-kpi>
              <erp-kpi label="Orders" [value]="s.orders.total" hint="Created in the period">
                <app-icon erpKpiIcon name="shopping-cart" [size]="14" />
              </erp-kpi>
              <erp-kpi
                label="Low stock"
                [value]="s.lowStockCount"
                [hint]="s.lowStockCount > 0 ? 'Needs review' : 'All above minimum'"
              >
                <app-icon erpKpiIcon name="alert-triangle" [size]="14" />
              </erp-kpi>
            </div>
          } @else {
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <erp-kpi label="Orders" [value]="s.orders.total" hint="Created in the period">
                <app-icon erpKpiIcon name="shopping-cart" [size]="14" />
              </erp-kpi>
              <erp-kpi label="Pending orders" [value]="pending()" hint="Awaiting payment">
                <app-icon erpKpiIcon name="clock" [size]="14" />
              </erp-kpi>
              <erp-kpi
                label="Low stock"
                [value]="s.lowStockCount"
                [hint]="s.lowStockCount > 0 ? 'Needs review' : 'All above minimum'"
              >
                <app-icon erpKpiIcon name="alert-triangle" [size]="14" />
              </erp-kpi>
            </div>
          }

          @if (isEmpty()) {
            <erp-empty
              title="No activity in this period"
              description="There are no orders, sales or stock alerts for the selected period. Try another period or create an order."
            >
              <a routerLink="/erp/orders" class="btn-primary">Go to orders</a>
            </erp-empty>
          } @else {
            <!-- Ventas diarias (2/3) + pedidos pendientes (1/3) -->
            <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
              @if (isAdmin()) {
                <section class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4 lg:col-span-2">
                  <div class="mb-3 flex items-center justify-between gap-3">
                    <h2 class="text-base font-semibold text-erp-text">Daily net sales</h2>
                    <span class="text-xs text-erp-text-muted">
                      {{ (s.daily ?? []).length }} day(s) with sales
                    </span>
                  </div>
                  <erp-daily-sales-chart [data]="s.daily ?? []" />
                </section>
              }

              <section
                class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4"
                [ngClass]="isAdmin() ? '' : 'lg:col-span-3'"
              >
                <div class="flex items-center justify-between gap-3">
                  <h2 class="text-base font-semibold text-erp-text">Pending orders</h2>
                  <a routerLink="/erp/orders" class="text-sm font-medium text-erp-action hover:underline">
                    View orders
                  </a>
                </div>
                <p class="mt-2 text-3xl font-semibold tabular-nums text-erp-text">{{ pending() }}</p>
                <p class="text-xs text-erp-text-muted">Awaiting payment</p>
                @if (statusEntries().length > 0) {
                  <dl class="mt-4 divide-y divide-erp-line border-t border-erp-line">
                    @for (row of statusEntries(); track row.status) {
                      <div class="flex items-center justify-between gap-3 py-2 text-sm">
                        <dt class="text-erp-text-muted">{{ row.status }}</dt>
                        <dd class="font-mono tabular-nums text-erp-text">{{ row.count }}</dd>
                      </div>
                    }
                  </dl>
                }
              </section>
            </div>

            <!-- Productos más vendidos y stock bajo -->
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4">
                <div class="flex items-center justify-between gap-3">
                  <h2 class="text-base font-semibold text-erp-text">Top products</h2>
                  <a routerLink="/erp/products" class="text-sm font-medium text-erp-action hover:underline">
                    View products
                  </a>
                </div>
                @if (s.topProducts.length === 0) {
                  <p class="mt-3 text-sm text-erp-text-muted">No products sold in this period.</p>
                } @else {
                  <ol class="mt-2 divide-y divide-erp-line">
                    @for (p of s.topProducts; track p.productId) {
                      <li class="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span class="flex min-w-0 items-center gap-2">
                          <span class="w-5 shrink-0 font-mono text-xs text-erp-text-muted">{{ $index + 1 }}.</span>
                          <span class="truncate text-erp-text">{{ p.name }}</span>
                        </span>
                        <span class="shrink-0 font-mono tabular-nums text-erp-text">{{ p.qty }} units</span>
                      </li>
                    }
                  </ol>
                }
              </section>

              <section class="min-w-0 rounded-erp-surface border border-erp-line bg-erp-surface p-4">
                <div class="flex items-center justify-between gap-3">
                  <h2 class="text-base font-semibold text-erp-text">Low stock</h2>
                  <a routerLink="/erp/products" class="text-sm font-medium text-erp-action hover:underline">
                    Review stock
                  </a>
                </div>
                <p
                  class="mt-2 text-3xl font-semibold tabular-nums"
                  [class.text-erp-danger]="s.lowStockCount > 0"
                  [class.text-erp-text]="s.lowStockCount === 0"
                >
                  {{ s.lowStockCount }}
                </p>
                <p class="mt-1 text-sm text-erp-text-muted">
                  Products at or below their minimum stock.
                </p>
                <a
                  routerLink="/erp/products"
                  class="mt-4 inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-erp-action hover:underline"
                >
                  Review inventory
                </a>
              </section>
            </div>
          }
        </div>
        }
      }
    </div>
  `,
})
export class ErpDashboardComponent implements OnInit {
  auth = inject(ErpAuthService);
  private reportsSvc = inject(ErpReportsService);

  readonly periods: ReportPeriodDays[] = [7, 30, 90];
  readonly period = signal<ReportPeriodDays>(30);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly summary = signal<ErpReportSummary | null>(null);

  private loadSeq = 0;

  readonly isAdmin = computed(() => this.auth.user()?.role === 'admin');
  readonly pending = computed(() => this.summary()?.orders.byStatus['PENDING'] ?? 0);

  readonly statusEntries = computed(() => {
    const byStatus = this.summary()?.orders.byStatus ?? {};
    const known = STATUS_ORDER.filter((status) => (byStatus[status] ?? 0) > 0).map((status) => ({
      status,
      count: byStatus[status],
    }));
    const extra = Object.entries(byStatus)
      .filter(([status, count]) => !STATUS_ORDER.includes(status) && count > 0)
      .map(([status, count]) => ({ status, count }));
    return [...known, ...extra];
  });

  readonly isEmpty = computed(() => {
    const s = this.summary();
    if (!s) return false;
    return (
      s.orders.total === 0 &&
      s.lowStockCount === 0 &&
      s.topProducts.length === 0 &&
      (s.sales?.netCents ?? 0) === 0 &&
      (s.daily?.length ?? 0) === 0
    );
  });

  ngOnInit(): void {
    this.load();
  }

  selectPeriod(days: ReportPeriodDays): void {
    if (days === this.period()) return;
    this.period.set(days);
    this.load(days);
  }

  load(period: ReportPeriodDays = this.period()): void {
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.error.set(null);
    // Una única petición por carga/periodo (F4-04).
    this.reportsSvc.summary(period).subscribe({
      next: (summary) => {
        if (seq !== this.loadSeq) return;
        this.summary.set(summary);
        this.loading.set(false);
      },
      error: () => {
        if (seq !== this.loadSeq) return;
        this.loading.set(false);
        this.error.set('Unable to load dashboard data.');
      },
    });
  }
}
