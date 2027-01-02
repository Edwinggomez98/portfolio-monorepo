import { Routes } from '@angular/router';
import { erpAuthGuard } from '../infrastructure/http/erp-auth.guard';

/**
 * Rutas privadas del ERP.
 * Se montan en /dashboard (compat) y en /erp (ruta principal del módulo).
 * - login: pública.
 * - resto: protegidas por erpAuthGuard y cargadas dentro del layout.
 *
 * La autorización real (roles) se aplica SIEMPRE en el backend (ERP.md §6).
 */
const ERP_CHILDREN: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./erp/login/erp-login.component').then((m) => m.ErpLoginComponent),
  },
  {
    path: 'invoices/:id/print',
    canActivate: [erpAuthGuard],
    loadComponent: () =>
      import('./erp/invoices/erp-invoice-print.component').then((m) => m.ErpInvoicePrintComponent),
  },
  {
    path: '',
    canActivate: [erpAuthGuard],
    loadComponent: () =>
      import('./erp/layout/erp-layout.component').then((m) => m.ErpLayoutComponent),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./erp/dashboard/erp-dashboard.component').then((m) => m.ErpDashboardComponent),
      },
      {
        path: 'products/import',
        loadComponent: () =>
          import('./erp/products/erp-products-bulk-import.component').then(
            (m) => m.ErpProductsBulkImportComponent,
          ),
      },
      {
        path: 'products',
        loadComponent: () =>
          import('./erp/products/erp-products.component').then((m) => m.ErpProductsComponent),
      },
      {
        path: 'orders',
        loadComponent: () =>
          import('./erp/orders/erp-orders.component').then((m) => m.ErpOrdersComponent),
      },
      {
        path: 'invoices',
        loadComponent: () =>
          import('./erp/invoices/erp-invoices.component').then((m) => m.ErpInvoicesComponent),
      },
      {
        path: 'audit',
        loadComponent: () =>
          import('./erp/audit/erp-audit.component').then((m) => m.ErpAuditComponent),
      },
      {
        path: 'assistant',
        loadComponent: () =>
          import('./erp/assistant/erp-assistant.component').then((m) => m.ErpAssistantComponent),
      },
    ],
  },
];

export const PRIVATE_ROUTES: Routes = ERP_CHILDREN;
