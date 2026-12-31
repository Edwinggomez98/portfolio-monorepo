import express = require('express');
import pinoHttp from 'pino-http';
import request = require('supertest');
import { Writable } from 'stream';
import {
  buildPinoHttpOptions,
  getRequestId,
  requestIdMiddleware,
  resolveRequestId,
  serializeRequest,
  serializeResponse,
} from './logging';

const UUID_A = '123e4567-e89b-42d3-a456-426614174000';
const UUID_B = '9f1c2d3e-4b5a-4c6d-8e7f-0123456789ab';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function captureStream(): { stream: Writable; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  // pino-http escribe un JSON por línea; los tests leen todas las líneas.
  return { stream, lines };
}

function parseLogs(lines: string[]): Array<Record<string, unknown>> {
  return lines
    .join('')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe('logging (F2-03 requestId + redacción)', () => {
  describe('resolveRequestId', () => {
    it('acepta un UUID válido tal cual', () => {
      expect(resolveRequestId(UUID_A)).toBe(UUID_A);
      expect(resolveRequestId(UUID_A.toUpperCase())).toBe(UUID_A.toUpperCase());
      expect(resolveRequestId('  ' + UUID_B + ' ')).toBe(UUID_B);
    });

    it('ignora valores que no son UUID y genera uno nuevo', () => {
      for (const bad of ['abc', '123', '', undefined, 'no-es-uuid', '12345678-1234-1234-1234-12345678901', `${UUID_A}x`]) {
        const id = resolveRequestId(bad);
        expect(UUID_RE.test(id)).toBe(true);
        expect(id).not.toBe(bad);
      }
    });

    it('si llega un array usa el primer elemento', () => {
      expect(resolveRequestId([UUID_A, 'otro'])).toBe(UUID_A);
      expect(UUID_RE.test(resolveRequestId(['no-uuid']))).toBe(true);
    });
  });

  describe('getRequestId', () => {
    it('usa req.id si está presente', () => {
      expect(getRequestId({ id: UUID_A } as never)).toBe(UUID_A);
    });

    it('cae a la cabecera x-request-id solo si es UUID', () => {
      expect(getRequestId({ headers: { 'x-request-id': UUID_A } } as never)).toBe(UUID_A);
      expect(getRequestId({ headers: { 'x-request-id': 'no-uuid' } } as never)).toBeUndefined();
      expect(getRequestId(undefined)).toBeUndefined();
    });
  });

  describe('requestIdMiddleware', () => {
    function run(initial: { headers?: Record<string, string>; id?: string }) {
      const req: Record<string, unknown> = { headers: { ...(initial.headers ?? {}) } };
      if (initial.id) req['id'] = initial.id;
      const headers: Record<string, string> = {};
      const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
      let nextCalled = false;
      requestIdMiddleware(req as never, res as never, () => (nextCalled = true));
      return { req, headers, nextCalled };
    }

    it('genera un UUID, lo guarda en req.id/headers y lo devuelve en X-Request-Id', () => {
      const { req, headers, nextCalled } = run({ headers: { 'x-request-id': 'no-es-uuid' } });
      expect(nextCalled).toBe(true);
      expect(UUID_RE.test(headers['X-Request-Id'])).toBe(true);
      expect(req['id']).toBe(headers['X-Request-Id']);
      expect((req['headers'] as Record<string, string>)['x-request-id']).toBe(headers['X-Request-Id']);
    });

    it('respeta un X-Request-Id UUID entrante', () => {
      const { headers } = run({ headers: { 'x-request-id': UUID_A } });
      expect(headers['X-Request-Id']).toBe(UUID_A);
    });

    it('si pino ya asignó req.id (UUID), reutiliza el mismo id en la cabecera', () => {
      const { headers, req } = run({ headers: {}, id: UUID_B });
      expect(headers['X-Request-Id']).toBe(UUID_B);
      expect(req['id']).toBe(UUID_B);
    });
  });

  describe('serializers con allowlist de cabeceras', () => {
    it('serializeRequest nunca copia cookie, authorization ni x-api-key (ni el body)', () => {
      const out = serializeRequest({
        id: UUID_A,
        method: 'POST',
        url: '/api/erp/orders',
        remoteAddress: '10.0.0.1',
        headers: {
          cookie: 'erp_access=COOKIE_SECRET',
          authorization: 'Bearer TOKEN_SECRET',
          'x-api-key': 'APIKEY_SECRET',
          'user-agent': 'jest',
          'content-type': 'application/json',
        },
        body: { password: 'PASSWORD_SECRET' },
      });

      expect(out).toEqual({
        id: UUID_A,
        method: 'POST',
        url: '/api/erp/orders',
        remoteAddress: '10.0.0.1',
        headers: { 'user-agent': 'jest', 'content-type': 'application/json' },
      });
      expect(JSON.stringify(out)).not.toMatch(/COOKIE_SECRET|TOKEN_SECRET|APIKEY_SECRET|PASSWORD_SECRET/);
    });

    it('serializeResponse solo incluye status y cabeceras seguras (sin set-cookie)', () => {
      const out = serializeResponse({
        statusCode: 401,
        getHeaders: () => ({
          'set-cookie': ['erp_access=x; HttpOnly'],
          'content-type': 'application/json',
          'x-request-id': UUID_A,
        }),
      });
      expect(out).toEqual({
        statusCode: 401,
        headers: { 'content-type': 'application/json', 'x-request-id': UUID_A },
      });
      expect(JSON.stringify(out)).not.toContain('set-cookie');
    });
  });

  describe('integración con express + pino-http', () => {
    async function flush(): Promise<void> {
      await new Promise((r) => setTimeout(r, 10));
    }

    it('una petición se sigue por requestId y el log no contiene secretos', async () => {
      const { stream, lines } = captureStream();
      const app = express();
      app.use(requestIdMiddleware);
      app.use(pinoHttp(buildPinoHttpOptions(), stream));
      app.post('/api/erp/orders', (_req, res) => {
        res.status(201).json({ ok: true });
      });

      const res = await request(app)
        .post('/api/erp/orders')
        .set('Cookie', 'erp_access=COOKIE_SECRET; other=1')
        .set('Authorization', 'Bearer BEARER_SECRET')
        .set('x-api-key', 'APIKEY_SECRET')
        .set('X-Request-Id', UUID_A)
        .send({ password: 'PASSWORD_SECRET', customerName: 'Cliente' })
        .expect(201);

      await flush();

      // La respuesta devuelve el mismo requestId que el log de acceso.
      expect(res.headers['x-request-id']).toBe(UUID_A);
      const logs = parseLogs(lines);
      expect(logs.length).toBeGreaterThan(0);
      const accessLog = logs.find((l) => (l['req'] as { id?: string } | undefined)?.id === UUID_A);
      expect(accessLog).toBeDefined();
      expect(accessLog?.['req']).toMatchObject({ method: 'POST', url: '/api/erp/orders' });

      const all = lines.join('');
      expect(all).not.toContain('COOKIE_SECRET');
      expect(all).not.toContain('BEARER_SECRET');
      expect(all).not.toContain('APIKEY_SECRET');
      expect(all).not.toContain('PASSWORD_SECRET');
      expect(all).not.toContain('set-cookie');
    });

    it('crea un requestId UUID si el entrante no es UUID, antes o después de pino-http', async () => {
      const { stream, lines } = captureStream();
      const app = express();
      app.use(pinoHttp(buildPinoHttpOptions(), stream));
      app.use(requestIdMiddleware); // orden inverso: pino primero
      app.get('/api/erp/health/live', (_req, res) => res.json({ ok: true }));

      const res = await request(app)
        .get('/api/erp/health/live')
        .set('X-Request-Id', 'no-es-uuid')
        .expect(200);
      await flush();

      const id = res.headers['x-request-id'];
      expect(UUID_RE.test(id)).toBe(true);
      const logs = parseLogs(lines);
      expect(logs.some((l) => (l['req'] as { id?: string } | undefined)?.id === id)).toBe(true);
    });

    it('redacta contraseñas y tokens en objetos logueados desde la aplicación', async () => {
      const { stream, lines } = captureStream();
      const app = express();
      app.use(requestIdMiddleware);
      app.use(pinoHttp(buildPinoHttpOptions(), stream));
      app.post('/api/erp/log', (req, res) => {
        req.log.info(
          {
            password: 'PASSWORD_SECRET',
            user: { password: 'NESTED_PASSWORD_SECRET', refreshToken: 'REFRESH_SECRET' },
            accessToken: 'ACCESS_SECRET',
          },
          'evento con credenciales',
        );
        res.json({ ok: true });
      });

      await request(app).post('/api/erp/log').send({}).expect(200);
      await flush();

      const all = lines.join('');
      expect(all).not.toContain('PASSWORD_SECRET');
      expect(all).not.toContain('REFRESH_SECRET');
      expect(all).not.toContain('ACCESS_SECRET');
      expect(all).toContain('[redacted]');
    });
  });
});
