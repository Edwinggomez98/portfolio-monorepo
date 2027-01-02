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
  templateUrl: './erp-invoice-print.component.html',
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
