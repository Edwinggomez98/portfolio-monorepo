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
  template: `
    @if (totalPages() > 1) {
      <nav
        class="flex items-center justify-between gap-3 text-sm text-erp-text"
        aria-label="Pagination"
      >
        <button
          type="button"
          (click)="prev()"
          [disabled]="page() <= 0 || disabled()"
          aria-label="Previous page"
          class="inline-flex min-h-6 items-center justify-center gap-1 rounded-erp-control border border-erp-control-border bg-erp-surface px-2.5 py-1.5 text-xs font-semibold text-erp-text transition-colors duration-150 hover:bg-erp-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          <app-icon name="chevron-left" [size]="14" />
          Prev
        </button>
        <span class="tabular-nums text-erp-text-muted" aria-live="polite">
          Page {{ page() + 1 }} of {{ totalPages() }} · {{ total() }} items
        </span>
        <button
          type="button"
          (click)="next()"
          [disabled]="page() >= totalPages() - 1 || disabled()"
          aria-label="Next page"
          class="inline-flex min-h-6 items-center justify-center gap-1 rounded-erp-control border border-erp-control-border bg-erp-surface px-2.5 py-1.5 text-xs font-semibold text-erp-text transition-colors duration-150 hover:bg-erp-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
          <app-icon name="chevron-right" [size]="14" />
        </button>
      </nav>
    }
  `,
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
