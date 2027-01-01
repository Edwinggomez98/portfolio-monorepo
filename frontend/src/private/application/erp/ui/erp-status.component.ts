import { Component, computed, input } from '@angular/core';

export type ErpStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/**
 * Insignia de estado del ERP (F4-01). Nunca comunica solo por color: el texto
 * proyectado es el estado y el punto es decorativo (`aria-hidden`).
 */
@Component({
  selector: 'erp-status',
  standalone: true,
  template: `
    <span
      class="inline-flex items-center gap-1.5 rounded-erp-control border px-2 py-0.5 text-xs font-semibold"
      [class]="toneClass()"
    >
      <span class="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true"></span>
      <ng-content />
    </span>
  `,
})
export class ErpStatusComponent {
  readonly tone = input<ErpStatusTone>('neutral');

  readonly toneClass = computed(() => {
    switch (this.tone()) {
      case 'success':
        return 'border-erp-success/30 bg-erp-success/10 text-erp-success';
      case 'warning':
        return 'border-erp-warning/30 bg-erp-warning/10 text-erp-warning';
      case 'danger':
        return 'border-erp-danger/30 bg-erp-danger/10 text-erp-danger';
      case 'info':
        return 'border-erp-action/30 bg-erp-action/10 text-erp-action';
      default:
        return 'border-erp-line bg-erp-surface-muted text-erp-text-muted';
    }
  });
}
