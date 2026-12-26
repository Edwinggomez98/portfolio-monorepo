import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, catchError, map, of, tap, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpRole } from '../../domain/models/erp.model';

const TOKEN_KEY = 'erp_access_token';
const USER_KEY = 'erp_user';
const INSTANCE_KEY = 'erp_backend_instance';

export interface WakeResponse {
  ok: boolean;
  /** Id de la instancia del backend (cambia al reiniciar/redeploy). */
  instanceId?: string;
  startedAt?: string;
}

export interface ErpMeResponse {
  id: number;
  email: string;
  role: ErpRole;
}

export interface LoginResponse {
  accessToken: string;
  role: ErpRole;
  email: string;
  demoMode: boolean;
}

export interface DemoCredentialsResponse {
  demoMode: boolean;
  admin?: { username?: string; email: string; password: string };
  seller?: { username?: string; email: string; password: string };
}

/**
 * Autenticación del ERP en el frontend.
 * El token se guarda solo para usarlo en el header; TODA autorización real
 * se hace en el backend (ERP.md §6).
 */
@Injectable({ providedIn: 'root' })
export class ErpAuthService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/erp/auth`;

  readonly token = signal<string | null>(this.readToken());
  readonly email = signal<string | null>(this.readEmail());
  readonly role = signal<ErpRole | null>(this.readRole());

  get isAuthenticated(): boolean {
    return !!this.token();
  }

  get isAdmin(): boolean {
    return this.role() === 'admin';
  }

  authHeaders(): HttpHeaders {
    const token = this.token();
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : new HttpHeaders();
  }

  login(email: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiUrl}/login`, { email, password })
      .pipe(
        tap((res) => {
          this.setSession(res);
          this.rememberBackendInstance();
        }),
      );
  }

  demoCredentials(): Observable<DemoCredentialsResponse> {
    return this.http.get<DemoCredentialsResponse>(`${this.apiUrl}/demo-credentials`);
  }

  /**
   * Ping ligero para detectar cuándo el backend terminó de arrancar (cold start).
   * Timeout corto: si el servidor está dormido, falla rápido y el loader reintenta.
   * Devuelve `instanceId`/`startedAt` para detectar reinicios del backend.
   */
  wake(timeoutMs = 4000): Observable<WakeResponse> {
    return this.http
      .get<WakeResponse>(`${this.apiUrl}/wake`)
      .pipe(timeout(timeoutMs));
  }

  /**
   * Auth check: valida el token guardado contra `/erp/auth/me` en el backend.
   *
   * - 200 → sesión válida (refresca email/rol con lo que dice el servidor).
   * - 401 u otro error → la sesión NO es válida: limpia el token local y
   *   devuelve `false` (nunca lanza) para que el guard redirija a login.
   */
  validateSession(): Observable<boolean> {
    if (!this.token()) return of(false);
    return this.http
      .get<ErpMeResponse>(`${this.apiUrl}/me`, { headers: this.authHeaders() })
      .pipe(
        tap((me) => this.persistUser(me.email, me.role)),
        map(() => true),
        catchError(() => {
          this.logout();
          return of(false);
        }),
      );
  }

  /**
   * Auth check completo para guard/rutas: valida el token contra `/me`
   * (fuente de verdad del backend). Si `/me` falla (401, reinstancia, sesión
   * inexistente) limpia el token local y devuelve `false`.
   *
   * `validateSession()` ya se llama en cada navegación protegida, así que un
   * reinicio del backend se detecta sin depender de `instanceId`.
   */
  ensureValidSession(): Observable<boolean> {
    return this.validateSession();
  }

  /**
   * Comprueba si la instancia del backend cambió desde el último login
   * (`instanceId` de `/erp/auth/wake`). Devuelve `true` si NO cambió (o si el
   * wake no responde: sin info no se cierra sesión); `false` si cambió.
   * El llamador debe re-validar contra `/me`. No lanza.
   */
  backendInstanceChanged(): Observable<boolean> {
    if (!this.token()) return of(true);
    const known = this.readInstanceId();
    return this.wake(4000).pipe(
      map((res) => res?.instanceId ?? null),
      map((instanceId) => {
        if (!instanceId) return false;
        const changed = !!known && instanceId !== known;
        this.writeInstanceId(instanceId);
        return changed;
      }),
      catchError(() => of(false)),
    );
  }

  /** Guarda el instanceId del backend tras un login exitoso. */
  rememberBackendInstance(): void {
    this.wake(4000)
      .pipe(
        tap((res) => {
          if (res?.instanceId) this.writeInstanceId(res.instanceId);
        }),
        catchError(() => of(null)),
      )
      .subscribe();
  }

  private persistUser(email: string, role: ErpRole): void {
    localStorage.setItem(USER_KEY, JSON.stringify({ email, role }));
    this.email.set(email);
    this.role.set(role);
  }

  private readInstanceId(): string | null {
    return localStorage.getItem(INSTANCE_KEY);
  }

  private writeInstanceId(instanceId: string): void {
    localStorage.setItem(INSTANCE_KEY, instanceId);
  }

  logout(): void {
    this.clearSession();
  }

  private setSession(res: LoginResponse): void {
    localStorage.setItem(TOKEN_KEY, res.accessToken);
    localStorage.setItem(USER_KEY, JSON.stringify({ email: res.email, role: res.role }));
    this.token.set(res.accessToken);
    this.email.set(res.email);
    this.role.set(res.role);
  }

  private clearSession(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(INSTANCE_KEY);
    this.token.set(null);
    this.email.set(null);
    this.role.set(null);
  }

  private readToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  private readEmail(): string | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw).email : null;
    } catch {
      return null;
    }
  }

  private readRole(): ErpRole | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw).role : null;
    } catch {
      return null;
    }
  }
}
