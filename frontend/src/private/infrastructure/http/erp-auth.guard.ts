import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import { ErpAuthService } from '../services/erp-auth.service';

/**
 * Protege las rutas privadas del ERP en el frontend (UX).
 * La autorización REAL la hace siempre el backend (ERP.md §6).
 *
 * Comportamiento en cada navegación protegida:
 * 1. Sin sesión (user signal null) → login inmediato.
 * 2. Con sesión → auth check real contra `/erp/auth/me`.
 *    - 200 → deja pasar.
 *    - 401 → limpia sesión y redirige a `/erp/login?reason=session_expired`.
 * 3. Si `/me` no responde por red (0 / timeout / 503) → NO cierra sesión;
 *   deja pasar y la vista muestra su skeleton/error con reintento.
 */
export const erpAuthGuard: CanActivateFn = (): boolean | UrlTree | Observable<boolean | UrlTree> => {
  const auth = inject(ErpAuthService);
  const router = inject(Router);

  if (!auth.isAuthenticated) {
    return router.createUrlTree(['/erp/login']);
  }

  return auth.validateSession().pipe(
    map((valid) => {
      if (valid) return true;
      return router.createUrlTree(['/erp/login'], { queryParams: { reason: 'session_expired' } });
    }),
    catchError(() => {
      // Error de red/timeout: no es 401. Dejamos pasar; la vista gestiona su estado.
      return of(true);
    }),
  );
};
