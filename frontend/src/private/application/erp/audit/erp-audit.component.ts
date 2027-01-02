import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, forkJoin } from 'rxjs';
import { AuditRow, ErpAdminService } from '../../../infrastructure/services/erp-admin.service';
import {
  pageQueryParam,
  parsePageParam,
} from '../../../infrastructure/http/erp-pagination';
import { ErpJobRun } from '../../../domain/models/erp.model';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpPaginatorComponent } from '../ui/erp-paginator.component';
import { ErpDialogComponent } from '../ui/erp-dialog.component';

@Component({
  selector: 'app-erp-audit',
  standalone: true,
  imports: [CommonModule, IconComponent, ErpPaginatorComponent, ErpDialogComponent],
  templateUrl: './erp-audit.component.html',
})
export class ErpAuditComponent implements OnInit, OnDestroy {
  private admin = inject(ErpAdminService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private pageSub?: Subscription;

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly rows = signal<AuditRow[]>([]);
  readonly jobRuns = signal<ErpJobRun[]>([]);
  readonly message = signal<string | null>(null);
  readonly resetConfirmOpen = signal(false);
  readonly resetting = signal(false);
  readonly page = signal(0);
  readonly pageSize = signal(50);
  readonly total = signal(0);

  ngOnInit(): void {
    this.pageSub = this.route.queryParamMap.subscribe((params) => {
      this.page.set(parsePageParam(params.get('page')));
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      rows: this.admin.audit({
        limit: this.pageSize(),
        offset: this.page() * this.pageSize(),
      }),
      runs: this.admin.resetJobRuns(),
    }).subscribe({
      next: ({ rows, runs }) => {
        this.rows.set(rows.items);
        this.total.set(rows.total);
        this.jobRuns.set(runs);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Unable to load audit log.');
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

  openReset(): void {
    this.resetConfirmOpen.set(true);
  }

  closeReset(): void {
    this.resetConfirmOpen.set(false);
  }

  runReset(): void {
    if (this.resetting()) return;
    this.resetConfirmOpen.set(false);
    this.resetting.set(true);
    this.message.set(null);
    this.admin.runReset().subscribe({
      next: (res) => {
        this.resetting.set(false);
        this.message.set(res.ok ? 'Demo reset completed.' : `Reset failed: ${res.error}`);
        if (this.page() === 0) this.load();
        else this.goToPage(0);
      },
      error: () => {
        this.resetting.set(false);
        this.message.set('Reset failed.');
      },
    });
  }
}
