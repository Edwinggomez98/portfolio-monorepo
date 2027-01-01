import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import {
  ErpReportsService,
  reportRangeForDays,
  shiftIsoDate,
  todayInMadrid,
} from './erp-reports.service';

const URL = `${environment.erpApiUrl}/erp/reports/summary`;

describe('ErpReportsService (F4-04)', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('calcula hoy en Europe/Madrid', () => {
    expect(todayInMadrid(new Date('2026-12-30T23:30:00Z'))).toBe('2026-12-31');
    expect(todayInMadrid(new Date('2026-12-30T22:30:00Z'))).toBe('2026-12-30');
  });

  it('calcula rangos inclusivos de 7, 30 y 90 días', () => {
    const now = new Date('2026-12-30T10:00:00Z');
    expect(reportRangeForDays(7, now)).toEqual({ from: '2026-12-24', to: '2026-12-30' });
    expect(reportRangeForDays(30, now)).toEqual({ from: '2026-12-01', to: '2026-12-30' });
    expect(reportRangeForDays(90, now)).toEqual({ from: '2026-10-02', to: '2026-12-30' });
    expect(shiftIsoDate('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('hace una sola petición con from/to', () => {
    const svc = TestBed.inject(ErpReportsService);
    const now = new Date('2026-12-30T10:00:00Z');
    let result: unknown;
    svc.summary(30, now).subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${URL}?from=2026-12-01&to=2026-12-30`);
    expect(req.request.method).toBe('GET');
    const body = {
      orders: { total: 1, byStatus: { PAID: 1 } },
      lowStockCount: 0,
      topProducts: [],
      sales: { netCents: 1000, averageCents: 1000 },
      daily: [{ date: '2026-12-30', netCents: 1000 }],
    };
    req.flush(body);
    expect(result).toEqual(body);
  });
});
