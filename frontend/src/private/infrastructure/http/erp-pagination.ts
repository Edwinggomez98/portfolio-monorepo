import { ErpPage } from '../../domain/models/erp.model';

/**
 * Normaliza la respuesta de un listado paginado.
 *
 * TEMPORAL (F3-02): acepta tanto el contrato nuevo `{ items, total }` como el
 * array antiguo, porque Vercel (frontend) y Render (backend) no despliegan a
 * la vez. Retirar cuando ambos entornos lleven la versión nueva (F3-02/§5.4).
 */
export function normalizePage<T>(response: T[] | ErpPage<T> | null | undefined): ErpPage<T> {
  if (Array.isArray(response)) {
    return { items: response, total: response.length };
  }
  if (response && Array.isArray(response.items)) {
    const total = Number(response.total);
    return {
      items: response.items,
      total: Number.isFinite(total) && total >= 0 ? total : response.items.length,
    };
  }
  return { items: [], total: 0 };
}

/** Convierte `?page=` (1-based en la URL) a página interna 0-based. */
export function parsePageParam(value: string | null): number {
  const parsed = Number(value);
  if (!value || !Number.isInteger(parsed) || parsed < 1) return 0;
  return parsed - 1;
}

/** Convierte la página interna 0-based al valor de `?page=` (null = sin parámetro). */
export function pageQueryParam(page: number): number | null {
  return page > 0 ? page + 1 : null;
}
