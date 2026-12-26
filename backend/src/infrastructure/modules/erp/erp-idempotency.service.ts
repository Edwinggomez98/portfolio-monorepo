import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErpIdempotencyKeyEntity } from '../../adapters/output/persistence/entities/erp-idempotency-key.entity';

export interface IdempotentResult<T> {
  /** true si la respuesta viene de un reintento (pedido ya existente). */
  replayed: boolean;
  value: T;
}

/**
 * Idempotencia HTTP mediante cabecera Idempotency-Key.
 * - `findOrderId(scope, key)`: devuelve el orderId ya creado con esa clave (si existe).
 * - `remember(scope, key, orderId)`: guarda la clave (unique → race-safe).
 *
 * El flujo completo (check + create + remember) ocurre dentro de la misma
 * transacción en TypeOrmOrderRepository.createAtomically para que dos
 * reintentos concurrentes no creen dos pedidos.
 */
@Injectable()
export class ErpIdempotencyService {
  constructor(
    @InjectRepository(ErpIdempotencyKeyEntity)
    private readonly repo: Repository<ErpIdempotencyKeyEntity>,
  ) { }

  async findOrderId(scope: string, key: string): Promise<number | null> {
    const row = await this.repo.findOne({ where: { scope, key } });
    return row ? row.orderId : null;
  }

  async remember(scope: string, key: string, orderId: number): Promise<void> {
    await this.repo.save(this.repo.create({ scope, key, orderId }));
  }
}
