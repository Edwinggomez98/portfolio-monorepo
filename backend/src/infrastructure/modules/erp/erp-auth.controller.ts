import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../guards/public.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { LoginUseCase } from '../../../application/use-cases/auth/login.use-case';
import { buildErpConfig } from '../../config/erp.config';
import { ErpHealthService } from './erp-health.service';

const INSTANCE_STARTED_AT = new Date().toISOString();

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
export class ErpAuthController {
  private readonly erp;

  constructor(
    private readonly loginUseCase: LoginUseCase,
    private readonly config: ConfigService,
    private readonly health: ErpHealthService,
  ) {
    this.erp = buildErpConfig(config);
  }

  /**
   * Endpoint ligero de "despertar" para el loader del login.
   * No toca la base de datos (no hay query), solo confirma que el backend ya
   * está escuchando. El frontend lo usa con timeout corto y reintentos para
   * saber cuándo terminar el arranque en frío (p. ej. Render).
   */
  @Get('wake')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ping ligero para detectar cuándo despierta el backend' })
  wake() {
    // instanceId + startedAt permiten al frontend detectar un reinicio del
    // backend (el JWT firmado con el mismo secreto sigue siendo válido, pero
    // un reset de demo o un redeploy pueden invalidar la sesión de facto) y
    // re-validar el token contra /erp/auth/me.
    return { ok: true, instanceId: this.health.instanceId, startedAt: INSTANCE_STARTED_AT };
  }

  /**
   * Credenciales de demo. Solo se exponen si DEMO_MODE=true (ERP.md §7).
   * Nunca se hardcodean: se leen de variables de entorno.
   */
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
  @ApiOperation({ summary: 'Login del ERP (JWT corto)' })
  login(@Body() dto: LoginDto) {
    return this.loginUseCase.execute(dto.email, dto.password, this.erp.demoMode);
  }

  @Get('me')
  @UseGuards(ErpAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Usuario autenticado actual' })
  me(@CurrentUser() user: ErpUserContext) {
    return user;
  }
}
