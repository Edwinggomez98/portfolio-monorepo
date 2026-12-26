import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { environment } from '../../../../environments/environment';

@Component({
  selector: 'app-erp-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="relative min-h-screen flex items-center justify-center bg-gray-50 dark:bg-darkbg px-4 py-12 transition-colors duration-300">
      <button
        type="button"
        (click)="theme.toggle()"
        [attr.aria-label]="theme.isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
        class="absolute top-4 right-4 text-xs px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-darkbg-surface transition-colors"
      >
        {{ theme.isDark() ? 'Light' : 'Dark' }}
      </button>
      <div class="w-full max-w-md">
        <div class="text-center mb-8">
          <span class="text-2xl font-black text-primary dark:text-accent">
            ERP<span class="text-gray-900 dark:text-white">.Demo</span>
          </span>
          <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
            Demonstration ERP — sign in to explore inventory, sales and invoicing.
          </p>
        </div>

        <div class="card p-6">
          <form (ngSubmit)="submit()" #f="ngForm" class="space-y-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email or username</label>
              <input
                type="text"
                name="email"
                [(ngModel)]="email"
                required
                autocomplete="username"
                class="input-field"
                placeholder="admin@erp.demo"
              />
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Password</label>
              <input
                type="password"
                name="password"
                [(ngModel)]="password"
                required
                autocomplete="current-password"
                class="input-field"
                placeholder="••••••••"
              />
            </div>

            @if (error()) {
              <p class="text-sm text-red-600 dark:text-red-400" role="alert">{{ error() }}</p>
            }

            <button
              type="submit"
              [disabled]="loading() || !f.form.valid"
              class="btn-primary w-full justify-center disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {{ loading() ? 'Signing in…' : 'Sign in' }}
            </button>
          </form>

          <!-- Credenciales de demo: solo se renderizan si DEMO_MODE=true (ERP.md §7) -->
          @if (demoMode() && demo()) {
            <div class="mt-5 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 p-3 text-xs text-gray-500 dark:text-gray-400">
              <p class="font-semibold text-gray-700 dark:text-gray-300 mb-1">Demo credentials</p>
              @if (isDev) {
                <p class="mb-2">Fields were prefilled for you — just hit <span class="font-semibold">Sign in</span>.</p>
              }
              <div class="flex items-center justify-between gap-2">
                <button
                  type="button"
                  (click)="useDemo('admin')"
                  class="text-left hover:text-primary dark:hover:text-accent transition-colors"
                >
                  Demo admin: {{ demo()!.admin!.username || demo()!.admin!.email }} / {{ demo()!.admin!.password }}
                </button>
                <button
                  type="button"
                  (click)="copyDemo('admin')"
                  class="shrink-0 rounded border border-gray-300 dark:border-gray-600 px-2 py-0.5 hover:text-primary dark:hover:text-accent transition-colors"
                >
                  {{ copied() === 'admin' ? 'Copied' : 'Copy' }}
                </button>
              </div>
              <div class="flex items-center justify-between gap-2 mt-1">
                <button
                  type="button"
                  (click)="useDemo('seller')"
                  class="text-left hover:text-primary dark:hover:text-accent transition-colors"
                >
                  Demo seller: {{ demo()!.seller!.username || demo()!.seller!.email }} / {{ demo()!.seller!.password }}
                </button>
                <button
                  type="button"
                  (click)="copyDemo('seller')"
                  class="shrink-0 rounded border border-gray-300 dark:border-gray-600 px-2 py-0.5 hover:text-primary dark:hover:text-accent transition-colors"
                >
                  {{ copied() === 'seller' ? 'Copied' : 'Copy' }}
                </button>
              </div>
            </div>
          }
        </div>

        <p class="mt-6 text-center text-xs text-gray-400 dark:text-gray-600">
          <a routerLink="/" class="hover:underline">← Back to portfolio</a>
        </p>
      </div>
    </div>
  `,
})
export class ErpLoginComponent {
  private auth = inject(ErpAuthService);
  private router = inject(Router);
  // Instancia el ThemeService también en el login (aplica el tema guardado en carga directa).
  theme = inject(ThemeService);

  email = '';
  password = '';
  /** true en dev (ng serve); en producción no se autocompletan los campos. */
  readonly isDev = !environment.production;
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly copied = signal<'admin' | 'seller' | null>(null);
  readonly demoMode = signal(false);
  readonly demo = signal<{
    demoMode: boolean;
    admin?: { username?: string; email: string; password: string };
    seller?: { username?: string; email: string; password: string };
  } | null>(null);

  constructor() {
    this.auth.demoCredentials().subscribe({
      next: (res) => {
        this.demoMode.set(!!res.demoMode);
        this.demo.set(res as never);
        // En development (y con DEMO_MODE=true) dejamos los campos listos para entrar.
        if (this.isDev && res.demoMode && res.admin) {
          this.email = res.admin.username || res.admin.email;
          this.password = res.admin.password;
        }
      },
      error: () => {
        // Si el endpoint falla (p. ej. DEMO_MODE off), no mostramos credenciales.
        this.demoMode.set(false);
      },
    });
  }

  useDemo(role: 'admin' | 'seller'): void {
    const creds = this.demo();
    const entry = role === 'admin' ? creds?.admin : creds?.seller;
    if (!entry) return;
    this.email = entry.username || entry.email;
    this.password = entry.password;
  }

  copyDemo(role: 'admin' | 'seller'): void {
    const creds = this.demo();
    const entry = role === 'admin' ? creds?.admin : creds?.seller;
    if (!entry) return;
    const user = entry.username || entry.email;
    void navigator.clipboard?.writeText(`${user} / ${entry.password}`).then(() => {
      this.copied.set(role);
      setTimeout(() => {
        if (this.copied() === role) this.copied.set(null);
      }, 1500);
    });
  }

  submit(): void {
    if (!this.email || !this.password) return;
    this.loading.set(true);
    this.error.set(null);
    this.auth.login(this.email.trim(), this.password).subscribe({
      next: () => {
        this.loading.set(false);
        this.router.navigateByUrl('/erp');
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (err.status === 429) {
          this.error.set('Too many attempts. Please wait a minute and try again.');
        } else if (err.status === 401) {
          this.error.set('Invalid credentials.');
        } else {
          this.error.set('Unable to sign in. Is the API running?');
        }
      },
    });
  }
}
