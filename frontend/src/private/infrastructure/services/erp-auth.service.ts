import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, map, of, tap, throwError, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpRole } from '../../domain/models/erp.model';

export interface WakeResponse {
  ok: boolean;
  instanceId?: string;
  startedAt?: string;
}

export interface ErpMeResponse {
  id: number;
  email: string;
  role: ErpRole;
}

export interface LoginResponse {
  sid: string;
  role: ErpRole;
  email: string;
  user: { id: number; email: string; role: ErpRole };
  demoMode: boolean;
}

export interface DemoCredentialsResponse {
  demoMode: boolean;
  admin?: { username?: string; email: string; password: string };
  seller?: { username?: string; email: string; password: string };
}

/**
 * Autenticación del ERP en el frontend (Fase 1: cookies same-origin, sin localStorage).
 *
 * - /me es la única fuente de identidad (signal `user`).
 * - Las cookies httpOnly (__Host-erp_access / __Secure-erp_refresh) llevan el token;
 *   el frontend no gestiona tokens en JavaScript.
 * - No hay authHeaders(): el navegador envía la cookie automáticamente en peticiones
 *   same-origin.
 * - Se distingue 401 (sesión expirada → logout) de error de red (no cierra sesión).
 */
@Injectable({ providedIn: 'root' })
export class ErpAuthService {
  private http = inject(HttpClient);

  // Usa erpApiUrl (mismo origen, cookies) para /erp/auth/*
  private apiUrl = `${environment.erpApiUrl}/erp/auth`;

  /** Usuario autenticado según /me. null = no autenticado. */
  readonly user = signal<ErpMeResponse | null>(null);

  get isAuthenticated(): boolean {
    return this.user() !== null;
  }

  get isAdmin(): boolean {
    return this.user()?.role === 'admin';
  }

  /** Credenciales de demo (público, sin sesión). */
  demoCredentials(): Observable<DemoCredentialsResponse> {
    return this.http.get<DemoCredentialsResponse>(`${this.apiUrl}/demo-credentials`);
  }

  /** Ping ligero para detectar cuándo el backend terminó de arrancar (cold start). */
  wake(timeoutMs = 4000): Observable<WakeResponse> {
    return this.http
      .get<WakeResponse>(`${this.apiUrl}/wake`)
      .pipe(timeout(timeoutMs));
  }

  /**
   * Login: el backend establece las cookies httpOnly. El frontend solo guarda
   * lo que devuelve /me (no hay token en localStorage).
   */
  login(email: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiUrl}/login`, { email, password })
      .pipe(
        tap((res) => {
          if (res.user) this.user.set(res.user);
        }),
      );
  }

  /**
   * Auth check contra /me. Única fuente de verdad.
   * - 200 → sesión válida (actualiza user signal) y emite true.
   * - 401 → sesión expirada: llama a logout (limpia el signal y revoca en
   *   servidor) y emite false para que el guard redirija al login.
   * - Error de red / 5xx: NO cierra sesión ni emite false; propaga el error
   *   para que el guard deje pasar y la vista muestre su estado de error.
   */
  validateSession(): Observable<boolean> {
    return this.http
      .get<ErpMeResponse>(`${this.apiUrl}/me`)
      .pipe(
        tap((me) => this.user.set(me)),
        map(() => true),
        catchError((err: unknown) => {
          const status = err instanceof HttpErrorResponse ? err.status : 0;
          if (status === 401) {
            this.logout().subscribe();
            return of(false);
          }
          // Error de red / 503: no cierra sesión.
          return throwError(() => err);
        }),
      );
  }

  /**
   * Rotación de refresh token: llama a /auth/refresh (la cookie httpOnly viaja sola).
   * Un 409 (RACE: dos peticiones simultáneas) se reintenta una sola vez.
   */
  refresh(): Observable<{ ok: boolean }> {
    const attempt = (retriesLeft: number): Observable<{ ok: boolean }> =>
      this.http.post<{ ok: boolean }>(`${this.apiUrl}/refresh`, {}).pipe(
        map(() => ({ ok: true } as const)),
        catchError((err: unknown) => {
          const status = err instanceof HttpErrorResponse ? err.status : 0;
          if (status === 409 && retriesLeft > 0) {
            return attempt(retriesLeft - 1);
          }
          return of({ ok: false } as const);
        }),
      );
    return attempt(1);
  }

  /** Logout: llama a /auth/logout y limpia el signal de usuario. */
  logout(): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/logout`, {}).pipe(
      tap(() => this.user.set(null)),
      catchError(() => {
        // Aunque falle la petición, limpiamos la sesión local.
        this.user.set(null);
        return of(undefined as unknown as void);
      }),
    );
  }

  /** Limpia el signal de usuario (llamado por el interceptor ante 401). */
  clearSession(): void {
    this.user.set(null);
  }
}
