import { ProductsUseCase } from './products.use-case';
import { Product } from '../../../domain/models/product.model';
import { DomainNotFoundError } from '../../../domain/exceptions/domain.exceptions';

const makeProduct = (id = 1, sku = 'SKU-1', stock = 5) =>
  new Product(id, sku, 'Nombre', null, 1000, stock, 1, null, new Date(), new Date());

function makeFakes() {
  const products = {
    findAll: jest.fn(),
    findPage: jest.fn(),
    findSummary: jest.fn(),
    findById: jest.fn(),
    findBySku: jest.fn(),
    findExistingSkus: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    archive: jest.fn(),
    adjustStock: jest.fn(),
  };
  const moves = { findByProduct: jest.fn(), findRecent: jest.fn() };
  const importer = { bulkCreate: jest.fn() };
  const useCase = new ProductsUseCase(products as never, moves as never, importer as never);
  return { products, moves, importer, useCase };
}

describe('ProductsUseCase', () => {
  describe('getById', () => {
    it('devuelve el producto cuando existe', async () => {
      const { products, useCase } = makeFakes();
      const product = makeProduct(3);
      products.findById.mockResolvedValue(product);

      await expect(useCase.getById(3)).resolves.toBe(product);
      expect(products.findById).toHaveBeenCalledWith(3);
    });

    it('lanza DomainNotFoundError cuando no existe', async () => {
      const { products, useCase } = makeFakes();
      products.findById.mockResolvedValue(null);

      await expect(useCase.getById(99)).rejects.toBeInstanceOf(DomainNotFoundError);
    });
  });

  describe('delegación al repositorio de productos e inventario', () => {
    it('list respeta includeArchived', async () => {
      const { products, useCase } = makeFakes();
      products.findAll.mockResolvedValue([makeProduct()]);

      await expect(useCase.list(true)).resolves.toHaveLength(1);
      expect(products.findAll).toHaveBeenCalledWith(true);

      await useCase.list();
      expect(products.findAll).toHaveBeenLastCalledWith(false);
    });

    it('listPage, summary, create, update, archive y adjustStock llaman al puerto', async () => {
      const { products, useCase } = makeFakes();
      products.findPage.mockResolvedValue({ items: [], total: 0 });
      products.findSummary.mockResolvedValue({ total: 0, lowStockCount: 0, lowStock: [] });
      products.create.mockResolvedValue(makeProduct());
      products.update.mockResolvedValue(makeProduct());
      products.adjustStock.mockResolvedValue(makeProduct(1, 'SKU-1', 8));

      await useCase.listPage({ limit: 10, offset: 0, search: 'lap' });
      expect(products.findPage).toHaveBeenCalledWith({ limit: 10, offset: 0, search: 'lap' });

      await useCase.summary();
      expect(products.findSummary).toHaveBeenCalled();

      const createInput = {
        sku: 'SKU-1',
        name: 'Nombre',
        priceCents: 1000,
        stock: 5,
        minStock: 1,
        createdBy: 7,
      };
      await useCase.create(createInput);
      expect(products.create).toHaveBeenCalledWith(createInput);

      await useCase.update(5, { name: 'Nuevo', minStock: 2 });
      expect(products.update).toHaveBeenCalledWith(5, { name: 'Nuevo', minStock: 2 });

      await useCase.archive(5);
      expect(products.archive).toHaveBeenCalledWith(5);

      const adjustInput = { type: 'OUT' as const, qty: 2, reason: 'Merma', createdBy: 7 };
      const adjusted = await useCase.adjustStock(1, adjustInput);
      expect(products.adjustStock).toHaveBeenCalledWith(1, adjustInput);
      expect(adjusted.stock).toBe(8);
    });

    it('listMoves y listRecentMoves delegan en el libro mayor', async () => {
      const { moves, useCase } = makeFakes();
      moves.findByProduct.mockResolvedValue([]);
      moves.findRecent.mockResolvedValue([]);

      await useCase.listMoves(4);
      expect(moves.findByProduct).toHaveBeenCalledWith(4);

      await useCase.listRecentMoves(20);
      expect(moves.findRecent).toHaveBeenCalledWith(20);
    });

    it('bulkCreate delega en el importador con opciones', async () => {
      const { importer, useCase } = makeFakes();
      importer.bulkCreate.mockResolvedValue({ inserted: 1, skipped: 0, invalid: 0 });
      const rows = [{ sku: 'A-1', name: 'A', description: null, priceCents: 100, stock: 1, minStock: 0 }];

      const result = await useCase.bulkCreate(rows, 7, { chunkSize: 100, reason: 'Importación' });

      expect(result.inserted).toBe(1);
      expect(importer.bulkCreate).toHaveBeenCalledWith(rows, 7, { chunkSize: 100, reason: 'Importación' });
    });
  });

  describe('validateBulk (duplicados en BD)', () => {
    const validRows = () => [
      { sku: 'A-1', name: 'Uno', priceCents: 100, stock: 1 },
      { sku: 'B-2', name: 'Dos', priceCents: 200, stock: 2 },
    ];

    it('marca como inválidos los SKU que ya existen en catálogo', async () => {
      const { products, useCase } = makeFakes();
      products.findExistingSkus.mockResolvedValue(['A-1']);

      const result = await useCase.validateBulk({ rows: validRows() });

      expect(products.findExistingSkus).toHaveBeenCalledWith(['A-1', 'B-2']);
      expect(result.ok).toBe(false);
      expect(result.validCount).toBe(1);
      expect(result.invalidCount).toBe(1);
      expect(result.rows[0].valid).toBe(false);
      expect(result.rows[0].data).toBeUndefined();
      expect(result.rows[0].errors).toContainEqual({
        field: 'sku',
        message: 'SKU A-1 already exists in catalog',
      });
      expect(result.rows[1].valid).toBe(true);
      expect(result.rows[1].data?.sku).toBe('B-2');
    });

    it('si todos los SKU existen, el lote no es importable', async () => {
      const { products, useCase } = makeFakes();
      products.findExistingSkus.mockResolvedValue(['A-1', 'B-2']);

      const result = await useCase.validateBulk({ rows: validRows() });

      expect(result.validCount).toBe(0);
      expect(result.invalidCount).toBe(2);
      expect(result.ok).toBe(false);
    });

    it('sin coincidencias en BD el lote válido es importable', async () => {
      const { products, useCase } = makeFakes();
      products.findExistingSkus.mockResolvedValue([]);

      const result = await useCase.validateBulk({ rows: validRows() });

      expect(result.ok).toBe(true);
      expect(result.validCount).toBe(2);
      expect(result.invalidCount).toBe(0);
    });

    it('no consulta la BD si no hay SKUs válidos que comprobar', async () => {
      const { products, useCase } = makeFakes();

      const result = await useCase.validateBulk({ rows: [{ sku: '', name: '', priceCents: 1, stock: 1 }] });

      expect(products.findExistingSkus).not.toHaveBeenCalled();
      expect(result.ok).toBe(false);
    });

    it('si el repositorio no implementa findExistingSkus, valida solo formato', async () => {
      const { products, useCase } = makeFakes();
      (products as { findExistingSkus?: unknown }).findExistingSkus = undefined;

      const result = await useCase.validateBulk({ rows: validRows() });

      expect(result.ok).toBe(true);
      expect(result.validCount).toBe(2);
    });

    it('con fileErrors el lote no es importable aunque las filas sean válidas', async () => {
      const { products, useCase } = makeFakes();
      products.findExistingSkus.mockResolvedValue(['A-1']);

      const result = await useCase.validateBulk({
        rows: validRows(),
        fileErrors: [{ field: 'columns', message: 'Falta STOCK' }],
      });

      expect(result.ok).toBe(false);
      expect(result.fileErrors).toHaveLength(1);
    });
  });
});
