import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JOB_QUEUE } from '../../../application/ports/output/job-queue.port';
import { InMemoryQueueAdapter } from '../../adapters/output/queue/in-memory-queue.adapter';
import { BullMqQueueAdapter } from '../../adapters/output/queue/bullmq-queue.adapter';

/**
 * Provee la cola de trabajos del ERP:
 * - REDIS_URL definido → BullMQ (duradero, distribuido, con reintentos).
 * - Sin REDIS_URL → cola en proceso (dev/tests, sin infraestructura).
 *
 * El resto del código depende solo del puerto JOB_QUEUE.
 */
@Global()
@Module({
  providers: [
    {
      provide: JOB_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.get<string>('REDIS_URL');
        if (redisUrl) {
          return new BullMqQueueAdapter(config);
        }
        return new InMemoryQueueAdapter();
      },
    },
  ],
  exports: [JOB_QUEUE],
})
export class ErpQueueModule { }
