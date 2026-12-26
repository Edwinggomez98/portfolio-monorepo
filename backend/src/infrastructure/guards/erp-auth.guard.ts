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
import { Role } from '../../domain/models/user.model';
import { ROLES_KEY } from './roles.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

export interface AuthenticatedRequest extends Request {
  erpUser?: { id: number; email: string; role: Role };
}

/**
 * Guard de autenticación y autorización por rol para el ERP.
 * Se aplica a nivel de ruta en los controllers del ERP (no global) para no
 * interferir con la API de la landing, que usa X-API-Key.
 * Verifica siempre en el servidor, nunca en el cliente (ERP.md §6).
 */
@Injectable()
export class ErpAuthGuard implements CanActivate {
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

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers['authorization'];
    if (typeof header !== 'string' || !header.toLowerCase().startsWith('bearer ')) {
      throw new UnauthorizedException('Falta el token Bearer');
    }

    const token = header.slice(7).trim();
    let payload;
    try {
      payload = await this.tokens.verify(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    request.erpUser = { id: payload.sub, email: payload.email, role: payload.role };

    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles?.length && !requiredRoles.includes(payload.role)) {
      throw new ForbiddenException('No tienes permisos para esta operación');
    }

    return true;
  }
}
