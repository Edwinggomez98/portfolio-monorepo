import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Claves de idempotencia para POST /erp/orders (Idempotency-Key).
 * Permite que un reintento del cliente tras una respuesta perdida devuelva el
 * pedido ya creado en vez de crear un pedido duplicado.
 */
export class ErpIdempotencyKeys1798761600003 implements MigrationInterface {
  name = 'ErpIdempotencyKeys1798761600003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "erp_idempotency_keys" (
        "key" varchar(120) NOT NULL,
        "scope" varchar(120) NOT NULL,
        "order_id" integer NOT NULL REFERENCES "erp_orders"("id") ON DELETE CASCADE,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        PRIMARY KEY ("scope", "key")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_erp_idempotency_created" ON "erp_idempotency_keys" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_idempotency_keys"`);
  }
}
