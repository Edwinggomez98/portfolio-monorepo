import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type ImportJobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'DONE_WITH_ERRORS' | 'FAILED';
export type ImportJobMode = 'all_or_nothing' | 'valid_only';

/**
 * Estado de un job de importación masiva de productos.
 * El endpoint de subida (POST /erp/products/bulk) persiste el LOTE aquí
 * (dentro de la transacción) y encola el procesamiento en BullMQ. El worker
 * avanza `processed_rows` para que el frontend muestre progreso real aun con
 * 60.000 filas (el request HTTP nunca espera la inserción).
 */
@Entity('erp_import_jobs')
export class ErpImportJobEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: ImportJobStatus;

  @Column({ type: 'varchar', length: 20, name: 'mode', default: 'all_or_nothing' })
  mode: ImportJobMode;

  @Column({ type: 'varchar', length: 200, name: 'file_name', nullable: true })
  fileName: string | null;

  @Column({ type: 'int', name: 'total_rows', default: 0 })
  totalRows: number;

  @Column({ type: 'int', name: 'processed_rows', default: 0 })
  processedRows: number;

  @Column({ type: 'int', name: 'inserted_rows', default: 0 })
  insertedRows: number;

  @Column({ type: 'int', name: 'skipped_rows', default: 0 })
  skippedRows: number;

  @Column({ type: 'int', name: 'invalid_rows', default: 0 })
  invalidRows: number;

  /** Primeras filas con error (máx. 100) para depurar sin guardar el archivo. */
  @Column({ type: 'jsonb', name: 'errors_json', default: [] })
  errorsJson: Array<Record<string, unknown>>;

  @Column({ type: 'varchar', length: 100, name: 'event_id', nullable: true, unique: true })
  eventId: string | null;

  @Column({ type: 'int', name: 'created_by' })
  createdBy: number;

  @Column({ type: 'text', name: 'error', nullable: true })
  error: string | null;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @Column({ type: 'timestamp', name: 'started_at', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'timestamp', name: 'finished_at', nullable: true })
  finishedAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
