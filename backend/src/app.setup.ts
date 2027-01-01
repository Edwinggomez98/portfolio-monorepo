import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { buildCorsOptions } from './cors.config';
import { requestIdMiddleware } from './logging';
import { recordHttpRequest } from './telemetry';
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
  // F2-03: logs estructurados (pino) y requestId UUID en cada petición.
  app.useLogger(app.get(Logger));
  app.use(requestIdMiddleware);

  const bodyLimit = process.env.BODY_LIMIT || '40mb';
  app.useBodyParser('json', { limit: bodyLimit });
  app.useBodyParser('urlencoded', { limit: bodyLimit, extended: true });

  app.setGlobalPrefix('api');

  // F1-06: trust proxy por número de saltos (nunca true). Se respeta
  // TRUST_PROXY_HOPS para saber cuántos proxies hay delante (Vercel, Render).
  const trustProxyHops = process.env.TRUST_PROXY_HOPS;
  if (trustProxyHops) {
    const hops = Number.parseInt(trustProxyHops, 10);
    if (Number.isFinite(hops) && hops > 0) {
      app.set('trust proxy', hops);
    }
  }

  // F1-03: las respuestas del ERP no se cachean (sesión segura con cookies).
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/erp/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // F2-05: métrica HTTP por ruta plantilla (http.route), nunca por URL cruda:
  // evita ids en etiquetas (alta cardinalidad) y datos personales. Express
  // rellena `req.route` al enrutar; se mide al terminar la respuesta. Sin
  // telemetría activa, `recordHttpRequest` es no-op (solo el listener 'finish').
  app.use((req, res, next) => {
    res.on('finish', () => {
      const route = (req as { route?: { path?: string } }).route?.path;
      const full = route ? `${req.baseUrl ?? ''}${route}` : req.baseUrl || req.path || '/';
      recordHttpRequest(full, req.method, res.statusCode);
    });
    next();
  });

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