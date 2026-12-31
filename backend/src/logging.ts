import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Options } from 'pino-http';

/**
 * Logging estructurado (F2-03).
 *
 * - Cada petición tiene un `requestId` UUID: se acepta el `X-Request-Id`
 *   entrante SOLO si es un UUID válido; si no, se genera uno nuevo. Se
 *   devuelve siempre en la respuesta como `X-Request-Id`.
 * - El log de acceso usa serializers con ALLOWLIST de cabeceras: cookies,
 *   `authorization`, `x-api-key` y `set-cookie` nunca se copian al log.
 * - Nunca se registran cuerpos de petición/respuesta (`redact` cubre además
 *   contraseñas y tokens en objetos que se logueen desde la aplicación).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Acepta el `X-Request-Id` entrante solo si es un UUID; si no, genera uno. */
export function resolveRequestId(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw === 'string') {
    const candidate = raw.trim();
    if (UUID_RE.test(candidate)) return candidate;
  }
  return randomUUID();
}

/** Devuelve el requestId de una request ya procesada (req.id de pino-http o cabecera UUID). */
export function getRequestId(req: Partial<Request> | undefined): string | undefined {
  if (!req) return undefined;
  const id = (req as { id?: unknown }).id;
  if (typeof id === 'string' && id.length > 0) return id;
  const header = req.headers?.['x-request-id'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw === 'string' && UUID_RE.test(raw.trim())) return raw.trim();
  return undefined;
}

/** Middleware Express: normaliza/genera el requestId y lo devuelve en `X-Request-Id`. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Si pino-http ya asignó un id a la request, se respeta (mismo id en log y cabecera).
  const assigned = (req as { id?: unknown }).id;
  const id =
    typeof assigned === 'string' && UUID_RE.test(assigned)
      ? assigned
      : resolveRequestId(req.headers['x-request-id']);
  (req as Request & { id?: string }).id = id;
  req.headers['x-request-id'] = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Cabeceras que SÍ pueden aparecer en los logs (allowlist). */
const SAFE_REQUEST_HEADERS = new Set([
  'host',
  'user-agent',
  'content-type',
  'content-length',
  'accept',
  'origin',
  'referer',
  'x-request-id',
  'x-forwarded-for',
]);
const SAFE_RESPONSE_HEADERS = new Set(['content-type', 'content-length', 'cache-control', 'x-request-id']);

function pickSafeHeaders(headers: Record<string, unknown> | undefined, allow: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (allow.has(lower)) out[lower] = value;
  }
  return out;
}

/** Serializer de request: nunca incluye cookie, authorization ni x-api-key (ni el body). */
export function serializeRequest(req: Record<string, unknown> | undefined): Record<string, unknown> {
  const r = (req ?? {}) as {
    id?: unknown;
    method?: unknown;
    url?: unknown;
    remoteAddress?: unknown;
    headers?: Record<string, unknown>;
  };
  return {
    id: r.id,
    method: r.method,
    url: r.url,
    remoteAddress: r.remoteAddress,
    headers: pickSafeHeaders(r.headers, SAFE_REQUEST_HEADERS),
  };
}

/** Serializer de response: solo status y cabeceras seguras (set-cookie queda fuera). */
export function serializeResponse(res: Record<string, unknown> | undefined): Record<string, unknown> {
  const r = (res ?? {}) as { statusCode?: unknown; getHeaders?: () => Record<string, unknown> };
  const rawHeaders = typeof r.getHeaders === 'function' ? r.getHeaders() : undefined;
  return {
    statusCode: r.statusCode,
    headers: pickSafeHeaders(rawHeaders, SAFE_RESPONSE_HEADERS),
  };
}

/**
 * Redacción defensiva en pino para objetos que se logueen desde la aplicación
 * (p. ej. `logger.error({ err, requestId })` o cualquier dato con credenciales).
 */
export const REDACT_PATHS = [
  'password',
  '*.password',
  'passwordHash',
  '*.passwordHash',
  'refreshToken',
  '*.refreshToken',
  'accessToken',
  '*.accessToken',
  'cookie',
  '*.cookie',
  'authorization',
  '*.authorization',
  'x-api-key',
  '*.x-api-key',
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

/** Opciones de pino-http compartidas por la app (Nest) y por los tests. */
export function buildPinoHttpOptions(): Options {
  return {
    level: process.env.LOG_LEVEL || 'info',
    genReqId: (req, res) => {
      const id = resolveRequestId((req.headers as Record<string, string | string[] | undefined>)['x-request-id']);
      res.setHeader('X-Request-Id', id);
      return id;
    },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: {
      req: serializeRequest,
      res: serializeResponse,
    } as unknown as Options['serializers'],
  };
}
