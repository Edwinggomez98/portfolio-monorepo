import { Role } from '../../../domain/models/user.model';

export const TOKEN_SERVICE = Symbol('TOKEN_SERVICE');

export interface AccessTokenPayload {
  sub: number;
  email: string;
  role: Role;
  /** Identificador de sesión (sid) vinculado a erp_sessions. */
  sid: string;
  /** Emisor del JWT. */
  iss?: string;
  /** Audiencia del JWT. */
  aud?: string;
}

export interface TokenService {
  sign(payload: AccessTokenPayload): Promise<string>;
  verify(token: string): Promise<AccessTokenPayload>;
}
