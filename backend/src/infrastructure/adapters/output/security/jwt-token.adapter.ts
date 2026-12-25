import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenPayload, TokenService } from '../../../../application/ports/output/token-service.port';

/**
 * Access token corto (ERP.md §6): 1 hora por defecto, configurable.
 * Vive separado de la configuración del JWT de la API para que el ERP
 * pueda cambiar su política sin romper otros módulos.
 */
@Injectable()
export class JwtAccessTokenService implements TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async sign(payload: AccessTokenPayload): Promise<string> {
    return this.jwt.signAsync(payload, {
      secret: this.secret,
      expiresIn: this.expiresIn,
    });
  }

  async verify(token: string): Promise<AccessTokenPayload> {
    return this.jwt.verifyAsync<AccessTokenPayload>(token, { secret: this.secret });
  }

  private get secret(): string {
    const secret = this.config.get<string>('ERP_JWT_SECRET');
    if (!secret) {
      // Seguridad (ERP.md §6): sin secreto explícito no se firman tokens.
      throw new Error('ERP_JWT_SECRET no está configurado');
    }
    return secret;
  }

  private get expiresIn(): string {
    return this.config.get<string>('ERP_JWT_TTL') || '1h';
  }
}
