import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import type { Request, Response } from 'express';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { CurrentUser, ErpUserContext } from '../../guards/current-user.decorator';
import { getRequestId } from '../../../logging';
import { ErpProductsBulkService } from './erp-products.bulk.service';
import { buildProductsTemplateCsv, buildProductsTemplateXlsx } from './erp-products-bulk.utils';
import { RowIssueLink } from '../../../application/use-cases/catalog/product-bulk.validator';

/** Fila cruda tal como llega del parser XLSX/CSV del frontend. */
export class RawProductRowDto {
  @ApiPropertyOptional()
  @IsOptional()
  sku?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  name?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  description?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  priceCents?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  stock?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  minStock?: unknown;
}

export class FileErrorDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  row?: number;

  @ApiProperty({ example: 'SKU' })
  @IsString()
  @MaxLength(40)
  field: string;

  @ApiProperty({ example: 'Missing required column SKU' })
  @IsString()
  @MaxLength(300)
  message: string;
}

export class BulkValidateDto {
  @ApiProperty({ type: [RawProductRowDto], description: 'Filas de datos (sin cabecera)' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RawProductRowDto)
  rows: RawProductRowDto[];

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'object' },
    description: 'Hipervínculo por fila (hoja/columna/fila original del XLSX), opcional',
  })
  @IsOptional()
  @IsArray()
  links?: RowIssueLink[];

  @ApiPropertyOptional({ type: [FileErrorDto], description: 'Errores estructurales del archivo (columnas faltantes, etc.)' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FileErrorDto)
  fileErrors?: FileErrorDto[];
}

export class BulkImportDto extends BulkValidateDto {
  @ApiPropertyOptional({ example: 'productos.xlsx' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;

  @ApiPropertyOptional({ enum: ['all_or_nothing', 'valid_only'], default: 'all_or_nothing' })
  @IsOptional()
  @IsIn(['all_or_nothing', 'valid_only'])
  mode?: 'all_or_nothing' | 'valid_only';
}

export class ListImportJobsQueryDto {
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  limit?: number;
}

@ApiTags('erp/products')
@ApiBearerAuth()
// Ruta propia ('erp/products/bulk') para no colisionar con ':id' (ParseIntPipe)
// del controller principal de productos.
@Controller('erp/products/bulk')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
export class ErpProductsBulkController {
  constructor(private readonly bulk: ErpProductsBulkService) { }

  // ── Plantilla ──────────────────────────────────────────────────────────

  @Get('template')
  @ApiOperation({ summary: 'Descargar plantilla XLSX para importación masiva (admin y vendedor)' })
  @ApiQuery({ name: 'format', required: false, enum: ['xlsx', 'csv'], description: 'Default xlsx' })
  template(@Query('format') format: string, @Res() res: Response): void {
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="products-template.csv"');
      res.send(buildProductsTemplateCsv());
      return;
    }
    const buffer = buildProductsTemplateXlsx();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="products-template.xlsx"');
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  }

  // ── Validación en servidor (sin escribir) ──────────────────────────────

  @Post('validate')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Validar lote sin escribir (reglas de CreateProductDto, duplicados en archivo y SKU existentes). Solo admin',
  })
  async validate(@Body() dto: BulkValidateDto, @CurrentUser() _user: ErpUserContext) {
    const result = await this.bulk.validate({
      rows: dto.rows as Record<string, unknown>[],
      links: dto.links,
      fileErrors: dto.fileErrors,
    });
    return result;
  }

  // ── Subida + cola ──────────────────────────────────────────────────────

  @Post()
  @Roles('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Subir lote de productos (202 Accepted): persiste el job, lo encola y el worker importa en chunks. Solo admin',
  })
  async import(@Body() dto: BulkImportDto, @CurrentUser() user: ErpUserContext, @Req() req: Request) {
    return this.bulk.enqueueImport({
      rows: dto.rows as Record<string, unknown>[],
      links: dto.links,
      fileErrors: dto.fileErrors,
      fileName: dto.fileName,
      mode: dto.mode,
      userId: user.id,
      requestId: getRequestId(req),
    });
  }

  // ── Seguimiento ────────────────────────────────────────────────────────

  @Get('jobs')
  @ApiOperation({ summary: 'Historial de jobs de importación (admin ve todos; seller solo los suyos)' })
  listJobs(@CurrentUser() user: ErpUserContext, @Query() query: ListImportJobsQueryDto) {
    return this.bulk.listJobs(user.id, user.role === 'admin', query.limit);
  }

  @Get('jobs/:id')
  @ApiOperation({ summary: 'Estado y progreso de un job de importación' })
  getJob(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: ErpUserContext) {
    return this.bulk.getJob(id, user.id, user.role === 'admin');
  }
}
