import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  HttpException,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { createHmac } from 'crypto';
import { erpSecretKeys } from '../../config/erp-secrets';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../guards/public.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { LoginUseCase } from '../../../application/use-cases/auth/login.use-case';
import { RefreshUseCase } from '../../../application/use-cases/auth/refresh.use-case';
import { buildErpConfig } from '../../config/erp.config';
import { ErpHealthService } from './erp-health.service';
import { ErpAuditQueueService } from './erp-audit-queue.service';
import { SESSION_REPOSITORY, SessionRepository } from '../../../application/ports/output/session-repository.port';
import { TOKEN_SERVICE, TokenService } from '../../../application/ports/output/token-service.port';
import { Inject } from '@nestjs/common';

const INSTANCE_STARTED_AT = new Date().toISOString();

/** Rate limiter por cuenta (email normalizado): 30 intentos por minuto. */
class LoginRateLimiter {
  private readonly attempts = new Map<string, { count: number; first: number }>();
  private readonly limit = 30;
  private readonly windowMs = 60_000;

  check(normalizedEmail: string): boolean {
    const now = Date.now();
    // Purga periódica: sin ella el mapa crece sin límite con cuentas inventadas
    // (cada login fallido crea una entrada que nunca se borra).
    this.pruneIfNeeded(now);
    const entry = this.attempts.get(normalizedEmail);
    if (!entry || now - entry.first > this.windowMs) {
      this.attempts.set(normalizedEmail, { count: 1, first: now });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  private pruneIfNeeded(now: number): void {
    if (this.attempts.size < 5_000) return;
    for (const [key, entry] of this.attempts) {
      if (now - entry.first > this.windowMs) this.attempts.delete(key);
    }
  }
}

const loginRateLimiter = new LoginRateLimiter();

export class LoginDto {
  @ApiProperty({ example: 'admin@erp.demo', description: 'Email o usuario (ej. admin)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(180)
  email: string;

  @ApiProperty({ example: 'demo-password' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password: string;
}

@ApiTags('erp/auth')
@Controller('erp/auth')
@UseGuards(ErpCsrfGuard)
export class ErpAuthController {
  private readonly erp;

  constructor(
    private readonly loginUseCase: LoginUseCase,
    private readonly refreshUseCase: RefreshUseCase,
    private readonly config: ConfigService,
    private readonly health: ErpHealthService,
    private readonly auditQueue: ErpAuditQueueService,
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenService,
  ) {
    this.erp = buildErpConfig(config);
  }

  /** Nombres de cookie según ERP.md §5.2 (prefijos solo con HTTPS/producción). */
  private cookieNames(): { access: string; refresh: string; csrf: string } {
    const isSecure = process.env.NODE_ENV === 'production';
    return {
      access: isSecure ? '__Host-erp_access' : 'erp_access',
      refresh: isSecure ? '__Secure-erp_refresh' : 'erp_refresh',
      csrf: isSecure ? '__Host-erp_csrf' : 'erp_csrf',
    };
  }

  /**
   * CSRF = HMAC-SHA256(ERP_CSRF_SECRET, sid) (ERP.md §5.2).
   * Se firma con la clave activa; nunca hay valor por defecto.
   */
  private csrfFor(sid: string): string {
    const [activeKey] = erpSecretKeys('ERP_CSRF_SECRET', (k) => this.config.get<string>(k));
    return createHmac('sha256', activeKey).update(sid).digest('hex');
  }

  private setAuthCookies(res: Response, accessToken: string, refreshToken: string, sid: string): void {
    const { access, refresh, csrf } = this.cookieNames();
    const isSecure = process.env.NODE_ENV === 'production';
    const secure = isSecure ? '; Secure' : '';
    const sameSite = '; SameSite=Lax';
    const accessMaxAge = 15 * 60; // 15 min
    const refreshMaxAge = 7 * 24 * 60 * 60; // 7 días
    const csrfMaxAge = 7 * 24 * 60 * 60; // 7 días
    const csrfToken = this.csrfFor(sid);

    // __Host-erp_access: HttpOnly, Path=/, 15 min
    // __Secure-erp_refresh: HttpOnly, Path=/api/erp/auth, 7 días
    // __Host-erp_csrf: no HttpOnly, Path=/, 7 días (JS lee para X-CSRF-Token)
    res.setHeader(
      'Set-Cookie',
      [
        `${access}=${accessToken}; Path=/; HttpOnly${secure}${sameSite}; Max-Age=${accessMaxAge}`,
        `${refresh}=${refreshToken}; Path=/api/erp/auth; HttpOnly${secure}${sameSite}; Max-Age=${refreshMaxAge}`,
        `${csrf}=${csrfToken}; Path=/${secure}${sameSite}; Max-Age=${csrfMaxAge}`,
      ],
    );
  }

  private clearAuthCookies(res: Response): void {
    const { access, refresh, csrf } = this.cookieNames();
    const isSecure = process.env.NODE_ENV === 'production';
    const secure = isSecure ? '; Secure' : '';
    const sameSite = '; SameSite=Lax';
    res.setHeader(
      'Set-Cookie',
      [
        `${access}=; Path=/; HttpOnly${secure}${sameSite}; Max-Age=0`,
        `${refresh}=; Path=/api/erp/auth; HttpOnly${secure}${sameSite}; Max-Age=0`,
        `${csrf}=; Path=/${secure}${sameSite}; Max-Age=0`,
      ],
    );
  }

  /** Endpoint ligero de "despertar" para el loader del login. */
  @Get('wake')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ping ligero para detectar cuándo despierta el backend' })
  wake() {
    return { ok: true, instanceId: this.health.instanceId, startedAt: INSTANCE_STARTED_AT };
  }

  /** Credenciales de demo. Solo se exponen si DEMO_MODE=true. */
  @Get('demo-credentials')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Credenciales de demo (solo si DEMO_MODE=true)' })
  demoCredentials() {
    if (!this.erp.demoMode || !this.erp.demoPassword) {
      return { demoMode: false };
    }
    return {
      demoMode: true,
      admin: {
        username: this.erp.demoUser,
        email: this.erp.adminEmail,
        password: this.erp.demoPassword,
      },
      seller: {
        username: 'seller',
        email: 'seller@erp.demo',
        password: this.erp.demoPassword,
      },
    };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login del ERP (cookies httpOnly)' })
  async login(@Body() dto: LoginDto, @Res() res: Response) {
    // Rate limit por cuenta (email normalizado): 30/min, adicional al límite por IP.
    const normalized = (dto.email || '').trim().toLowerCase();
    if (!loginRateLimiter.check(normalized)) {
      throw new HttpException('Demasiados intentos de inicio de sesión para esta cuenta', HttpStatus.TOO_MANY_REQUESTS);
    }

    const result = await this.loginUseCase.execute(dto.email, dto.password, this.erp.demoMode);
    // F2-04: el LOGIN quedó en el outbox; avisar al relay tras responder.
    this.auditQueue.kick();

    // Establecer cookies httpOnly (CSRF = HMAC(secret, sid) se calcula dentro).
    this.setAuthCookies(res, result.accessToken, result.refreshToken, result.sid);

    // F1-07: el access token viaja SOLO en la cookie httpOnly __Host-erp_access.
    // El cuerpo no contiene accessToken (Bearer retirado).
    // F1-07: el cuerpo no lleva `sid`: el identificador de sesión solo viaja
    // en la cookie httpOnly de refresh, no debe quedar legible desde JavaScript.
    res.json({
      user: { id: result.userId, email: result.email, role: result.role },
      demoMode: result.demoMode,
    });
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotar refresh token (cookies httpOnly)' })
  async refresh(@Res() res: Response) {
    // El refresh token viaja en la cookie httpOnly __Secure-erp_refresh /
    // erp_refresh. El navegador la envía automáticamente en peticiones
    // same-origin; el servidor la lee de la cabecera Cookie.
    const refreshToken = this.extractRefreshCookie(res.req);
    if (!refreshToken) {
      res.status(HttpStatus.UNAUTHORIZED).json({ error: 'INVALID', message: 'Falta el refresh token' });
      return;
    }

    let result;
    try {
      result = await this.refreshUseCase.execute(refreshToken);
    } catch (err) {
      if (err instanceof ConflictException) {
        // RACE: 409, el cliente reintenta la petición original.
        res.status(HttpStatus.CONFLICT).json({ error: 'RACE', message: 'Reintenta la petición' });
        return;
      }
      // UnauthorizedException → 401 (la revocación ya se hizo commit dentro del caso de uso).
      res.status(HttpStatus.UNAUTHORIZED).json({ error: 'INVALID', message: (err as Error).message });
      return;
    }

    // Establecer nuevas cookies de acceso y refresh.
    this.setAuthCookies(res, result.accessToken, result.refreshToken, result.sid);
    // F2-04: TOKEN_REFRESH quedó en el outbox; avisar al relay.
    this.auditQueue.kick();

    res.json({
      user: { id: result.user.id, email: result.user.email, role: result.user.role },
    });
  }

  private extractRefreshCookie(req: Request): string | undefined {
    const header = req.headers.cookie;
    if (!header) return undefined;
    const name = this.cookieNames().refresh;
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? match[1] : undefined;
  }

  private extractAccessCookie(req: Request): string | undefined {
    const header = req.headers.cookie;
    if (!header) return undefined;
    const name = this.cookieNames().access;
    const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? match[1] : undefined;
  }

  /**
   * Logout (ERP.md §5.4: 204). Revoca la sesión actual y limpia las cookies.
   * Es público para poder limpiar cookies aunque el access haya expirado: el
   * sid se obtiene del refresh token (prefijo) o, si falta, del access token.
   */
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Logout: revoca la sesión y limpia las cookies' })
  async logout(@Res() res: Response) {
    const refreshToken = this.extractRefreshCookie(res.req);
    let sid = refreshToken ? refreshToken.split('.')[0] : undefined;

    if (!sid) {
      const accessToken = this.extractAccessCookie(res.req);
      if (accessToken) {
        try {
          sid = (await this.tokens.verify(accessToken)).sid;
        } catch {
          sid = undefined;
        }
      }
    }

    if (sid) {
      try {
        await this.sessions.revokeSession(sid);
      } catch {
        // El logout nunca falla al usuario aunque la revocación falle.
      }
    }

    this.clearAuthCookies(res);
    res.status(HttpStatus.NO_CONTENT).send();
  }

  @Get('me')
  @UseGuards(ErpAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Usuario autenticado actual' })
  me(@CurrentUser() user: ErpUserContext) {
    return user;
  }
}
