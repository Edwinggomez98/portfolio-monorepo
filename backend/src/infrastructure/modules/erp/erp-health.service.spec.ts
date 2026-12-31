import { ErpHealthService } from './erp-health.service';

/**
 * F2-04: `/health/ready` — BD obligatoria (503 si falla), Redis informativo.
 */
function makeService(opts: { dbOk?: boolean; queue?: { mode: 'redis' | 'in-memory'; connected: boolean } } = {}) {
  const dbOk = opts.dbOk ?? true;
  const queueHealth = opts.queue ?? { mode: 'redis' as const, connected: false };
  const config = { get: jest.fn((key: string) => (key === 'REDIS_URL' ? 'redis://x' : undefined)) };
  const dataSource = {
    query: jest.fn().mockResolvedValue(dbOk ? [{ '?column?': 1 }] : Promise.reject(new Error('DB caída'))),
  };
  const queue = {
    isDistributed: true,
    health: jest.fn().mockResolvedValue({ ...queueHealth, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 }),
  };
  const svc = new ErpHealthService(config as never, dataSource as never, queue as never);
  return { svc, dataSource, queue };
}

describe('ErpHealthService.ready (F2-04)', () => {
  it('BD responde → ok, con Redis conectado', async () => {
    const { svc } = makeService({ dbOk: true, queue: { mode: 'redis', connected: true } });
    const r = await svc.ready();
    expect(r).toEqual({ ok: true, db: true, queue: { mode: 'redis', connected: true } });
  });

  it('BD responde y Redis caído → ok (Redis es informativo, se sigue vendiendo)', async () => {
    const { svc } = makeService({ dbOk: true, queue: { mode: 'redis', connected: false } });
    const r = await svc.ready();
    expect(r.ok).toBe(true);
    expect(r.db).toBe(true);
    expect(r.queue.connected).toBe(false);
  });

  it('BD caída → ok=false (el controller responde 503)', async () => {
    const { svc, dataSource } = makeService({ dbOk: false });
    const r = await svc.ready();
    expect(dataSource.query).toHaveBeenCalledWith('SELECT 1');
    expect(r.ok).toBe(false);
    expect(r.db).toBe(false);
  });

  it('si queue.health lanza, ready sigue y reporta cola desconectada', async () => {
    const { svc, queue } = makeService({ dbOk: true });
    queue.health.mockRejectedValue(new Error('boom'));
    const r = await svc.ready();
    expect(r.ok).toBe(true);
    expect(r.queue.connected).toBe(false);
  });
});