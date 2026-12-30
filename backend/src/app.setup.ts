import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { buildCorsOptions } from './cors.config';
import { ErpDomainErrorFilter } from './infrastructure/modules/erp/erp-error.filter';

/**
 * Configuración HTTP común a `main.ts` y a `scripts/verify-erp.js`.
 *
 * El body parser debe registrarse ANTES de crear la app Nest para que no se
 * quede el parser por defecto de 100 KB (importación masiva hasta ~12 MB,
 * configurable con BODY_LIMIT). Por eso la configuración se aplica a una app
 * creada con `bodyParser: false`.
 *
 * Cualquier cambio aquí afecta tanto a producción como a la verificación
 * end-to-end: no alterar comportamiento HTTP sin actualizar ambos.
 */
export function configureApp(app: NestExpressApplication): void {
  const bodyLimit = process.env.BODY_LIMIT || '40mb';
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
}