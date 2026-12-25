import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PASSWORD_HASHER, PasswordHasher } from '../../ports/output/password-hasher.port';
import { TOKEN_SERVICE, TokenService } from '../../ports/output/token-service.port';
import { USER_REPOSITORY, UserRepository } from '../../ports/output/user-repository.port';
import { AUDIT_LOG, AuditLogRepository } from '../../ports/output/audit-log.port';
import { Role } from '../../../domain/models/user.model';

export interface LoginResult {
  accessToken: string;
  role: Role;
  email: string;
  demoMode: boolean;
}

@Injectable()
export class LoginUseCase {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
  ) {}

  async execute(identifier: string, password: string, demoMode: boolean): Promise<LoginResult> {
    const user = await this.users.findByLogin(identifier);
    if (!user || !user.active) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const ok = await this.hasher.compare(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const accessToken = await this.tokens.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    await this.audit.record({
      userId: user.id,
      action: 'LOGIN',
      entity: 'user',
      entityId: user.id,
    });

    return {
      accessToken,
      role: user.role,
      email: user.email,
      demoMode,
    };
  }
}
