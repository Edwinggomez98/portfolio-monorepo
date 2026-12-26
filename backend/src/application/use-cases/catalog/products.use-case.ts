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

@Injectable()
export class ProductsUseCase {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(INVENTORY_MOVE_REPOSITORY) private readonly moves: InventoryMoveRepository,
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
}
