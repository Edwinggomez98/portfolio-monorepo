import { Inject, Injectable } from '@nestjs/common';
import {
  AdjustStockInput,
  CreateProductInput,
  PRODUCT_REPOSITORY,
  ProductListOptions,
  ProductPage,
  ProductRepository,
  ProductSummary,
  UpdateProductInput,
} from '../../ports/output/product-repository.port';
import { Product } from '../../../domain/models/product.model';
import { DomainNotFoundError } from '../../../domain/exceptions/domain.exceptions';
import {
  INVENTORY_MOVE_REPOSITORY,
  InventoryMoveRepository,
} from '../../ports/output/inventory-repository.port';
import { InventoryMove } from '../../../domain/models/inventory-move.model';
import {
  PRODUCT_IMPORT_REPOSITORY,
  ProductImportRepository,
} from '../../ports/output/product-import-repository.port';
import {
  RawProductRow,
  RowIssueLink,
  validateProductRows,
  ValidateRowsResult,
} from './product-bulk.validator';

@Injectable()
export class ProductsUseCase {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(INVENTORY_MOVE_REPOSITORY) private readonly moves: InventoryMoveRepository,
    @Inject(PRODUCT_IMPORT_REPOSITORY) private readonly importer: ProductImportRepository,
  ) {}

  list(includeArchived = false): Promise<Product[]> {
    return this.products.findAll(includeArchived);
  }

  listPage(options: ProductListOptions): Promise<ProductPage> {
    return this.products.findPage(options);
  }

  summary(): Promise<ProductSummary> {
    return this.products.findSummary();
  }

  async getById(id: number): Promise<Product> {
    const product = await this.products.findById(id);
    if (!product) throw new DomainNotFoundError(`Producto ${id} no encontrado`);
    return product;
  }

  create(input: CreateProductInput): Promise<Product> {
    return this.products.create(input);
  }

  update(id: number, input: UpdateProductInput): Promise<Product> {
    return this.products.update(id, input);
  }

  archive(id: number): Promise<void> {
    return this.products.archive(id);
  }

  adjustStock(id: number, input: AdjustStockInput): Promise<Product> {
    return this.products.adjustStock(id, input);
  }

  listMoves(productId: number): Promise<InventoryMove[]> {
    return this.moves.findByProduct(productId);
  }

  listRecentMoves(limit?: number): Promise<InventoryMove[]> {
    return this.moves.findRecent(limit);
  }

  /**
   * Valida un lote de filas (XLSX/CSV) contra las MISMAS reglas que
   * CreateProductDto: formato por fila, duplicados internos y SKU ya
   * existentes en la base. No escribe nada.
   */
  async validateBulk(input: {
    rows: RawProductRow[];
    links?: Array<RowIssueLink | undefined>;
    fileErrors?: Array<{ row?: number; field: string; message: string }>;
  }): Promise<ValidateRowsResult> {
    const result = validateProductRows(input);
    const skus = [...new Set(result.rows.map((r) => r.sku).filter((s): s is string => !!s))];
    if (skus.length === 0 || !this.products.findExistingSkus) {
      return this.applyDbConflicts(result, new Set());
    }
    const existing = await this.products.findExistingSkus(skus);
    return this.applyDbConflicts(result, new Set(existing));
  }

  private applyDbConflicts(result: ValidateRowsResult, existing: Set<string>): ValidateRowsResult {
    if (existing.size === 0) return result;
    let invalidCount = 0;
    let validCount = 0;
    for (const row of result.rows) {
      if (row.valid && row.sku && existing.has(row.sku)) {
        row.valid = false;
        delete row.data;
        row.errors.push({ field: 'sku', message: `SKU ${row.sku} already exists in catalog` });
      }
      if (row.valid) validCount += 1;
      else invalidCount += 1;
    }
    return {
      ...result,
      validCount,
      invalidCount,
      ok: result.rows.length > 0 && invalidCount === 0 && result.fileErrors.length === 0,
    };
  }

  /**
   * Inserta los productos YA VALIDADOS en lote (sin sobrescribir SKU
   * existentes). El llamador debe haber validado antes; aquí solo se
   * confía en `ValidatedProductRow`.
   */
  bulkCreate(
    rows: NonNullable<ValidateRowsResult['rows'][number]['data']>[],
    createdBy: number,
    options?: { chunkSize?: number; reason?: string },
  ) {
    return this.importer.bulkCreate(rows, createdBy, options);
  }
}
