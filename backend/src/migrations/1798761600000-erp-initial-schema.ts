import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Esquema inicial del ERP (ERP.md §4).
 * Se crea con SQL explícito en lugar de `synchronize` para que la demo
 * funcione igual en local y en producción.
 */
export class ErpInitialSchema1798761600000 implements MigrationInterface {
  name = 'ErpInitialSchema1798761600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_users" (
        "id" SERIAL PRIMARY KEY,
        "email" varchar(180) NOT NULL UNIQUE,
        "password_hash" varchar(255) NOT NULL,
        "role" varchar(20) NOT NULL DEFAULT 'seller',
        "active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_products" (
        "id" SERIAL PRIMARY KEY,
        "sku" varchar(40) NOT NULL UNIQUE,
        "name" varchar(200) NOT NULL,
        "description" text,
        "price_cents" integer NOT NULL CHECK ("price_cents" >= 0),
        "stock" integer NOT NULL DEFAULT 0 CHECK ("stock" >= 0),
        "min_stock" integer NOT NULL DEFAULT 0 CHECK ("min_stock" >= 0),
        "archived_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_orders" (
        "id" SERIAL PRIMARY KEY,
        "customer_name" varchar(200) NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'PENDING',
        "total_cents" integer NOT NULL DEFAULT 0 CHECK ("total_cents" >= 0),
        "created_by" integer NOT NULL REFERENCES "erp_users"("id"),
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_orders_status" ON "erp_orders" ("status")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_order_items" (
        "id" SERIAL PRIMARY KEY,
        "order_id" integer NOT NULL REFERENCES "erp_orders"("id") ON DELETE CASCADE,
        "product_id" integer NOT NULL REFERENCES "erp_products"("id"),
        "qty" integer NOT NULL CHECK ("qty" > 0),
        "unit_price_cents" integer NOT NULL CHECK ("unit_price_cents" >= 0),
        "line_total_cents" integer NOT NULL CHECK ("line_total_cents" >= 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_order_items_order" ON "erp_order_items" ("order_id")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_inventory_moves" (
        "id" SERIAL PRIMARY KEY,
        "product_id" integer NOT NULL REFERENCES "erp_products"("id"),
        "type" varchar(3) NOT NULL CHECK ("type" IN ('IN', 'OUT')),
        "qty" integer NOT NULL CHECK ("qty" > 0),
        "reason" varchar(120) NOT NULL,
        "ref_order_id" integer REFERENCES "erp_orders"("id"),
        "created_by" integer NOT NULL REFERENCES "erp_users"("id"),
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_inventory_moves_product" ON "erp_inventory_moves" ("product_id")`);

    await queryRunner.query(`CREATE SEQUENCE IF NOT EXISTS "erp_invoice_number_seq" START 1 INCREMENT 1`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_invoices" (
        "id" SERIAL PRIMARY KEY,
        "order_id" integer NOT NULL UNIQUE REFERENCES "erp_orders"("id"),
        "number" integer NOT NULL UNIQUE,
        "subtotal_cents" integer NOT NULL CHECK ("subtotal_cents" >= 0),
        "tax_cents" integer NOT NULL CHECK ("tax_cents" >= 0),
        "total_cents" integer NOT NULL CHECK ("total_cents" >= 0),
        "tax_rate_bps" integer NOT NULL CHECK ("tax_rate_bps" >= 0),
        "issued_at" date NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_audit_log" (
        "id" SERIAL PRIMARY KEY,
        "user_id" integer NOT NULL REFERENCES "erp_users"("id"),
        "action" varchar(60) NOT NULL,
        "entity" varchar(60) NOT NULL,
        "entity_id" integer,
        "payload_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_audit_log_user" ON "erp_audit_log" ("user_id")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_audit_log_created" ON "erp_audit_log" ("created_at")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_job_runs" (
        "id" SERIAL PRIMARY KEY,
        "job_name" varchar(60) NOT NULL,
        "started_at" TIMESTAMP NOT NULL DEFAULT now(),
        "finished_at" TIMESTAMP,
        "status" varchar(20) NOT NULL DEFAULT 'RUNNING',
        "error" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_erp_job_runs_job" ON "erp_job_runs" ("job_name")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_job_runs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_audit_log"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_invoices"`);
    await queryRunner.query(`DROP SEQUENCE IF EXISTS "erp_invoice_number_seq"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_inventory_moves"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_order_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_orders"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_products"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_users"`);
  }
}
