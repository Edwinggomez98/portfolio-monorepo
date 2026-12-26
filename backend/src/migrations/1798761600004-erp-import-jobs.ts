import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tabla de jobs de importación masiva de productos (XLSX/CSV).
 * El lote se guarda aquí y el worker (BullMQ / cola en memoria) procesa las
 * filas en chunks, actualizando el progreso para el polling del frontend.
 */
export class ErpImportJobs1798761600004 implements MigrationInterface {
  name = 'ErpImportJobs1798761600004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_import_jobs" (
        "id" SERIAL PRIMARY KEY,
        "status" varchar(20) NOT NULL DEFAULT 'PENDING',
        "mode" varchar(20) NOT NULL DEFAULT 'all_or_nothing',
        "file_name" varchar(200),
        "total_rows" integer NOT NULL DEFAULT 0,
        "processed_rows" integer NOT NULL DEFAULT 0,
        "inserted_rows" integer NOT NULL DEFAULT 0,
        "skipped_rows" integer NOT NULL DEFAULT 0,
        "invalid_rows" integer NOT NULL DEFAULT 0,
        "errors_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "event_id" varchar(100) UNIQUE,
        "created_by" integer NOT NULL,
        "error" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "started_at" TIMESTAMP,
        "finished_at" TIMESTAMP,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_import_jobs_status" ON "erp_import_jobs" ("status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_import_jobs_created" ON "erp_import_jobs" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_import_jobs"`);
  }
}
