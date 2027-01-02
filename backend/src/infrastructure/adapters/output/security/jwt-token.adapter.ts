import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenPayload, TokenService } from '../../../../application/ports/output/token-service.port';
import { erpSecretKeys } from '../../../config/erp-secrets';

type VerifiedPayload = AccessTokenPayload & { iss?: string; aud?: string };

/**
 * Access token corto (ERP.md §6): 15 min por defecto, configurable.
 * Se firma con `iss`, `aud` y `sid` para que el guard pueda verificar
 * la audiencia y vincular el token a una sesión concreta.
 *
 * Rotación de `ERP_JWT_SECRET`: se firma siempre con la clave activa y se
 * verifica con cualquiera de las vigentes (`ERP_JWT_SECRET_PREVIOUS`). El
 * algoritmo está fijado a HS256 (nunca `none` ni otro) y se exige `iss`.
 */
@Injectable()
export class JwtAccessTokenService implements TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) { }

  async sign(payload: AccessTokenPayload): Promise<string> {
    const [activeKey] = erpSecretKeys('ERP_JWT_SECRET', (k) => this.config.get<string>(k));
    return this.jwt.signAsync(
      { sub: payload.sub, email: payload.email, role: payload.role, sid: payload.sid },
      {
        secret: activeKey,
        algorithm: 'HS256',
        expiresIn: this.expiresIn,
        issuer: this.issuer,
        audience: this.audience,
      },
    );
  }

  /**
   * Verifica firma (con cualquier clave vigente), algoritmo, `iss` y `exp`.
   * La `aud` la valida el guard, que conoce la audiencia esperada.
   */
  async verify(token: string): Promise<AccessTokenPayload> {
    const keys = erpSecretKeys('ERP_JWT_SECRET', (k) => this.config.get<string>(k));
    let payload: VerifiedPayload | undefined;
    let lastError: unknown = new Error('Token inválido');
    for (const key of keys) {
      try {
        payload = await this.jwt.verifyAsync<VerifiedPayload>(token, {
          secret: key,
          algorithms: ['HS256'],
          issuer: this.issuer,
        });
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!payload) throw lastError;
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      sid: payload.sid,
      iss: payload.iss,
      aud: payload.aud,
    };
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
