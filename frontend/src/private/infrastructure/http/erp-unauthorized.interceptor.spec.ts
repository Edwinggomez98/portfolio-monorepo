import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { Observable, Subject } from 'rxjs';
import { erpUnauthorizedInterceptor } from './erp-unauthorized.interceptor';
import { ErpAuthService } from '../services/erp-auth.service';
import { environment } from '../../../environments/environment';

const ERP = `${environment.erpApiUrl}/erp`;
const REFRESH_URL = `${ERP}/auth/refresh`;

function unauthorized() {
  return { status: 401, statusText: 'Unauthorized' };
}

describe('erpUnauthorizedInterceptor (refresh single-flight)', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let auth: {
    isAuthenticated: boolean;
    refresh: jasmine.Spy;
    clearSession: jasmine.Spy;
  };
  let router: { url: string; navigate: jasmine.Spy };

  beforeEach(() => {
    auth = {
      isAuthenticated: true,
      refresh: jasmine.createSpy('refresh'),
      clearSession: jasmine.createSpy('clearSession'),
    };
    router = {
      url: '/erp/products',
      navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)),
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([erpUnauthorizedInterceptor])),
        provideHttpClientTesting(),
        { provide: ErpAuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function refreshSubject() {
    const subject = new Subject<{ ok: boolean }>();
    auth.refresh.and.returnValue(subject.asObservable());
    return subject;
  }

  it('las URLs fuera del ERP no se tocan (p. ej. /api/devices)', () => {
    let data: unknown;
    http.get('/api/devices').subscribe((res) => (data = res));

    httpMock.expectOne('/api/devices').flush([{ id: 1 }]);

    expect(data).toEqual([{ id: 1 }]);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('una respuesta 200 del ERP pasa sin más', () => {
    let data: unknown;
    http.get(`${ERP}/products`).subscribe((res) => (data = res));

    httpMock.expectOne(`${ERP}/products`).flush([{ id: 1 }]);

    expect(data).toEqual([{ id: 1 }]);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('401 con sesión y refresh OK → repite la petición original una vez', () => {
    const refresh$ = refreshSubject();
    let data: unknown;
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({
      next: (res) => (data = res),
      error: (e) => (error = e),
    });

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(auth.clearSession).not.toHaveBeenCalled();

    refresh$.next({ ok: true });
    refresh$.complete();

    httpMock.expectOne(`${ERP}/products`).flush([{ id: 42 }]);

    expect(error).toBeUndefined();
    expect(data).toEqual([{ id: 42 }]);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('no reintenta más de una vez: si el reintento vuelve a dar 401, propaga el error', () => {
    auth.refresh.and.returnValue(new Observable<{ ok: boolean }>((sub) => {
      sub.next({ ok: true });
      sub.complete();
    }));
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());

    expect((error as { status: number }).status).toBe(401);
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    httpMock.expectNone(`${ERP}/products`);
  });

  it('si el refresh falla (ok:false) → limpia la sesión, navega al login y propaga el 401', () => {
    const refresh$ = refreshSubject();
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    refresh$.next({ ok: false });
    refresh$.complete();

    expect(auth.clearSession).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(['/erp/login'], {
      queryParams: { reason: 'session_expired' },
      replaceUrl: true,
    });
    expect((error as { status: number }).status).toBe(401);
  });

  it('si ya estamos en /erp/login no vuelve a navegar (pero limpia la sesión)', () => {
    const refresh$ = refreshSubject();
    router.url = '/erp/login?reason=session_expired';
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    refresh$.next({ ok: false });
    refresh$.complete();

    expect(auth.clearSession).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(error).toBeTruthy();
  });

  it('sin sesión activa: 401 se propaga sin intentar refresh', () => {
    auth.isAuthenticated = false;
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());

    expect((error as { status: number }).status).toBe(401);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.clearSession).not.toHaveBeenCalled();
  });

  it('los endpoints públicos de auth están excluidos (/me, /refresh, /login…)', () => {
    for (const path of ['/auth/me', '/auth/refresh', '/auth/login', '/auth/logout', '/auth/wake', '/auth/demo-credentials']) {
      let error: unknown;
      http.get(`${ERP}${path}`).subscribe({ error: (e) => (error = e) });
      httpMock.expectOne(`${ERP}${path}`).flush(null, unauthorized());
      expect(error).toBeTruthy();
    }
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.clearSession).not.toHaveBeenCalled();
  });

  it('error de red (status 0) → NO intenta refresh ni cierra sesión', () => {
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock.expectOne(`${ERP}/products`).error(new ProgressEvent('error'));

    expect(error).toBeTruthy();
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.clearSession).not.toHaveBeenCalled();
  });

  it('un 500 del ERP no dispara refresh', () => {
    let error: unknown;
    http.get(`${ERP}/products`).subscribe({ error: (e) => (error = e) });

    httpMock
      .expectOne(`${ERP}/products`)
      .flush(null, { status: 500, statusText: 'Internal Server Error' });

    expect((error as { status: number }).status).toBe(500);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('single-flight: dos 401 concurrentes generan UN solo refresh y ambos reintentan', () => {
    const refresh$ = refreshSubject();
    let products: unknown;
    let orders: unknown;
    http.get(`${ERP}/products`).subscribe((res) => (products = res));
    http.get(`${ERP}/orders`).subscribe((res) => (orders = res));

    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    httpMock.expectOne(`${ERP}/orders`).flush(null, unauthorized());

    expect(auth.refresh).toHaveBeenCalledTimes(1);

    refresh$.next({ ok: true });
    refresh$.complete();

    httpMock.expectOne(`${ERP}/products`).flush(['productos']);
    httpMock.expectOne(`${ERP}/orders`).flush(['pedidos']);

    expect(products).toEqual(['productos']);
    expect(orders).toEqual(['pedidos']);
    expect(auth.refresh).toHaveBeenCalledTimes(1);
  });

  it('tras completar un refresh, un nuevo 401 vuelve a iniciar otro refresh', () => {
    const first$ = refreshSubject();
    http.get(`${ERP}/products`).subscribe();
    httpMock.expectOne(`${ERP}/products`).flush(null, unauthorized());
    first$.next({ ok: true });
    first$.complete();
    httpMock.expectOne(`${ERP}/products`).flush([]);

    const second$ = refreshSubject();
    http.get(`${ERP}/orders`).subscribe();
    httpMock.expectOne(`${ERP}/orders`).flush(null, unauthorized());

    expect(auth.refresh).toHaveBeenCalledTimes(2);
    second$.next({ ok: true });
    second$.complete();
    httpMock.expectOne(`${ERP}/orders`).flush([]);
  });
});
