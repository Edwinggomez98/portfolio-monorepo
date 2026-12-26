import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildTypeOrmConfig } from './database.config';
import { ApiKeyGuard } from './infrastructure/guards/api-key.guard';
import { DevicesModule } from './infrastructure/modules/devices/devices.module';
import { SavedQuotesModule } from './infrastructure/modules/saved-quotes/saved-quotes.module';
import { ErpModule } from './infrastructure/modules/erp/erp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        // Límite global configurable: con 50 hosts concurrentes detrás de una
        // misma IP/NAT, 60/min era demasiado bajo. Se puede subir por env.
        limit: Number(process.env.RATE_LIMIT_MAX ?? 60),
      },
    ]),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => buildTypeOrmConfig(config),
    }),
    DevicesModule,
    SavedQuotesModule,
    ErpModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
  ],
})
export class AppModule {}
