import { Component, input } from '@angular/core';

/** Estado vacío del ERP (F4-01, §6.2), con acción opcional proyectada. */
@Component({
  selector: 'erp-empty',
  standalone: true,
  templateUrl: './erp-empty.component.html',
})
export class ErpEmptyComponent {
  readonly title = input('Sin resultados');
  readonly description = input('');
}
