import { ReportsUseCase } from './reports.use-case';
import { ReportSummary } from '../../../domain/models/report.model';

const summary: ReportSummary = {
  orders: { total: 2, byStatus: { PAID: 2 } },
  lowStockCount: 1,
  topProducts: [{ productId: 1, name: 'A', qty: 3 }],
  sales: { netCents: 12500, averageCents: 6250 },
  daily: [{ date: '2026-12-10', netCents: 12500 }],
};

describe('ReportsUseCase (F3-03)', () => {
  it('admin recibe el resumen con finanzas y rango validado', async () => {
    const reports = { findSummary: jest.fn().mockResolvedValue(summary) };
    const useCase = new ReportsUseCase(reports as never);

    const result = await useCase.getSummary({
      from: '2026-12-01',
      to: '2026-12-30',
      role: 'admin',
    });

    expect(result).toEqual(summary);
    expect(reports.findSummary).toHaveBeenCalledWith({
      from: '2026-12-01',
      to: '2026-12-30',
      startUtc: '2026-11-30 23:00:00',
      endUtc: '2026-12-30 23:00:00',
      includeFinancials: true,
    });
  });

  it('seller no solicita campos financieros al repositorio', async () => {
    const reports = {
      findSummary: jest.fn().mockResolvedValue({
        orders: summary.orders,
        lowStockCount: summary.lowStockCount,
        topProducts: summary.topProducts,
      }),
    };
    const useCase = new ReportsUseCase(reports as never);

    const result = await useCase.getSummary({ role: 'seller' });

    expect(reports.findSummary).toHaveBeenCalledWith(
      expect.objectContaining({ includeFinancials: false }),
    );
    expect('sales' in result).toBe(false);
    expect('daily' in result).toBe(false);
  });

  it('propaga el error de validación de rango', async () => {
    const reports = { findSummary: jest.fn() };
    const useCase = new ReportsUseCase(reports as never);

    await expect(
      useCase.getSummary({ from: '2026-01-01', to: '2026-12-31', role: 'admin' }),
    ).rejects.toThrow(/90 días/);
    expect(reports.findSummary).not.toHaveBeenCalled();
  });
});
