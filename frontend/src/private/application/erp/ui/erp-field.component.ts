import { Component, computed, input } from '@angular/core';

/**
 * Campo de formulario del ERP (F4-01 base; F4-02 lo usará en los formularios).
 * Asocia label ↔ control mediante `inputId`, y hint/error con `aria-describedby`.
 * El control proyectado debe enlazar `[attr.aria-describedby]="field.describedBy()"`
 * (o el helper que corresponda) y `[attr.aria-invalid]="!!field.error() || null"`.
 */
@Component({
  selector: 'erp-field',
  standalone: true,
  template: `
    <div class="space-y-1">
      <label
        [for]="inputId()"
        class="block text-sm font-medium text-erp-text"
      >
        {{ label() }}
        @if (required()) {
          <span class="text-erp-danger" aria-hidden="true"> *</span>
          <span class="sr-only">(obligatorio)</span>
        }
      </label>
      <ng-content />
      @if (error()) {
        <p [id]="errorId()" class="text-xs text-erp-danger" role="alert">
          {{ error() }}
        </p>
      } @else if (hint()) {
        <p [id]="hintId()" class="text-xs text-erp-text-muted">{{ hint() }}</p>
      }
    </div>
  `,
})
export class ErpFieldComponent {
  readonly inputId = input.required<string>();
  readonly label = input.required<string>();
  readonly required = input(false);
  readonly hint = input('');
  readonly error = input('');

  readonly hintId = computed(() => `${this.inputId()}-hint`);
  readonly errorId = computed(() => `${this.inputId()}-error`);
  readonly describedBy = computed(() => {
    if (this.error()) return this.errorId();
    if (this.hint()) return this.hintId();
    return null;
  });
}
