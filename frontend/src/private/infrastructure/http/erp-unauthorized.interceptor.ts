import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, throwError } from 'rxjs';
import { catchError, finalize, shareReplay, switchMap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { ErpAuthService } from '../services/erp-auth.service';

const EXCLUDED_PATHS = [
  '/erp/auth/login',
  '/erp/auth/demo-credentials',
  '/erp/auth/wake',
  '/erp/auth/me',
  '/erp/auth/logout',
  '/erp/auth/refresh',
];

// Single-flight del refresh: a nivel de módulo para compartirlo entre todas
// las peticiones concurrentes (varios 401 a la vez → 1 solo POST /refresh).
let refreshInFlight: Observable<{ ok: boolean }> | null = null;

/**
 * Interceptor de respuestas del ERP (/api/erp/*).
 *
 * F1-04/F1-05: distingue 401 de error de red y hace refresh rotativo con
 * single-flight (una sola petición de refresh aunque lleguen varios 401 a la
 * vez) y un máximo de un reintento de la petición original.
 *
 * - 401 en ruta autenticada → intenta refresh (cookie httpOnly).
 *   - Refresh OK → repite la petición original una vez.
 *   - Refresh falla (401/409/red) → cierra sesión y redirige a login.
 * - Error de red (0, timeout, 503…) → NO cierra sesión; propaga el error.
 * - Excluye endpoints públicos de auth, /me y /refresh.
 */
export const erpUnauthorizedInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(`${environment.erpApiUrl}/erp/`)) {
    return next(req);
  }

  const auth = inject(ErpAuthService);
  const router = inject(Router);

  const isExcluded = EXCLUDED_PATHS.some((path) => req.url.includes(path));

  return next(req).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401 || isExcluded) {
        return throwError(() => error);
      }

      // Solo actuar si hay sesión activa.
      if (!auth.isAuthenticated) {
        return throwError(() => error);
      }

      // Iniciar (o reusar) el refresh en vuelo.
      if (!refreshInFlight) {
        refreshInFlight = auth.refresh().pipe(
          finalize(() => { refreshInFlight = null; }),
          shareReplay(1),
        );
      }

      return refreshInFlight.pipe(
        switchMap((result) => {
          if (result.ok) {
            // Éxito: reintentar la petición original una sola vez.
            return next(req);
          }
          // Refresh fallido (401/409/red): cerrar sesión y redirigir.
          auth.clearSession();
          if (!router.url.startsWith('/erp/login')) {
            void router.navigate(['/erp/login'], {
              queryParams: { reason: 'session_expired' },
              replaceUrl: true,
            });
          }
          return throwError(() => error);
        }),
      );
    }),
  );
};
