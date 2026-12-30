import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F1-01: crea la tabla `erp_sessions` para sesiones con cookies httpOnly
 * (ERP.md §5.1). La sesión almacena el hash SHA-256 del refresh token,
 * nunca el token en claro.
 *
 * `erp_idempotency_keys.request_hash` ya existe desde la migración 007.
 */
export class ErpSessions1798761600008 implements MigrationInterface {
  name = 'ErpSessions1798761600008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "erp_sessions" (
        "id" uuid PRIMARY KEY,
        "user_id" integer NOT NULL REFERENCES "erp_users"(id) ON DELETE CASCADE,
        "refresh_hash" char(64) NOT NULL,
        "previous_hash" char(64),
        "rotated_at" timestamptz,
        "expires_at" timestamptz NOT NULL,
        "revoked_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_erp_sessions_user_id" ON "erp_sessions" ("user_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "erp_sessions"`);
  }
}
