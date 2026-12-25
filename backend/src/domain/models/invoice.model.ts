export interface Invoice {
  id: number;
  orderId: number;
  number: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  taxRateBps: number;
  issuedAt: string;
  createdAt: Date;
}
