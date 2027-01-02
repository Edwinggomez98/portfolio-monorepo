import { Component, computed, input } from '@angular/core';

export type ErpButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ErpButtonSize = 'sm' | 'md';

/**
 * Botón base del ERP (F4-01, PLAN_REFORMA_ERP §6.2).
 * Estados: normal, hover, foco (global `.erp-theme :focus-visible`),
 * deshabilitado y cargando (`aria-busy` + spinner, bloquea clics).
 * No modifica `.btn-primary`/`.btn-outline` compartidos.
 */
@Component({
  selector: 'erp-button',
  standalone: true,
  host: { class: 'inline-flex' },
  templateUrl: './erp-button.component.html',
})
export class ErpButtonComponent {
  readonly variant = input<ErpButtonVariant>('primary');
  readonly size = input<ErpButtonSize>('md');
  readonly type = input<'button' | 'submit' | 'reset'>('button');
  readonly disabled = input(false);
  readonly loading = input(false);

  readonly sizeClass = computed(() =>
    this.size() === 'sm' ? 'min-h-6 px-2.5 py-1.5 text-xs' : 'min-h-9 px-4 py-2 text-sm',
  );

  readonly variantClass = computed(() => {
    switch (this.variant()) {
      case 'secondary':
        return 'border border-erp-control-border bg-erp-surface text-erp-text hover:bg-erp-surface-muted';
      case 'ghost':
        return 'text-erp-text hover:bg-erp-surface-muted';
      case 'danger':
        return 'border border-erp-danger bg-erp-danger/10 text-erp-danger hover:bg-erp-danger/20';
      default:
        return 'bg-erp-action text-erp-action-text hover:bg-erp-action-hover';
    }
  });
}
