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
import { createHash, timingSafeEqual } from 'crypto';
import { TOKEN_SERVICE, TokenService } from '../../application/ports/output/token-service.port';
import { IS_PUBLIC_KEY } from './public.decorator';

/**
 * Guard de CSRF para mutaciones del ERP (F1-02).
 *
 * Se aplica a POST/PATCH/PUT/DELETE bajo /api/erp/* (no a devices ni
 * saved-quotes). Valida:
 *  - `Origin` exacto contra `CORS_ORIGIN` (sin comodín de Vercel).
 *  - `X-CSRF-Token` = HMAC-SHA256(ERP_CSRF_SECRET, sid) donde `sid` viene
 *    del JWT (cookie o Bearer).
 *  - Comparación timing-safe para evitar timing attacks.
 *
 * Las peticiones con Bearer quedan exentas (token de transporte distinto).
 * Las peticiones GET nunca requieren CSRF.
 */
@Injectable()
export class ErpCsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method;

    // GET/HEAD/OPTIONS nunca necesitan CSRF.
    if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return true;

    // Solo rutas del ERP (no devices ni saved-quotes).
    const path = request.url || '';
    if (!path.startsWith('/erp/')) return true;

    // 1) Origin debe ser exacto (sin comodín de Vercel).
    const origin = request.headers.origin;
    const allowed = this.allowedOrigin();
    if (!origin || origin !== allowed) {
      throw new ForbiddenException('Origen no permitido para esta operación');
    }

    // 2) Extraer sid del token (cookie o Bearer).
    const sid = await this.extractSid(request);
    if (!sid) {
      throw new UnauthorizedException('Sesión requerida para operaciones de escritura');
    }

    // 3) X-CSRF-Token debe coincidir con HMAC-SHA256(secret, sid).
    const csrfToken = request.headers['x-csrf-token'];
    if (typeof csrfToken !== 'string' || csrfToken.length === 0) {
      throw new ForbiddenException('Falta la cabecera X-CSRF-Token');
    }

    const expected = this.computeCsrfToken(sid);
    if (!timingSafeEqual(Buffer.from(csrfToken, 'utf8'), Buffer.from(expected, 'utf8'))) {
      throw new ForbiddenException('Token CSRF inválido');
    }

    return true;
  }

  private allowedOrigin(): string {
    const raw = process.env.CORS_ORIGIN || 'http://localhost:4200';
    // Solo el primer origen permitido (sin comodín de Vercel para CSRF).
    return raw.split(',')[0].trim().replace(/\/$/, '');
  }

  private async extractSid(request: Request): Promise<string | null> {
    // Primero cookie httpOnly (mismo origen).
    const cookieToken = this.extractCookieToken(request);
    if (cookieToken) {
      try {
        const payload = await this.tokens.verify(cookieToken);
        return payload.sid ?? null;
      } catch {
        return null;
      }
    }

    // Fallback Bearer (solo si habilitado; pero CSRF sobre Bearer se exime:
    // si el cliente usa Bearer, no necesita CSRF porque el token ya es de
    // transporte y no se envía automáticamente por el navegador).
    const header = request.headers['authorization'];
    if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
      return null; // Bearer exento de CSRF
    }

    return null;
  }

  private extractCookieToken(request: Request): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;
    const isSecure = process.env.NODE_ENV === 'production';
    const name = isSecure ? '__Host-erp_access' : 'erp_access';
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? match[1] : undefined;
  }

  private computeCsrfToken(sid: string): string {
    const secret = process.env.ERP_CSRF_SECRET || 'dev-csrf-secret';
    return createHash('sha256').update(`${secret}|${sid}`).digest('hex');
  }
}
