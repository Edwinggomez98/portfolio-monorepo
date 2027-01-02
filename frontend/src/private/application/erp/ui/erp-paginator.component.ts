import { Component, computed, input, output } from '@angular/core';
import { IconComponent } from '../../../../shared/components/icon/icon.component';

/**
 * Paginador accesible reutilizable para los listados del ERP (F3-02/F4-01).
 * La página es 0-based; el padre sincroniza la URL (`?page=`) y los datos.
 */
@Component({
  selector: 'erp-paginator',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './erp-paginator.component.html',
})
export class ErpPaginatorComponent {
  readonly page = input<number>(0);
  readonly total = input<number>(0);
  readonly pageSize = input<number>(50);
  readonly disabled = input<boolean>(false);
  readonly pageChange = output<number>();

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.total() / Math.max(1, this.pageSize()))),
  );

  prev(): void {
    if (this.page() <= 0 || this.disabled()) return;
    this.pageChange.emit(this.page() - 1);
  }

  next(): void {
    if (this.page() >= this.totalPages() - 1 || this.disabled()) return;
    this.pageChange.emit(this.page() + 1);
  }
}
