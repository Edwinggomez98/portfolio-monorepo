import { Component, input } from '@angular/core';

/**
 * Tarjeta KPI del ERP (F4-01, §6.2/§6.3). Cifras con `tabular-nums`; soporta
 * estado de carga con skeleton.
 */
@Component({
  selector: 'erp-kpi',
  standalone: true,
  templateUrl: './erp-kpi.component.html',
})
export class ErpKpiComponent {
  readonly label = input.required<string>();
  readonly value = input<string | number>('');
  readonly hint = input('');
  readonly loading = input(false);
}
