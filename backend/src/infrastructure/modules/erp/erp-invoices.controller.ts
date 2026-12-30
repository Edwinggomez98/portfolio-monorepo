import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpCsrfGuard } from '../../guards/erp-csrf.guard';
import { Roles } from '../../guards/roles.decorator';
import { OrdersUseCase } from '../../../application/use-cases/orders/orders.use-case';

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
  @ApiOperation({ summary: 'Listar facturas (solo admin)' })
  list() {
    return this.orders.listInvoices();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener factura por id (solo admin)' })
  get(@Param('id', ParseIntPipe) id: number) {
    return this.orders.getInvoiceById(id);
  }
}
