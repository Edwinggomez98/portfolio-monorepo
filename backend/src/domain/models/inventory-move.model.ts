export type InventoryMoveType = 'IN' | 'OUT';

/**
 * Movimiento de inventario. Es un registro inmutable: solo se crea, nunca se edita
 * ni se borra individualmente (el reset de demo trunca la tabla completa).
 */
export interface InventoryMove {
  id: number;
  productId: number;
  type: InventoryMoveType;
  qty: number;
  reason: string;
  refOrderId: number | null;
  createdBy: number;
  createdAt: Date;
}
