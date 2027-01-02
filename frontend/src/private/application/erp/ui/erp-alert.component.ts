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
  templateUrl: './erp-alert.component.html',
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
