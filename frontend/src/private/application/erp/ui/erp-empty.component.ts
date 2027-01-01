import { Component, input } from '@angular/core';

/** Estado vacío del ERP (F4-01, §6.2), con acción opcional proyectada. */
@Component({
  selector: 'erp-empty',
  standalone: true,
  template: `
    <div
      class="flex flex-col items-center justify-center rounded-erp-surface border border-dashed border-erp-line bg-erp-surface px-6 py-10 text-center"
    >
      <p class="text-sm font-semibold text-erp-text">{{ title() }}</p>
      @if (description()) {
        <p class="mt-1 max-w-md text-sm text-erp-text-muted">{{ description() }}</p>
      }
      <div class="mt-4 empty:hidden">
        <ng-content />
      </div>
    </div>
  `,
})
export class ErpEmptyComponent {
  readonly title = input('Sin resultados');
  readonly description = input('');
}
