  import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Crea `devices` y `saved_quotes`, que antes dependían de `synchronize`
 * (H4: en una BD nueva con NODE_ENV=production daban 500 porque no existían).
 * Idempotente con CREATE TABLE IF NOT EXISTS: en una BD existente no se pierde
 * ninguna fila. Usa gen_random_uuid() (no uuid-ossp) para no requerir la
 * extensión `uuid-ossp` (pg-mem también lo soporta).
 */
export class PublicTables1798761600006 implements MigrationInterface {
  name = 'PublicTables1798761600006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "devices" (
        "id" SERIAL PRIMARY KEY,
        "brand" varchar(100) NOT NULL,
        "model" varchar(200) NOT NULL,
        "type" varchar(20) NOT NULL DEFAULT 'smartphone',
        "year" varchar(4),
        "ram" varchar(20),
        "storage" varchar(20),
        "os" varchar(50),
        "chipset" varchar(80),
        "price" varchar(30)
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_devices_brand" ON "devices" ("brand")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_devices_model" ON "devices" ("model")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "saved_quotes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "quote_number" varchar(30) NOT NULL,
        "item_count" integer NOT NULL DEFAULT 0,
        "subtotal" numeric(12,2) NOT NULL DEFAULT 0,
        "tax_rate" numeric(5,2) NOT NULL DEFAULT 0,
        "total" numeric(12,2) NOT NULL DEFAULT 0,
        "currency" varchar(5) NOT NULL DEFAULT 'USD',
        "notes" text,
        "valid_until" date,
        "items_snapshot" jsonb NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "saved_quotes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "devices"`);
  }
}