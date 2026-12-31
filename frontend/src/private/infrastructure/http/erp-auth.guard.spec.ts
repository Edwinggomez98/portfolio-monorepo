import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable, firstValueFrom, isObservable, of, throwError } from 'rxjs';
import { erpAuthGuard } from './erp-auth.guard';
import { ErpAuthService } from '../services/erp-auth.service';

const loginTree = { kind: 'login' } as unknown as UrlTree;
const expiredTree = { kind: 'expired' } as unknown as UrlTree;

describe('erpAuthGuard', () => {
  let auth: { isAuthenticated: boolean; validateSession: jasmine.Spy };
  let router: { createUrlTree: jasmine.Spy };

  beforeEach(() => {
    auth = { isAuthenticated: false, validateSession: jasmine.createSpy('validateSession') };
    router = {
      createUrlTree: jasmine.createSpy('createUrlTree').and.callFake(
        (_commands: unknown[], extras?: { queryParams?: { reason?: string } }) =>
          extras?.queryParams?.reason === 'session_expired' ? expiredTree : loginTree,
      ),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: ErpAuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  const runGuard = (): boolean | UrlTree | Observable<boolean | UrlTree> =>
    TestBed.runInInjectionContext(
      () => erpAuthGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    ) as boolean | UrlTree | Observable<boolean | UrlTree>;

  const resolve = async (result: boolean | UrlTree | Observable<boolean | UrlTree>) =>
    isObservable(result) ? firstValueFrom(result) : result;

  it('sin sesión en memoria → redirige al login sin llamar a /me', async () => {
    const result = await resolve(runGuard());

    expect(result).toBe(loginTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/erp/login']);
    expect(auth.validateSession).not.toHaveBeenCalled();
  });

  it('con sesión y /me 200 → deja pasar', async () => {
    auth.isAuthenticated = true;
    auth.validateSession.and.returnValue(of(true));

    const result = await resolve(runGuard());

    expect(result).toBeTrue();
    expect(router.createUrlTree).not.toHaveBeenCalled();
  });

  it('con sesión y /me 401 (validateSession false) → redirige con reason=session_expired', async () => {
    auth.isAuthenticated = true;
    auth.validateSession.and.returnValue(of(false));

    const result = await resolve(runGuard());

    expect(result).toBe(expiredTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/erp/login'], {
      queryParams: { reason: 'session_expired' },
    });
  });

  it('error de red/timeout en /me → NO cierra sesión: deja pasar', async () => {
    auth.isAuthenticated = true;
    auth.validateSession.and.returnValue(throwError(() => new Error('network down')));

    const result = await resolve(runGuard());

    expect(result).toBeTrue();
    expect(router.createUrlTree).not.toHaveBeenCalled();
  });
});
