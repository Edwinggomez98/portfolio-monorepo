import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, timer } from 'rxjs';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { environment } from '../../../../environments/environment';

/**
 * Mensajes graciosos que rotan mientras el backend arranca en frío.
 * Se muestran en el login hasta que `/erp/auth/wake` responde.
 */
const WARMUP_MESSAGES = [
  'Waking up the backend… it seems to enjoy sleeping in.',
  'Warming up the demo engine: coffee for the server, please.',
  'The server is putting on its tie. Just a moment…',
  'Loading data, invoices and the occasional tiny bug.',
  'Negotiating with the database: it says it is on a sleep strike.',
  'Tuning the ERP. It sounds like a typewriter, that is normal.',
  'Almost there… the backend found the power button.',
  'Waking up the intern. Sorry, the server. Here we go…',
  'Translating zeros and ones into something readable. Almost ready.',
];

@Component({
  selector: 'app-erp-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IconComponent],
  templateUrl: './erp-login.component.html',
})
export class ErpLoginComponent {
  private auth = inject(ErpAuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  // Instancia el ThemeService también en el login (aplica el tema guardado en carga directa).
  theme = inject(ThemeService);

  email = '';
  password = '';
  /** true en dev (ng serve); en producción no se autocompletan los campos. */
  readonly isDev = !environment.production;
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** Motivo de la redirección (p. ej. `session_expired` tras 401). */
  readonly sessionExpired = signal(false);
  // Si ya hay token válido (p. ej. al navegar a /erp/login manualmente) no
  // mostramos el aviso de sesión expirada.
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
    if (this.route.snapshot.queryParamMap.get('reason') === 'session_expired') {
      this.sessionExpired.set(true);
    }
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

  submit(): void {
    if (!this.email || !this.password) return;
    this.loading.set(true);
    this.error.set(null);
    this.sessionExpired.set(false);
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
