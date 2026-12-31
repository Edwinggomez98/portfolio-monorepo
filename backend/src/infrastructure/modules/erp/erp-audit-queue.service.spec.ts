import { ErpAuditQueueService } from './erp-audit-queue.service';

/**
 * F2-04 (H10, H11): el relay de auditoría ya no sondea cada 2 s.
 * - `kick()` tras el commit vuelca el outbox sin esperar al barrido.
 * - `sweep()` (cada 10 min por defecto) es la red de seguridad.
 * - Si `enqueue` falla (Redis caído), la fila queda sin `sent_at` y se reintenta.
 */
function makeFakes(opts: { distributed?: boolean } = {}) {
  const distributed = opts.distributed ?? true;
  const queue = {
    isDistributed: distributed,
    register: jest.fn(),
    enqueue: jest.fn(),
    kick: jest.fn().mockResolvedValue(undefined),
    onOnline: jest.fn(),
    health: jest.fn(),
    close: jest.fn(),
  };
  const outbox = {
    enqueue: jest.fn(),
    takePending: jest.fn().mockResolvedValue([]),
    markSent: jest.fn(),
  };
  const audit = {
    record: jest.fn(),
    existsByEventId: jest.fn(),
    findAll: jest.fn(),
  };
  const svc = new ErpAuditQueueService(queue as never, outbox as never, audit as never);
  return { queue, outbox, audit, svc };
}

const row = (id: number, eventId: string) => ({
  id,
  eventId,
  userId: 1,
  action: 'ORDER_CREATE',
  entity: 'order',
  entityId: id,
  payloadJson: { totalCents: 100 },
});

describe('ErpAuditQueueService (F2-04)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sin sondeo agresivo: onModuleInit programa barrido lento (10 min por defecto), no 2 s', () => {
    const { svc } = makeFakes();
    const spy = jest.spyOn(global, 'setInterval');
    svc.onModuleInit();
    // Al menos un setInterval con el valor por defecto de barrido.
    const intervals = spy.mock.calls.map((c) => c[1] as number);
    expect(intervals).toContain(600_000);
    expect(intervals).not.toContain(2_000);
    svc.onModuleDestroy();
    spy.mockRestore();
  });

  it('kick() no bloquea y vuelca el outbox en el siguiente tick', async () => {
    const { svc, queue, outbox } = makeFakes();
    outbox.takePending.mockResolvedValue([row(1, 'evt-1')]);
    queue.enqueue.mockResolvedValue(undefined);

    svc.kick();
    // El llamador no espera: la vuelta es síncrona y no hay awaiting.
    await new Promise((r) => setTimeout(r, 10));

    expect(queue.kick).toHaveBeenCalled();
    expect(queue.enqueue).toHaveBeenCalledWith(
      'erp.audit.record',
      expect.objectContaining({ eventId: 'evt-1' }),
      'evt-1',
    );
    expect(outbox.markSent).toHaveBeenCalledWith([1]);
  });

  it('Relay con Redis caído: no marca sent y conserva la fila para el siguiente ciclo', async () => {
    const { svc, queue, outbox } = makeFakes();
    outbox.takePending.mockResolvedValue([row(1, 'evt-1'), row(2, 'evt-2')]);
    queue.enqueue.mockRejectedValueOnce(new Error('Timeout encolando job (3000 ms)'));

    await svc.flush();

    expect(outbox.markSent).toHaveBeenCalledWith([]);
    expect(outbox.markSent).not.toHaveBeenCalledWith([1]);
  });

  it('sweep() reintenta las filas pendientes y vuelve a encolarlas', async () => {
    const { svc, queue, outbox } = makeFakes();
    outbox.takePending.mockResolvedValue([row(1, 'evt-1')]);
    queue.enqueue.mockResolvedValue(undefined);

    await svc.sweep();

    expect(queue.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.markSent).toHaveBeenCalledWith([1]);
  });

  it('sin Redis (cola en memoria) el relay procesa directo contra erp_audit_log', async () => {
    const { svc, queue, outbox, audit } = makeFakes({ distributed: false });
    outbox.takePending.mockResolvedValue([row(1, 'evt-1')]);
    audit.existsByEventId.mockResolvedValue(false);
    audit.record.mockResolvedValue(undefined);

    await svc.flush();

    expect(queue.enqueue).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt-1' }));
    expect(outbox.markSent).toHaveBeenCalledWith([1]);
  });

  it('al volver Redis (onOnline) se volca lo pendiente sin esperar al barrido', async () => {
    const { svc, queue, outbox } = makeFakes();
    outbox.takePending.mockResolvedValue([row(1, 'evt-1')]);
    queue.enqueue.mockResolvedValue(undefined);

    svc.onModuleInit();
    const cb = queue.onOnline.mock.calls[0]?.[0] as (() => void) | undefined;
    expect(typeof cb).toBe('function');
    cb!();
    await new Promise((r) => setTimeout(r, 10));

    expect(outbox.takePending).toHaveBeenCalled();
    svc.onModuleDestroy();
  });

  it('onModuleDestroy detiene el barrido y deja de volcar', async () => {
    const { svc, outbox } = makeFakes();
    svc.onModuleInit();
    svc.onModuleDestroy();
    await svc.flush();
    expect(outbox.takePending).not.toHaveBeenCalled();
  });
});