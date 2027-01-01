export type ErpRole = 'admin' | 'seller';

export interface ErpUser {
  id: number;
  email: string;
  role: ErpRole;
}

export interface ErpProduct {
  id: number;
  sku: string;
  name: string;
  description: string | null;
  priceCents: number;
  stock: number;
  minStock: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMove {
  id: number;
  productId: number;
  type: 'IN' | 'OUT';
  qty: number;
  reason: string;
  refOrderId: number | null;
  createdBy: number;
  createdAt: string;
}

export type OrderStatus = 'PENDING' | 'PAID' | 'SHIPPED' | 'CANCELLED' | 'REFUNDED';

export interface ErpOrderItem {
  id: number;
  orderId: number;
  productId: number;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  productName?: string;
  productSku?: string;
}

export interface ErpOrder {
  id: number;
  customerName: string;
  status: OrderStatus;
  totalCents: number;
  createdBy: number;
  createdAt: string;
  items?: ErpOrderItem[];
}

export interface ErpInvoice {
  id: number;
  orderId: number;
  number: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  taxRateBps: number;
  issuedAt: string;
  createdAt: string;
}

export interface ErpJobRun {
  id: number;
  jobName: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  error: string | null;
}

export interface ErpPage<T> {
  items: T[];
  total: number;
}

export interface ErpReportOrderStats {
  total: number;
  byStatus: Record<string, number>;
}

export interface ErpReportSales {
  netCents: number;
  averageCents: number;
}

export interface ErpReportDailySales {
  date: string;
  netCents: number;
}

export interface ErpReportTopProduct {
  productId: number;
  name: string;
  qty: number;
}

export interface ErpReportSummary {
  orders: ErpReportOrderStats;
  lowStockCount: number;
  topProducts: ErpReportTopProduct[];
  /** Solo admin; omitidos para seller. */
  sales?: ErpReportSales;
  /** Solo admin; omitidos para seller. */
  daily?: ErpReportDailySales[];
}

export interface DemoCredentials {
  demoMode: boolean;
  admin?: { email: string; password: string };
  seller?: { email: string; password: string };
}
