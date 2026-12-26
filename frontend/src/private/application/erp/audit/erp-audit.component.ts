import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { forkJoin } from 'rxjs';
import { AuditRow, ErpAdminService } from '../../../infrastructure/services/erp-admin.service';
import { ErpJobRun } from '../../../domain/models/erp.model';
import { IconComponent } from '../../../../shared/components/icon/icon.component';

@Component({
  selector: 'app-erp-audit',
  standalone: true,
  imports: [CommonModule, IconComponent],
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Audit log</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Who did what. Admin only.
          </p>
        </div>
        <button type="button" (click)="runReset()" [disabled]="resetting()" class="btn-outline">
          <app-icon name="refresh" [size]="14" [ngClass]="resetting() ? 'animate-spin' : ''" />
          {{ resetting() ? 'Resetting…' : 'Run demo reset' }}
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

      @if (message()) {
        <div class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-darkbg-card px-4 py-3 text-sm text-gray-700 dark:text-gray-300">
          {{ message() }}
        </div>
      }

      <div class="card overflow-x-auto p-0">
        <table class="w-full text-sm">
          <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
            <tr>
              <th class="px-4 py-3">When</th>
              <th class="px-4 py-3">User</th>
              <th class="px-4 py-3">Action</th>
              <th class="px-4 py-3">Entity</th>
              <th class="px-4 py-3">Payload</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800" [attr.aria-busy]="loading()">
            @if (loading()) {
              @for (r of [1, 2, 3, 4, 5]; track r) {
                <tr class="border-b border-gray-100 dark:border-gray-800 last:border-0">
           <td class="px-4 py-3"><div class="skeleton h-3.5 w-28"></div></td>
           <td class="px-4 py-3"><div class="skeleton h-3.5 w-10"></div></td>
           <td class="px-4 py-3"><div class="skeleton h-3.5 w-24"></div></td>
           <td class="px-4 py-3"><div class="skeleton h-3.5 w-20"></div></td>
           <td class="px-4 py-3"><div class="skeleton h-3.5 w-3/4"></div></td>
                </tr>
              }
            }
            @if (!loading()) {
              @for (row of rows(); track $index) {
                <tr class="text-gray-700 dark:text-gray-200">
           <td class="px-4 py-3 whitespace-nowrap text-xs">{{ row.createdAt }}</td>
           <td class="px-4 py-3 font-mono text-xs">#{{ row.userId }}</td>
           <td class="px-4 py-3 font-semibold text-xs">{{ row.action }}</td>
           <td class="px-4 py-3 text-xs">{{ row.entity }} {{ row.entityId ? '#' + row.entityId : '' }}</td>
           <td class="px-4 py-3 text-xs font-mono text-gray-500 dark:text-gray-400 truncate max-w-xs">{{ row.payloadJson | json }}</td>
                </tr>
       }
              @if (!error() && rows().length === 0) {
                <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No audit entries yet.</td></tr>
       }
            }
          </tbody>
        </table>
      </div>

      <section class="card p-0 overflow-x-auto">
        <div class="px-4 py-4 border-b border-gray-100 dark:border-gray-800">
          <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
            <app-icon name="clock" [size]="16" />
            Reset job history
          </h2>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            Weekly cron reset executions recorded in <span class="font-mono">erp_job_runs</span>.
          </p>
        </div>
        <table class="w-full text-sm">
          <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
            <tr>
              <th class="px-4 py-3">Job</th>
              <th class="px-4 py-3">Started</th>
              <th class="px-4 py-3">Finished</th>
              <th class="px-4 py-3">Status</th>
              <th class="px-4 py-3">Error</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800" [attr.aria-busy]="loading()">
            @if (loading()) {
              @for (r of [1, 2, 3, 4]; track r) {
                <tr class="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-24"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-28"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-28"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-5 w-16"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-3/4"></div></td>
                </tr>
              }
            }
            @if (!loading()) {
              @for (run of jobRuns(); track run.id) {
                <tr class="text-gray-700 dark:text-gray-200">
                  <td class="px-4 py-3 font-mono text-xs">{{ run.jobName }}</td>
                  <td class="px-4 py-3 text-xs whitespace-nowrap">{{ run.startedAt }}</td>
                  <td class="px-4 py-3 text-xs whitespace-nowrap">{{ run.finishedAt ?? '—' }}</td>
                  <td class="px-4 py-3 text-xs">
                    <span
                      class="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full"
                      [ngClass]="{
          'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400': run.status === 'SUCCESS',
          'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400': run.status === 'FAILED',
          'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400': run.status === 'RUNNING'
                      }"
                    >
                      @switch (run.status) {
                        @case ('SUCCESS') { <app-icon name="check-circle" [size]="12" /> }
                        @case ('FAILED') { <app-icon name="alert-triangle" [size]="12" /> }
                        @default { <app-icon name="clock" [size]="12" /> }
                      }
                      {{ run.status }}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-xs text-red-600 dark:text-red-400 max-w-xs truncate">{{ run.error ?? '—' }}</td>
                </tr>
              }
              @if (!error() && jobRuns().length === 0) {
                <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No reset executions recorded yet.</td></tr>
              }
            }
          </tbody>
        </table>
      </section>
    </div>
  `,
})
export class ErpAuditComponent implements OnInit {
  private admin = inject(ErpAdminService);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly rows = signal<AuditRow[]>([]);
  readonly jobRuns = signal<ErpJobRun[]>([]);
  readonly message = signal<string | null>(null);
  readonly resetting = signal(false);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      rows: this.admin.audit(),
      runs: this.admin.resetJobRuns(),
    }).subscribe({
      next: ({ rows, runs }) => {
        this.rows.set(rows);
        this.jobRuns.set(runs);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Unable to load audit log.');
      },
    });
  }

  runReset(): void {
    if (!confirm('Reset demo data to seed state? This clears orders, invoices and audit log.')) return;
    this.resetting.set(true);
    this.message.set(null);
    this.admin.runReset().subscribe({
      next: (res) => {
        this.resetting.set(false);
        this.message.set(res.ok ? 'Demo reset completed.' : `Reset failed: ${res.error}`);
        this.load();
      },
      error: () => {
        this.resetting.set(false);
        this.message.set('Reset failed.');
      },
    });
  }
}
