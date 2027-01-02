import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet, Router } from '@angular/router';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { IconComponent } from '../../../../shared/components/icon/icon.component';

interface NavItem {
  label: string;
  link: string;
  icon: 'home' | 'box' | 'shopping-cart' | 'receipt' | 'shield' | 'upload' | 'message';
  exact?: boolean;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', link: '/erp', icon: 'home', exact: true },
  { label: 'Products', link: '/erp/products', icon: 'box' },
  { label: 'Import', link: '/erp/products/import', icon: 'upload', adminOnly: true },
  { label: 'Orders', link: '/erp/orders', icon: 'shopping-cart' },
  { label: 'Invoices', link: '/erp/invoices', icon: 'receipt', adminOnly: true },
  { label: 'Audit', link: '/erp/audit', icon: 'shield', adminOnly: true },
  { label: 'Assistant', link: '/erp/assistant', icon: 'message' },
];

@Component({
  selector: 'app-erp-layout',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet, IconComponent],
  template: `
    <div class="erp-theme min-h-screen bg-erp-bg text-erp-text transition-colors duration-300">
      <header class="sticky top-0 z-40 bg-white/90 dark:bg-darkbg-card/90 backdrop-blur border-b border-gray-200 dark:border-gray-800">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div class="flex items-center gap-6 min-w-0">
            <a routerLink="/erp" class="text-lg font-semibold tracking-tight text-gray-900 dark:text-white shrink-0">
              ERP<span class="text-gray-400 dark:text-gray-500">.Demo</span>
            </a>
            <nav class="hidden md:flex items-center gap-1 text-sm" aria-label="Main">
              @for (item of visibleItems(); track item.link) {
                <a
                  [routerLink]="item.link"
                  [routerLinkActiveOptions]="{ exact: !!item.exact }"
                  routerLinkActive="bg-primary/10 text-primary dark:bg-accent/10 dark:text-accent"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
                >
                  <app-icon [name]="item.icon" [size]="16" />
                  {{ item.label }}
                </a>
              }
            </nav>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <span class="hidden sm:flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <app-icon name="user" [size]="14" />
              <span>{{ auth.user()?.email }}</span>
              <span class="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-darkbg-surface text-gray-600 dark:text-gray-300">{{ auth.user()?.role }}</span>
            </span>

            <button
              type="button"
              role="switch"
              [attr.aria-checked]="theme.isDark()"
              [attr.aria-label]="theme.isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
              (click)="theme.toggle()"
              class="group relative inline-flex h-9 w-16 shrink-0 cursor-pointer items-center
                     rounded-full border border-gray-300 dark:border-gray-700 p-1
                     bg-gray-100 dark:bg-darkbg-surface
                     transition-colors duration-200"
            >
              <span
                class="relative inline-flex h-7 w-7 items-center justify-center rounded-full
                       bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700
                       transition-transform duration-200 shadow-sm"
                [class.translate-x-0]="!theme.isDark()"
                [class.translate-x-7]="theme.isDark()"
              >
                <app-icon name="sun" [size]="14" class="absolute text-gray-700 dark:text-gray-300 transition-opacity duration-200"
                          [ngClass]="theme.isDark() ? 'opacity-0' : 'opacity-100'" />
                <app-icon name="moon" [size]="14" class="absolute text-gray-700 dark:text-gray-300 transition-opacity duration-200"
                          [ngClass]="theme.isDark() ? 'opacity-100' : 'opacity-0'" />
              </span>
            </button>

            <button
              type="button"
              (click)="logout()"
              class="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg
                     border border-gray-200 dark:border-gray-700
                     text-gray-700 dark:text-gray-200
                     hover:border-gray-900 hover:text-gray-900
                     dark:hover:border-white dark:hover:text-white
                     transition-colors"
            >
              <app-icon name="logout" [size]="14" />
              <span class="hidden sm:inline">Sign out</span>
              <span class="sr-only sm:hidden">Sign out</span>
            </button>
          </div>
        </div>

        <!-- Nav móvil -->
        <nav class="md:hidden flex gap-1 px-4 pb-2 text-xs font-medium overflow-x-auto" aria-label="Main">
          @for (item of visibleItems(); track item.link) {
            <a
              [routerLink]="item.link"
              [routerLinkActiveOptions]="{ exact: !!item.exact }"
              routerLinkActive="bg-primary/10 text-primary dark:bg-accent/10 dark:text-accent"
              class="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-gray-600 dark:text-gray-300 whitespace-nowrap"
            >
              <app-icon [name]="item.icon" [size]="14" />
              {{ item.label }}
            </a>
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
  private readonly navItems = NAV_ITEMS;

  constructor() {
    this.theme.isDark(); // asegura que el tema se aplique
  }

  visibleItems(): NavItem[] {
    return this.navItems.filter((i) => !i.adminOnly || this.auth.isAdmin);
  }

  logout(): void {
    this.auth.logout().subscribe({
      next: () => this.router.navigateByUrl('/erp/login'),
      error: () => this.router.navigateByUrl('/erp/login'),
    });
  }

  private router = inject(Router);
}
