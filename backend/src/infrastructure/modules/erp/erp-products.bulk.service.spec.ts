import { classifyImportFailure, ErpProductsBulkService } from './erp-products.bulk.service';

/**
 * F2-04 (H11): el `queue.add` puede fallar tras el commit de la importación.
 * - `enqueueImport` responde 202 igual (job PENDING), sin esperar a Redis.
 * - `sweep()` reencola PENDING > 2 min con `started_at IS NULL`.
 */
function makeFakes() {
  const queue = {
    isDistributed: true,
    register: jest.fn(),
    enqueue: jest.fn().mockResolvedValue(undefined),
    kick: jest.fn().mockResolvedValue(undefined),
    onOnline: jest.fn(),
  };
  const jobs = {
    createQueryBuilder: jest.fn(),
  };
  // DataSource.transaction: ejecuta el callback con un manager falso.
  const dataSource = {
    transaction: jest.fn(async (cb: (m: unknown) => unknown) => {
      const manager = {
        getRepository: () => ({
          create: (x: unknown) => x,
          save: async (x: unknown) => ({ ...(x as object), id: 7 }) as unknown,
        }),
        query: async () => [],
      };
      return cb(manager);
    }),
  };
  const products = { bulkCreate: jest.fn(), validateBulk: jest.fn() };
  const audit = { record: jest.fn(), kick: jest.fn() };
  const svc = new ErpProductsBulkService(
    jobs as never,
    dataSource as never,
    products as never,
    audit as never,
    queue as never,
  );
  return { queue, jobs, svc };
}

describe('ErpProductsBulkService (F2-04)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('si Redis no está, el 202 sale igual y el job queda PENDING', async () => {
    const { queue, svc } = makeFakes();
    queue.enqueue.mockRejectedValue(new Error('Timeout encolando job (3000 ms)'));

    const res = await svc.enqueueImport({
      rows: [{ sku: 'SKU-1', name: 'Prod', priceCents: 100, stock: 1 }],
      userId: 1,
    });

    expect(res.status).toBe('PENDING');
    expect(res.jobId).toBe(7);
    // El timeout explícito de 3 s viaja en las opciones (default por env).
    expect(queue.enqueue).toHaveBeenCalledWith(
      'erp.products.bulk_import',
      expect.objectContaining({ importJobId: 7 }),
      'import-7',
      expect.objectContaining({ timeoutMs: 3_000 }),
    );
  });

  it('sweep() reencola solo PENDING antiguas (started_at IS NULL) y despierta la cola', async () => {
    const { queue, jobs, svc } = makeFakes();
    const builder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 11 }, { id: 12 }]),
    };
    jobs.createQueryBuilder.mockReturnValue(builder);

    await svc.sweep();

    expect(queue.enqueue).toHaveBeenCalledTimes(2);
    expect(queue.enqueue).toHaveBeenCalledWith(
      'erp.products.bulk_import',
      { importJobId: 11 },
      'import-11',
      expect.objectContaining({ timeoutMs: 3_000 }),
    );
    expect(queue.kick).toHaveBeenCalled();
  });

  it('sin PENDING antiguas no encola nada', async () => {
    const { queue, jobs, svc } = makeFakes();
    jobs.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    });

    await svc.sweep();

    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('si Redis sigue caído en el barrido, no lanza y se reintenta más tarde', async () => {
    const { queue, jobs, svc } = makeFakes();
    jobs.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 1 }]),
    });
    queue.enqueue.mockRejectedValue(new Error('Redis caído'));

    await expect(svc.sweep()).resolves.toBeUndefined();
  });

  it('onOnline registra un callback que reencola al volver Redis', async () => {
    const { queue, jobs, svc } = makeFakes();
    jobs.createQueryBuilder.mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 5 }]),
    });

    svc.onModuleInit();
    const cb = queue.onOnline.mock.calls[0]?.[0] as (() => void) | undefined;
    cb!();
    await new Promise((r) => setTimeout(r, 10));

    expect(queue.enqueue).toHaveBeenCalledWith(
      'erp.products.bulk_import',
      { importJobId: 5 },
      'import-5',
      expect.anything(),
    );
    svc.onModuleDestroy();
  });
});

describe('classifyImportFailure (F2-05)', () => {
  it('clasifica la causa técnica con una etiqueta acotada', () => {
    expect(classifyImportFailure(new Error('canceling statement due to statement timeout'))).toBe('timeout');
    expect(classifyImportFailure(new Error('deadlock detected'))).toBe('deadlock');
    expect(classifyImportFailure(new Error('duplicate key value violates unique constraint'))).toBe('duplicate');
    expect(classifyImportFailure(new Error('connect ECONNREFUSED 10.0.1'))).toBe('connection');
    expect(classifyImportFailure(new Error('JavaScript heap out of memory'))).toBe('memory');
    expect(classifyImportFailure(new Error('cualquier otra cosa'))).toBe('unexpected');
    expect(classifyImportFailure(undefined)).toBe('unexpected');
  });

  it('nunca incluye datos del mensaje en la etiqueta (siempre ≤ 64 chars)', () => {
    const reason = classifyImportFailure(new Error('fallo con secreto-1234 y archivo.csv'));
    expect(reason).toBe('unexpected');
    expect(reason.length).toBeLessThanOrEqual(64);
    expect(reason).not.toMatch(/secreto|archivo/);
  });
});