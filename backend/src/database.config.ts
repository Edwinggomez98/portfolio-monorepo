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
import { ErpInitialSchema1798761600000 } from './migrations/1798761600000-erp-initial-schema';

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
];

const MIGRATIONS = [ErpInitialSchema1798761600000];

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

function ensureSslMode(url: string): string {
  const cleaned = url.replace(/[&?]channel_binding=require/g, '');
  if (cleaned.includes('sslmode=')) return cleaned;
  return `${cleaned}${cleaned.includes('?') ? '&' : '?'}sslmode=require`;
}

export function buildTypeOrmConfig(config: ConfigService): TypeOrmModuleOptions {
  const isProd = config.get('NODE_ENV') === 'production';
  const databaseUrl = config.get<string>('DATABASE_URL');
  const synchronizeFlag = config.get<string>('DB_SYNCHRONIZE');
  const synchronize = synchronizeFlag !== undefined ? synchronizeFlag === 'true' : !isProd;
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
    ...(useSsl && { ssl: buildSslOptions(isProd, host) }),
  };
}
