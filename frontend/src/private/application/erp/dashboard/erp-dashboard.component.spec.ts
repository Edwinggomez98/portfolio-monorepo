import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ErpDashboardComponent } from './erp-dashboard.component';
import { ErpDailySalesChartComponent } from './erp-daily-sales-chart.component';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ErpReportsService } from '../../../infrastructure/services/erp-reports.service';
import { ErpReportSummary } from '../../../domain/models/erp.model';

const adminSummary: ErpReportSummary = {
  orders: { total: 5, byStatus: { PENDING: 2, PAID: 3 } },
  lowStockCount: 1,
  topProducts: [
    { productId: 1, name: 'Laptop', qty: 4 },
    { productId: 2, name: 'Mouse', qty: 2 },
  ],
  sales: { netCents: 123400, averageCents: 41133 },
  daily: [
    { date: '2026-12-29', netCents: 50000 },
    { date: '2026-12-30', netCents: 73400 },
  ],
};

const sellerSummary: ErpReportSummary = {
  orders: { total: 5, byStatus: { PENDING: 2, PAID: 3 } },
  lowStockCount: 1,
  topProducts: [{ productId: 1, name: 'Laptop', qty: 4 }],
};

function setup(role: 'admin' | 'seller', reports: Partial<ErpReportsService>) {
  const user = signal({ id: 1, email: `${role}@demo.test`, role });
  TestBed.configureTestingModule({
    imports: [ErpDashboardComponent],
    providers: [
      provideRouter([]),
      { provide: ErpAuthService, useValue: { user } },
      { provide: ErpReportsService, useValue: reports },
    ],
  });
  return TestBed.compileComponents().then(() => TestBed.createComponent(ErpDashboardComponent));
}

function retryButton(fixture: ComponentFixture<ErpDashboardComponent>): HTMLButtonElement {
  const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
  return buttons.find((b) => b.textContent?.trim() === 'Retry') as HTMLButtonElement;
}

describe('ErpDashboardComponent (F4-04)', () => {
  it('admin: una sola petición, KPIs, gráfico con tabla alternativa y enlaces', async () => {
    const reports = {
      summary: jasmine.createSpy('summary').and.returnValue(of(adminSummary)),
    };
    const fixture = await setup('admin', reports);
    fixture.detectChanges();

    expect(reports.summary).toHaveBeenCalledTimes(1);
    expect(reports.summary).toHaveBeenCalledWith(30);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Net sales');
    expect(text).toContain('$1,234.00');
    expect(text).toContain('$411.33');
    expect(text).toContain('Average ticket');
    expect(text).toContain('Pending orders');
    expect(text).toContain('Laptop');
    expect(text).toContain('4 units');
    expect(fixture.nativeElement.querySelector('erp-daily-sales-chart svg')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('erp-daily-sales-chart table caption')).toBeTruthy();
    const tableRows = fixture.nativeElement.querySelectorAll('erp-daily-sales-chart tbody tr');
    expect(tableRows.length).toBe(2);
    expect(fixture.nativeElement.querySelector('a[href="/erp/products"]')).toBeTruthy();
  });

  it('cambiar el periodo hace una nueva petición y actualiza aria-pressed', async () => {
    const reports = {
      summary: jasmine.createSpy('summary').and.returnValue(of(adminSummary)),
    };
    const fixture = await setup('admin', reports);
    fixture.detectChanges();

    const buttons = Array.from(fixture.nativeElement.querySelectorAll('[role="group"] button')) as HTMLButtonElement[];
    const seven = buttons.find((b) => b.textContent?.includes('7 days')) as HTMLButtonElement;
    const thirty = buttons.find((b) => b.textContent?.includes('30 days')) as HTMLButtonElement;
    expect(thirty.getAttribute('aria-pressed')).toBe('true');

    seven.click();
    fixture.detectChanges();
    expect(reports.summary).toHaveBeenCalledTimes(2);
    expect(reports.summary.calls.mostRecent().args).toEqual([7]);
    expect(seven.getAttribute('aria-pressed')).toBe('true');
    expect(thirty.getAttribute('aria-pressed')).toBe('false');
  });

  it('seller: sin importes ni gráfico de ventas, con pedidos/pendientes/stock', async () => {
    const reports = {
      summary: jasmine.createSpy('summary').and.returnValue(of(sellerSummary)),
    };
    const fixture = await setup('seller', reports);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Orders');
    expect(text).toContain('Pending orders');
    expect(text).toContain('Low stock');
    expect(text).toContain('Laptop');
    expect(text).not.toContain('Net sales');
    expect(text).not.toContain('Average ticket');
    expect(text).not.toContain('Daily net sales');
    expect(text).not.toContain('$');
    expect(fixture.nativeElement.querySelector('erp-daily-sales-chart')).toBeNull();
  });

  it('muestra estado vacío cuando no hay actividad', async () => {
    const empty: ErpReportSummary = {
      orders: { total: 0, byStatus: {} },
      lowStockCount: 0,
      topProducts: [],
      sales: { netCents: 0, averageCents: 0 },
      daily: [],
    };
    const fixture = await setup('admin', {
      summary: jasmine.createSpy().and.returnValue(of(empty)),
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No activity in this period');
    expect(fixture.nativeElement.querySelector('erp-empty')).toBeTruthy();
  });

  it('muestra error con reintento', async () => {
    let calls = 0;
    const reports = {
      summary: jasmine.createSpy('summary').and.callFake(() => {
        calls++;
        return calls === 1 ? throwError(() => new Error('boom')) : of(adminSummary);
      }),
    };
    const fixture = await setup('admin', reports);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Unable to load dashboard data.');
    const retry = retryButton(fixture);
    expect(retry).toBeTruthy();

    retry.click();
    fixture.detectChanges();
    expect(reports.summary).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain('Net sales');
  });
});

describe('ErpDailySalesChartComponent (F4-04)', () => {
  it('dibuja barras y tabla alternativa accesible', async () => {
    await TestBed.configureTestingModule({
      imports: [ErpDailySalesChartComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpDailySalesChartComponent);
    fixture.componentRef.setInput('data', adminSummary.daily);
    fixture.detectChanges();

    const svg = fixture.nativeElement.querySelector('svg') as SVGElement;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toContain('2026-12-29');
    expect(fixture.nativeElement.querySelectorAll('rect').length).toBe(2);
    const ths = Array.from(fixture.nativeElement.querySelectorAll('th')) as Element[];
    expect(ths.every((th) => th.getAttribute('scope') === 'col')).toBeTrue();
    expect(fixture.nativeElement.querySelector('details summary').textContent).toContain('View as table');
  });

  it('estado vacío sin SVG', async () => {
    await TestBed.configureTestingModule({
      imports: [ErpDailySalesChartComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpDailySalesChartComponent);
    fixture.componentRef.setInput('data', []);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('svg')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('No sales in this period.');
  });
});
