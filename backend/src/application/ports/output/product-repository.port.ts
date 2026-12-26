import { Product } from '../../../domain/models/product.model';

export const PRODUCT_REPOSITORY = Symbol('PRODUCT_REPOSITORY');

export interface CreateProductInput {
  sku: string;
  name: string;
  description?: string | null;
  priceCents: number;
  stock: number;
  minStock: number;
  /** Usuario que crea el producto (autor del movimiento IN inicial). */
  createdBy: number;
}

export interface UpdateProductInput {
  name?: string;
  description?: string | null;
  priceCents?: number;
  minStock?: number;
}

export interface AdjustStockInput {
  type: 'IN' | 'OUT';
  qty: number;
  reason: string;
  createdBy: number;
}

export interface ProductListOptions {
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
  search?: string;
}

export interface ProductPage {
  items: Product[];
  total: number;
}

export interface ProductSummary {
  total: number;
  lowStockCount: number;
  lowStock: Product[];
}

export interface ProductRepository {
  findAll(includeArchived?: boolean): Promise<Product[]>;
  findPage(options: ProductListOptions): Promise<ProductPage>;
  findSummary(): Promise<ProductSummary>;
  findById(id: number): Promise<Product | null>;
  findBySku(sku: string): Promise<Product | null>;
  /** SKU (en mayúsculas) que ya existen en catálogo (para validación masiva). */
  findExistingSkus?(skus: string[]): Promise<string[]>;
  /**
   * Crea el producto y, si trae stock inicial, registra el movimiento IN
   * en la misma transacción para que el libro mayor sea coherente.
   */
  create(input: CreateProductInput): Promise<Product>;
  update(id: number, input: UpdateProductInput): Promise<Product>;
  archive(id: number): Promise<void>;
  /** Ajuste manual de inventario (IN/OUT) atómico con movimiento en el libro mayor. */
  adjustStock(id: number, input: AdjustStockInput): Promise<Product>;
}
