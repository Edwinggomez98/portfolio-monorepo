import { Component, computed, input, output } from '@angular/core';
import { IconComponent } from '../../../../shared/components/icon/icon.component';

export type ErpAlertTone = 'info' | 'success' | 'warning' | 'danger';

/**
 * Aviso del ERP (F4-01, §6.2). Errores y warnings se anuncian con
 * `role="alert"`; info/success con `role="status"`.
 */
@Component({
  selector: 'erp-alert',
  standalone: true,
  imports: [IconComponent],
  template: `
    <div
      [attr.role]="isUrgent() ? 'alert' : 'status'"
      [attr.aria-live]="isUrgent() ? 'assertive' : 'polite'"
      class="flex items-start justify-between gap-3 rounded-erp-surface border px-4 py-3 text-sm"
      [class]="toneClass()"
    >
      <span class="flex items-start gap-2">
        <app-icon
          [name]="isUrgent() ? 'alert-triangle' : 'check-circle'"
          [size]="16"
          class="mt-0.5 shrink-0"
        />
        <span>
          @if (title()) {
            <strong class="block font-semibold">{{ title() }}</strong>
          }
          <ng-content />
        </span>
      </span>
      @if (dismissible()) {
        <button
          type="button"
          (click)="dismissed.emit()"
          aria-label="Descartar aviso"
          class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-erp-control hover:bg-current/10"
        >
          <app-icon name="x" [size]="14" />
        </button>
      }
    </div>
  `,
})
export class ErpAlertComponent {
  readonly tone = input<ErpAlertTone>('info');
  readonly title = input('');
  readonly dismissible = input(false);
  readonly dismissed = output<void>();

  readonly isUrgent = computed(() => this.tone() === 'danger' || this.tone() === 'warning');

  readonly toneClass = computed(() => {
    switch (this.tone()) {
      case 'success':
        return 'border-erp-success/30 bg-erp-success/10 text-erp-success';
      case 'warning':
        return 'border-erp-warning/30 bg-erp-warning/10 text-erp-warning';
      case 'danger':
        return 'border-erp-danger/30 bg-erp-danger/10 text-erp-danger';
      default:
        return 'border-erp-action/30 bg-erp-action/10 text-erp-action';
    }
  });
}
