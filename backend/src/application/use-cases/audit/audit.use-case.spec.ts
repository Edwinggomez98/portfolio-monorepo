import { AuditUseCase } from './audit.use-case';
import { AuditLogRecord } from '../../ports/output/audit-log.port';

const makeRecord = (id = 1): AuditLogRecord => ({
  id,
  userId: 1,
  action: 'LOGIN',
  entity: 'user',
  entityId: 1,
  payloadJson: {},
  createdAt: new Date('2026-12-30T10:00:00Z'),
});

describe('AuditUseCase', () => {
  it('lista auditoría delegando en el repositorio con paginación', async () => {
    const audit = { findPage: jest.fn() };
    const useCase = new AuditUseCase(audit as never);
    audit.findPage.mockResolvedValue({ items: [makeRecord(7)], total: 250 });

    await expect(useCase.list({ limit: 50, offset: 100 })).resolves.toEqual({
      items: [expect.objectContaining({ id: 7 })],
      total: 250,
    });
    expect(audit.findPage).toHaveBeenCalledWith({ limit: 50, offset: 100 });
  });

  it('usa opciones vacías por defecto', async () => {
    const audit = { findPage: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    const useCase = new AuditUseCase(audit as never);

    await useCase.list();

    expect(audit.findPage).toHaveBeenCalledWith({});
  });
});
