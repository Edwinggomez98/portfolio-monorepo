import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet, Router } from '@angular/router';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ThemeService } from '../../../../shared/services/theme.service';

@Component({
  selector: 'app-erp-layout',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="min-h-screen bg-gray-50 dark:bg-darkbg transition-colors duration-300">
      <header class="sticky top-0 z-40 bg-white/90 dark:bg-darkbg-card/90 backdrop-blur border-b border-gray-200 dark:border-gray-800">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div class="flex items-center gap-6 min-w-0">
            <a routerLink="/erp" class="text-lg font-black text-primary dark:text-accent shrink-0">
              ERP<span class="text-gray-900 dark:text-white">.Demo</span>
            </a>
            <nav class="hidden md:flex items-center gap-1 text-sm font-medium">
              <a
                routerLink="/erp"
                [routerLinkActiveOptions]="{ exact: true }"
                routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson"
                class="px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
              >Dashboard</a>
              <a
                routerLink="/erp/products"
                routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson"
                class="px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
              >Products</a>
              <a
                routerLink="/erp/orders"
                routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson"
                class="px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
              >Orders</a>
              @if (auth.isAdmin) {
                <a
                  routerLink="/erp/invoices"
                  routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson"
                  class="px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
                >Invoices</a>
                <a
                  routerLink="/erp/audit"
                  routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson"
                  class="px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
                >Audit</a>
              }
            </nav>
          </div>

          <div class="flex items-center gap-3 shrink-0">
            <span class="hidden sm:block text-xs text-gray-500 dark:text-gray-400">
              {{ auth.email() }}
              <span class="ml-1 px-2 py-0.5 rounded-full bg-gray-100 dark:bg-darkbg-surface text-gray-600 dark:text-gray-300">{{ auth.role() }}</span>
            </span>
            <button
              type="button"
              (click)="theme.toggle()"
              class="text-xs px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300"
            >{{ theme.isDark() ? 'Light' : 'Dark' }}</button>
            <button
              type="button"
              (click)="logout()"
              class="text-xs font-semibold px-3 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-dark dark:bg-crimson dark:hover:bg-crimson-dark transition-colors"
            >Sign out</button>
          </div>
        </div>

        <!-- Nav móvil -->
        <nav class="md:hidden flex gap-1 px-4 pb-2 text-xs font-medium overflow-x-auto">
          <a routerLink="/erp" [routerLinkActiveOptions]="{ exact: true }" routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson" class="px-2 py-1 rounded">Dashboard</a>
          <a routerLink="/erp/products" routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson" class="px-2 py-1 rounded">Products</a>
          <a routerLink="/erp/orders" routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson" class="px-2 py-1 rounded">Orders</a>
          @if (auth.isAdmin) {
            <a routerLink="/erp/invoices" routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson" class="px-2 py-1 rounded">Invoices</a>
            <a routerLink="/erp/audit" routerLinkActive="bg-primary/10 text-primary dark:bg-crimson/10 dark:text-crimson" class="px-2 py-1 rounded">Audit</a>
          }
        </nav>
      </header>

      <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <router-outlet />
      </main>
    </div>
  `,
})
export class ErpLayoutComponent {
  auth = inject(ErpAuthService);
  theme = inject(ThemeService);

  constructor() {
    this.theme.isDark(); // asegura que el tema se aplique
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/erp/login');
  }

  private router = inject(Router);
}
