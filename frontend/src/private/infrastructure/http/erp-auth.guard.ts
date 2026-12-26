import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import { ErpAuthService } from '../services/erp-auth.service';

/**
 * Protege las rutas privadas del ERP en el frontend (UX).
 * La autorización REAL la hace siempre el backend (ERP.md §6).
 *
 * Comportamiento en cada navegación protegida:
 * 1. Sin token → login inmediato.
 * 2. Con token → **auth check real contra `/erp/auth/me`** antes de activar
 *    la ruta. Si el backend reinició o el token ya no es válido (401), se
 *    limpia el token y se redirige a `/erp/login?reason=session_expired`.
 * 3. Si `/me` no responde por red (status 0 / timeout, p. ej. cold start de
 *    Render), NO se cierra la sesión: la guarda deja pasar y cada vista
 *    muestra su skeleton/error con reintento (comportamiento previo). El
 *    interceptor de 401 cerrará la sesión si más adelante el backend
 *    responde 401.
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
      // Error de red/timeout: no es 401. El backend puede estar despertando;
      // dejamos pasar y que la vista muestre su estado de error/reintento.
      return of(true);
    }),
  );
};
