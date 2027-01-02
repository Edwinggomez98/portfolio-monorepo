import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { TOKEN_SERVICE, TokenService } from '../../application/ports/output/token-service.port';
import { erpSecretKeys } from '../config/erp-secrets';
import { IS_PUBLIC_KEY } from './public.decorator';

const MUTATING_METHODS = ['POST', 'PATCH', 'PUT', 'DELETE'];

/**
 * Guard de CSRF para mutaciones del ERP (F1-02).
 *
 * Se aplica a POST/PATCH/PUT/DELETE bajo /api/erp/* (no a devices ni
 * saved-quotes). Valida:
 *  - `Origin` exacto contra la lista de `CORS_ORIGIN` (sin comodín de Vercel).
 *  - `X-CSRF-Token` = HMAC-SHA256(ERP_CSRF_SECRET, sid) donde `sid` viene
 *    del access token (cookie httpOnly) o, en /refresh y /logout, del
 *    refresh token (prefijo `<sid>.<aleatorio>`).
 *  - Comparación timing-safe para evitar timing attacks.
 *
 * Reglas especiales:
 *  - `/erp/auth/login` (público): solo se comprueba `Origin` (no hay sesión).
 *  - Las peticiones con `Authorization: Bearer` quedan exentas (el token no se
 *    envía automáticamente por el navegador).
 *  - Las peticiones GET/HEAD/OPTIONS nunca requieren CSRF.
 */
@Injectable()
export class ErpCsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();

    // GET/HEAD/OPTIONS nunca necesitan CSRF.
    if (!MUTATING_METHODS.includes(request.method)) return true;

    const path = this.pathname(request);
    // Solo rutas del ERP (no devices ni saved-quotes). With the global `api`
    // prefix the path is `/api/erp/...`; se tolera también sin el prefijo.
    if (!this.isErpPath(path)) return true;

    // 1) Origin debe estar en la lista exacta de CORS_ORIGIN (sin comodín).
    const origin = request.headers.origin;
    if (!origin || !this.allowedOrigins().includes(origin.replace(/\/$/, ''))) {
      throw new ForbiddenException('Origen no permitido para esta operación');
    }

    // Login: solo Origin (todavía no hay sesión ni token CSRF).
    if (path.endsWith('/erp/auth/login')) return true;

    // Bearer exento: el token no viaja automáticamente en el navegador.
    // Solo si el modo Bearer está habilitado; si no, un Bearer falso no debe
    // saltarse el CSRF (el guard de auth lo rechazará igualmente).
    const authorization = request.headers['authorization'];
    if (
      process.env.ERP_AUTH_BEARER_ENABLED === 'true' &&
      typeof authorization === 'string' &&
      authorization.toLowerCase().startsWith('bearer ')
    ) {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // 2) Extraer sid: access token (cookie) o, para refresh/logout, el prefijo
    // del refresh token.
    const sid = await this.extractSid(request, path);
    if (!sid) {
      // Logout/refresh sin sesión: no hay nada que proteger ni revocar.
      if (isPublic) return true;
      throw new UnauthorizedException('Sesión requerida para operaciones de escritura');
    }

    // 3) X-CSRF-Token debe coincidir con HMAC-SHA256(secret, sid).
    const csrfToken = request.headers['x-csrf-token'];
    if (typeof csrfToken !== 'string' || csrfToken.length === 0) {
      throw new ForbiddenException('Falta la cabecera X-CSRF-Token');
    }

    // Se acepta el HMAC de cualquiera de las claves vigentes (rotación).
    const provided = Buffer.from(csrfToken, 'utf8');
    const valid = this.csrfCandidates(sid).some((expected) => {
      const wanted = Buffer.from(expected, 'utf8');
      return provided.length === wanted.length && timingSafeEqual(provided, wanted);
    });
    if (!valid) {
      throw new ForbiddenException('Token CSRF inválido');
    }

    return true;
  }

  private pathname(request: Request): string {
    return (request.path || request.url || '').split('?')[0];
  }

  private isErpPath(path: string): boolean {
    return (
      path === '/api/erp' ||
      path.startsWith('/api/erp/') ||
      path === '/erp' ||
      path.startsWith('/erp/')
    );
  }

  private allowedOrigins(): string[] {
    const raw = process.env.CORS_ORIGIN || 'http://localhost:4200';
    // Lista exacta: sin comodines (Vercel previews no sirven para CSRF).
    return raw
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter((o) => o.length > 0 && !o.includes('*'));
  }

  private async extractSid(request: Request, path: string): Promise<string | null> {
    // 1) Cookie httpOnly del access token (mismo origen).
    const cookieToken = this.extractCookie(request, this.accessCookieName());
    if (cookieToken) {
      try {
        const payload = await this.tokens.verify(cookieToken);
        if (payload.sid) return payload.sid;
      } catch {
        // Access caducado: en /refresh y /logout el sid sale del refresh token.
        if (!path.endsWith('/erp/auth/refresh') && !path.endsWith('/erp/auth/logout')) {
          return null;
        }
      }
    }

    if (path.endsWith('/erp/auth/refresh') || path.endsWith('/erp/auth/logout')) {
      const refreshToken = this.extractCookie(request, this.refreshCookieName());
      const sid = refreshToken ? refreshToken.split('.')[0] : '';
      return sid || null;
    }

    return null;
  }

  private accessCookieName(): string {
    return process.env.NODE_ENV === 'production' ? '__Host-erp_access' : 'erp_access';
  }

  private refreshCookieName(): string {
    return process.env.NODE_ENV === 'production' ? '__Secure-erp_refresh' : 'erp_refresh';
  }

  private extractCookie(request: Request, name: string): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? match[1] : undefined;
  }

  /**
   * CSRF = HMAC-SHA256(ERP_CSRF_SECRET, sid) (ERP.md §5.2).
   * Sin secreto configurado falla cerrado (403), nunca cae a un valor por defecto.
   */
  private csrfCandidates(sid: string): string[] {
    let secrets: string[];
    try {
      secrets = erpSecretKeys('ERP_CSRF_SECRET');
    } catch {
      throw new ForbiddenException('CSRF no configurado');
    }
    return secrets.map((secret) => createHmac('sha256', secret).update(sid).digest('hex'));
  }
}
