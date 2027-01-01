import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F3-01: índices para los listados paginados con orden estable
 * (created_at DESC, id DESC) en pedidos y auditoría (PLAN_REFORMA_ERP §5.4).
 */
export class ErpListIndexes1798761600010 implements MigrationInterface {
  name = 'ErpListIndexes1798761600010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_orders_created_id" ON "erp_orders" ("created_at" DESC, "id" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_audit_log_created_id" ON "erp_audit_log" ("created_at" DESC, "id" DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_erp_audit_log_created_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_erp_orders_created_id"`);
  }
}
