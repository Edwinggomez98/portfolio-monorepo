/**
 * Utilidades de fecha pura (sin dependencias de NestJS/TypeORM).
 */

/** Añade `days` días a una fecha y devuelve una nueva Date. */
export function addDays(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + days);
  return result;
}
