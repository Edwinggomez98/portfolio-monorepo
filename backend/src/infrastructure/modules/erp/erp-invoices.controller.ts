import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { OrdersUseCase } from '../../../application/use-cases/orders/orders.use-case';
import { PaginationQueryDto } from './erp-pagination.dto';

/**
 * Facturas: numeración consecutiva, totales congelados.
 * Rutas protegidas: SOLO admin puede ver facturas/finanzas (ERP.md §2).
 */
@ApiTags('erp/invoices')
@ApiBearerAuth()
@Controller('erp/invoices')
@UseGuards(ErpAuthGuard, ErpCsrfGuard)
@Roles('admin')
export class ErpInvoicesController {
  constructor(private readonly orders: OrdersUseCase) { }

  @Get()
  @ApiOperation({ summary: 'Listar facturas paginadas (solo admin)' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  list(@Query() query: PaginationQueryDto) {
    return this.orders.listInvoices({ limit: query.limit, offset: query.offset });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener factura por id (solo admin)' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.orders.getInvoiceById(id);
  }
}
