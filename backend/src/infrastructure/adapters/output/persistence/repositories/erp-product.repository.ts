import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import { ErpProductEntity } from '../entities/erp-product.entity';
import { ErpInventoryMoveEntity } from '../entities/erp-inventory-move.entity';
import {
  AdjustStockInput,
  CreateProductInput,
  ProductListOptions,
  ProductPage,
  ProductRepository,
  ProductSummary,
  UpdateProductInput,
} from '../../../../../application/ports/output/product-repository.port';
import { Product } from '../../../../../domain/models/product.model';
import {
  DomainConflictError,
  DomainNotFoundError,
  InsufficientStockError,
} from '../../../../../domain/exceptions/domain.exceptions';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

@Injectable()
export class TypeOrmProductRepository implements ProductRepository {
  constructor(
    @InjectRepository(ErpProductEntity)
    private readonly repo: Repository<ErpProductEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(includeArchived = false): Promise<Product[]> {
    const rows = await this.repo.find({
      where: includeArchived ? {} : { archivedAt: IsNull() },
      order: { name: 'ASC' },
    });
    return rows.map((r) => this.toDomain(r));
  }

  /**
   * Listado paginado/buscable para catálogos grandes (hasta 5000 items por
   * tenant): evita serializar todo el catálogo en una sola respuesta.
   */
  async findPage(options: ProductListOptions): Promise<ProductPage> {
    const includeArchived = options.includeArchived ?? false;
    const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const offset = Math.max(options.offset ?? 0, 0);
    const search = options.search?.trim();

    const qb = this.repo.createQueryBuilder('product');
    if (!includeArchived) {
      qb.where('product.archived_at IS NULL');
    }
    if (search) {
      qb.andWhere('(product.sku ILIKE :search OR product.name ILIKE :search)', {
        search: `%${search}%`,
      });
    }
    qb.orderBy('product.name', 'ASC').skip(offset).take(limit);

    const [rows, total] = await qb.getManyAndCount();
    return { items: rows.map((r) => this.toDomain(r)), total };
  }

  /** KPIs para el dashboard sin traer el catálogo entero (filtra en SQL). */
  async findSummary(): Promise<ProductSummary> {
    const [total, lowRows, lowStockCount] = await Promise.all([
      this.repo.count({ where: { archivedAt: IsNull() } }),
      this.repo
        .createQueryBuilder('product')
        .where('product.archived_at IS NULL')
        .andWhere('product.stock <= product.min_stock')
        .orderBy('product.name', 'ASC')
        .limit(MAX_PAGE_SIZE)
        .getMany(),
      this.repo
        .createQueryBuilder('product')
        .where('product.archived_at IS NULL')
        .andWhere('product.stock <= product.min_stock')
        .getCount(),
    ]);
    return {
      total,
      lowStockCount,
      lowStock: lowRows.map((r) => this.toDomain(r)),
    };
  }

  async findById(id: number): Promise<Product | null> {
    const row = await this.repo.findOneBy({ id });
    return row ? this.toDomain(row) : null;
  }

  async findBySku(sku: string): Promise<Product | null> {
    const row = await this.repo.findOneBy({ sku });
    return row ? this.toDomain(row) : null;
  }

  /**
   * SKU existentes de la lista (incluye archivados: el SKU es UNIQUE en la
   * base y la importación nunca reactiva/sobrescribe productos existentes).
   * Consulta por lotes para no superar el límite de parámetros de Postgres.
   */
  async findExistingSkus(skus: string[]): Promise<string[]> {
    const unique = [...new Set(skus)];
    const found: string[] = [];
    for (let start = 0; start < unique.length; start += 1000) {
      const chunk = unique.slice(start, start + 1000);
      const rows = await this.repo.find({
        where: { sku: In(chunk) },
        select: ['sku'],
      });
      for (const r of rows) found.push(r.sku);
    }
    return found;
  }

  /**
   * Crea producto + movimiento IN inicial en una sola transacción.
   * El autor del movimiento es el usuario autenticado (nunca 0).
   */
  async create(input: CreateProductInput): Promise<Product> {
    return this.dataSource.transaction(async (manager) => {
      const productRepo = manager.getRepository(ErpProductEntity);
      const existing = await productRepo.findOneBy({ sku: input.sku });
      if (existing) {
        throw new DomainConflictError(`Ya existe un producto con SKU ${input.sku}`);
      }

      const row = productRepo.create({
        sku: input.sku,
        name: input.name,
        description: input.description ?? null,
        priceCents: input.priceCents,
        stock: input.stock,
        minStock: input.minStock,
      });
      const saved = await productRepo.save(row);

      if (input.stock > 0) {
        const moveRepo = manager.getRepository(ErpInventoryMoveEntity);
        await moveRepo.save(
          moveRepo.create({
            productId: saved.id,
            type: 'IN',
            qty: input.stock,
            reason: 'Stock inicial',
            refOrderId: null,
            createdBy: input.createdBy,
          }),
        );
      }

      return this.toDomain(saved);
    });
  }

  async update(id: number, input: UpdateProductInput): Promise<Product> {
    const row = await this.repo.findOneBy({ id });
    if (!row || row.archivedAt) {
      throw new DomainNotFoundError(`Producto ${id} no encontrado`);
    }
    if (input.name !== undefined) row.name = input.name;
    if (input.description !== undefined) row.description = input.description;
    if (input.priceCents !== undefined) row.priceCents = input.priceCents;
    if (input.minStock !== undefined) row.minStock = input.minStock;
    const saved = await this.repo.save(row);
    return this.toDomain(saved);
  }

  async archive(id: number): Promise<void> {
    const row = await this.repo.findOneBy({ id });
    if (!row) throw new DomainNotFoundError(`Producto ${id} no encontrado`);
    if (row.archivedAt) return;
    row.archivedAt = new Date();
    await this.repo.save(row);
  }

  /**
   * Ajuste manual de stock (IN/OUT) atómico:
   * bloquea la fila del producto con FOR UPDATE DENTRO de la transacción,
   * valida stock si es OUT, actualiza stock e inserta el movimiento en el
   * libro mayor dentro de la misma transacción.
   */
  async adjustStock(id: number, input: AdjustStockInput): Promise<Product> {
    return this.dataSource.transaction(async (manager) => {
      const locked: Array<{ id: number; stock: number; archived_at: Date | null }> =
        await manager.query(
          'SELECT id, stock, archived_at FROM erp_products WHERE id = $1 FOR UPDATE',
          [id],
        );
      const current = locked[0];
      if (!current || current.archived_at) {
        throw new DomainNotFoundError(`Producto ${id} no encontrado`);
      }

      const delta = input.type === 'IN' ? input.qty : -input.qty;
      if (current.stock + delta < 0) {
        throw new InsufficientStockError(id, input.qty, current.stock);
      }

      await manager.query(
        'UPDATE erp_products SET stock = stock + $1::int, updated_at = now() WHERE id = $2::int',
        [delta, id],
      );

      const moveRepo = manager.getRepository(ErpInventoryMoveEntity);
      await moveRepo.save(
        moveRepo.create({
          productId: id,
          type: input.type,
          qty: input.qty,
          reason: input.reason,
          refOrderId: null,
          createdBy: input.createdBy,
        }),
      );

      const updated = await manager.getRepository(ErpProductEntity).findOneByOrFail({ id });
      return this.toDomain(updated);
    });
  }

  private toDomain(row: ErpProductEntity): Product {
    return new Product(
      row.id,
      row.sku,
      row.name,
      row.description,
      row.priceCents,
      row.stock,
      row.minStock,
      row.archivedAt,
      row.createdAt,
      row.updatedAt,
    );
  }
}
