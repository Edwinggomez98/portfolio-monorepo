import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenPayload, TokenService } from '../../../../application/ports/output/token-service.port';

/**
 * Access token corto (ERP.md §6): 15 min por defecto, configurable.
 * Se firma con `iss`, `aud` y `sid` para que el guard pueda verificar
 * la audiencia y vincular el token a una sesión concreta.
 */
@Injectable()
export class JwtAccessTokenService implements TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async sign(payload: AccessTokenPayload): Promise<string> {
    return this.jwt.signAsync(
      { sub: payload.sub, email: payload.email, role: payload.role, sid: payload.sid },
      {
        secret: this.secret,
        expiresIn: this.expiresIn,
        issuer: this.issuer,
        audience: this.audience,
      },
    );
  }

  async verify(token: string): Promise<AccessTokenPayload> {
    const payload = await this.jwt.verifyAsync<AccessTokenPayload & { iss?: string; aud?: string }>(
      token,
      { secret: this.secret },
    );
    // La audiencia se valida en el guard (tiene acceso al config). Aquí
    // truncamos el payload a la interfaz establecida.
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      sid: payload.sid,
      iss: payload.iss,
      aud: payload.aud,
    };
  }

  private get secret(): string {
    const secret = this.config.get<string>('ERP_JWT_SECRET');
    if (!secret) {
      throw new Error('ERP_JWT_SECRET no está configurado');
    }
    return secret;
  }

  private get expiresIn(): string {
    return this.config.get<string>('ERP_JWT_TTL') || '15m';
  }

  private get issuer(): string {
    return this.config.get<string>('ERP_AUTH_ISSUER') || 'erp-portfolio';
  }

  private get audience(): string {
    return this.config.get<string>('ERP_AUTH_AUDIENCE') || 'erp-frontend';
  }
}
