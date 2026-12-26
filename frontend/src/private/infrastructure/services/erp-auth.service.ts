import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, tap, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ErpRole } from '../../domain/models/erp.model';

const TOKEN_KEY = 'erp_access_token';
const USER_KEY = 'erp_user';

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
      .pipe(tap((res) => this.setSession(res)));
  }

  demoCredentials(): Observable<DemoCredentialsResponse> {
    return this.http.get<DemoCredentialsResponse>(`${this.apiUrl}/demo-credentials`);
  }

  /**
   * Ping ligero para detectar cuándo el backend terminó de arrancar (cold start).
   * Timeout corto: si el servidor está dormido, falla rápido y el loader reintenta.
   */
  wake(timeoutMs = 4000): Observable<{ ok: boolean }> {
    return this.http
      .get<{ ok: boolean }>(`${this.apiUrl}/wake`)
      .pipe(timeout(timeoutMs));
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
