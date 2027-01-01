import { OrdersUseCase } from './orders.use-case';
import { Order } from '../../../domain/models/order.model';
import { Invoice } from '../../../domain/models/invoice.model';
import { DomainNotFoundError } from '../../../domain/exceptions/domain.exceptions';

const makeOrder = (id = 1): Order => ({
  id,
  customerName: 'Cliente',
  status: 'PENDING',
  totalCents: 1000,
  createdBy: 1,
  createdAt: new Date(),
});

const makeInvoice = (id = 1, orderId = 1): Invoice => ({
  id,
  orderId,
  number: 1,
  subtotalCents: 1000,
  taxCents: 160,
  totalCents: 1160,
  taxRateBps: 1600,
  issuedAt: '2026-12-30',
  createdAt: new Date(),
});

function makeFakes() {
  const orders = {
    findPage: jest.fn(),
    findById: jest.fn(),
    createAtomically: jest.fn(),
    updateStatus: jest.fn(),
    findInvoiceByOrder: jest.fn(),
    findInvoiceById: jest.fn(),
    findInvoicePage: jest.fn(),
  };
  const useCase = new OrdersUseCase(orders as never);
  return { orders, useCase };
}

describe('OrdersUseCase', () => {
  describe('getById', () => {
    it('devuelve el pedido cuando existe', async () => {
      const { orders, useCase } = makeFakes();
      const order = makeOrder(5);
      orders.findById.mockResolvedValue(order);

      await expect(useCase.getById(5)).resolves.toBe(order);
      expect(orders.findById).toHaveBeenCalledWith(5);
    });

    it('lanza DomainNotFoundError si el pedido no existe', async () => {
      const { orders, useCase } = makeFakes();
      orders.findById.mockResolvedValue(null);

      await expect(useCase.getById(404)).rejects.toBeInstanceOf(DomainNotFoundError);
    });
  });

  describe('create', () => {
    it('delega en createAtomically con la Idempotency-Key incluida', async () => {
      const { orders, useCase } = makeFakes();
      const order = makeOrder(9);
      orders.createAtomically.mockResolvedValue(order);
      const input = {
        customerName: 'Cliente',
        lines: [{ productId: 1, qty: 2 }],
        createdBy: 7,
        taxRateBps: 1600,
        idempotency: { scope: 'user:7', key: 'clave-1', requestHash: 'abc' },
      };

      await expect(useCase.create(input)).resolves.toBe(order);
      expect(orders.createAtomically).toHaveBeenCalledWith(input);
    });
  });

  describe('transition', () => {
    it('delega en updateStatus con estado, impuesto y actor', async () => {
      const { orders, useCase } = makeFakes();
      const paid = { ...makeOrder(3), status: 'PAID' as const };
      orders.updateStatus.mockResolvedValue(paid);

      await expect(useCase.transition(3, 'PAID', 1600, 1)).resolves.toBe(paid);
      expect(orders.updateStatus).toHaveBeenCalledWith(3, 'PAID', 1600, 1);
    });
  });

  describe('facturas', () => {
    it('getInvoiceForOrder devuelve null si el pedido aún no tiene factura', async () => {
      const { orders, useCase } = makeFakes();
      orders.findInvoiceByOrder.mockResolvedValue(null);

      await expect(useCase.getInvoiceForOrder(3)).resolves.toBeNull();
      expect(orders.findInvoiceByOrder).toHaveBeenCalledWith(3);

      const invoice = makeInvoice(1, 3);
      orders.findInvoiceByOrder.mockResolvedValue(invoice);
      await expect(useCase.getInvoiceForOrder(3)).resolves.toBe(invoice);
    });

    it('getInvoiceById devuelve la factura o lanza DomainNotFoundError', async () => {
      const { orders, useCase } = makeFakes();
      const invoice = makeInvoice(4);
      orders.findInvoiceById.mockResolvedValue(invoice);

      await expect(useCase.getInvoiceById(4)).resolves.toBe(invoice);
      expect(orders.findInvoiceById).toHaveBeenCalledWith(4);

      orders.findInvoiceById.mockResolvedValue(null);
      await expect(useCase.getInvoiceById(99)).rejects.toBeInstanceOf(DomainNotFoundError);
    });

    it('list y listInvoices delegan en el repositorio con paginación', async () => {
      const { orders, useCase } = makeFakes();
      orders.findPage.mockResolvedValue({ items: [makeOrder()], total: 250 });
      orders.findInvoicePage.mockResolvedValue({ items: [makeInvoice()], total: 250 });

      await expect(useCase.list({ limit: 50, offset: 100 })).resolves.toEqual({
        items: [expect.objectContaining({ id: 1 })],
        total: 250,
      });
      await expect(useCase.listInvoices({ limit: 10, offset: 20 })).resolves.toEqual({
        items: [expect.objectContaining({ id: 1 })],
        total: 250,
      });
      expect(orders.findPage).toHaveBeenCalledWith({ limit: 50, offset: 100 });
      expect(orders.findInvoicePage).toHaveBeenCalledWith({ limit: 10, offset: 20 });
    });

    it('list y listInvoices usan opciones vacías por defecto', async () => {
      const { orders, useCase } = makeFakes();
      orders.findPage.mockResolvedValue({ items: [], total: 0 });
      orders.findInvoicePage.mockResolvedValue({ items: [], total: 0 });

      await useCase.list();
      await useCase.listInvoices();

      expect(orders.findPage).toHaveBeenCalledWith({});
      expect(orders.findInvoicePage).toHaveBeenCalledWith({});
    });
  });
});
