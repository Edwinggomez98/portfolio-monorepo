import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../guards/public.decorator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { Roles } from '../../guards/roles.decorator';
import { ErpHealthService } from './erp-health.service';

/**
 * Salud y redundancia del ERP.
 * - `/erp/health/live`: liveness público (no toca DB ni cola) para el
 *   healthcheck de la plataforma (Render) y balanceadores.
 * - `/erp/health/redundancy`: reporte detallado (solo admin), con score y
 *   checks de redundancia real según la configuración en ejecución.
 */
@ApiTags('erp/health')
@Controller('erp/health')
@UseGuards(ErpAuthGuard)
export class ErpHealthController {
  constructor(private readonly health: ErpHealthService) { }

  @Get('live')
  @Public()
  @ApiOperation({ summary: 'Liveness sin dependencias (público)' })
  live() {
    return { ok: true, instanceId: this.health.instanceId };
  }

  @Get('redundancy')
  @Roles('admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reporte de redundancia y salud (solo admin)' })
  redundancy() {
    return this.health.report();
  }
}
