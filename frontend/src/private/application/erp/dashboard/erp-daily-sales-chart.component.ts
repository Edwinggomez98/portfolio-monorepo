import { Component, computed, input } from '@angular/core';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { ErpReportDailySales } from '../../../domain/models/erp.model';

interface ChartBar {
  x: number;
  y: number;
  width: number;
  height: number;
  date: string;
  netCents: number;
}

interface AxisLabel {
  x: number;
  text: string;
}

interface YTick {
  y: number;
  value: number;
}

const VIEW_W = 640;
const VIEW_H = 220;
const PAD_LEFT = 72;
const PAD_RIGHT = 12;
const PAD_TOP = 16;
const PAD_BOTTOM = 36;

/**
 * Gráfico de ventas diarias con SVG propio (sin librerías, F4-04).
 * Incluye una tabla alternativa desplegable con los mismos datos.
 */
@Component({
  selector: 'erp-daily-sales-chart',
  standalone: true,
  imports: [CentsPipe],
  template: `
    <figure class="m-0 min-w-0">
      <figcaption class="sr-only">Daily net sales</figcaption>
      @if (data().length === 0) {
        <p class="py-8 text-center text-sm text-erp-text-muted">No sales in this period.</p>
      } @else {
        <svg
          class="block h-auto w-full"
          [attr.viewBox]="'0 0 ' + viewW + ' ' + viewH"
          role="img"
          [attr.aria-label]="ariaLabel()"
          focusable="false"
        >
          <!-- Líneas y etiquetas del eje Y -->
          @for (tick of yTicks(); track $index) {
            <line
              [attr.x1]="padLeft"
              [attr.x2]="viewW - padRight"
              [attr.y1]="tick.y"
              [attr.y2]="tick.y"
              stroke="rgb(var(--erp-line))"
              stroke-width="1"
            />
            <text
              [attr.x]="padLeft - 8"
              [attr.y]="tick.y + 4"
              text-anchor="end"
              fill="rgb(var(--erp-text-muted))"
              font-size="10"
            >
              {{ tick.value | cents }}
            </text>
          }

          <!-- Barras -->
          @for (bar of bars(); track bar.date) {
            <rect
              [attr.x]="bar.x"
              [attr.y]="bar.y"
              [attr.width]="bar.width"
              [attr.height]="bar.height"
              rx="2"
              fill="rgb(var(--erp-action))"
            >
              <title>{{ bar.date }}: {{ bar.netCents | cents }}</title>
            </rect>
          }

          <!-- Eje X -->
          <line
            [attr.x1]="padLeft"
            [attr.x2]="viewW - padRight"
            [attr.y1]="viewH - padBottom"
            [attr.y2]="viewH - padBottom"
            stroke="rgb(var(--erp-control-border))"
            stroke-width="1"
          />
          @for (label of xLabels(); track label.x) {
            <text
              [attr.x]="label.x"
              [attr.y]="viewH - padBottom + 18"
              text-anchor="middle"
              fill="rgb(var(--erp-text-muted))"
              font-size="10"
            >
              {{ label.text }}
            </text>
          }
        </svg>

        <details class="mt-3 text-sm">
          <summary class="cursor-pointer text-erp-action hover:underline">View as table</summary>
          <div class="mt-2 max-h-64 overflow-auto rounded-erp-control border border-erp-line">
            <table class="w-full text-sm">
              <caption class="sr-only">Daily net sales</caption>
              <thead class="bg-erp-surface-muted">
                <tr>
                  <th scope="col" class="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-erp-text-muted">Date</th>
                  <th scope="col" class="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-erp-text-muted">Net sales</th>
                </tr>
              </thead>
              <tbody>
                @for (row of data(); track row.date) {
                  <tr class="border-t border-erp-line">
                    <td class="px-3 py-1.5">{{ row.date }}</td>
                    <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ row.netCents | cents }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </details>
      }
    </figure>
  `,
})
export class ErpDailySalesChartComponent {
  readonly data = input.required<ErpReportDailySales[]>();

  readonly viewW = VIEW_W;
  readonly viewH = VIEW_H;
  readonly padLeft = PAD_LEFT;
  readonly padRight = PAD_RIGHT;
  readonly padBottom = PAD_BOTTOM;

  private readonly maxValue = computed(() =>
    Math.max(1, ...this.data().map((d) => Number(d.netCents) || 0)),
  );

  private readonly plotW = VIEW_W - PAD_LEFT - PAD_RIGHT;
  private readonly plotH = VIEW_H - PAD_TOP - PAD_BOTTOM;

  readonly bars = computed<ChartBar[]>(() => {
    const rows = this.data();
    if (rows.length === 0) return [];
    const slot = this.plotW / rows.length;
    const barWidth = Math.max(2, slot * 0.68);
    return rows.map((row, index) => {
      const value = Math.max(0, Number(row.netCents) || 0);
      const height = (value / this.maxValue()) * this.plotH;
      return {
        x: PAD_LEFT + index * slot + (slot - barWidth) / 2,
        y: PAD_TOP + (this.plotH - height),
        width: barWidth,
        height: Math.max(0, height),
        date: row.date,
        netCents: value,
      };
    });
  });

  readonly yTicks = computed<YTick[]>(() => {
    const max = this.maxValue();
    return [
      { y: PAD_TOP, value: max },
      { y: PAD_TOP + this.plotH / 2, value: Math.round(max / 2) },
      { y: PAD_TOP + this.plotH, value: 0 },
    ];
  });

  readonly xLabels = computed<AxisLabel[]>(() => {
    const rows = this.data();
    if (rows.length === 0) return [];
    const slot = this.plotW / rows.length;
    const maxLabels = 6;
    const step = Math.max(1, Math.ceil(rows.length / maxLabels));
    const labels: AxisLabel[] = [];
    for (let i = 0; i < rows.length; i += step) {
      labels.push({
        x: PAD_LEFT + i * slot + slot / 2,
        text: rows[i].date.slice(5),
      });
    }
    const last = rows.length - 1;
    if (last > 0 && last % step !== 0) {
      labels.push({
        x: PAD_LEFT + last * slot + slot / 2,
        text: rows[last].date.slice(5),
      });
    }
    return labels;
  });

  readonly ariaLabel = computed(() => {
    const rows = this.data();
    if (rows.length === 0) return 'Daily net sales: no data';
    return `Daily net sales from ${rows[0].date} to ${rows[rows.length - 1].date}. Exact values are available in the alternative table.`;
  });
}
