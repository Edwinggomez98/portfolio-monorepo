import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthenticatedRequest } from './erp-auth.guard';
import { Role } from '../../domain/models/user.model';

export interface ErpUserContext {
  id: number;
  email: string;
  role: Role;
}

/** Inyecta el usuario autenticado (poblado por ErpAuthGuard) en el handler. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ErpUserContext => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.erpUser) {
      throw new Error('CurrentUser usado en una ruta sin ErpAuthGuard');
    }
    return request.erpUser;
  },
);
