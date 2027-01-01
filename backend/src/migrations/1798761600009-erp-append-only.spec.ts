import { ErpAppendOnlyAudit1798761600009 } from './1798761600009-erp-append-only';

function makeQueryRunner(version: string) {
  const queries: string[] = [];
  const queryRunner = {
    query: jest.fn(async (sql: string) => {
      queries.push(sql);
      if (sql.trim() === 'SELECT version() AS version') {
        return [{ version }];
      }
      return [];
    }),
  };
  return { queryRunner: queryRunner as never, queries };
}

describe('ErpAppendOnlyAudit1798761600009', () => {
  const migration = new ErpAppendOnlyAudit1798761600009();

  it('no aplica triggers en pg-mem', async () => {
    const { queryRunner, queries } = makeQueryRunner('PostgreSQL 16.0 (pg-mem)');

    await migration.up(queryRunner);

    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('SELECT version()');
  });

  it('en Postgres crea la función y los triggers para ambas tablas', async () => {
    const { queryRunner, queries } = makeQueryRunner('PostgreSQL 16.4 on x86_64');

    await migration.up(queryRunner);

    const all = queries.join('\n');
    expect(all).toContain('CREATE OR REPLACE FUNCTION "erp_reject_append_only_mutation"');
    expect(all).toContain('BEFORE UPDATE OR DELETE ON "erp_audit_log"');
    expect(all).toContain('BEFORE UPDATE OR DELETE ON "erp_inventory_moves"');
    expect(all).toContain('TRG_erp_audit_log_append_only');
    expect(all).toContain('TRG_erp_inventory_moves_append_only');
  });

  it('down elimina triggers y función en Postgres', async () => {
    const { queryRunner, queries } = makeQueryRunner('PostgreSQL 16.4 on x86_64');

    await migration.down(queryRunner);

    const all = queries.join('\n');
    expect(all).toContain('DROP TRIGGER IF EXISTS "TRG_erp_audit_log_append_only"');
    expect(all).toContain('DROP TRIGGER IF EXISTS "TRG_erp_inventory_moves_append_only"');
    expect(all).toContain('DROP FUNCTION IF EXISTS "erp_reject_append_only_mutation"');
  });

  it('down no hace nada en pg-mem', async () => {
    const { queryRunner, queries } = makeQueryRunner('PostgreSQL 16.0 (pg-mem)');

    await migration.down(queryRunner);

    expect(queries).toHaveLength(1);
  });
});
