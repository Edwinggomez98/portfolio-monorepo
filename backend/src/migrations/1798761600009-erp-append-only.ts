import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F2-08: auditoría append-only.
 *
 * Añade un trigger `BEFORE UPDATE OR DELETE` a `erp_audit_log` y
 * `erp_inventory_moves` que rechaza cualquier modificación o borrado de filas.
 * `TRUNCATE` no dispara triggers de fila, así que el reset sigue funcionando.
 *
 * En `pg-mem` los triggers plpgsql no están soportados: la migración detecta
 * el motor con `SELECT version()` y no hace nada. En Postgres real aplica los
 * triggers. Un propietario de la base de datos aún puede desactivarlos
 * (`ALTER TABLE ... DISABLE TRIGGER`), por lo que es append-only para la
 * aplicación, no inmutable ante un administrador (ver ERP.md §7).
 */
const TABLES = ['erp_audit_log', 'erp_inventory_moves'] as const;
const FUNCTION_NAME = 'erp_reject_append_only_mutation';

function triggerName(table: string): string {
  return `TRG_${table}_append_only`;
}

async function isPgMem(queryRunner: QueryRunner): Promise<boolean> {
  const rows: Array<{ version?: string }> = await queryRunner.query(
    'SELECT version() AS version',
  );
  return String(rows?.[0]?.version ?? '').includes('pg-mem');
}

export class ErpAppendOnlyAudit1798761600009 implements MigrationInterface {
  name = 'ErpAppendOnlyAudit1798761600009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await isPgMem(queryRunner)) return;

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "${FUNCTION_NAME}"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'La tabla % es append-only: % no está permitido', TG_TABLE_NAME, TG_OP
          USING ERRCODE = '42501';
      END;
      $$ LANGUAGE plpgsql
    `);

    for (const table of TABLES) {
      await queryRunner.query(
        `DROP TRIGGER IF EXISTS "${triggerName(table)}" ON "${table}"`,
      );
      await queryRunner.query(`
        CREATE TRIGGER "${triggerName(table)}"
          BEFORE UPDATE OR DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "${FUNCTION_NAME}"()
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await isPgMem(queryRunner)) return;

    for (const table of TABLES) {
      await queryRunner.query(
        `DROP TRIGGER IF EXISTS "${triggerName(table)}" ON "${table}"`,
      );
    }
    await queryRunner.query(`DROP FUNCTION IF EXISTS "${FUNCTION_NAME}"()`);
  }
}
