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
  templateUrl: './erp-layout.component.html',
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
