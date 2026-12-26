import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tabla outbox de auditoría (patrón transactional outbox).
 * Insertar aquí dentro de la transacción de negocio garantiza cero pérdida
 * de auditoría ante una caída del proceso justo después del commit.
 */
export class ErpAuditOutbox1798761600002 implements MigrationInterface {
  name = 'ErpAuditOutbox1798761600002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_audit_outbox" (
        "id" SERIAL PRIMARY KEY,
        "event_id" varchar(100) NOT NULL UNIQUE,
        "user_id" integer NOT NULL,
        "action" varchar(60) NOT NULL,
        "entity" varchar(60) NOT NULL,
        "entity_id" integer,
        "payload_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "sent_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_audit_outbox_created" ON "erp_audit_outbox" ("created_at")`,
    );
    // Índice parcial para el relay: solo filas pendientes.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_audit_outbox_pending" ON "erp_audit_outbox" ("id") WHERE "sent_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_audit_outbox"`);
  }
}
