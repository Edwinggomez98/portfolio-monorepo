import {
  BULK_REQUIRED_COLUMNS,
  BULK_TEMPLATE_COLUMNS,
  mapHeader,
  parseIntStrict,
  parsePriceToCents,
  PRODUCT_BULK_MAX_ROWS,
  PRODUCT_SKU_REGEX,
  rowArrayToRaw,
  validateProductRow,
  validateTable,
} from './bulk-import.validation';

interface Issue {
  field: string;
  message: string;
}

function expectIssue(issues: Issue[], field: string, message: string): void {
  const found = issues.some((i) => i.field === field && i.message === message);
  expect(found)
    .withContext(`esperaba issue ${field}: "${message}" y llegaron ${JSON.stringify(issues)}`)
    .toBeTrue();
}

describe('bulk-import.validation (reglas espejo del backend)', () => {
  describe('constantes', () => {
    it('SKU válido: alfanumérico inicial y luego letras, números, punto, guion bajo', () => {
      expect(PRODUCT_SKU_REGEX.test('ABC-1_2.3')).toBeTrue();
      expect(PRODUCT_SKU_REGEX.test('-ABC')).toBeFalse();
      expect(PRODUCT_SKU_REGEX.test('A B')).toBeFalse();
    });

    it('columnas obligatorias y límite de filas', () => {
      expect(BULK_REQUIRED_COLUMNS).toEqual(['sku', 'name', 'stock']);
      expect(BULK_TEMPLATE_COLUMNS.map((c) => c.header)).toEqual([
        'SKU',
        'NAME',
        'DESCRIPTION',
        'PRICE_CENTS',
        'STOCK',
        'MIN_STOCK',
        'PRICE',
      ]);
      expect(PRODUCT_BULK_MAX_ROWS).toBe(100_000);
    });
  });

  describe('parseIntStrict', () => {
    const accepted: Array<[unknown, number]> = [
      [1234, 1234],
      ['1234', 1234],
      [' 99 ', 99],
      ['1.234', 1234],
      ['1,234', 1234],
      ['0', 0],
      ['-5', -5],
    ];
    for (const [input, expected] of accepted) {
      it(`acepta ${JSON.stringify(input)} como ${expected}`, () => {
        expect(parseIntStrict(input)).toBe(expected);
      });
    }

    const rejected: unknown[] = [
      null,
      undefined,
      '',
      true,
      12.5,
      'abc',
      '1.2.3',
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (const input of rejected) {
      it(`rechaza ${JSON.stringify(input)}`, () => {
        expect(parseIntStrict(input)).toBeNull();
      });
    }

    it('rechaza enteros fuera del rango seguro de JavaScript', () => {
      expect(parseIntStrict('1' + '0'.repeat(20))).toBeNull();
    });
  });

  describe('parsePriceToCents', () => {
    const cases: Array<[string, number]> = [
      ['12.50', 1250],
      ['12,50', 1250],
      ['1.234,56', 123456],
      ['1,234.56', 123456],
      [' 10 ', 1000],
      ['0', 0],
      ['-2.5', -250],
      ['12', 1200],
      ['12.3456', 1235],
    ];
    for (const [input, expected] of cases) {
      it(`convierte ${JSON.stringify(input)} a ${expected} céntimos`, () => {
        expect(parsePriceToCents(input)).toBe(expected);
      });
    }

    const rejected: unknown[] = [null, undefined, '', 'abc', '1.23456', '12.3.4'];
    for (const input of rejected) {
      it(`rechaza ${JSON.stringify(input)}`, () => {
        expect(parsePriceToCents(input)).toBeNull();
      });
    }

    it('rechaza importes fuera del rango seguro', () => {
      expect(parsePriceToCents('1' + '0'.repeat(20))).toBeNull();
    });
  });

  describe('mapHeader', () => {
    it('mapea la cabecera exacta de la plantilla en cualquier orden', () => {
      const { map, missingColumns, fileErrors } = mapHeader([
        'PRICE',
        'MIN_STOCK',
        'SKU',
        'DESCRIPTION',
        'STOCK',
        'NAME',
      ]);

      expect(missingColumns).toEqual([]);
      expect(fileErrors).toEqual([]);
      expect(map).toEqual({
        price: 0,
        minStock: 1,
        sku: 2,
        description: 3,
        stock: 4,
        name: 5,
      });
    });

    it('acepta alias en español y normaliza espacios, guiones y símbolos', () => {
      const { map, missingColumns } = mapHeader(['Código', 'Nombre', 'Existencias', 'Precio']);

      expect(missingColumns).toEqual([]);
      expect(map.sku).toBe(0);
      expect(map.name).toBe(1);
      expect(map.stock).toBe(2);
      expect(map.price).toBe(3);
    });

    it('no confunde NAME con DESC: primero resuelve las claves exactas', () => {
      const { map } = mapHeader(['SKU', 'NAME', 'DESC', 'STOCK', 'PRICE_CENTS']);
      expect(map.name).toBe(1);
      expect(map.description).toBe(2);
    });

    it('reporta columnas obligatorias ausentes', () => {
      const { missingColumns, fileErrors } = mapHeader(['SKU', 'NAME']);

      expect(missingColumns).toEqual(['STOCK', 'PRICE_CENTS']);
      expectIssue(fileErrors, 'STOCK', 'Missing required column STOCK');
      expectIssue(fileErrors, 'PRICE_CENTS', 'Missing required column PRICE_CENTS (or PRICE)');
    });

    it('PRICE_CENTS no es obligatorio si viene PRICE', () => {
      const { missingColumns, fileErrors } = mapHeader(['SKU', 'NAME', 'STOCK', 'PRICE']);
      expect(missingColumns).toEqual([]);
      expect(fileErrors).toEqual([]);
    });
  });

  describe('rowArrayToRaw', () => {
    const fullMap = { sku: 0, name: 1, description: 2, priceCents: 3, stock: 4, minStock: 5, price: 6 };

    it('toma PRICE_CENTS cuando está informado', () => {
      const raw = rowArrayToRaw(['a-1', 'Uno', 'desc', '1000', '5', '2', '99.99'], fullMap);
      expect(raw).toEqual({
        sku: 'a-1',
        name: 'Uno',
        description: 'desc',
        priceCents: '1000',
        stock: '5',
        minStock: '2',
      });
    });

    it('si PRICE_CENTS está vacío usa PRICE y lo convierte a céntimos', () => {
      const raw = rowArrayToRaw(['a-1', 'Uno', '', '', '5', '', '12,50'], fullMap);
      expect(raw.priceCents).toBe(1250);
    });

    it('si PRICE tampoco es válido conserva el valor original para que falle al validar', () => {
      const raw = rowArrayToRaw(['a-1', 'Uno', '', '', '5', '', 'no-es-precio'], fullMap);
      expect(raw.priceCents).toBe('no-es-precio');
    });

    it('con columnas opcionales ausentes devuelve undefined', () => {
      const raw = rowArrayToRaw(['a-1', 'Uno', '5', '1000'], {
        sku: 0,
        name: 1,
        stock: 2,
        priceCents: 3,
      });
      expect(raw.description).toBeUndefined();
      expect(raw.minStock).toBeUndefined();
      expect(raw.priceCents).toBe('1000');
    });
  });

  describe('validateProductRow', () => {
    const validRaw = {
      sku: '  abc-1 ',
      name: '  Teclado ',
      description: ' mecánico ',
      priceCents: '2.500',
      stock: '4',
      minStock: '',
    };

    it('normaliza una fila válida y conserva índice, número de fila y link', () => {
      const link = { sheet: 'Products', column: 'A', row: 2 };
      const result = validateProductRow(validRaw, 0, 2, link);

      expect(result.valid).toBeTrue();
      expect(result.index).toBe(0);
      expect(result.rowNumber).toBe(2);
      expect(result.sku).toBe('ABC-1');
      expect(result.name).toBe('Teclado');
      expect(result.errors).toEqual([]);
      expect(result.link).toEqual(link);
      expect(result.data).toEqual({
        sku: 'ABC-1',
        name: 'Teclado',
        description: 'mecánico',
        priceCents: 2500,
        stock: 4,
        minStock: 0,
      });
    });

    it('una fila vacía acumula los errores obligatorios (no se ignora)', () => {
      const result = validateProductRow({}, 3, 5);
      expect(result.valid).toBeFalse();
      expect(result.sku).toBeNull();
      expect(result.name).toBeNull();
      expect(result.data).toBeUndefined();
      expect(result.errors.map((e) => e.field)).toEqual(['sku', 'name', 'priceCents', 'stock']);
    });

    it('aplica las mismas reglas de SKU, name y description que el backend', () => {
      expectIssue(
        validateProductRow({ ...validRaw, sku: '   ' }, 0, 2).errors,
        'sku',
        'SKU is required',
      );
      expectIssue(
        validateProductRow({ ...validRaw, sku: 'A'.repeat(41) }, 0, 2).errors,
        'sku',
        'SKU must be at most 40 characters',
      );
      expectIssue(
        validateProductRow({ ...validRaw, sku: 'SKU $1' }, 0, 2).errors,
        'sku',
        'SKU only allows letters, numbers, dot, hyphen and underscore',
      );
      expectIssue(
        validateProductRow({ ...validRaw, name: '' }, 0, 2).errors,
        'name',
        'Name is required',
      );
      expectIssue(
        validateProductRow({ ...validRaw, name: 'N'.repeat(201) }, 0, 2).errors,
        'name',
        'Name must be at most 200 characters',
      );
      expectIssue(
        validateProductRow({ ...validRaw, description: 'D'.repeat(2001) }, 0, 2).errors,
        'description',
        'Description must be at most 2000 characters',
      );
    });

    it('valida precio, stock y minStock', () => {
      expectIssue(
        validateProductRow({ ...validRaw, priceCents: 'abc' }, 0, 2).errors,
        'priceCents',
        'Price must be an integer number of cents',
      );
      expectIssue(
        validateProductRow({ ...validRaw, priceCents: -1 }, 0, 2).errors,
        'priceCents',
        'Price cannot be negative',
      );
      expectIssue(
        validateProductRow({ ...validRaw, priceCents: 2_147_483_648 }, 0, 2).errors,
        'priceCents',
        'Price is too large',
      );
      expectIssue(
        validateProductRow({ ...validRaw, stock: '2.5' }, 0, 2).errors,
        'stock',
        'Stock must be an integer',
      );
      expectIssue(
        validateProductRow({ ...validRaw, stock: -3 }, 0, 2).errors,
        'stock',
        'Stock cannot be negative',
      );
      expectIssue(
        validateProductRow({ ...validRaw, minStock: 'x' }, 0, 2).errors,
        'minStock',
        'Min stock must be an integer',
      );
      expectIssue(
        validateProductRow({ ...validRaw, minStock: -2 }, 0, 2).errors,
        'minStock',
        'Min stock cannot be negative',
      );
    });

    it('minStock null o undefined se normaliza a 0', () => {
      expect(validateProductRow({ ...validRaw, minStock: undefined }, 0, 2).data?.minStock).toBe(0);
      expect(validateProductRow({ ...validRaw, minStock: null }, 0, 2).data?.minStock).toBe(0);
    });
  });

  describe('validateTable (flujo completo)', () => {
    const header = ['SKU', 'NAME', 'PRICE', 'STOCK'];

    it('valida filas válidas, calcula links y numeración de fila', () => {
      const result = validateTable({
        header,
        rows: [
          ['a-1', 'Uno', '10.00', '5'],
          ['b-2', 'Dos', '2,50', '0'],
        ],
      });

      expect(result.ok).toBeTrue();
      expect(result.totalRows).toBe(2);
      expect(result.validCount).toBe(2);
      expect(result.invalidCount).toBe(0);
      expect(result.duplicateCount).toBe(0);
      expect(result.missingColumns).toEqual([]);
      expect(result.rows[0].data).toEqual({
        sku: 'A-1',
        name: 'Uno',
        description: null,
        priceCents: 1000,
        stock: 5,
        minStock: 0,
      });
      expect(result.rows[0].rowNumber).toBe(2);
      expect(result.rows[1].rowNumber).toBe(3);
      // Columna SKU = índice 0 → letra A; hoja por defecto Products.
      expect(result.rows[0].link).toEqual({ sheet: 'Products', column: 'A', row: 2 });
    });

    it('respeta rowNumbers y sheetName explícitos y calcula letras de columna más allá de Z', () => {
      const wideHeader = [
        ...Array.from({ length: 26 }, (_, i) => `EXTRA_${i}`),
        'SKU',
        'NAME',
        'STOCK',
        'PRICE_CENTS',
      ];
      const wideRow = [...Array.from({ length: 26 }, () => 'x'), 'SKU-1', 'Uno', '1', '100'];

      const result = validateTable({
        header: wideHeader,
        rows: [wideRow],
        rowNumbers: [42],
        sheetName: 'Hoja1',
      });

      expect(result.ok).toBeTrue();
      expect(result.rows[0].rowNumber).toBe(42);
      // SKU queda en la columna índice 26 → AA
      expect(result.rows[0].link).toEqual({ sheet: 'Hoja1', column: 'AA', row: 42 });
    });

    it('marca duplicados de SKU dentro del archivo y mantiene válida la primera aparición', () => {
      const result = validateTable({
        header,
        rows: [
          ['dup-1', 'Primero', '10.00', '1'],
          ['OK-1', 'Otro', '10.00', '1'],
          ['DUP-1', 'Duplicado', '10.00', '1'],
        ],
      });

      expect(result.ok).toBeFalse();
      expect(result.totalRows).toBe(3);
      expect(result.validCount).toBe(2);
      expect(result.invalidCount).toBe(1);
      expect(result.duplicateCount).toBe(1);
      expect(result.rows[0].valid).toBeTrue();
      expect(result.rows[2].valid).toBeFalse();
      expect(result.rows[2].data).toBeUndefined();
      expectIssue(
        result.rows[2].errors,
        'sku',
        'Duplicate SKU in file (first at row 2)',
      );
    });

    it('con columnas obligatorias ausentes no valida filas y devuelve los errores de cabecera', () => {
      const result = validateTable({
        header: ['SKU', 'NAME'],
        rows: [['a-1', 'Uno']],
      });

      expect(result.ok).toBeFalse();
      expect(result.missingColumns).toEqual(['STOCK', 'PRICE_CENTS']);
      expect(result.rows).toEqual([]);
      expect(result.totalRows).toBe(0);
      expect(result.fileErrors.length).toBe(2);
    });

    it('un archivo vacío no es importable', () => {
      const result = validateTable({ header, rows: [] });
      expect(result.ok).toBeFalse();
      expect(result.totalRows).toBe(0);
    });

    it('sin cabecera usa el mapa vacío y reporta todas las columnas obligatorias', () => {
      const result = validateTable({ header: [], rows: [['x']] });
      expect(result.ok).toBeFalse();
      expect(result.missingColumns).toEqual(['SKU', 'NAME', 'STOCK', 'PRICE_CENTS']);
    });

    it('un archivo con filas inválidas no es importable y cuenta filas válidas e inválidas', () => {
      const result = validateTable({
        header,
        rows: [
          ['', 'Sin sku', '10.00', '1'],
          ['OK-1', 'Válido', '10.00', '1'],
        ],
      });

      expect(result.ok).toBeFalse();
      expect(result.validCount).toBe(1);
      expect(result.invalidCount).toBe(1);
      expect(result.rows[0].valid).toBeFalse();
      expect(result.rows[1].valid).toBeTrue();
    });
  });
});
