import { canTransition, ORDER_STATUS, OrderStatus } from './order.model';

describe('máquina de estados de pedidos (canTransition)', () => {
  const allowed: Array<[OrderStatus, OrderStatus]> = [
    [ORDER_STATUS.PENDING, ORDER_STATUS.PAID],
    [ORDER_STATUS.PENDING, ORDER_STATUS.CANCELLED],
    [ORDER_STATUS.PAID, ORDER_STATUS.SHIPPED],
    [ORDER_STATUS.PAID, ORDER_STATUS.REFUNDED],
  ];

  const statuses = Object.values(ORDER_STATUS) as OrderStatus[];
  const allPairs = statuses.flatMap((from) => statuses.map((to) => [from, to] as [OrderStatus, OrderStatus]));
  const isAllowed = (from: OrderStatus, to: OrderStatus) =>
    allowed.some(([a, b]) => a === from && b === to);

  describe('transiciones permitidas', () => {
    it.each(allowed)('permite %s → %s', (from, to) => {
      expect(canTransition(from, to)).toBe(true);
    });
  });

  describe('transiciones prohibidas', () => {
    const rejected = allPairs.filter(([from, to]) => !isAllowed(from, to));

    it('cubre las 25 combinaciones (4 permitidas + 21 prohibidas)', () => {
      expect(allowed.length + rejected.length).toBe(statuses.length * statuses.length);
    });

    it.each(rejected)('rechaza %s → %s', (from, to) => {
      expect(canTransition(from, to)).toBe(false);
    });

    it.each([
      ['UNKNOWN', 'PAID'],
      ['PENDING', 'UNKNOWN'],
      ['pending', 'paid'],
      ['', 'PAID'],
      [undefined as unknown as string, 'PAID'],
      ['PENDING', undefined as unknown as string],
    ])('rechaza estados desconocidos %p → %p', (from, to) => {
      expect(canTransition(from, to)).toBe(false);
    });
  });

  it('los estados finales no tienen salida', () => {
    for (const terminal of [ORDER_STATUS.SHIPPED, ORDER_STATUS.CANCELLED, ORDER_STATUS.REFUNDED]) {
      for (const to of statuses) {
        expect(canTransition(terminal, to)).toBe(false);
      }
    }
  });
});
