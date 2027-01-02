import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { ErpQueueModule } from './erp-queue.module';
import { ErpUserEntity } from '../../adapters/output/persistence/entities/erp-user.entity';
import { ErpProductEntity } from '../../adapters/output/persistence/entities/erp-product.entity';
import { ErpInventoryMoveEntity } from '../../adapters/output/persistence/entities/erp-inventory-move.entity';
import { ErpOrderEntity } from '../../adapters/output/persistence/entities/erp-order.entity';
import { ErpOrderItemEntity } from '../../adapters/output/persistence/entities/erp-order-item.entity';
import { ErpInvoiceEntity } from '../../adapters/output/persistence/entities/erp-invoice.entity';
import { ErpAuditLogEntity } from '../../adapters/output/persistence/entities/erp-audit-log.entity';
import { ErpJobRunEntity } from '../../adapters/output/persistence/entities/erp-job-run.entity';
import { ErpAuditOutboxEntity } from '../../adapters/output/persistence/entities/erp-audit-outbox.entity';
import { ErpIdempotencyKeyEntity } from '../../adapters/output/persistence/entities/erp-idempotency-key.entity';
import { ErpImportJobEntity } from '../../adapters/output/persistence/entities/erp-import-job.entity';
import { ErpSessionEntity } from '../../adapters/output/persistence/entities/erp-session.entity';
import { TypeOrmSessionRepository } from '../../adapters/output/persistence/repositories/erp-session.repository';

import { SESSION_REPOSITORY } from '../../../application/ports/output/session-repository.port';
import { TypeOrmUserRepository } from '../../adapters/output/persistence/repositories/erp-user.repository';
import { TypeOrmProductRepository } from '../../adapters/output/persistence/repositories/erp-product.repository';
import { TypeOrmInventoryMoveRepository } from '../../adapters/output/persistence/repositories/erp-inventory-move.repository';
import { TypeOrmOrderRepository } from '../../adapters/output/persistence/repositories/erp-order.repository';
import { TypeOrmAuditLogRepository } from '../../adapters/output/persistence/repositories/erp-audit-log.repository';
import { TypeOrmReportRepository } from '../../adapters/output/persistence/repositories/erp-report.repository';
import { TypeOrmProductImportRepository } from '../../adapters/output/persistence/repositories/erp-product-import.repository';
import { BcryptPasswordHasher } from '../../adapters/output/security/bcrypt-hasher.adapter';
import { JwtAccessTokenService } from '../../adapters/output/security/jwt-token.adapter';

import { USER_REPOSITORY } from '../../../application/ports/output/user-repository.port';
import { PRODUCT_REPOSITORY } from '../../../application/ports/output/product-repository.port';
import { PRODUCT_IMPORT_REPOSITORY } from '../../../application/ports/output/product-import-repository.port';
import { INVENTORY_MOVE_REPOSITORY } from '../../../application/ports/output/inventory-repository.port';
import { ORDER_REPOSITORY } from '../../../application/ports/output/order-repository.port';
import { REPORT_REPOSITORY } from '../../../application/ports/output/report-repository.port';
import { AUDIT_LOG } from '../../../application/ports/output/audit-log.port';
import { AUDIT_OUTBOX } from '../../../application/ports/output/audit-outbox.port';
import { PASSWORD_HASHER } from '../../../application/ports/output/password-hasher.port';
import { TOKEN_SERVICE } from '../../../application/ports/output/token-service.port';
import { LLM_CLIENT } from '../../../application/ports/output/llm-client.port';
import { OpenAiCompatibleLlmClient } from '../../adapters/output/llm/openai-compatible-llm.adapter';

import { LoginUseCase } from '../../../application/use-cases/auth/login.use-case';
import { RefreshUseCase } from '../../../application/use-cases/auth/refresh.use-case';
import { ProductsUseCase } from '../../../application/use-cases/catalog/products.use-case';
import { OrdersUseCase } from '../../../application/use-cases/orders/orders.use-case';
import { AuditUseCase } from '../../../application/use-cases/audit/audit.use-case';
import { ReportsUseCase } from '../../../application/use-cases/reports/reports.use-case';
import { AssistantUseCase } from '../../../application/use-cases/assistant/assistant.use-case';
import { AssistantConfirmUseCase } from '../../../application/use-cases/assistant/assistant-confirm.use-case';
import { AssistantRateLimiter } from '../../../application/use-cases/assistant/assistant-rate-limiter';

import { ErpAuthGuard } from '../../guards/erp-auth.guard';
import { ErpAuthController } from './erp-auth.controller';
import { ErpProductsController } from './erp-products.controller';
import { ErpProductsBulkController } from './erp-products-bulk.controller';
import { ErpProductsBulkService } from './erp-products.bulk.service';
import { ErpOrdersController } from './erp-orders.controller';
import { ErpInvoicesController } from './erp-invoices.controller';
import { ErpAuditController } from './erp-audit.controller';
import { ErpReportsController } from './erp-reports.controller';
import { ErpAssistantController } from './erp-assistant.controller';
import { ErpAuditQueueService } from './erp-audit-queue.service';
import { ErpAuditOutboxRepository } from './erp-audit-outbox.repository';
import { ErpHealthController } from './erp-health.controller';
import { ErpHealthService } from './erp-health.service';
import { ErpResetService } from './erp-reset.service';
import { ErpResetController } from './erp-reset.controller';

const ENTITIES = [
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

@Module({
  imports: [TypeOrmModule.forFeature(ENTITIES), JwtModule.register({}), ErpQueueModule],
  controllers: [
    ErpAuthController,
    ErpProductsBulkController,
    ErpProductsController,
    ErpOrdersController,
    ErpInvoicesController,
    ErpAuditController,
    ErpReportsController,
    ErpAssistantController,
    ErpResetController,
    ErpHealthController,
  ],
  providers: [
    { provide: USER_REPOSITORY, useClass: TypeOrmUserRepository },
    { provide: PRODUCT_REPOSITORY, useClass: TypeOrmProductRepository },
    { provide: PRODUCT_IMPORT_REPOSITORY, useClass: TypeOrmProductImportRepository },
    { provide: INVENTORY_MOVE_REPOSITORY, useClass: TypeOrmInventoryMoveRepository },
    { provide: ORDER_REPOSITORY, useClass: TypeOrmOrderRepository },
    { provide: REPORT_REPOSITORY, useClass: TypeOrmReportRepository },
    { provide: AUDIT_LOG, useClass: TypeOrmAuditLogRepository },
    { provide: AUDIT_OUTBOX, useClass: ErpAuditOutboxRepository },
    { provide: PASSWORD_HASHER, useClass: BcryptPasswordHasher },
    { provide: TOKEN_SERVICE, useClass: JwtAccessTokenService },
    { provide: SESSION_REPOSITORY, useClass: TypeOrmSessionRepository },
    { provide: LLM_CLIENT, useClass: OpenAiCompatibleLlmClient },
    AssistantRateLimiter,
    LoginUseCase,
    RefreshUseCase,
    ProductsUseCase,
    ErpProductsBulkService,
    OrdersUseCase,
    AuditUseCase,
    ReportsUseCase,
    AssistantUseCase,
    AssistantConfirmUseCase,
    ErpAuthGuard,
    ErpAuditQueueService,
    ErpHealthService,
    ErpResetService,
    // F2-04: tras el commit de pedidos, avisar al relay (kick) sin acoplar el
    // repositorio al servicio de cola. Se engancha al instanciar el grafo.
    {
      provide: 'ERP_ORDER_AUDIT_KICK',
      inject: [ORDER_REPOSITORY, ErpAuditQueueService],
      useFactory: (repo: unknown, audit: ErpAuditQueueService) => {
        const target = repo as { auditKick?: () => void };
        target.auditKick = () => audit.kick();
        return true;
      },
    },
  ],
  exports: [
    USER_REPOSITORY,
    PASSWORD_HASHER,
    SESSION_REPOSITORY,
    ErpResetService,
  ],
})
export class ErpModule { }
