import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, timer } from 'rxjs';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { environment } from '../../../../environments/environment';

/**
 * Mensajes graciosos que rotan mientras el backend arranca en frío.
 * Se muestran en el login hasta que `/erp/auth/wake` responde.
 */
const WARMUP_MESSAGES = [
  'Despertando al backend… parece que le gusta dormir hasta tarde.',
  'Calentando el motor de la demo: café para el servidor, por favor.',
  'El servidor se está colocando la corbata. Un momentito…',
  'Cargando datos, facturas y algún que otro bug muy pequeño.',
  'Negociando con la base de datos: dice que está en huelga de sueño.',
  'Afinando el ERP. Suena a máquina de escribir, es normal.',
  'Ya casi está… el backend ha encontrado el botón de encendido.',
  'Despertando al becario. Perdón, al servidor. Ya vamos…',
  'Traduciendo ceros y unos a algo legible. Casi listo.',
];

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

        <!-- Loader mientras el backend arranca en frío -->
        @if (warmingUp()) {
          <div class="card p-6 text-center" role="status" aria-live="polite">
            <div class="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-4 border-gray-200 dark:border-gray-700 border-t-primary dark:border-t-accent"></div>
            <p class="text-sm font-medium text-gray-700 dark:text-gray-300 min-h-[3rem]">
              {{ warmupMessage() }}
            </p>
            <p class="mt-2 text-xs text-gray-400 dark:text-gray-500">
              El servidor gratuito se duerme de vez en cuando. Esto suele tardar menos de una vuelta al café.
            </p>
          </div>
        } @else {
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
        }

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
  private destroyRef = inject(DestroyRef);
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

  /** Loader de arranque en frío mientras el backend despierta. */
  readonly warmingUp = signal(true);
  readonly warmupMessage = signal(WARMUP_MESSAGES[0]);
  private msgTimer?: Subscription;
  private wakeUpSubs: Subscription[] = [];
  private warmupDone = false;

  constructor() {
    this.startWarmupLoader();
    this.destroyRef.onDestroy(() => {
      this.msgTimer?.unsubscribe();
      this.wakeUpSubs.forEach((s) => s.unsubscribe());
      this.wakeUpSubs = [];
    });
  }

  /**
   * Muestra el loader con mensajes rotativos hasta que `/erp/auth/wake`
   * responde. Reintenta cada pocos segundos porque el backend gratuito
   * (Render) puede tardar hasta ~50 s en despertar. Si no responde en
   * ~90 s, oculta el loader para no dejar al usuario bloqueado.
   */
  private startWarmupLoader(): void {
    this.msgTimer = timer(7000, 7000).subscribe(() => {
      const pool = WARMUP_MESSAGES.filter((m) => m !== this.warmupMessage());
      this.warmupMessage.set(pool[Math.floor(Math.random() * pool.length)]);
    });

    const failSafe = timer(90_000).subscribe(() => this.stopWarmup());
    const retries = timer(4000, 4000).subscribe(() => this.pingWake());
    this.wakeUpSubs.push(failSafe, retries);
    this.pingWake();
  }

  /** Un intento de despertar el backend con timeout corto. */
  private pingWake(): void {
    if (this.warmupDone) return;
    this.auth.wake(4000).subscribe({
      next: () => this.stopWarmup(),
      error: () => undefined,
    });
  }

  private stopWarmup(): void {
    if (this.warmupDone) return;
    this.warmupDone = true;
    this.wakeUpSubs.forEach((s) => s.unsubscribe());
    this.wakeUpSubs = [];
    this.msgTimer?.unsubscribe();
    this.warmingUp.set(false);
    this.loadDemoCredentials();
  }

  private loadDemoCredentials(): void {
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
