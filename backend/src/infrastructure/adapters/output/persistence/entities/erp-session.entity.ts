import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/**
 * Sesión de usuario del ERP (ERP.md §5.1).
 * Almacena el hash SHA-256 del refresh token (nunca el token en claro),
 * el hash anterior para la ventana de carrera de rotación y la fecha de
 * expiración (7 días, no se prolonga).
 */
@Entity('erp_sessions')
export class ErpSessionEntity {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Index()
  @Column({ type: 'int', name: 'user_id' })
  userId: number;

  @Column({ type: 'char', length: 64, name: 'refresh_hash' })
  refreshHash: string;

  @Column({ type: 'char', length: 64, name: 'previous_hash', nullable: true })
  previousHash: string | null;

  @Column({ type: 'timestamptz', name: 'rotated_at', nullable: true })
  rotatedAt: Date | null;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', name: 'revoked_at', nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
