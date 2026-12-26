import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { switchMap } from 'rxjs';
import { ErpInvoicesService } from '../../../infrastructure/services/erp-invoices.service';
import { ErpOrdersService } from '../../../infrastructure/services/erp-orders.service';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpInvoice, ErpOrder } from '../../../domain/models/erp.model';

/**
 * Factura imprimible (ERP.md §2 y §5.3).
 * Carga la factura congelada y su pedido (cliente + líneas) y permite
 * imprimir con el diálogo del navegador o descargar un PDF generado en cliente.
 * La autorización real la aplica el backend (solo admin puede ver facturas).
 */
@Component({
  selector: 'app-erp-invoice-print',
  standalone: true,
  imports: [CommonModule, CentsPipe, IconComponent],
  template: `
    <div class="min-h-screen bg-gray-100 dark:bg-darkbg print:bg-white px-4 py-8 print:p-0">
      <div class="max-w-3xl mx-auto">
        <!-- Barra de acciones (oculta al imprimir) -->
        <div class="print:hidden flex flex-wrap items-center justify-between gap-3 mb-4">
          <button
            type="button"
            (click)="back()"
            class="btn-outline text-xs px-3 py-2"
          >
            <app-icon name="arrow-left" [size]="14" />
            Back to invoices
          </button>
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="downloadPdf()"
              [disabled]="downloading() || !invoice()"
              class="btn-outline text-xs px-3 py-2 disabled:opacity-50"
            >
              <app-icon name="download" [size]="14" />
              {{ downloading() ? 'Generating…' : 'Download PDF' }}
            </button>
            <button
              type="button"
              (click)="print()"
              [disabled]="!invoice()"
              class="btn-primary text-xs px-3 py-2 disabled:opacity-50"
            >
              <app-icon name="printer" [size]="14" />
              Print invoice
            </button>
          </div>
        </div>

        @if (loading()) {
          <div class="bg-white rounded-2xl shadow-xl p-8 sm:p-12 print:shadow-none print:rounded-none print:p-0" role="status" aria-busy="true" aria-label="Loading invoice">
            <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-gray-100 pb-6">
              <div class="space-y-2">
                <div class="skeleton h-6 w-32"></div>
                <div class="skeleton h-3 w-48"></div>
              </div>
              <div class="space-y-2 sm:flex sm:flex-col sm:items-end">
                <div class="skeleton h-3 w-16"></div>
                <div class="skeleton h-8 w-24"></div>
         <div class="skeleton h-3 w-28"></div>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
              <div class="space-y-2">
         <div class="skeleton h-3 w-20"></div>
                <div class="skeleton h-4 w-40"></div>
                <div class="skeleton h-3 w-24"></div>
              </div>
              <div class="space-y-2 sm:flex sm:flex-col sm:items-end">
                <div class="skeleton h-3 w-16"></div>
                <div class="skeleton h-5 w-20"></div>
                <div class="skeleton h-3 w-24"></div>
              </div>
            </div>
            <div class="mt-8 space-y-4">
              @for (i of [1, 2, 3, 4, 5]; track i) {
                <div class="flex items-center gap-4">
           <div class="skeleton h-3.5 flex-1"></div>
           <div class="skeleton h-3.5 w-16"></div>
           <div class="skeleton h-3.5 w-10"></div>
                  <div class="skeleton h-3.5 w-20"></div>
           <div class="skeleton h-3.5 w-20"></div>
                </div>
       }
            </div>
            <div class="mt-6 flex justify-end">
              <div class="w-full sm:w-72 space-y-3">
                <div class="flex justify-between">
                  <div class="skeleton h-3 w-20"></div>
           <div class="skeleton h-3 w-16"></div>
                </div>
                <div class="flex justify-between">
                  <div class="skeleton h-3 w-16"></div>
           <div class="skeleton h-3 w-16"></div>
                </div>
                <div class="flex justify-between">
                  <div class="skeleton h-4 w-16"></div>
           <div class="skeleton h-4 w-20"></div>
                </div>
              </div>
            </div>
          </div>
        } @else if (error()) {
          <div class="bg-white rounded-2xl shadow p-8">
            <p class="flex items-center gap-2 text-sm text-red-600 mb-4"><app-icon name="alert-triangle" [size]="16" /> {{ error() }}</p>
            <button type="button" (click)="back()" class="btn-outline text-xs px-3 py-2">
              <app-icon name="arrow-left" [size]="14" /> Back
            </button>
          </div>
        } @else {
          @if (invoice(); as inv) {
          <article class="bg-white text-gray-900 rounded-2xl shadow-xl p-8 sm:p-12 print:shadow-none print:rounded-none print:p-0">
            <!-- Encabezado -->
            <header class="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-gray-900 pb-6">
              <div>
                <p class="text-2xl font-black tracking-tight">ERP<span class="text-[#1e40af]">.Demo</span></p>
                <p class="text-xs text-gray-500 mt-1">Portfolio ERP · Inventory, sales &amp; invoicing</p>
              </div>
              <div class="sm:text-right">
                <p class="text-xs uppercase tracking-[0.2em] text-gray-500 font-semibold">Invoice</p>
                <p class="text-3xl font-black font-mono">#{{ inv.number }}</p>
                <p class="text-xs text-gray-500 mt-1">Issued {{ inv.issuedAt }}</p>
              </div>
            </header>

            <!-- Datos del cliente y pedido -->
            <section class="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6 text-sm">
              <div>
                <p class="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-1">Billed to</p>
                <p class="font-semibold text-base">{{ order()?.customerName ?? 'Customer' }}</p>
                <p class="text-xs text-gray-500 mt-0.5">Order #{{ inv.orderId }}</p>
              </div>
              <div class="sm:text-right">
                <p class="text-[11px] uppercase tracking-wider text-gray-500 font-semibold mb-1">Status</p>
                <span class="inline-block text-xs font-bold px-2.5 py-1 rounded-full bg-green-100 text-green-800">PAID</span>
                <p class="text-xs text-gray-500 mt-2">Tax rate: {{ inv.taxRateBps / 100 }}%</p>
              </div>
            </section>

            <!-- Líneas -->
            <section class="mt-8">
              <table class="w-full text-sm border-collapse">
                <thead>
                  <tr class="border-b border-gray-300 text-left text-[11px] uppercase tracking-wider text-gray-500">
                    <th class="py-2 pr-2">Product</th>
                    <th class="py-2 px-2">SKU</th>
                    <th class="py-2 px-2 text-right">Qty</th>
                    <th class="py-2 px-2 text-right">Unit price</th>
                    <th class="py-2 pl-2 text-right">Line total</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                  @for (item of order()?.items ?? []; track item.id) {
                    <tr>
                      <td class="py-3 pr-2 font-medium">{{ item.productName ?? 'Product #' + item.productId }}</td>
                      <td class="py-3 px-2 font-mono text-xs text-gray-500">{{ item.productSku ?? '—' }}</td>
                      <td class="py-3 px-2 text-right font-mono">{{ item.qty }}</td>
                      <td class="py-3 px-2 text-right font-mono">{{ item.unitPriceCents | cents }}</td>
                      <td class="py-3 pl-2 text-right font-mono">{{ item.lineTotalCents | cents }}</td>
                    </tr>
                  }
                  @if (!order()?.items?.length) {
                    <tr>
                      <td colspan="5" class="py-4 text-center text-gray-500 text-xs">No line details available.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </section>

            <!-- Totales congelados -->
            <section class="mt-6 flex justify-end">
              <dl class="w-full sm:w-72 text-sm space-y-2">
                <div class="flex justify-between text-gray-600">
                  <dt>Subtotal</dt>
                  <dd class="font-mono">{{ inv.subtotalCents | cents }}</dd>
                </div>
                <div class="flex justify-between text-gray-600">
                  <dt>Tax ({{ inv.taxRateBps / 100 }}%)</dt>
                  <dd class="font-mono">{{ inv.taxCents | cents }}</dd>
                </div>
                <div class="flex justify-between border-t-2 border-gray-900 pt-2 text-base font-bold">
                  <dt>Total</dt>
                  <dd class="font-mono">{{ inv.totalCents | cents }}</dd>
                </div>
              </dl>
            </section>

            <footer class="mt-10 border-t border-gray-200 pt-4 text-[11px] text-gray-500 flex flex-col sm:flex-row justify-between gap-1">
              <span>Invoice totals are frozen at issuance and never change if product prices change.</span>
              <span class="font-mono">ERP.Demo · invoice #{{ inv.number }}</span>
            </footer>
          </article>
          }
        }
      </div>
    </div>
  `,
  styles: [
    `
      @media print {
        :host {
          display: block;
          color: #111827;
        }
        @page {
          margin: 16mm;
        }
      }
    `,
  ],
})
export class ErpInvoicePrintComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private invoicesSvc = inject(ErpInvoicesService);
  private ordersSvc = inject(ErpOrdersService);

  readonly loading = signal(true);
  readonly downloading = signal(false);
  readonly error = signal<string | null>(null);
  readonly invoice = signal<ErpInvoice | null>(null);
  readonly order = signal<ErpOrder | null>(null);

  private readonly usd = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  });

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      this.loading.set(false);
      this.error.set('Invalid invoice id.');
      return;
    }

    this.invoicesSvc
      .get(id)
      .pipe(
        switchMap((inv) => {
          this.invoice.set(inv);
          return this.ordersSvc.get(inv.orderId);
        }),
      )
      .subscribe({
        next: (order) => {
          this.order.set(order);
          this.loading.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.loading.set(false);
          if (err.status === 403) {
            this.error.set('Invoices are restricted to admin users.');
          } else if (err.status === 404) {
            this.error.set('Invoice not found.');
          } else {
            this.error.set('Unable to load invoice.');
          }
        },
      });
  }

  back(): void {
    this.router.navigateByUrl('/erp/invoices');
  }

  print(): void {
    window.print();
  }

  async downloadPdf(): Promise<void> {
    const inv = this.invoice();
    if (!inv) return;

    this.downloading.set(true);
    this.error.set(null);
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      const order = this.order();
      const money = (cents: number) => this.usd.format(cents / 100);

      const left = 48;
      const right = 595 - 48;
      let y = 64;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(22);
      doc.text('ERP.Demo', left, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(110);
      doc.text('Portfolio ERP - Inventory, sales & invoicing', left, y + 14);

      doc.setTextColor(20);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('INVOICE', right, y - 10, { align: 'right' });
      doc.setFontSize(22);
      doc.text(`#${inv.number}`, right, y + 12, { align: 'right' });

      y += 48;
      doc.setDrawColor(20);
      doc.setLineWidth(1.5);
      doc.line(left, y, right, y);

      y += 24;
      doc.setFontSize(8);
      doc.setTextColor(110);
      doc.text('BILLED TO', left, y);
      doc.text('ISSUED', right, y, { align: 'right' });
      doc.setFontSize(11);
      doc.setTextColor(20);
      doc.setFont('helvetica', 'bold');
      doc.text(order?.customerName ?? 'Customer', left, y + 15);
      doc.text(inv.issuedAt, right, y + 15, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(90);
      doc.text(`Order #${inv.orderId}`, left, y + 28);
      doc.text(`Tax rate: ${inv.taxRateBps / 100}%`, right, y + 28, { align: 'right' });

      y += 56;
      doc.setFillColor(243, 244, 246);
      doc.rect(left, y, right - left, 22, 'F');
      doc.setTextColor(70);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('PRODUCT', left + 6, y + 14);
      doc.text('SKU', left + 220, y + 14);
      doc.text('QTY', left + 355, y + 14, { align: 'right' });
      doc.text('UNIT', left + 435, y + 14, { align: 'right' });
      doc.text('TOTAL', right - 6, y + 14, { align: 'right' });

      y += 34;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(20);

      for (const item of order?.items ?? []) {
        if (y > 720) {
          doc.addPage();
          y = 64;
        }
        const name = item.productName ?? `Product #${item.productId}`;
        doc.text(name.length > 34 ? `${name.slice(0, 33)}…` : name, left + 6, y);
        doc.setTextColor(100);
        doc.text(item.productSku ?? '-', left + 220, y);
        doc.setTextColor(20);
        doc.text(String(item.qty), left + 355, y, { align: 'right' });
        doc.text(money(item.unitPriceCents), left + 435, y, { align: 'right' });
        doc.text(money(item.lineTotalCents), right - 6, y, { align: 'right' });
        doc.setDrawColor(229, 231, 235);
        doc.setLineWidth(0.5);
        doc.line(left, y + 9, right, y + 9);
        y += 24;
      }

      if (!order?.items?.length) {
        doc.setTextColor(120);
        doc.text('No line details available.', left + 6, y);
        y += 24;
      }

      y += 14;
      const totalsX = right;
      const labelX = right - 170;
      doc.setFontSize(9);
      doc.setTextColor(70);
      doc.text('Subtotal', labelX, y);
      doc.text(money(inv.subtotalCents), totalsX, y, { align: 'right' });
      y += 16;
      doc.text(`Tax (${inv.taxRateBps / 100}%)`, labelX, y);
      doc.text(money(inv.taxCents), totalsX, y, { align: 'right' });
      y += 8;
      doc.setDrawColor(20);
      doc.setLineWidth(1);
      doc.line(labelX, y, totalsX, y);
      y += 16;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(20);
      doc.text('Total', labelX, y);
      doc.text(money(inv.totalCents), totalsX, y, { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(110);
      doc.text(
        'Invoice totals are frozen at issuance and never change if product prices change.',
        left,
        800,
      );
      doc.text(`ERP.Demo - invoice #${inv.number}`, right, 800, { align: 'right' });

      doc.save(`invoice-${inv.number}.pdf`);
    } catch {
      this.error.set('Unable to generate PDF.');
    } finally {
      this.downloading.set(false);
    }
  }
}
