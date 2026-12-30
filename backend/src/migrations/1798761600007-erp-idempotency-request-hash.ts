import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F0-04: guarda el hash SHA-256 del cuerpo de la petición para detectar
 * reutilización de la misma Idempotency-Key con datos distintos (→ 422).
 * NULL = fila antigua anterior a esta migración.
 */
export class ErpIdempotencyRequestHash1798761600007 implements MigrationInterface {
  name = 'ErpIdempotencyRequestHash1798761600007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "erp_idempotency_keys" ADD COLUMN IF NOT EXISTS "request_hash" char(64)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "erp_idempotency_keys" DROP COLUMN IF EXISTS "request_hash"`,
    );
  }
}