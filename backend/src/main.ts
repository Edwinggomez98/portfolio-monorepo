// F2-05: la telemetría se carga PRIMERO (antes de Nest, TypeORM y BullMQ) para
// que las instrumentaciones de http/express/pg/ioredis parcheen los módulos al
// importarse. Sin OTEL_EXPORTER_OTLP_ENDPOINT no hace nada.
import { startTelemetry } from './telemetry';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  // Noop sin OTEL_EXPORTER_OTLP_ENDPOINT: no crea exporters ni providers.
  const telemetry = startTelemetry();
  // La configuración HTTP (prefijo, helmet, pipes, filtro, CORS y body parser)
  // vive en app.setup.ts y se comparte con scripts/verify-erp.js. El body parser
  // (BODY_LIMIT, por defecto 40mb) debe aplicarse antes de crear la app para que
  // Nest no registre su parser por defecto de 100 KB.
  const bodyLimit = process.env.BODY_LIMIT || '40mb';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  const isProd = process.env.NODE_ENV === 'production';
  configureApp(app);
  // F2-04 (H15): sin esto un SIGTERM no ejecuta onModuleDestroy y el worker
  // de BullMQ y su cola quedan abiertos hasta que el proceso muere. Con el
  // hook, Render/Vercel/CI reciben un apagado limpio; los jobs en vuelo
  // terminan o quedan para el siguiente arranque.
  app.enableShutdownHooks();
  // F2-05: cerrar los providers OTel en el mismo apagado ordenado que
  // `enableShutdownHooks()` (flush de spans antes de que salga el proceso).
  if (telemetry.enabled) {
    const shutdownTelemetry = (): void => {
      void telemetry.shutdown().catch(() => undefined);
    };
    process.once('SIGTERM', shutdownTelemetry);
    process.once('SIGINT', shutdownTelemetry);
  }
  const logger = app.get(Logger);

  if (!isProd) {
    const config = new DocumentBuilder()
      .setTitle('Portfolio API')
      .setDescription('API del portfolio personal')
      .setVersion('1.0')
      .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = process.env.PORT ?? 3000;
  await app.listen(port, '0.0.0.0');
  logger.log(`Application running on: http://localhost:${port}/api`);
  logger.log(`Body limit: ${bodyLimit}`);
  if (!isProd) {
    logger.log(`Swagger docs: http://localhost:${port}/api/docs`);
  }
}

bootstrap().catch((err) => {
  // F2-03: sin app no hay logger pino todavía; error de arranque por stderr.
  console.error(err);
  process.exit(1);
});
