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
import { TOKEN_SERVICE, TokenService } from '../../application/ports/output/token-service.port';
import {
  SESSION_REPOSITORY,
  SessionRepository,
} from '../../application/ports/output/session-repository.port';
import { Role } from '../../domain/models/user.model';
import { ROLES_KEY } from './roles.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

export interface AuthenticatedRequest extends Request {
  erpUser?: { id: number; email: string; role: Role };
  /** Cookie name del access token (respetado por el guard y el frontend). */
  accessCookieName?: string;
}

/**
 * Guard de autenticación y autorización por rol para el ERP.
 *
 * Acepta el access token desde:
 * 1. Cookie `__Host-erp_access` (o `erp_access` en desarrollo sin HTTPS) — prioritaria.
 * 2. Cabecera `Authorization: Bearer <token>` sólo si `ERP_AUTH_BEARER_ENABLED=true`.
 *
 * Verifica siempre en el servidor, nunca en el cliente (ERP.md §6).
 */
@Injectable()
export class ErpAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(SESSION_REPOSITORY) private readonly sessions?: SessionRepository,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // 1) Intentar leer el token de la cookie (mismo origen, httpOnly).
    const cookieToken = this.extractCookieToken(request);
    let token = cookieToken;

    // 2) Fallback a Bearer sólo si está habilitado (fase de transición).
    if (!token && this.bearerEnabled()) {
      const header = request.headers['authorization'];
      if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
        token = header.slice(7).trim();
      }
    }

    if (!token) {
      throw new UnauthorizedException('Falta el token de sesión (cookie o Bearer)');
    }

    let payload;
    try {
      payload = await this.tokens.verify(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    // Verificar audiencia (aud). Es obligatoria: un token sin aud no vale.
    if (!payload.aud || payload.aud !== this.expectedAudience()) {
      throw new UnauthorizedException('Audiencia del token no válida');
    }

    // Revocación: el logout marca la sesión revocada al instante. Sin esta
    // comprobación el access token seguiría valiendo hasta sus 15 min.
    if (this.sessions) {
      let session = null;
      try {
        session = await this.sessions.findSession(payload.sid);
      } catch {
        // sid con formato inválido (p. ej. no UUID) → no existe sesión → 401.
        session = null;
      }
      if (!session || session.isRevoked || session.isExpired) {
        throw new UnauthorizedException('Sesión revocada o caducada');
      }
    }

    request.erpUser = { id: payload.sub, email: payload.email, role: payload.role };
    request.accessCookieName = this.cookieName();

    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles?.length && !requiredRoles.includes(payload.role)) {
      throw new ForbiddenException('No tienes permisos para esta operación');
    }

    return true;
  }

  private cookieName(): string {
    const isSecure = process.env.NODE_ENV === 'production';
    return isSecure ? '__Host-erp_access' : 'erp_access';
  }

  private extractCookieToken(request: Request): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;
    const name = this.cookieName();
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? match[1] : undefined;
  }

  private bearerEnabled(): boolean {
    return process.env.ERP_AUTH_BEARER_ENABLED === 'true';
  }

  private expectedAudience(): string {
    return process.env.ERP_AUTH_AUDIENCE || 'erp-frontend';
  }
}
