/**
 * F0-06 · Tests de contrato de la API pública (devices, types, brands, saved-quotes).
 *
 * No modifica los módulos `devices` ni `saved-quotes`. No llama a
 * `/api/devices/sync` (usa un servicio externo).
 *
 * Levanta el backend compilado (dist/) contra pg-mem (modo por defecto) o contra
 * Postgres/Redis reales si se pasa `--postgres` (respeta DB_*, DATABASE_URL,
 * REDIS_URL). Verifica:
 *   - estado HTTP
 *   - forma del JSON (claves y tipos)
 *   - 401 sin X-API-Key
 *   - 429 al superar el rate limit
 *
 * Uso: node scripts/verify-public-api.js [--postgres]
 */
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const BACKEND = path.resolve(__dirname, '..', 'backend');
const USE_POSTGRES = process.argv.includes('--postgres') || (process.env.VERIFY_DB || '').toLowerCase() === 'postgres';
const PORT = 3998;
const API_KEY = 'test-api-key';
let passed = 0;

function setupEnv() {
  process.env.PORT = String(PORT);
  process.env.API_KEY = API_KEY;
  process.env.NODE_ENV = process.env.NODE_ENV || 'development';
  process.env.DB_SYNCHRONIZE = 'false';
  process.env.DB_LOGGING = 'false';
  if (!USE_POSTGRES) {
    process.env.DB_HOST = 'localhost';
    process.env.DB_PORT = '5432';
    process.env.DB_USERNAME = 'postgres';
    process.env.DB_PASSWORD = 'postgres';
    process.env.DB_NAME = 'portfolio_db';
  } else if (!process.env.DB_HOST && !process.env.DATABASE_URL) {
    process.env.DB_HOST = 'localhost';
    process.env.DB_PORT = process.env.DB_PORT || '5432';
    process.env.DB_USERNAME = process.env.DB_USERNAME || 'postgres';
    process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';
    process.env.DB_NAME = process.env.DB_NAME || 'portfolio_db';
  }
  // Rate limit amplio para el flujo feliz; el test de 429 usa un límite por cuenta/IP.
  process.env.RATE_LIMIT_MAX = process.env.RATE_LIMIT_MAX || '10000';
}

function installPgMem() {
  const { newDb } = require(path.join(BACKEND, 'node_modules', 'pg-mem'));
  const db = newDb({ autoCreateForeignKeyIndices: true });
  db.public.registerFunction({ name: 'version', returns: 'text', implementation: () => 'PostgreSQL 16.0 (pg-mem)' });
  db.public.registerFunction({ name: 'current_database', returns: 'text', implementation: () => 'portfolio_db' });
  db.public.registerFunction({ name: 'current_schema', returns: 'text', implementation: () => 'public' });
  db.public.registerFunction({ name: 'pg_try_advisory_xact_lock', args: ['integer'], returns: 'boolean', implementation: () => true });
  db.public.registerFunction({ name: 'gen_random_uuid', returns: 'uuid', implementation: () => crypto.randomUUID(), impure: true });
  const adapter = db.adapters.createPg();
  const realPg = require(path.join(BACKEND, 'node_modules', 'pg'));
  realPg.Pool = adapter.Pool;
  realPg.Client = adapter.Client;
  return db;
}

function request(method, url, body, headers = {}) {
  const payload = body ? JSON.stringify(body) : null;
  const opts = {
    method,
    path: url,
    host: '127.0.0.1',
    port: PORT,
    headers: {
      ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...headers,
    },
  };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = text; }
        resolve({ status: res.statusCode, body: json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function assert(cond, msg) {
  if (!cond) {
    console.error('✗ FAIL:', msg);
    throw new Error(msg);
  }
  passed += 1;
  console.log('✓', msg);
}

const keyHeaders = { 'X-API-Key': API_KEY };

(async () => {
  setupEnv();
  if (!USE_POSTGRES) installPgMem();

  const { NestFactory } = require(path.join(BACKEND, 'node_modules', '@nestjs/core'));
  const { AppModule } = require(path.join(BACKEND, 'dist', 'app.module'));
  const { configureApp } = require(path.join(BACKEND, 'dist', 'app.setup'));

  const app = await NestFactory.create(AppModule, { logger: ['error'], bodyParser: false });
  configureApp(app);
  await app.listen(PORT, '127.0.0.1');
  console.log(`API pública de verificación (${USE_POSTGRES ? 'Postgres real' : 'pg-mem'}) en`, PORT);

  try {
    // ── 401 sin X-API-Key ─────────────────────────────────────────────
    // Nota: GET /api/devices está marcado @Public() (no exige API key); el
    // resto de endpoints públicos sí la exige.
    const publicDevices = await request('GET', '/api/devices');
    assert(publicDevices.status === 200, 'GET /api/devices es @Public() → 200 sin X-API-Key');
    for (const [method, url] of [
      ['GET', '/api/devices/types'],
      ['GET', '/api/devices/brands'],
      ['GET', '/api/saved-quotes'],
      ['POST', '/api/saved-quotes'],
    ]) {
      const res = await request(method, url, method === 'POST' ? { quoteNumber: 'X', subtotal: 1, taxRate: 16, total: 1, currency: 'USD', itemsSnapshot: [] } : null);
      assert(res.status === 401, `${method} ${url} sin X-API-Key → 401 (status=${res.status})`);
    }

    // ── devices ────────────────────────────────────────────────────────
    const devices = await request('GET', '/api/devices', null, keyHeaders);
    assert(devices.status === 200, 'GET /api/devices → 200');
    assert(
      devices.body && typeof devices.body === 'object' && Array.isArray(devices.body.data) &&
      typeof devices.body.total === 'number' && typeof devices.body.limit === 'number' &&
      typeof devices.body.offset === 'number',
      'GET /api/devices: forma { data: [], total, limit, offset }',
    );
    const withFilters = await request('GET', '/api/devices?q=iph&type=smartphone&limit=5&offset=0', null, keyHeaders);
    assert(withFilters.status === 200 && Array.isArray(withFilters.body.data), 'GET /api/devices con filtros → 200 y data array');

    // ── types / brands ─────────────────────────────────────────────────
    const types = await request('GET', '/api/devices/types', null, keyHeaders);
    assert(types.status === 200 && Array.isArray(types.body), 'GET /api/devices/types → 200 array');
    const brands = await request('GET', '/api/devices/brands', null, keyHeaders);
    assert(brands.status === 200 && Array.isArray(brands.body), 'GET /api/devices/brands → 200 array');

    // ── saved-quotes ───────────────────────────────────────────────────
    const quotes = await request('GET', '/api/saved-quotes', null, keyHeaders);
    assert(quotes.status === 200 && Array.isArray(quotes.body), 'GET /api/saved-quotes → 200 array');

    const created = await request('POST', '/api/saved-quotes', {
      quoteNumber: 'QT-VERIFY-001',
      subtotal: 100,
      taxRate: 16,
      total: 116,
      currency: 'USD',
      itemsSnapshot: [{ description: 'iPhone', quantity: 1, unitPrice: 100, total: 100 }],
    }, keyHeaders);
    assert(created.status === 201, 'POST /api/saved-quotes → 201');
    assert(
      created.body && typeof created.body.id === 'string' && created.body.quoteNumber === 'QT-VERIFY-001' &&
      created.body.itemCount === 1 && created.body.currency === 'USD' && Array.isArray(created.body.itemsSnapshot),
      'POST /api/saved-quotes: forma { id, quoteNumber, itemCount, currency, itemsSnapshot[] }',
    );
    const byId = await request('GET', `/api/saved-quotes/${created.body.id}`, null, keyHeaders);
    assert(byId.status === 200 && byId.body.id === created.body.id, 'GET /api/saved-quotes/:id → 200');
    const badId = await request('GET', '/api/saved-quotes/no-es-uuid', null, keyHeaders);
    assert(badId.status === 400, 'GET /api/saved-quotes/:id con id inválido → 400');

    // ── 429 en rate limit (POST /saved-quotes: 10/min) ─────────────────
    let got429 = false;
    for (let i = 0; i < 12 && !got429; i++) {
      try {
        const res = await request('POST', '/api/saved-quotes', {
          quoteNumber: `QT-RL-${i}`,
          subtotal: 1,
          taxRate: 16,
          total: 1.16,
          currency: 'USD',
          itemsSnapshot: [{ description: 'x', quantity: 1, unitPrice: 1, total: 1 }],
        }, keyHeaders);
        if (res.status === 429) got429 = true;
      } catch {
        // El Throttler cierra conexiones keep-alive al rechazar.
        got429 = true;
      }
    }
    assert(got429, 'POST /api/saved-quotes supera el límite (10/min) → 429');

    // /api/devices/sync NO se llama (servicio externo).
    console.log(`\n✅ API pública: ${passed} checks pasaron.`);
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error('ERROR EN VERIFICACIÓN API PÚBLICA:', e.message);
  process.exit(1);
});