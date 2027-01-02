import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();

    // El módulo ERP tiene su propia autenticación JWT (ErpAuthGuard) y no
    // depende de la API key de la landing. Evita exigir X-API-Key en /api/erp.
    // `request.path` no siempre trae el prefijo `/api` en un guard global, así
    // que se acepta también la ruta sin prefijo.
    const path = request.path || request.originalUrl || '';
    if (/^(?:\/api)?\/erp(?:\/|$)/.test(path)) return true;

    const expected = process.env.API_KEY?.trim();
    if (!expected) {
      throw new UnauthorizedException('API key not configured');
    }

    const provided = request.headers['x-api-key'];

    if (typeof provided !== 'string' || !this.safeEqual(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing API key');
    }

    return true;
  }

  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    // Se comparan los hashes: la longitud de la clave no debe filtrarse por el
    // tiempo de respuesta ni por el primer `if`, y timingSafeEqual exige igual tamaño.
    const hashA = createHash('sha256').update(bufA).digest();
    const hashB = createHash('sha256').update(bufB).digest();
    return timingSafeEqual(hashA, hashB);
  }
}
