/** Resumen de negocio del ERP (PLAN_REFORMA_ERP §5.4, F3-03). */

export interface ReportOrderStats {
  total: number;
  byStatus: Record<string, number>;
}

export interface ReportSales {
  netCents: number;
  averageCents: number;
}

export interface ReportDailySales {
  date: string;
  netCents: number;
}

export interface ReportTopProduct {
  productId: number;
  name: string;
  qty: number;
}

export interface ReportSummary {
  orders: ReportOrderStats;
  lowStockCount: number;
  topProducts: ReportTopProduct[];
  /** Solo admin. */
  sales?: ReportSales;
  /** Solo admin. */
  daily?: ReportDailySales[];
}
