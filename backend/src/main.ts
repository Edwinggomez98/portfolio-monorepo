import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { buildCorsOptions } from './cors.config';
import { ErpDomainErrorFilter } from './infrastructure/modules/erp/erp-error.filter';

async function bootstrap() {
  // Importación masiva de productos (ERP.md §15): hasta 60.000 filas en un
  // solo POST JSON (~12 MB). Express por defecto corta en 100 KB. El límite
  // es configurable con BODY_LIMIT y se aplica vía bodyParser ANTES de
  // crear la app para que Nest no registre su parser por defecto de 100 KB.
  const bodyLimit = process.env.BODY_LIMIT || '40mb';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  const isProd = process.env.NODE_ENV === 'production';
  app.useBodyParser('json', { limit: bodyLimit });
  app.useBodyParser('urlencoded', { limit: bodyLimit, extended: true });

  app.setGlobalPrefix('api');

  app.use(helmet());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new ErpDomainErrorFilter());

  app.enableCors(buildCorsOptions());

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
  console.log(`Application running on: http://localhost:${port}/api`);
  console.log(`Body limit: ${bodyLimit}`);
  if (!isProd) {
    console.log(`Swagger docs: http://localhost:${port}/api/docs`);
  }
}

bootstrap();
