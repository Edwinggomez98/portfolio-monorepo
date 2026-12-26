import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Añade `event_id` a erp_audit_log para que los jobs de auditoría encolados
 * en BullMQ sean idempotentes ante reintentos (at-least-once delivery).
 */
export class ErpAuditEventId1798761600001 implements MigrationInterface {
  name = 'ErpAuditEventId1798761600001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "erp_audit_log" ADD COLUMN IF NOT EXISTS "event_id" varchar(100)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_erp_audit_log_event_id" ON "erp_audit_log" ("event_id") WHERE "event_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_erp_audit_log_event_id"`);
    await queryRunner.query(`ALTER TABLE "erp_audit_log" DROP COLUMN IF EXISTS "event_id"`);
  }
}
