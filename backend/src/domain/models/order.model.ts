/** Máquina de estados explícita del pedido (ERP.md §5.2). */
export const ORDER_STATUS = {
  PENDING: 'PENDING',
  PAID: 'PAID',
  SHIPPED: 'SHIPPED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
} as const;

export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['PAID', 'CANCELLED'],
  PAID: ['SHIPPED', 'REFUNDED'],
  SHIPPED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from as OrderStatus];
  return !!allowed && allowed.includes(to as OrderStatus);
}

export interface OrderItem {
  id: number;
  orderId: number;
  productId: number;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  /** Join en lectura para mostrar nombre/SKU del producto. */
  productName?: string;
  productSku?: string;
}

export interface Order {
  id: number;
  customerName: string;
  status: OrderStatus;
  totalCents: number;
  createdBy: number;
  createdAt: Date;
  items?: OrderItem[];
}

export interface CreateOrderLineInput {
  productId: number;
  qty: number;
}
