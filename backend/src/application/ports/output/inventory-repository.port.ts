import { InventoryMove, InventoryMoveType } from '../../../domain/models/inventory-move.model';

export const INVENTORY_MOVE_REPOSITORY = Symbol('INVENTORY_MOVE_REPOSITORY');

export interface CreateInventoryMoveInput {
  productId: number;
  type: InventoryMoveType;
  qty: number;
  reason: string;
  refOrderId?: number | null;
  createdBy: number;
}

export interface InventoryMoveRepository {
  findByProduct(productId: number): Promise<InventoryMove[]>;
  findRecent(limit?: number): Promise<InventoryMove[]>;
}
