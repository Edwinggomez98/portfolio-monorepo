import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuditRow, ErpAdminService } from '../../../infrastructure/services/erp-admin.service';
import { ErpJobRun } from '../../../domain/models/erp.model';

@Component({
  selector: 'app-erp-audit',
  standalone: true,
  imports: [CommonModule],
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
          {{ resetting() ? 'Resetting…' : 'Run demo reset' }}
        </button>
      </div>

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
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
            @if (loading()) {
              <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">Loading…</td></tr>
            }
            @for (row of rows(); track $index) {
              <tr class="text-gray-700 dark:text-gray-200">
                <td class="px-4 py-3 whitespace-nowrap text-xs">{{ row.createdAt }}</td>
                <td class="px-4 py-3 font-mono text-xs">#{{ row.userId }}</td>
                <td class="px-4 py-3 font-semibold text-xs">{{ row.action }}</td>
                <td class="px-4 py-3 text-xs">{{ row.entity }} {{ row.entityId ? '#' + row.entityId : '' }}</td>
                <td class="px-4 py-3 text-xs font-mono text-gray-500 dark:text-gray-400 truncate max-w-xs">{{ row.payloadJson | json }}</td>
              </tr>
            }
            @if (!loading() && rows().length === 0) {
              <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No audit entries yet.</td></tr>
            }
          </tbody>
        </table>
      </div>

      <section class="card p-0 overflow-x-auto">
        <div class="px-4 py-4 border-b border-gray-100 dark:border-gray-800">
          <h2 class="font-semibold text-gray-900 dark:text-white">Reset job history</h2>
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
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
            @if (loading()) {
              <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">Loading…</td></tr>
            }
            @for (run of jobRuns(); track run.id) {
              <tr class="text-gray-700 dark:text-gray-200">
                <td class="px-4 py-3 font-mono text-xs">{{ run.jobName }}</td>
                <td class="px-4 py-3 text-xs whitespace-nowrap">{{ run.startedAt }}</td>
                <td class="px-4 py-3 text-xs whitespace-nowrap">{{ run.finishedAt ?? '—' }}</td>
                <td class="px-4 py-3 text-xs">
                  <span
                    class="font-semibold px-2 py-0.5 rounded-full"
                    [ngClass]="{
                      'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400': run.status === 'SUCCESS',
                      'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400': run.status === 'FAILED',
                      'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400': run.status === 'RUNNING'
                    }"
                  >{{ run.status }}</span>
                </td>
                <td class="px-4 py-3 text-xs text-red-600 dark:text-red-400 max-w-xs truncate">{{ run.error ?? '—' }}</td>
              </tr>
            }
            @if (!loading() && jobRuns().length === 0) {
              <tr><td colspan="5" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No reset executions recorded yet.</td></tr>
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
  readonly rows = signal<AuditRow[]>([]);
  readonly jobRuns = signal<ErpJobRun[]>([]);
  readonly message = signal<string | null>(null);
  readonly resetting = signal(false);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({
      rows: this.admin.audit().pipe(catchError(() => of([]))),
      runs: this.admin.resetJobRuns().pipe(catchError(() => of([]))),
    }).subscribe(({ rows, runs }) => {
      this.rows.set(rows);
      this.jobRuns.set(runs);
      this.loading.set(false);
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
