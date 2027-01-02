import { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/$/, '');
}

function parseAllowedOrigins(): string[] {
  const raw = process.env.CORS_ORIGIN || 'http://localhost:4200';
  return raw.split(',').map(normalizeOrigin).filter(Boolean);
}

/**
 * Previews de Vercel del proyecto (no cualquier `*.vercel.app`).
 *
 * Con `CORS_ALLOW_VERCEL=true` y `credentials: true`, aceptar cualquier
 * subdominio de terceros permitiría a una app ajena hacer peticiones
 * autenticadas con las cookies del usuario. Se exige el prefijo del proyecto
 * (`CORS_VERCEL_PROJECT`, por defecto el del portfolio).
 */
function isVercelPreview(origin: string): boolean {
  if (process.env.CORS_ALLOW_VERCEL !== 'true') return false;
  const project = (process.env.CORS_VERCEL_PROJECT || 'portfolio-monorepo-two').toLowerCase();
  try {
    const { hostname } = new URL(origin);
    const host = hostname.toLowerCase();
    return host === `${project}.vercel.app` || host.startsWith(`${project}-`);
  } catch {
    return false;
  }
}

export function buildCorsOptions(): CorsOptions {
  const allowed = parseAllowedOrigins();
  const isProd = process.env.NODE_ENV === 'production';

  return {
    origin: (origin, callback) => {
      if (!origin) {
        // En producción rechazar peticiones sin Origin (curl, scanners).
        // El health check de Render no envía Origin pero usa @Public() en el guard.
        return callback(null, !isProd);
      }

      const normalized = normalizeOrigin(origin);

      if (allowed.includes(normalized) || isVercelPreview(normalized)) {
        return callback(null, true);
      }

      callback(null, false);
    },
    // El origen permitido varía por petición: sin Vary las cachés pueden
    // servir la respuesta de un origen a otro.
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-API-Key', 'Authorization'],
  };
}
