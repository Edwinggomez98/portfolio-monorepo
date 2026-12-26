import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Filas crudas de cada job de importación (staging).
 * Se guardan para que el worker (BullMQ / cola en memoria) procese el lote
 * sin depender de la memoria del proceso HTTP: si el backend se reinicia a
 * mitad de una importación de 60.000 productos, el job sigue en la DB.
 * `link` guarda el hipervínculo original (hoja/fila/celda del XLSX) para
 * señalar la fila exacta en el reporte de errores.
 */
export class ErpImportJobRows1798761600005 implements MigrationInterface {
  name = 'ErpImportJobRows1798761600005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_import_job_rows" (
        "id" SERIAL PRIMARY KEY,
        "job_id" integer NOT NULL REFERENCES "erp_import_jobs"("id") ON DELETE CASCADE,
        "idx" integer NOT NULL,
        "sku" varchar(40),
        "name" varchar(200),
        "description" text,
        "price_cents" integer,
        "stock" integer,
        "min_stock" integer,
        "link" jsonb
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_import_job_rows_job" ON "erp_import_job_rows" ("job_id", "idx")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_import_job_rows"`);
  }
}
