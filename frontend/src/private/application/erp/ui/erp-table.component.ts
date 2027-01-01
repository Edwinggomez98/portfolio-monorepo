import { Component, input } from '@angular/core';

/**
 * Tabla base del ERP (F4-01, §6.2). El consumidor proyecta `<thead>`/`<tbody>`
 * con `scope="col"` en las cabeceras y un `caption` (visible o `sr-only`).
 * Los estilos se limitan a `erp-table` para no afectar landing/cotizador.
 */
@Component({
  selector: 'erp-table',
  standalone: true,
  encapsulation: 0, // ViewEncapsulation.None, acotado por el selector `erp-table`
  template: `
    <div
      class="overflow-x-auto rounded-erp-surface border border-erp-line bg-erp-surface"
    >
      <table [attr.aria-busy]="busy() || null">
        @if (caption()) {
          <caption class="sr-only">{{ caption() }}</caption>
        }
        <ng-content />
      </table>
    </div>
  `,
  styles: [
    `
      erp-table table {
        width: 100%;
        font-size: 0.875rem;
        line-height: 1.25rem;
        border-collapse: collapse;
        color: rgb(var(--erp-text));
      }
      erp-table thead {
        background: rgb(var(--erp-surface-muted));
      }
      erp-table th {
        padding: 0.625rem 0.75rem;
        text-align: left;
        font-size: 0.75rem;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: rgb(var(--erp-text-muted));
      }
      erp-table td {
        padding: 0.625rem 0.75rem;
        border-top: 1px solid rgb(var(--erp-line));
      }
      erp-table tbody tr:hover {
        background: rgb(var(--erp-surface-muted));
      }
      erp-table .tabular,
      erp-table .erp-num {
        font-variant-numeric: tabular-nums;
        text-align: right;
      }
    `,
  ],
})
export class ErpTableComponent {
  readonly caption = input('');
  readonly busy = input(false);
}
