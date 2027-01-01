import { resolveReportRange, todayInTimeZone } from './report-range';

describe('report-range (F3-03)', () => {
  const fixedNow = new Date('2026-12-30T10:00:00Z');

  it('calcula hoy en Europe/Madrid (cambio de día UTC)', () => {
    expect(todayInTimeZone(new Date('2026-12-30T23:30:00Z'))).toBe('2026-12-31');
    expect(todayInTimeZone(new Date('2026-12-30T22:30:00Z'))).toBe('2026-12-30');
  });

  it('por defecto usa los últimos 30 días terminando hoy', () => {
    const range = resolveReportRange({}, fixedNow);
    expect(range.to).toBe('2026-12-30');
    expect(range.from).toBe('2026-12-01');
    expect(range.days).toBe(30);
  });

  it('si solo llega to, calcula 30 días hacia atrás', () => {
    const range = resolveReportRange({ to: '2026-12-30' }, fixedNow);
    expect(range.from).toBe('2026-12-01');
  });

  it('si solo llega from, usa hoy como to', () => {
    const range = resolveReportRange({ from: '2026-12-25' }, fixedNow);
    expect(range.to).toBe('2026-12-30');
    expect(range.days).toBe(6);
  });

  it('convierte medianoche de Madrid a UTC (invierno UTC+1 y verano UTC+2)', () => {
    const winter = resolveReportRange({ from: '2026-12-01', to: '2026-12-01' });
    expect(winter.startUtc).toBe('2026-11-30 23:00:00');
    expect(winter.endUtc).toBe('2026-12-01 23:00:00');

    const summer = resolveReportRange({ from: '2026-07-01', to: '2026-07-01' });
    expect(summer.startUtc).toBe('2026-06-30 22:00:00');
    expect(summer.endUtc).toBe('2026-07-01 22:00:00');
  });

  it('acepta exactamente 90 días y rechaza más', () => {
    const range = resolveReportRange({ from: '2026-01-01', to: '2026-03-31' });
    expect(range.days).toBe(90);
    expect(() => resolveReportRange({ from: '2026-01-01', to: '2026-04-01' })).toThrow(
      /no puede superar 90 días/,
    );
  });

  it('rechaza fechas inválidas y rangos invertidos', () => {
    expect(() => resolveReportRange({ from: '2026-02-30', to: '2026-03-01' })).toThrow(
      /from debe ser una fecha válida/,
    );
    expect(() => resolveReportRange({ from: '2026-03-01', to: '2026-13-01' })).toThrow(
      /to debe ser una fecha válida/,
    );
    expect(() => resolveReportRange({ from: '2026-12-31', to: '2026-12-01' })).toThrow(
      /posterior/,
    );
  });
});
