import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErpInventoryMoveEntity } from '../entities/erp-inventory-move.entity';
import { InventoryMoveRepository } from '../../../../../application/ports/output/inventory-repository.port';
import { InventoryMove, InventoryMoveType } from '../../../../../domain/models/inventory-move.model';

@Injectable()
export class TypeOrmInventoryMoveRepository implements InventoryMoveRepository {
  constructor(
    @InjectRepository(ErpInventoryMoveEntity)
    private readonly repo: Repository<ErpInventoryMoveEntity>,
  ) {}

  async findByProduct(productId: number): Promise<InventoryMove[]> {
    const rows = await this.repo.find({
      where: { productId },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    return rows.map((r) => this.toDomain(r));
  }

  async findRecent(limit = 100): Promise<InventoryMove[]> {
    const rows = await this.repo.find({ order: { createdAt: 'DESC' }, take: limit });
    return rows.map((r) => this.toDomain(r));
  }

  private toDomain(row: ErpInventoryMoveEntity): InventoryMove {
    return {
      id: row.id,
      productId: row.productId,
      type: row.type as InventoryMoveType,
      qty: row.qty,
      reason: row.reason,
      refOrderId: row.refOrderId,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    };
  }
}
