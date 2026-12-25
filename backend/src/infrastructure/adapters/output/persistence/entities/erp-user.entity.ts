import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type ErpRole = 'admin' | 'seller';

/**
 * Usuario del ERP. La contraseña siempre se guarda hasheada (bcrypt).
 * Regla de oro: nunca en texto plano, ni siquiera en demo (ver ERP.md §6).
 */
@Entity('erp_users')
export class ErpUserEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 180, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 255, name: 'password_hash' })
  passwordHash: string;

  /** 'admin' | 'seller' */
  @Column({ type: 'varchar', length: 20, default: 'seller' })
  role: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
