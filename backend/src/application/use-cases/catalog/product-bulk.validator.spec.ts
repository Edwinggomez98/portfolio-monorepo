import {
  PRODUCT_BULK_MAX_ROWS,
  PRODUCT_SKU_REGEX,
  RawProductRow,
  validateProductRow,
  validateProductRows,
  validRowsOf,
} from './product-bulk.validator';

const validRow = (overrides: Partial<RawProductRow> = {}): RawProductRow => ({
  sku: 'SKU-001',
  name: 'Producto',
  description: 'desc',
  priceCents: 1000,
  stock: 5,
  ...overrides,
});

describe('constantes del validador', () => {
  it('acepta SKUs alfanuméricos con punto, guion y guion bajo', () => {
    expect(PRODUCT_SKU_REGEX.test('A')).toBe(true);
    expect(PRODUCT_SKU_REGEX.test('ABC-1_2.3')).toBe(true);
    expect(PRODUCT_SKU_REGEX.test('-ABC')).toBe(false);
    expect(PRODUCT_SKU_REGEX.test('ABC Ñ')).toBe(false);
  });

  it('el límite de filas por importación es 100.000', () => {
    expect(PRODUCT_BULK_MAX_ROWS).toBe(100_000);
  });
});

describe('validateProductRow', () => {
  it('normaliza una fila válida: SKU a mayúsculas, trim y minStock por defecto 0', () => {
    const result = validateProductRow(
      { sku: '  abc-1 ', name: '  Teclado ', description: '  mecánico ', priceCents: 2500, stock: 4 },
      3,
    );

    expect(result.valid).toBe(true);
    expect(result.index).toBe(3);
    expect(result.sku).toBe('ABC-1');
    expect(result.errors).toEqual([]);
    expect(result.data).toEqual({
      sku: 'ABC-1',
      name: 'Teclado',
      description: 'mecánico',
      priceCents: 2500,
      stock: 4,
      minStock: 0,
    });
  });

  it('convierte description vacía en null y respeta minStock explícito', () => {
    const result = validateProductRow(
      validRow({ description: '   ', minStock: 2 }),
      0,
    );
    expect(result.valid).toBe(true);
    expect(result.data?.description).toBeNull();
    expect(result.data?.minStock).toBe(2);
  });

  it('adjunta el link original a la fila', () => {
    const link = { sheet: 'Products', column: 'A', row: 12 };
    const result = validateProductRow(validRow(), 0, link);
    expect(result.link).toEqual(link);
  });

  it('una fila vacía se reporta con errores (no se ignora en silencio)', () => {
    const result = validateProductRow({}, 0);
    expect(result.valid).toBe(false);
    expect(result.sku).toBeNull();
    expect(result.data).toBeUndefined();
    expect(result.errors.map((e) => e.field)).toEqual(['sku', 'name', 'priceCents', 'stock']);
  });

  describe('sku', () => {
    it('requerido', () => {
      const result = validateProductRow(validRow({ sku: '   ' }), 0);
      expect(result.valid).toBe(false);
      expect(result.errors).toContainEqual({ field: 'sku', message: 'SKU is required' });
    });

    it('máximo 40 caracteres', () => {
      const result = validateProductRow(validRow({ sku: 'A'.repeat(41) }), 0);
      expect(result.errors).toContainEqual({
        field: 'sku',
        message: 'SKU must be at most 40 characters',
      });
    });

    it('solo letras, números, punto, guion y guion bajo', () => {
      const result = validateProductRow(validRow({ sku: 'SKU $1' }), 0);
      expect(result.errors).toContainEqual({
        field: 'sku',
        message: 'SKU only allows letters, numbers, dot, hyphen and underscore',
      });
    });

    it('normaliza a mayúsculas antes de validar el formato', () => {
      const result = validateProductRow(validRow({ sku: 'abc-1' }), 0);
      expect(result.valid).toBe(true);
      expect(result.sku).toBe('ABC-1');
    });
  });

  describe('name y description', () => {
    it('name requerido', () => {
      const result = validateProductRow(validRow({ name: '' }), 0);
      expect(result.errors).toContainEqual({ field: 'name', message: 'Name is required' });
    });

    it('name máximo 200 caracteres', () => {
      const result = validateProductRow(validRow({ name: 'N'.repeat(201) }), 0);
      expect(result.errors).toContainEqual({
        field: 'name',
        message: 'Name must be at most 200 characters',
      });
    });

    it('description máximo 2000 caracteres', () => {
      const result = validateProductRow(validRow({ description: 'D'.repeat(2001) }), 0);
      expect(result.errors).toContainEqual({
        field: 'description',
        message: 'Description must be at most 2000 characters',
      });
    });
  });

  describe('priceCents', () => {
    it.each([
      ['1234', 1234],
      ['1.234', 1234],
      ['1,234', 1234],
      [' 99 ', 99],
      [77, 77],
      ['0', 0],
    ])('acepta %p como %p', (input, expected) => {
      const result = validateProductRow(validRow({ priceCents: input }), 0);
      expect(result.valid).toBe(true);
      expect(result.data?.priceCents).toBe(expected);
    });

    it.each([[undefined], [null], [''], ['abc'], [12.5], [true], [Number.NaN], ['1.2.3']])(
      'rechaza %p como precio',
      (input) => {
        const result = validateProductRow(validRow({ priceCents: input }), 0);
        expect(result.errors).toContainEqual({
          field: 'priceCents',
          message: 'Price must be an integer number of cents',
        });
      },
    );

    it('rechaza precio negativo', () => {
      const result = validateProductRow(validRow({ priceCents: -1 }), 0);
      expect(result.errors).toContainEqual({
        field: 'priceCents',
        message: 'Price cannot be negative',
      });
    });

    it('rechaza precio por encima del máximo de entero de 32 bits', () => {
      const result = validateProductRow(validRow({ priceCents: 2_147_483_648 }), 0);
      expect(result.errors).toContainEqual({ field: 'priceCents', message: 'Price is too large' });
    });

    it('rechaza enteros fuera del rango seguro de JavaScript', () => {
      const unsafe = '1' + '0'.repeat(20);
      const result = validateProductRow(validRow({ priceCents: unsafe }), 0);
      expect(result.errors).toContainEqual({
        field: 'priceCents',
        message: 'Price must be an integer number of cents',
      });
    });
  });

  describe('stock y minStock', () => {
    it('stock es requerido y no negativo', () => {
      expect(validateProductRow(validRow({ stock: undefined }), 0).errors).toContainEqual({
        field: 'stock',
        message: 'Stock must be an integer',
      });
      expect(validateProductRow(validRow({ stock: -3 }), 0).errors).toContainEqual({
        field: 'stock',
        message: 'Stock cannot be negative',
      });
      expect(validateProductRow(validRow({ stock: '2.5' }), 0).errors).toContainEqual({
        field: 'stock',
        message: 'Stock must be an integer',
      });
    });

    it.each([[undefined], [null], ['']])('minStock %p se normaliza a 0', (minStock) => {
      const result = validateProductRow(validRow({ minStock }), 0);
      expect(result.valid).toBe(true);
      expect(result.data?.minStock).toBe(0);
    });

    it('minStock inválido o negativo se reporta', () => {
      expect(validateProductRow(validRow({ minStock: 'x' }), 0).errors).toContainEqual({
        field: 'minStock',
        message: 'Min stock must be an integer',
      });
      expect(validateProductRow(validRow({ minStock: -2 }), 0).errors).toContainEqual({
        field: 'minStock',
        message: 'Min stock cannot be negative',
      });
    });
  });
  });

  describe('validateProductRows', () => {
    it('lote válido: conteos, ok y links por fila', () => {
      const link = { sheet: 'Products', column: 'A', row: 2 };
      const result = validateProductRows({
        rows: [validRow({ sku: 'A-1' }), validRow({ sku: 'B-2' })],
        links: [link],
      });

      expect(result.totalRows).toBe(2);
      expect(result.validCount).toBe(2);
      expect(result.invalidCount).toBe(0);
      expect(result.duplicateCount).toBe(0);
      expect(result.ok).toBe(true);
      expect(result.rows[0].link).toEqual(link);
      expect(result.rows[1].link).toBeUndefined();
    });

    it('marca duplicados de SKU dentro del archivo: la primera aparición sigue válida', () => {
      const result = validateProductRows({
        rows: [
          validRow({ sku: 'DUP-1' }),
          validRow({ sku: 'OK-1' }),
          validRow({ sku: ' dup-1 ' }),
          validRow({ sku: 'DUP-1' }),
        ],
      });

      expect(result.totalRows).toBe(4);
      expect(result.validCount).toBe(2);
      expect(result.invalidCount).toBe(2);
      expect(result.duplicateCount).toBe(2);
      expect(result.ok).toBe(false);
      expect(result.rows[0].valid).toBe(true);
      expect(result.rows[2].valid).toBe(false);
      expect(result.rows[2].data).toBeUndefined();
      expect(result.rows[2].errors).toContainEqual({
        field: 'sku',
        message: 'Duplicate SKU in file (first at row 1)',
      });
      expect(result.rows[3].errors).toContainEqual({
        field: 'sku',
        message: 'Duplicate SKU in file (first at row 1)',
      });
    });

    it('las filas inválidas sin SKU no cuentan como duplicado', () => {
      const result = validateProductRows({
        rows: [validRow({ sku: '' }), validRow({ sku: '' })],
      });
      expect(result.duplicateCount).toBe(0);
      expect(result.invalidCount).toBe(2);
    });

    it('con fileErrors el lote no es importable aunque todas las filas sean válidas', () => {
      const result = validateProductRows({
        rows: [validRow()],
        fileErrors: [{ field: 'columns', message: 'Falta la columna STOCK' }],
      });
      expect(result.validCount).toBe(1);
      expect(result.fileErrors).toHaveLength(1);
      expect(result.ok).toBe(false);
    });

    it('un lote vacío no es importable', () => {
      expect(validateProductRows({ rows: [] }).ok).toBe(false);
      expect(validateProductRows({} as never).totalRows).toBe(0);
    });
  });

  describe('validRowsOf', () => {
    it('devuelve solo los datos normalizados de las filas válidas', () => {
      const rows = validRowsOf([
        validRow({ sku: 'a-1', name: ' Uno ' }),
        validRow({ sku: 'A-1', name: 'Duplicado' }),
        validRow({ sku: '', name: 'Sin sku' }),
        validRow({ sku: 'b-2', priceCents: '2.500' }),
      ]);

      expect(rows).toEqual([
        { sku: 'A-1', name: 'Uno', description: 'desc', priceCents: 1000, stock: 5, minStock: 0 },
        { sku: 'B-2', name: 'Producto', description: 'desc', priceCents: 2500, stock: 5, minStock: 0 },
      ]);
    });
  });
