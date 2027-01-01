import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { OrdersUseCase } from '../../../application/use-cases/orders/orders.use-case';
import { recordOrderPaid } from '../../../telemetry';
import { ErpAuditQueueService } from './erp-audit-queue.service';
import { buildErpConfig } from '../../config/erp.config';
import { PaginationQueryDto } from './erp-pagination.dto';

export class CreateOrderLineDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  qty: number;
}

export class CreateOrderDto {
  @ApiProperty({ example: 'Cliente Demo SAS' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  customerName: string;

  @ApiProperty({ type: [CreateOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderLineDto)
  lines: CreateOrderLineDto[];
}

export class TransitionOrderDto {
  @ApiProperty({
    enum: ['PAID', 'SHIPPED', 'CANCELLED', 'REFUNDED'],
    example: 'PAID',
  })
  @IsString()
  @IsIn(['PAID', 'SHIPPED', 'CANCELLED', 'REFUNDED'])
  status: string;
}

@ApiTags('erp/orders')
@ApiBearerAuth()
@Controller('erp/orders')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpOrdersController {
  private readonly erp;

  constructor(
    private readonly orders: OrdersUseCase,
    private readonly audit: ErpAuditQueueService,
    config: ConfigService,
  ) {
    this.erp = buildErpConfig(config);
  }

  @Get()
  @ApiOperation({ summary: 'Listar pedidos paginados (admin y vendedor)' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  list(@Query() query: PaginationQueryDto) {
    return this.orders.list({ limit: query.limit, offset: query.offset });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de pedido con líneas' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.orders.getById(id);
  }

  @Get(':id/invoice')
  @Roles('admin')
  @ApiOperation({ summary: 'Factura de un pedido (solo admin)' })
  async invoice(@Param('id', ParseIntPipe) id: number) {
    const invoice = await this.orders.getInvoiceForOrder(id);
    return invoice;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Crear pedido (descuenta stock atómicamente, 409 si no hay stock). Acepta Idempotency-Key',
  })
  async create(
    @Body() dto: CreateOrderDto,
    @CurrentUser() user: ErpUserContext,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const key = idempotencyKey?.trim();
    const order = await this.orders.create({
      customerName: dto.customerName,
      lines: dto.lines,
      createdBy: user.id,
      taxRateBps: Math.round(this.erp.taxRate * 100),
      ...(key
        ? {
            idempotency: {
              scope: `order:create:user:${user.id}`,
              key: key.slice(0, 120),
              // F0-04: huella del cuerpo normalizado. Misma clave + otro cuerpo → 422.
              requestHash: createHash('sha256')
                .update(JSON.stringify({ customerName: dto.customerName.trim(), lines: dto.lines }))
                .digest('hex'),
            },
          }
        : {}),
    });
    // ORDER_CREATE se registra en el outbox dentro de la transacción de
    // createAtomically (cero pérdida).
    return order;
  }

  @Post(':id/status')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cambiar estado del pedido (solo admin). PENDING→PAID emite factura; PENDING→CANCELLED repone stock',
  })
  async transition(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TransitionOrderDto,
    @CurrentUser() user: ErpUserContext,
  ) {
    const startedAt = Date.now();
    const order = await this.orders.transition(
      id,
      dto.status,
      Math.round(this.erp.taxRate * 100),
      user.id,
    );
    // F2-05: pedido facturado (paso a PAID) — contador + latencia (no-op sin OTel).
    if (dto.status === 'PAID') {
      recordOrderPaid(order.status, Date.now() - startedAt);
    }
    // ORDER_STATUS / INVOICE_ISSUE se registran en el outbox dentro de la
    // transacción de updateStatus (cero pérdida).
    return order;
  }
}
