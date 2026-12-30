import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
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
