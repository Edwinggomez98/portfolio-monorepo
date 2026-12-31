import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { ProductsUseCase } from '../../../application/use-cases/catalog/products.use-case';
import { ErpAuditQueueService } from './erp-audit-queue.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const normalizeSku = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class CreateProductDto {
  @ApiProperty({ example: 'SKU-0001' })
  @Transform(normalizeSku)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  @Matches(/^[A-Z0-9][A-Z0-9._-]*$/, {
    message: 'SKU solo admite letras, números, punto, guion y guion bajo',
  })
  sku: string;

  @ApiProperty({ example: 'Laptop 14" 16GB' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ description: 'Precio en centavos', example: 125000 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priceCents: number;

  @ApiProperty({ example: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stock: number;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minStock?: number;
}

export class UpdateProductDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priceCents?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minStock?: number;
}

export class AdjustStockDto {
  @ApiProperty({ enum: ['IN', 'OUT'], example: 'IN' })
  @IsIn(['IN', 'OUT'])
  type: 'IN' | 'OUT';

  @ApiProperty({ example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  qty: number;

  @ApiProperty({ example: 'Reposición de proveedor' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  reason: string;
}

export class ListProductsQueryDto {
  @ApiPropertyOptional({ default: 50, maximum: 200, description: 'Tamaño de página (1-200)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0, description: 'Desplazamiento' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({ description: 'Búsqueda por SKU o nombre (ILIKE)' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(200)
  search?: string;
}

@ApiTags('erp/products')
@ApiBearerAuth()
@Controller('erp/products')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpProductsController {
  constructor(
    private readonly products: ProductsUseCase,
    private readonly audit: ErpAuditQueueService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Listar productos paginados (admin y vendedor)' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  list(@Query() query: ListProductsQueryDto) {
    return this.products.listPage({
      includeArchived: false,
      limit: query.limit,
      offset: query.offset,
      search: query.search,
    });
  }

  @Get('summary')
  @ApiOperation({ summary: 'KPIs de inventario: total y stock bajo (admin y vendedor)' })
  summary() {
    return this.products.summary();
  }

  @Get('moves')
  @ApiOperation({ summary: 'Movimientos recientes de inventario (admin y vendedor)' })
  recentMoves() {
    return this.products.listRecentMoves();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener producto por id' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.products.getById(id);
  }

  @Get(':id/moves')
  @ApiOperation({ summary: 'Movimientos de un producto (admin y vendedor)' })
  moves(@Param('id', ParseIntPipe) id: number) {
    return this.products.listMoves(id);
  }

  @Post()
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Crear producto con stock inicial (solo admin)' })
  async create(@Body() dto: CreateProductDto, @CurrentUser() user: ErpUserContext) {
    const created = await this.products.create({
      sku: dto.sku,
      name: dto.name,
      description: dto.description ?? null,
      priceCents: dto.priceCents,
      stock: dto.stock,
      minStock: dto.minStock ?? 0,
      createdBy: user.id,
    });
    await this.audit.record({
      userId: user.id,
      action: 'PRODUCT_CREATE',
      entity: 'product',
      entityId: created.id,
      payload: { sku: created.sku, priceCents: created.priceCents, stock: created.stock },
    });
    this.audit.kick();
    return created;
  }

  @Patch(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Editar producto (solo admin)' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
    @CurrentUser() user: ErpUserContext,
  ) {
    const updated = await this.products.update(id, dto);
    await this.audit.record({
      userId: user.id,
      action: 'PRODUCT_UPDATE',
      entity: 'product',
      entityId: id,
      payload: { ...dto },
    });
    this.audit.kick();
    return updated;
  }

  @Post(':id/stock')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ajustar stock con movimiento IN/OUT (solo admin)' })
  async adjustStock(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AdjustStockDto,
    @CurrentUser() user: ErpUserContext,
  ) {
    const updated = await this.products.adjustStock(id, {
      type: dto.type,
      qty: dto.qty,
      reason: dto.reason,
      createdBy: user.id,
    });
    await this.audit.record({
      userId: user.id,
      action: 'STOCK_ADJUST',
      entity: 'product',
      entityId: id,
      payload: { type: dto.type, qty: dto.qty, reason: dto.reason, stock: updated.stock },
    });
    this.audit.kick();
    return updated;
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Archivar producto (soft delete, solo admin)' })
  async archive(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: ErpUserContext) {
    await this.products.archive(id);
    await this.audit.record({
      userId: user.id,
      action: 'PRODUCT_ARCHIVE',
      entity: 'product',
      entityId: id,
    });
    this.audit.kick();
  }
}
