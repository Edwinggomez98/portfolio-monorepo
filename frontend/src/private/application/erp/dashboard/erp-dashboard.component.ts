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
  templateUrl: './erp-dashboard.component.html',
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
