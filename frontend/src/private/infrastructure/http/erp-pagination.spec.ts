import { normalizePage, pageQueryParam, parsePageParam } from './erp-pagination';

describe('erp-pagination (F3-02)', () => {
  it('normaliza el contrato nuevo { items, total }', () => {
    expect(normalizePage({ items: [{ id: 1 }, { id: 2 }], total: 250 })).toEqual({
      items: [{ id: 1 }, { id: 2 }],
      total: 250,
    });
  });

  it('acepta el array antiguo sin romper la vista', () => {
    expect(normalizePage([{ id: 1 }, { id: 2 }])).toEqual({
      items: [{ id: 1 }, { id: 2 }],
      total: 2,
    });
  });

  it('devuelve una página vacía ante respuestas inválidas', () => {
    expect(normalizePage(null)).toEqual({ items: [], total: 0 });
    expect(normalizePage(undefined)).toEqual({ items: [], total: 0 });
    expect(normalizePage({ items: [], total: -1 } as never)).toEqual({ items: [], total: 0 });
  });

  it('convierte ?page= (1-based) a página interna 0-based', () => {
    expect(parsePageParam(null)).toBe(0);
    expect(parsePageParam('1')).toBe(0);
    expect(parsePageParam('3')).toBe(2);
    expect(parsePageParam('0')).toBe(0);
    expect(parsePageParam('-2')).toBe(0);
    expect(parsePageParam('abc')).toBe(0);
  });

  it('convierte la página 0-based al query param (null en la primera)', () => {
    expect(pageQueryParam(0)).toBeNull();
    expect(pageQueryParam(1)).toBe(2);
    expect(pageQueryParam(4)).toBe(5);
  });
});
