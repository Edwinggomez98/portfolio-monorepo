import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  ReportQuery,
  ReportRepository,
} from '../../../../../application/ports/output/report-repository.port';
import {
  ReportDailySales,
  ReportSummary,
  ReportTopProduct,
} from '../../../../../domain/models/report.model';

const TOP_PRODUCTS_LIMIT = 5;

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toIsoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * Repositorio del resumen de negocio. Todos los cálculos se hacen en SQL con
 * agregados y `LIMIT`; nunca se carga una lista completa en memoria.
 */
@Injectable()
export class TypeOrmReportRepository implements ReportRepository {
  constructor(private readonly dataSource: DataSource) {}

  async findSummary(query: ReportQuery): Promise<ReportSummary> {
    const [orderRows, lowStockRows, topRows] = await Promise.all([
      this.dataSource.query(
        `SELECT status, COUNT(*) AS count
           FROM erp_orders
          WHERE created_at >= $1 AND created_at < $2
          GROUP BY status`,
        [query.startUtc, query.endUtc],
      ) as Promise<Array<{ status: string; count: unknown }>>,
      this.dataSource.query(
        `SELECT COUNT(*) AS count
           FROM erp_products
          WHERE archived_at IS NULL AND stock <= min_stock`,
      ) as Promise<Array<{ count: unknown }>>,
      this.dataSource.query(
        `SELECT oi.product_id AS product_id, p.name AS name, SUM(oi.qty) AS qty
           FROM erp_order_items oi
           JOIN erp_orders o ON o.id = oi.order_id
           JOIN erp_invoices i ON i.order_id = o.id
           JOIN erp_products p ON p.id = oi.product_id
          WHERE i.issued_at BETWEEN $1 AND $2
            AND o.status <> 'REFUNDED'
          GROUP BY oi.product_id, p.name
          ORDER BY SUM(oi.qty) DESC, oi.product_id ASC
          LIMIT $3`,
        [query.from, query.to, TOP_PRODUCTS_LIMIT],
      ) as Promise<Array<{ product_id: unknown; name: string; qty: unknown }>>,
    ]);

    const byStatus: Record<string, number> = {};
    let ordersTotal = 0;
    for (const row of orderRows) {
      const count = toNumber(row.count);
      byStatus[row.status] = count;
      ordersTotal += count;
    }

    const topProducts: ReportTopProduct[] = topRows.map((row) => ({
      productId: toNumber(row.product_id),
      name: row.name,
      qty: toNumber(row.qty),
    }));

    const summary: ReportSummary = {
      orders: { total: ordersTotal, byStatus },
      lowStockCount: toNumber(lowStockRows[0]?.count),
      topProducts,
    };

    if (query.includeFinancials) {
      const [salesRows, dailyRows] = await Promise.all([
        this.dataSource.query(
          `SELECT COALESCE(SUM(i.subtotal_cents), 0) AS net_cents,
                  COUNT(*) AS invoice_count
             FROM erp_invoices i
             JOIN erp_orders o ON o.id = i.order_id
            WHERE i.issued_at BETWEEN $1 AND $2
              AND o.status <> 'REFUNDED'`,
          [query.from, query.to],
        ) as Promise<Array<{ net_cents: unknown; invoice_count: unknown }>>,
        this.dataSource.query(
          `SELECT i.issued_at AS date, SUM(i.subtotal_cents) AS net_cents
             FROM erp_invoices i
             JOIN erp_orders o ON o.id = i.order_id
            WHERE i.issued_at BETWEEN $1 AND $2
              AND o.status <> 'REFUNDED'
            GROUP BY i.issued_at
            ORDER BY i.issued_at ASC`,
          [query.from, query.to],
        ) as Promise<Array<{ date: unknown; net_cents: unknown }>>,
      ]);

      const netCents = toNumber(salesRows[0]?.net_cents);
      const invoiceCount = toNumber(salesRows[0]?.invoice_count);
      const daily: ReportDailySales[] = dailyRows.map((row) => ({
        date: toIsoDate(row.date),
        netCents: toNumber(row.net_cents),
      }));

      summary.sales = {
        netCents,
        averageCents: invoiceCount > 0 ? Math.round(netCents / invoiceCount) : 0,
      };
      summary.daily = daily;
    }

    return summary;
  }
}
