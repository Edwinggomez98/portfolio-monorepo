import { Component, input } from '@angular/core';

/**
 * Tarjeta KPI del ERP (F4-01, §6.2/§6.3). Cifras con `tabular-nums`; soporta
 * estado de carga con skeleton.
 */
@Component({
  selector: 'erp-kpi',
  standalone: true,
  template: `
    <div class="rounded-erp-surface border border-erp-line bg-erp-surface p-4 text-erp-text">
      <p class="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-erp-text-muted">
        <ng-content select="[erpKpiIcon]" />
        {{ label() }}
      </p>
      @if (loading()) {
        <div class="skeleton mt-2 h-7 w-20" aria-hidden="true"></div>
        <span class="sr-only">Cargando…</span>
      } @else {
        <p class="mt-1 text-2xl font-semibold tabular-nums text-erp-text">{{ value() }}</p>
      }
      @if (hint()) {
        <p class="mt-1 text-xs text-erp-text-muted">{{ hint() }}</p>
      }
    </div>
  `,
})
export class ErpKpiComponent {
  readonly label = input.required<string>();
  readonly value = input<string | number>('');
  readonly hint = input('');
  readonly loading = input(false);
}
