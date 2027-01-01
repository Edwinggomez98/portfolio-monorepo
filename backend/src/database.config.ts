import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { DeviceEntity } from './infrastructure/adapters/output/persistence/entities/device.entity';
import { SavedQuoteEntity } from './infrastructure/adapters/output/persistence/entities/saved-quote.entity';
import { ErpUserEntity } from './infrastructure/adapters/output/persistence/entities/erp-user.entity';
import { ErpProductEntity } from './infrastructure/adapters/output/persistence/entities/erp-product.entity';
import { ErpInventoryMoveEntity } from './infrastructure/adapters/output/persistence/entities/erp-inventory-move.entity';
import { ErpOrderEntity } from './infrastructure/adapters/output/persistence/entities/erp-order.entity';
import { ErpOrderItemEntity } from './infrastructure/adapters/output/persistence/entities/erp-order-item.entity';
import { ErpInvoiceEntity } from './infrastructure/adapters/output/persistence/entities/erp-invoice.entity';
import { ErpAuditLogEntity } from './infrastructure/adapters/output/persistence/entities/erp-audit-log.entity';
import { ErpJobRunEntity } from './infrastructure/adapters/output/persistence/entities/erp-job-run.entity';
import { ErpAuditOutboxEntity } from './infrastructure/adapters/output/persistence/entities/erp-audit-outbox.entity';
import { ErpIdempotencyKeyEntity } from './infrastructure/adapters/output/persistence/entities/erp-idempotency-key.entity';
import { ErpImportJobEntity } from './infrastructure/adapters/output/persistence/entities/erp-import-job.entity';
import { ErpSessionEntity } from './infrastructure/adapters/output/persistence/entities/erp-session.entity';
import { ErpInitialSchema1798761600000 } from './migrations/1798761600000-erp-initial-schema';
import { ErpAuditEventId1798761600001 } from './migrations/1798761600001-erp-audit-event-id';
import { ErpAuditOutbox1798761600002 } from './migrations/1798761600002-erp-audit-outbox';
import { ErpIdempotencyKeys1798761600003 } from './migrations/1798761600003-erp-idempotency-keys';
import { ErpImportJobs1798761600004 } from './migrations/1798761600004-erp-import-jobs';
import { ErpImportJobRows1798761600005 } from './migrations/1798761600005-erp-import-job-rows';
import { PublicTables1798761600006 } from './migrations/1798761600006-public-tables';
import { ErpIdempotencyRequestHash1798761600007 } from './migrations/1798761600007-erp-idempotency-request-hash';
import { ErpSessions1798761600008 } from './migrations/1798761600008-erp-sessions';
import { ErpAppendOnlyAudit1798761600009 } from './migrations/1798761600009-erp-append-only';
import { ErpListIndexes1798761600010 } from './migrations/1798761600010-erp-list-indexes';

const ENTITIES = [
  DeviceEntity,
  SavedQuoteEntity,
  ErpUserEntity,
  ErpProductEntity,
  ErpInventoryMoveEntity,
  ErpOrderEntity,
  ErpOrderItemEntity,
  ErpInvoiceEntity,
  ErpAuditLogEntity,
  ErpJobRunEntity,
  ErpAuditOutboxEntity,
  ErpIdempotencyKeyEntity,
  ErpImportJobEntity,
  ErpSessionEntity,
];

const MIGRATIONS = [
  ErpInitialSchema1798761600000,
  ErpAuditEventId1798761600001,
  ErpAuditOutbox1798761600002,
  ErpIdempotencyKeys1798761600003,
  ErpImportJobs1798761600004,
  ErpImportJobRows1798761600005,
  PublicTables1798761600006,
  ErpIdempotencyRequestHash1798761600007,
  ErpSessions1798761600008,
  ErpAppendOnlyAudit1798761600009,
  ErpListIndexes1798761600010,
];

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1';
}

function buildSslOptions(isProd: boolean, host?: string) {
  const isLocal = host ? isLocalHost(host) : false;
  if (!isProd && isLocal) {
    return { rejectUnauthorized: false } as const;
  }
  return { rejectUnauthorized: true } as const;
}

/**
 * Opciones del pool de `pg`: límites y timeouts configurables para evitar que
 * peticiones lentas o colas acumuladas agoten las conexiones (carga multi-host).
 */
function buildPoolOptions(config: ConfigService): Record<string, unknown> {
  return {
    max: Number(config.get('DB_POOL_MAX') ?? 20),
    idleTimeoutMillis: Number(config.get('DB_IDLE_TIMEOUT_MS') ?? 30_000),
    connectionTimeoutMillis: Number(config.get('DB_CONNECTION_TIMEOUT_MS') ?? 5_000),
    // Corta consultas colgadas antes de que el proxy (Render ~100 s) las mate.
    // La importación masiva abre transacciones por lotes; el worker usa
    // SET LOCAL statement_timeout para sus chunks (ver ProductsBulkImporter).
    statement_timeout: Number(config.get('DB_STATEMENT_TIMEOUT_MS') ?? 15_000),
    query_timeout: Number(config.get('DB_QUERY_TIMEOUT_MS') ?? 15_000),
  };
}

function ensureSslMode(url: string): string {
  const cleaned = url.replace(/[&?]channel_binding=require/g, '');
  if (cleaned.includes('sslmode=')) return cleaned;
  return `${cleaned}${cleaned.includes('?') ? '&' : '?'}sslmode=require`;
}

export function buildTypeOrmConfig(config: ConfigService): TypeOrmModuleOptions {
  const isProd = config.get('NODE_ENV') === 'production';
  const databaseUrl = config.get<string>('DATABASE_URL');
  const synchronizeFlag = config.get<string>('DB_SYNCHRONIZE');
  // H5: synchronize es opt-in (DB_SYNCHRONIZE=true) en TODOS los entornos.
  // El esquema se crea siempre por migraciones.
  const synchronize = synchronizeFlag === 'true';
  const loggingFlag = config.get<string>('DB_LOGGING');
  const logging = loggingFlag !== undefined ? loggingFlag === 'true' : !isProd;

  if (databaseUrl) {
    const url = ensureSslMode(databaseUrl);
    return {
      type: 'postgres',
      url,
      entities: ENTITIES,
      migrations: MIGRATIONS,
      migrationsRun: true,
      migrationsTableName: 'erp_migrations',
      synchronize,
      logging,
      ssl: buildSslOptions(isProd),
      extra: buildPoolOptions(config),
    };
  }

  const host = config.get('DB_HOST', 'localhost');
  const useSsl =
    config.get('DB_SSL') === 'true' ||
    !isLocalHost(host) ||
    host.includes('neon.tech');

  return {
    type: 'postgres',
    host,
    port:     config.get<number>('DB_PORT', 5432),
    username: config.get('DB_USERNAME', 'postgres'),
    password: config.get('DB_PASSWORD', 'postgres'),
    database: config.get('DB_NAME', 'portfolio_db'),
    entities: ENTITIES,
    migrations: MIGRATIONS,
    migrationsRun: true,
    migrationsTableName: 'erp_migrations',
    synchronize,
    logging,
    extra: buildPoolOptions(config),
    ...(useSsl && { ssl: buildSslOptions(isProd, host) }),
  };
}
