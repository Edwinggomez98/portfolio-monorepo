import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { ErpAuthService } from '../services/erp-auth.service';

/**
 * Protege las rutas privadas del ERP en el frontend (UX).
 * La autorización REAL la hace siempre el backend (ERP.md §6).
 */
export const erpAuthGuard: CanActivateFn = () => {
  const auth = inject(ErpAuthService);
  const router = inject(Router);

  if (auth.isAuthenticated) return true;
  return router.createUrlTree(['/erp/login']);
};
