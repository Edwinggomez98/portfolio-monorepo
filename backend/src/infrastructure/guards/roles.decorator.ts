import { SetMetadata } from '@nestjs/common';
import { Role } from '../../domain/models/user.model';

export const ROLES_KEY = 'erpRoles';

/** Restringe una ruta del ERP a los roles indicados. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
