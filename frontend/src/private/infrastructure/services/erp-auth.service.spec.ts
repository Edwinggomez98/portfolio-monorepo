import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ErpAuthService, ErpMeResponse, LoginResponse } from './erp-auth.service';
import { environment } from '../../../environments/environment';

const AUTH_URL = `${environment.erpApiUrl}/erp/auth`;

const adminMe: ErpMeResponse = { id: 1, email: 'admin@erp.demo', role: 'admin' };
const sellerMe: ErpMeResponse = { id: 2, email: 'seller@erp.demo', role: 'seller' };

describe('ErpAuthService (sesión con cookies httpOnly)', () => {
  let service: ErpAuthService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ErpAuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('empieza sin usuario y no autenticado', () => {
    expect(service.user()).toBeNull();
    expect(service.isAuthenticated).toBeFalse();
    expect(service.isAdmin).toBeFalse();
  });

  describe('login', () => {
    it('hace POST con credenciales same-origin y guarda el usuario del cuerpo', () => {
      const body: LoginResponse = {
        sid: 'sid-1',
        role: 'admin',
        email: 'admin@erp.demo',
        user: adminMe,
        demoMode: true,
      };
      let received: LoginResponse | undefined;

      service.login('admin', 'secreta').subscribe((res) => (received = res));

      const req = httpMock.expectOne(`${AUTH_URL}/login`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ email: 'admin', password: 'secreta' });
      // Las cookies viajan solas en peticiones same-origin; no hay tokens en JS.
      expect(req.request.withCredentials).toBeFalse();
      req.flush(body);

      expect(received).toEqual(body);
      expect(service.user()).toEqual(adminMe);
      expect(service.isAuthenticated).toBeTrue();
      expect(service.isAdmin).toBeTrue();
    });

    it('seller autenticado no es admin', () => {
      service.login('seller', 'x').subscribe();
      const req = httpMock.expectOne(`${AUTH_URL}/login`);
      req.flush({
        sid: 'sid-2',
        role: 'seller',
        email: 'seller@erp.demo',
        user: sellerMe,
        demoMode: false,
      } as LoginResponse);

      expect(service.isAuthenticated).toBeTrue();
      expect(service.isAdmin).toBeFalse();
    });

    it('si el cuerpo no trae user no autentica', () => {
      service.login('x', 'y').subscribe();
      httpMock.expectOne(`${AUTH_URL}/login`).flush({
        sid: 'sid-1',
        role: 'admin',
        email: 'admin@erp.demo',
        demoMode: false,
      } as LoginResponse);

      expect(service.user()).toBeNull();
      expect(service.isAuthenticated).toBeFalse();
    });
  });

  describe('validateSession (/me como única fuente de identidad)', () => {
    it('200 → actualiza el signal desde /me y emite true', () => {
      let result: boolean | undefined;
      service.validateSession().subscribe((v) => (result = v));

      const req = httpMock.expectOne(`${AUTH_URL}/me`);
      expect(req.request.method).toBe('GET');
      req.flush(adminMe);

      expect(result).toBeTrue();
      expect(service.user()).toEqual(adminMe);
    });

    it('401 → limpia la sesión, llama a /logout y emite false (sesión expirada)', () => {
      service.user.set(adminMe);
      let result: boolean | undefined;
      service.validateSession().subscribe((v) => (result = v));

      httpMock.expectOne(`${AUTH_URL}/me`).flush(null, { status: 401, statusText: 'Unauthorized' });

      expect(result).toBeFalse();
      const logoutReq = httpMock.expectOne(`${AUTH_URL}/logout`);
      expect(logoutReq.request.method).toBe('POST');
      logoutReq.flush(null, { status: 204, statusText: 'No Content' });
      expect(service.user()).toBeNull();
      expect(service.isAuthenticated).toBeFalse();
    });

    it('error de red (status 0) → NO cierra la sesión y propaga el error al guard', () => {
      service.user.set(adminMe);
      let result: boolean | undefined;
      let error: unknown;
      service.validateSession().subscribe({
        next: (v) => (result = v),
        error: (e) => (error = e),
      });

      httpMock.expectOne(`${AUTH_URL}/me`).error(new ProgressEvent('error'));

      expect(result).toBeUndefined();
      expect(error).toBeTruthy();
      // No hay petición de logout y el usuario sigue en memoria.
      httpMock.expectNone(`${AUTH_URL}/logout`);
      expect(service.user()).toEqual(adminMe);
    });

    it('503 → tampoco cierra la sesión', () => {
      service.user.set(adminMe);
      let error: unknown;
      service.validateSession().subscribe({ error: (e) => (error = e) });

      httpMock
        .expectOne(`${AUTH_URL}/me`)
        .flush({ statusCode: 503 }, { status: 503, statusText: 'Service Unavailable' });

      expect(error).toBeTruthy();
      httpMock.expectNone(`${AUTH_URL}/logout`);
      expect(service.user()).toEqual(adminMe);
    });
  });

  describe('refresh (rotación con una ventana de gracia)', () => {
    it('200 → { ok: true }', () => {
      let result: { ok: boolean } | undefined;
      service.refresh().subscribe((r) => (result = r));

      const req = httpMock.expectOne(`${AUTH_URL}/refresh`);
      expect(req.request.method).toBe('POST');
      req.flush({ sid: 'sid-1' });

      expect(result).toEqual({ ok: true });
    });

    it('409 RACE → reintenta una vez y devuelve ok si el reintento funciona', () => {
      let result: { ok: boolean } | undefined;
      service.refresh().subscribe((r) => (result = r));

      httpMock
        .expectOne(`${AUTH_URL}/refresh`)
        .flush({ error: 'RACE' }, { status: 409, statusText: 'Conflict' });
      httpMock.expectOne(`${AUTH_URL}/refresh`).flush({ sid: 'sid-1' });

      expect(result).toEqual({ ok: true });
    });

    it('409 RACE dos veces → no reintenta más de una vez y devuelve { ok: false }', () => {
      let result: { ok: boolean } | undefined;
      service.refresh().subscribe((r) => (result = r));

      httpMock
        .expectOne(`${AUTH_URL}/refresh`)
        .flush({ error: 'RACE' }, { status: 409, statusText: 'Conflict' });
      httpMock
        .expectOne(`${AUTH_URL}/refresh`)
        .flush({ error: 'RACE' }, { status: 409, statusText: 'Conflict' });

      expect(result).toEqual({ ok: false });
      httpMock.expectNone(`${AUTH_URL}/refresh`);
    });

    it('401 → no reintenta y devuelve { ok: false }', () => {
      let result: { ok: boolean } | undefined;
      service.refresh().subscribe((r) => (result = r));

      httpMock
        .expectOne(`${AUTH_URL}/refresh`)
        .flush({ error: 'INVALID' }, { status: 401, statusText: 'Unauthorized' });

      expect(result).toEqual({ ok: false });
      httpMock.expectNone(`${AUTH_URL}/refresh`);
    });

    it('error de red → { ok: false }', () => {
      let result: { ok: boolean } | undefined;
      service.refresh().subscribe((r) => (result = r));

      httpMock.expectOne(`${AUTH_URL}/refresh`).error(new ProgressEvent('error'));

      expect(result).toEqual({ ok: false });
    });

  describe('logout y clearSession', () => {
      it('logout llama a /auth/logout y limpia el usuario', () => {
        service.user.set(adminMe);
        let done = false;

        service.logout().subscribe(() => (done = true));

        const req = httpMock.expectOne(`${AUTH_URL}/logout`);
        expect(req.request.method).toBe('POST');
        req.flush(null, { status: 204, statusText: 'No Content' });

        expect(done).toBeTrue();
        expect(service.user()).toBeNull();
      });

      it('logout limpia el usuario aunque el servidor falle', () => {
        service.user.set(adminMe);
        let done = false;

        service.logout().subscribe(() => (done = true));

        httpMock
          .expectOne(`${AUTH_URL}/logout`)
          .flush(null, { status: 500, statusText: 'Internal Server Error' });

        expect(done).toBeTrue();
        expect(service.user()).toBeNull();
      });

      it('clearSession limpia el signal sin peticiones', () => {
        service.user.set(adminMe);
        service.clearSession();
        expect(service.user()).toBeNull();
      });
    });

    describe('endpoints públicos de auth', () => {
      it('demoCredentials hace GET a /demo-credentials', () => {
        let demoMode: boolean | undefined;
        service.demoCredentials().subscribe((res) => (demoMode = res.demoMode));

        const req = httpMock.expectOne(`${AUTH_URL}/demo-credentials`);
        expect(req.request.method).toBe('GET');
        req.flush({ demoMode: false });

        expect(demoMode).toBeFalse();
      });

      it('wake hace GET a /wake', () => {
        let ok: boolean | undefined;
        service.wake().subscribe((res) => (ok = res.ok));

        const req = httpMock.expectOne(`${AUTH_URL}/wake`);
        expect(req.request.method).toBe('GET');
        req.flush({ ok: true, instanceId: 'abc' });

        expect(ok).toBeTrue();
      });
    });
  });
});
