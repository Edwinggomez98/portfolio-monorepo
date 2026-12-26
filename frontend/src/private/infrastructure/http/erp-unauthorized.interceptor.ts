import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { ErpAuthService } from '../services/erp-auth.service';

const EXCLUDED_PATHS = [
  '/erp/auth/login',
  '/erp/auth/demo-credentials',
  '/erp/auth/wake',
  '/erp/auth/me',
];

/**
 * Interceptor de 401 para el ERP (API /api/erp/*).
 *
 * Escenario típico: el backend se apaga y arranca de nuevo (redeploy, cold
 * start de Render, reset de demo con otra DB): el JWT guardado en localStorage
 * ya no es aceptado (401 Unauthorized). Sin esto, el frontend mantenía el
 * token "válido" en memoria y TODAS las peticiones siguientes fallaban con 401
 * hasta hacer logout manual.
 *
 * Comportamiento:
 * - 401 en una ruta autenticada del ERP → limpia la sesión (token, email, rol)
 *   y redirige a /erp/login con `reason=session_expired`.
 * - Excluye los endpoints públicos de auth (login, demo-credentials, wake):
 *   un 401 del login es credenciales incorrectas, no sesión expirada.
 * - Excluye `/erp/auth/me`: es la propia comprobación de sesión; la guard
 *   limpia la sesión cuando devuelve 401.
 * - Idempotente: si varias peticiones fallan a la vez con 401, `auth.logout()`
 *   deja `isAuthenticated=false`, así que las demás no vuelven a redirigir.
 * - En el login, `reason=session_expired` muestra el aviso de sesión expirada.
 */
export const erpUnauthorizedInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(`${environment.apiUrl}/erp/`)) {
    return next(req);
  }

  const auth = inject(ErpAuthService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !EXCLUDED_PATHS.some((path) => req.url.includes(path)) &&
        auth.isAuthenticated
      ) {
        auth.logout();
        if (!router.url.startsWith('/erp/login')) {
          void router.navigate(['/erp/login'], {
            queryParams: { reason: 'session_expired' },
            replaceUrl: true,
          });
        }
      }
      return throwError(() => error);
    }),
  );
};
