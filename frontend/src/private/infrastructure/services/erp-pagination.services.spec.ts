import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { ErpOrdersService } from './erp-orders.service';
import { ErpInvoicesService } from './erp-invoices.service';
import { ErpAdminService } from './erp-admin.service';

const BASE = `${environment.erpApiUrl}/erp`;

describe('Servicios paginados del ERP (F3-02)', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('orders envía limit/offset y normaliza { items, total }', () => {
    const svc = TestBed.inject(ErpOrdersService);
    let result: unknown;
    svc.list({ limit: 50, offset: 100 }).subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${BASE}/orders?limit=50&offset=100`);
    expect(req.request.method).toBe('GET');
    req.flush({ items: [{ id: 1 }], total: 250 });

    expect(result).toEqual({ items: [{ id: 1 }], total: 250 });
  });

  it('orders acepta el array antiguo si el backend aún no se ha desplegado', () => {
    const svc = TestBed.inject(ErpOrdersService);
    let result: unknown;
    svc.list().subscribe((r) => (result = r));

    httpMock.expectOne(`${BASE}/orders`).flush([{ id: 1 }, { id: 2 }]);

    expect(result).toEqual({ items: [{ id: 1 }, { id: 2 }], total: 2 });
  });

  it('invoices envía paginación y normaliza', () => {
    const svc = TestBed.inject(ErpInvoicesService);
    let result: unknown;
    svc.list({ limit: 50, offset: 0 }).subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${BASE}/invoices?limit=50&offset=0`);
    req.flush({ items: [{ id: 9 }], total: 1 });

    expect(result).toEqual({ items: [{ id: 9 }], total: 1 });
  });

  it('audit envía paginación y normaliza', () => {
    const svc = TestBed.inject(ErpAdminService);
    let result: unknown;
    svc.audit({ limit: 50, offset: 50 }).subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${BASE}/audit?limit=50&offset=50`);
    req.flush({ items: [{ id: 7 }], total: 51 });

    expect(result).toEqual({ items: [{ id: 7 }], total: 51 });
  });
});
