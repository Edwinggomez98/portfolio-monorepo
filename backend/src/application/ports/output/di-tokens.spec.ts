import { AUDIT_LOG } from './audit-log.port';
import { AUDIT_OUTBOX } from './audit-outbox.port';
import { INVENTORY_MOVE_REPOSITORY } from './inventory-repository.port';
import { JOB_QUEUE } from './job-queue.port';
import { LLM_CLIENT } from './llm-client.port';
import { ORDER_REPOSITORY } from './order-repository.port';
import { PASSWORD_HASHER } from './password-hasher.port';
import { PRODUCT_IMPORT_REPOSITORY } from './product-import-repository.port';
import { PRODUCT_REPOSITORY } from './product-repository.port';
import { REPORT_REPOSITORY } from './report-repository.port';
import { SESSION_REPOSITORY } from './session-repository.port';
import { TOKEN_SERVICE } from './token-service.port';
import { USER_REPOSITORY } from './user-repository.port';

describe('tokens de inyección de dependencias', () => {
  const tokens = {
    AUDIT_LOG,
    AUDIT_OUTBOX,
    INVENTORY_MOVE_REPOSITORY,
    JOB_QUEUE,
    LLM_CLIENT,
    ORDER_REPOSITORY,
    PASSWORD_HASHER,
    PRODUCT_IMPORT_REPOSITORY,
    PRODUCT_REPOSITORY,
    REPORT_REPOSITORY,
    SESSION_REPOSITORY,
    TOKEN_SERVICE,
    USER_REPOSITORY,
  };

  it('cada puerto tiene un Symbol propio y distinto', () => {
    const values = Object.values(tokens);
    expect(values.every((token) => typeof token === 'symbol')).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });
});
