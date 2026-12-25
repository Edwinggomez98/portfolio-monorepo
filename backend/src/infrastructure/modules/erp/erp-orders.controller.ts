import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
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
import { Roles } from '../../guards/roles.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { OrdersUseCase } from '../../../application/use-cases/orders/orders.use-case';
import { AUDIT_LOG, AuditLogRepository } from '../../../application/ports/output/audit-log.port';
import { buildErpConfig } from '../../config/erp.config';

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
@UseGuards(ErpAuthGuard)
export class ErpOrdersController {
  private readonly erp;

  constructor(
    private readonly orders: OrdersUseCase,
    @Inject(AUDIT_LOG) private readonly audit: AuditLogRepository,
    config: ConfigService,
  ) {
    this.erp = buildErpConfig(config);
  }

  @Get()
  @ApiOperation({ summary: 'Listar pedidos (admin y vendedor)' })
  list() {
    return this.orders.list();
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
    summary: 'Crear pedido (descuenta stock atómicamente, 409 si no hay stock)',
  })
  async create(@Body() dto: CreateOrderDto, @CurrentUser() user: ErpUserContext) {
    const order = await this.orders.create({
      customerName: dto.customerName,
      lines: dto.lines,
      createdBy: user.id,
      taxRateBps: Math.round(this.erp.taxRate * 100),
    });
    await this.audit.record({
      userId: user.id,
      action: 'ORDER_CREATE',
      entity: 'order',
      entityId: order.id,
      payload: { customerName: order.customerName, totalCents: order.totalCents },
    });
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
    const order = await this.orders.transition(
      id,
      dto.status,
      Math.round(this.erp.taxRate * 100),
      user.id,
    );
    await this.audit.record({
      userId: user.id,
      action: 'ORDER_STATUS',
      entity: 'order',
      entityId: id,
      payload: { status: dto.status },
    });
    if (dto.status === 'PAID') {
      await this.audit.record({
        userId: user.id,
        action: 'INVOICE_ISSUE',
        entity: 'order',
        entityId: id,
      });
    }
    return order;
  }
}
