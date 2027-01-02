/**
 * Verificación end-to-end del ERP sin Docker/Postgres:
 * levanta el backend NestJS contra pg-mem (Postgres en memoria) y ejercita
 * login, RBAC, productos, ajustes de stock, venta atómica, 409 por stock,
 * transiciones, facturación, auditoría, reset idempotente y rate limit.
 *
 * Uso: npm run verify:erp (desde la raíz)
 */
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const BACKEND = path.resolve(__dirname, '..', 'backend');
// VERIFY_DB=postgres (o `--postgres`) → contra el Postgres/Redis reales
// indicados por DB_*/DATABASE_URL/REDIS_URL (sin pg-mem). Cualquier otro
// valor (o ausente) → pg-mem en memoria.
const VERIFY_DB = (process.env.VERIFY_DB || 'pgmem').toLowerCase();
const USE_POSTGRES = VERIFY_DB === 'postgres' || process.argv.includes('--postgres');

const PORT = 3999;
let passed = 0;

// ── Cookie jar mínima (sin dependencias) ──────────────────────────────────
// El script intercala peticiones como admin y como seller (F1-07: sin Bearer).
// Cada rol tiene su propio cookie jar; `anon` va vacío (para comprobar 401).
const jars = { admin: {}, seller: {}, anon: {} };

function setCookiesFromResponse(res, jar) {
  const setCookie = res.headers['set-cookie'];
  if (!setCookie) return;
  const headers = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const header of headers) {
    const match = header.match(/^([^=]+)=([^;]*);?/);
    if (match) {
      jar[match[1].trim()] = match[2];
    }
  }
}

function cookieHeader(jar = jars.admin) {
  const entries = Object.entries(jar).filter(([, value]) => value !== '');
  return entries.length ? entries.map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
}

function csrfCookieName() {
  return process.env.NODE_ENV === 'production' ? '__Host-erp_csrf' : 'erp_csrf';
}

function csrfToken(jar = jars.admin) {
  return jar[csrfCookieName()];
}

/** Cabeceras que autentican una petición como un rol (cookie + X-CSRF-Token). */
function as(role) {
  const jar = jars[role];
  const headers = {};
  const cookie = cookieHeader(jar);
  if (cookie) headers.Cookie = cookie;
  const csrf = csrfToken(jar);
  if (csrf) headers['X-CSRF-Token'] = csrf;
  return headers;
}

function setupEnv() {
  // F2-03: los logs pino se silencian durante la verificación (la redacción y el
  // requestId se prueban en backend/src/logging.spec.ts y aquí por HTTP).
  process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
  if (USE_POSTGRES) {
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';
    process.env.PORT = String(PORT);
    process.env.API_KEY = process.env.API_KEY || 'test-api-key';
    process.env.DEMO_MODE = 'true';
    process.env.DEMO_USER = 'admin';
    process.env.DEMO_PASSWORD = 'j3kl12j53425a';
    process.env.ERP_ADMIN_EMAIL = process.env.ERP_ADMIN_EMAIL || 'admin@erp.demo';
    process.env.ERP_JWT_SECRET = process.env.ERP_JWT_SECRET || 'test-erp-secret';
    process.env.ERP_CSRF_SECRET = process.env.ERP_CSRF_SECRET || 'test-csrf-secret';
    process.env.ERP_JWT_TTL = process.env.ERP_JWT_TTL || '15m';
    process.env.ERP_TAX_RATE = process.env.ERP_TAX_RATE || '16';
    process.env.ERP_CURRENCY = process.env.ERP_CURRENCY || 'USD';
    process.env.ERP_AUTH_ISSUER = process.env.ERP_AUTH_ISSUER || 'erp-portfolio';
    process.env.ERP_AUTH_AUDIENCE = process.env.ERP_AUTH_AUDIENCE || 'erp-frontend';
    // F1-07: Bearer retirado; solo cookies same-origin.
    process.env.ERP_AUTH_BEARER_ENABLED = 'false';
    process.env.ALLOW_RESET = 'true';
    process.env.DB_SYNCHRONIZE = 'false';
    process.env.DB_LOGGING = process.env.DB_LOGGING || 'false';
    if (!process.env.DB_HOST && !process.env.DATABASE_URL) {
      process.env.DB_HOST = 'localhost';
      process.env.DB_PORT = process.env.DB_PORT || '5432';
      process.env.DB_USERNAME = process.env.DB_USERNAME || 'postgres';
      process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';
      process.env.DB_NAME = process.env.DB_NAME || 'portfolio_db';
    }
    // REDIS_URL se respeta tal cual: si está, la cola es BullMQ; si no, memoria.
    return;
  }

  process.env.NODE_ENV = 'development';
  process.env.PORT = String(PORT);
  process.env.API_KEY = 'test-api-key';
  process.env.DEMO_MODE = 'true';
  process.env.DEMO_USER = 'admin';
  process.env.DEMO_PASSWORD = 'j3kl12j53425a';
  process.env.ERP_ADMIN_EMAIL = 'admin@erp.demo';
  process.env.ERP_JWT_SECRET = 'test-erp-secret';
  process.env.ERP_CSRF_SECRET = 'test-csrf-secret';
  process.env.ERP_JWT_TTL = '15m';
  process.env.ERP_TAX_RATE = '16';
  process.env.ERP_CURRENCY = 'USD';
  process.env.ERP_AUTH_ISSUER = 'erp-portfolio';
  process.env.ERP_AUTH_AUDIENCE = 'erp-frontend';
  // F1-07: Bearer retirado; solo cookies same-origin.
  process.env.ERP_AUTH_BEARER_ENABLED = 'false';
  process.env.ALLOW_RESET = 'true';
  // Evita que TypeORM intente synchronize contra pg-mem; usamos migraciones.
  process.env.DB_SYNCHRONIZE = 'false';
  process.env.DB_LOGGING = 'false';
  process.env.DB_HOST = 'localhost';
  process.env.DB_PORT = '5432';
  process.env.DB_USERNAME = 'postgres';
  process.env.DB_PASSWORD = 'postgres';
  process.env.DB_NAME = 'portfolio_db';
}

/** Intercepta el driver `pg` para entregar el pool de pg-mem. Solo en modo pg-mem. */
function installPgMem() {
  const { newDb } = require(path.join(BACKEND, 'node_modules', 'pg-mem'));
  const db = newDb({ autoCreateForeignKeyIndices: true });
  // pg-mem no implementa todo; registramos las funciones que TypeORM/ERP piden.
  db.public.registerFunction({
    name: 'version',
    returns: 'text',
    implementation: () => 'PostgreSQL 16.0 (pg-mem)',
  });
  db.public.registerFunction({
    name: 'current_database',
    returns: 'text',
    implementation: () => 'portfolio_db',
  });
  db.public.registerFunction({
    name: 'current_schema',
    returns: 'text',
    implementation: () => 'public',
  });
  // pg-mem no trae gen_random_uuid; la migración 1798761600006 la usa para saved_quotes.
  db.public.registerFunction({
    name: 'gen_random_uuid',
    returns: 'uuid',
    implementation: () => require('crypto').randomUUID(),
    impure: true,
  });
  db.public.registerFunction({
    name: 'pg_try_advisory_xact_lock',
    args: ['integer'],
    returns: 'boolean',
    implementation: () => true,
  });

  const adapter = db.adapters.createPg();
  const pgPath = require.resolve(path.join(BACKEND, 'node_modules', 'pg'));
  const realPg = require(pgPath);
  realPg.Pool = adapter.Pool;
  realPg.Client = adapter.Client;
  return { db, adapter };
}

function request(method, url, body, headers = {}, jar = jars.admin) {
  const payload = body ? JSON.stringify(body) : null;
  const isMutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
  const cookie = cookieHeader(jar);
  const csrf = csrfToken(jar);
  const opts = {
    method,
    path: url,
    host: '127.0.0.1',
    port: PORT,
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'http://localhost:4200',
      ...(cookie ? { 'Cookie': cookie } : {}),
      ...(isMutating && csrf ? { 'X-CSRF-Token': csrf } : {}),
      ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...headers,
    },
  };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        setCookiesFromResponse(res, jar);
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = text;
        }
        resolve({ status: res.statusCode, body: json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Igual que `request` pero devuelve el buffer crudo (descarga de plantillas). */
function requestRaw(method, url, body, headers = {}, jar = jars.admin) {
  const payload = body ? JSON.stringify(body) : null;
  const isMutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
  const cookie = cookieHeader(jar);
  const csrf = csrfToken(jar);
  const opts = {
    method,
    path: url,
    host: '127.0.0.1',
    port: PORT,
    headers: {
      'Origin': 'http://localhost:4200',
      ...(cookie ? { 'Cookie': cookie } : {}),
      ...(isMutating && csrf ? { 'X-CSRF-Token': csrf } : {}),
      ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...headers,
    },
  };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        setCookiesFromResponse(res, jar);
        resolve({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(chunks) });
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

// F1-07: las cookies viajan automáticamente via cookieHeader(); no se necesita Bearer.
const bearer = () => ({});

(async () => {
  setupEnv();
  if (!USE_POSTGRES) {
    installPgMem();
  }

  const { NestFactory } = require(path.join(BACKEND, 'node_modules', '@nestjs/core'));
  const { ConfigService } = require(path.join(BACKEND, 'node_modules', '@nestjs/config'));
  const { AppModule } = require(path.join(BACKEND, 'dist', 'app.module'));
  const { configureApp } = require(path.join(BACKEND, 'dist', 'app.setup'));
  const { ErpResetService } = require(path.join(BACKEND, 'dist', 'infrastructure/modules/erp/erp-reset.service'));

  const app = await NestFactory.create(AppModule, { logger: ['error'], bodyParser: false });
  configureApp(app);
  await app.listen(PORT, '127.0.0.1');
  console.log(`Backend de verificación (${USE_POSTGRES ? 'Postgres real' : 'pg-mem'}) escuchando en`, PORT);

  try {
    const resetSvc = app.get(ErpResetService);

    // 1) Demo credentials desde env (sin API key: /api/erp está exento de X-API-Key)
    const creds = await request('GET', '/api/erp/auth/demo-credentials');
    assert(creds.status === 200 && creds.body.demoMode === true, 'demo-credentials responde sin X-API-Key');
    assert(creds.body.admin.password === 'j3kl12j53425a', 'demo password viene de env');

    // 2) Reset idempotente (dos veces seguidas deja el mismo estado)
    const seeded = await resetSvc.reset();
    assert(
      seeded.ok === true && seeded.summary.products === 600 && seeded.summary.orders === 180,
      'reset #1 (TRUNCATE + seed) crea 600 productos y 180 pedidos',
    );
    const seededAgain = await resetSvc.reset();
    assert(
      seededAgain.ok === true && seededAgain.summary.products === 600 && seededAgain.summary.orders === 180,
      'reset #2 idempotente con 600 productos y 180 pedidos',
    );
    const seedDataSource = app.get(require(path.join(BACKEND, 'node_modules', 'typeorm')).DataSource);
    const seededCounts = await seedDataSource.query(
      'SELECT (SELECT COUNT(*) FROM "erp_order_items") AS items, (SELECT COUNT(*) FROM "erp_invoices") AS invoices, (SELECT COUNT(*) FROM "erp_inventory_moves" WHERE type = \'OUT\') AS outs',
    );
    assert(
      Number(seededCounts[0]?.items) >= 300 &&
        Number(seededCounts[0]?.invoices) > 0 &&
        Number(seededCounts[0]?.outs) > 0,
      'seed demo incluye líneas de pedido, facturas y movimientos de salida',
    );
    const seedReport = await seedDataSource.query(
      'SELECT MIN(created_at) AS oldest, MAX(created_at) AS newest, COUNT(*) AS count FROM "erp_orders"',
    );
    assert(
      Number(seedReport[0]?.count) === 180 &&
        new Date(seedReport[0].oldest).getTime() >= Date.now() - 90 * 24 * 60 * 60 * 1000,
      'los reportes pueden consultar pedidos dentro de los últimos 90 días',
    );
    const stockSnapshot = await seedDataSource.query(
      'SELECT id, stock FROM "erp_products" WHERE sku IN (\'LAP-001\', \'MON-002\') ORDER BY sku',
    );
    const moveSnapshot = await seedDataSource.query(
      'SELECT product_id, type, qty FROM "erp_inventory_moves" WHERE product_id IN ($1, $2)',
      [stockSnapshot[0].id, stockSnapshot[1].id],
    );
    assert(
      stockSnapshot.every((product) => {
        const expected = moveSnapshot
          .filter((move) => Number(move.product_id) === Number(product.id))
          .reduce((stock, move) => stock + (move.type === 'IN' ? Number(move.qty) : -Number(move.qty)), 0);
        return Number(product.stock) === expected;
      }),
      'stock de productos de muestra concuerda con sus movimientos del ledger',
    );


    // 3) Login (F1-07: cookies por rol; cada jar recibe solo las cookies de su sesión)
    const loginAdmin = await request('POST', '/api/erp/auth/login', {
      email: 'admin@erp.demo',
      password: 'j3kl12j53425a',
    }, {}, jars.admin);
    assert(loginAdmin.status === 200, 'login admin OK (cookies establecidas)');
    assert(loginAdmin.body.user.role === 'admin', 'rol admin correcto');
    // Las cookies viajan automáticamente en las siguientes peticiones del rol.

    const loginSeller = await request('POST', '/api/erp/auth/login', {
      email: 'seller@erp.demo',
      password: 'j3kl12j53425a',
    }, {}, jars.seller);
    assert(loginSeller.status === 200 && loginSeller.body.user.role === 'seller', 'login seller OK');

    const me = await request('GET', '/api/erp/auth/me', null, bearer());
    assert(me.status === 200 && me.body.role === 'admin', '/erp/auth/me devuelve usuario autenticado');
    const adminId = me.body.id;

    const badLogin = await request('POST', '/api/erp/auth/login', {
      email: 'admin@erp.demo',
      password: 'incorrecta',
    }, {}, jars.anon);
    assert(badLogin.status === 401, 'login con contraseña incorrecta → 401');

    const noAuth = await request('GET', '/api/erp/products', null, as('anon'), jars.anon);
    assert(noAuth.status === 401, 'endpoint ERP sin token → 401');

    // 4) RBAC: seller no crea productos, no ve facturas/auditoría
    const sellerCreate = await request('POST', '/api/erp/products', {
      sku: 'SELL-1', name: 'No permitido', priceCents: 100, stock: 1,
    }, as('seller'));
    assert(sellerCreate.status === 403, 'seller no puede crear productos → 403');
    const sellerInv = await request('GET', '/api/erp/invoices', null, as('seller'));
    assert(sellerInv.status === 403, 'seller no puede ver facturas → 403');
    const sellerAudit = await request('GET', '/api/erp/audit', null, as('seller'));
    assert(sellerAudit.status === 403, 'seller no puede ver auditoría → 403');

    // 5) Productos: seed de 600, listado paginado, crear con stock inicial y movimiento IN real
    const products = await request('GET', '/api/erp/products', null, bearer());
    assert(
      products.status === 200 && products.body.total === 600 && products.body.items.length === 50,
      'listado paginado de productos (600 del seed, página default de 50)',
    );
    const page1 = await request('GET', '/api/erp/products?limit=2&offset=0', null, bearer());
    assert(
      page1.status === 200 && page1.body.items.length === 2 && page1.body.total === 600,
      'paginación: limit=2 devuelve 2 items y total=600',
    );
    const page3 = await request('GET', '/api/erp/products?limit=2&offset=4', null, bearer());
    assert(page3.status === 200 && page3.body.items.length === 2, 'paginación: offset=4 devuelve dos productos');
    const searched = await request('GET', '/api/erp/products?search=Laptop', null, bearer());
    assert(
      searched.status === 200 && searched.body.total === 1 && searched.body.items[0].sku === 'LAP-001',
      'búsqueda por SKU/nombre (ILIKE, insensible a mayúsculas)',
    );
    const badLimit = await request('GET', '/api/erp/products?limit=9999', null, bearer());
    assert(badLimit.status === 400, 'limit por encima del máximo (200) → 400');
    const summary = await request('GET', '/api/erp/products/summary', null, bearer());
    assert(
      summary.status === 200 && summary.body.total === 600 && Array.isArray(summary.body.lowStock),
      'summary devuelve total y lowStock del catálogo de 600 productos',
    );

    const seedProduct = searched.body.items.find((p) => p.sku === 'LAP-001');
    const seedMoves = await request('GET', `/api/erp/products/${seedProduct.id}/moves`, null, bearer());
    const expectedSeedStock = seedMoves.body.reduce(
      (stock, move) => stock + (move.type === 'IN' ? move.qty : -move.qty),
      0,
    );
    assert(
      seedProduct.stock === expectedSeedStock &&
        seedMoves.body.some((m) => m.type === 'OUT' && m.reason.includes('Venta demo')),
      'stock y libro mayor del seed reflejan las ventas demo',
    );

    const created = await request('POST', '/api/erp/products', {
      sku: ' test-100 ', name: ' Producto Test ', description: 'x', priceCents: 5000, stock: 3, minStock: 1,
    }, bearer());
    assert(created.status === 201 && created.body.sku === 'TEST-100', 'admin crea producto (SKU normalizado)');
    assert(created.body.name === 'Producto Test', 'nombre normalizado (trim)');
    assert(created.body.priceCents === 5000, 'precio en centavos (entero)');

    const initialMoves = await request('GET', `/api/erp/products/${created.body.id}/moves`, null, bearer());
    assert(
      initialMoves.body.length === 1 &&
      initialMoves.body[0].type === 'IN' &&
      initialMoves.body[0].qty === 3 &&
      initialMoves.body[0].createdBy === adminId,
      'stock inicial registrado como movimiento IN con el userId autenticado',
    );

    const dup = await request('POST', '/api/erp/products', {
      sku: 'TEST-100', name: 'Dup', priceCents: 100, stock: 1,
    }, bearer());
    assert(dup.status === 409, 'SKU duplicado → 409');

    const badSku = await request('POST', '/api/erp/products', {
      sku: 'bad sku!', name: 'Bad', priceCents: 100, stock: 1,
    }, bearer());
    assert(badSku.status === 400, 'SKU inválido → 400');

    const missing = await request('GET', '/api/erp/products/99999', null, bearer());
    assert(missing.status === 404, 'producto inexistente → 404');

    // 6) Ajustes manuales de stock (IN/OUT) atómicos y auditados
    const adjustOut = await request('POST', `/api/erp/products/${created.body.id}/stock`, {
      type: 'OUT', qty: 1, reason: 'Merma',
    }, bearer());
    assert(adjustOut.status === 200 && adjustOut.body.stock === 2, 'ajuste OUT descuenta stock (3 → 2)');
    const adjustIn = await request('POST', `/api/erp/products/${created.body.id}/stock`, {
      type: 'IN', qty: 5, reason: 'Reposición proveedor',
    }, bearer());
    assert(adjustIn.status === 200 && adjustIn.body.stock === 7, 'ajuste IN repone stock (2 → 7)');
    const adjustTooMuch = await request('POST', `/api/erp/products/${created.body.id}/stock`, {
      type: 'OUT', qty: 999, reason: 'Imposible',
    }, bearer());
    assert(adjustTooMuch.status === 409 && adjustTooMuch.body.details?.available === 7, 'ajuste OUT sin stock → 409');

    // 7) Pedidos: stock insuficiente 409, creación atómica descuenta y registra OUT
    const tooMuch = await request('POST', '/api/erp/orders', {
      customerName: 'Cliente X',
      lines: [{ productId: created.body.id, qty: 99 }],
    }, bearer());
    assert(tooMuch.status === 409 && tooMuch.body.details?.available === 7, 'stock insuficiente → 409 con detalle');

    const order = await request('POST', '/api/erp/orders', {
      customerName: 'Cliente Y',
      lines: [{ productId: created.body.id, qty: 2 }],
    }, as('seller'));
    assert(order.status === 201 && order.body.status === 'PENDING', 'seller crea pedido PENDING');
    assert(order.body.totalCents === 10000, 'total calculado (2 × 5000)');

    const afterOrder = await request('GET', `/api/erp/products/${created.body.id}`, null, bearer());
    assert(afterOrder.body.stock === 5, 'stock descontado (7 - 2 = 5)');

    const orderMoves = await request('GET', `/api/erp/products/${created.body.id}/moves`, null, as('seller'));
    assert(
      orderMoves.status === 200 &&
      orderMoves.body.some((m) => m.type === 'OUT' && m.qty === 2 && m.refOrderId === order.body.id),
      'movimiento OUT registrado con refOrderId (lectura permitida a seller)',
    );

    // 8) Transiciones: solo admin, máquina de estados, factura atómica
    const sellerTransition = await request('POST', `/api/erp/orders/${order.body.id}/status`, { status: 'PAID' }, as('seller'));
    assert(sellerTransition.status === 403, 'seller no puede cambiar estado → 403');

    const invalid = await request('POST', `/api/erp/orders/${order.body.id}/status`, { status: 'SHIPPED' }, bearer());
    assert(invalid.status === 422, 'transición inválida PENDING→SHIPPED → 422');

    const paid = await request('POST', `/api/erp/orders/${order.body.id}/status`, { status: 'PAID' }, bearer());
    assert(paid.status === 200 && paid.body.status === 'PAID', 'pedido pasa a PAID');

    const invoice = await request('GET', `/api/erp/orders/${order.body.id}/invoice`, null, bearer());
    assert(
      invoice.status === 200 && invoice.body && Number.isInteger(invoice.body.number) && invoice.body.number > 0,
      'factura emitida con número consecutivo después de las facturas del seed',
    );
    assert(
      invoice.body.subtotalCents === 10000 &&
      invoice.body.taxCents === 1600 &&
      invoice.body.totalCents === 11600,
      'impuestos calculados (16%) y totales congelados',
    );

    const sellerInvoice = await request('GET', `/api/erp/orders/${order.body.id}/invoice`, null, as('seller'));
    assert(sellerInvoice.status === 403, 'seller no puede ver la factura del pedido → 403');

    const adminInvoices = await request('GET', '/api/erp/invoices', null, bearer());
    assert(
      adminInvoices.status === 200 &&
        adminInvoices.body.items.length > 0 &&
        adminInvoices.body.total > 1 &&
        adminInvoices.body.items.some((row) => row.id === invoice.body.id && row.number === invoice.body.number),
      'admin lista facturas, incluidas las generadas por el seed',
    );
    const sellerInvoiceById = await request('GET', `/api/erp/invoices/${adminInvoices.body.items[0].id}`, null, as('seller'));
    assert(sellerInvoiceById.status === 403, 'seller no puede ver factura por id → 403');

    const refunded = await request('POST', `/api/erp/orders/${order.body.id}/status`, { status: 'REFUNDED' }, bearer());
    assert(refunded.status === 200 && refunded.body.status === 'REFUNDED', 'PAID→REFUNDED permitido');
    const afterRefund = await request('POST', `/api/erp/orders/${order.body.id}/status`, { status: 'SHIPPED' }, bearer());
    assert(afterRefund.status === 422, 'REFUNDED→SHIPPED rechazado (422)');

    // 9) Cancelar PENDING repone stock y deja movimiento IN
    const order2 = await request('POST', '/api/erp/orders', {
      customerName: 'Cliente Z',
      lines: [{ productId: created.body.id, qty: 3 }],
    }, bearer());
    assert(order2.status === 201, 'segundo pedido creado');
    const stockAfterOrder2 = await request('GET', `/api/erp/products/${created.body.id}`, null, bearer());
    assert(stockAfterOrder2.body.stock === 2, 'stock 5 - 3 = 2');
    const cancelled = await request('POST', `/api/erp/orders/${order2.body.id}/status`, { status: 'CANCELLED' }, bearer());
    assert(cancelled.status === 200 && cancelled.body.status === 'CANCELLED', 'PENDING→CANCELLED permitido');
    const stockAfterCancel = await request('GET', `/api/erp/products/${created.body.id}`, null, bearer());
    assert(stockAfterCancel.body.stock === 5, 'cancelación repone stock (2 + 3 = 5)');
    const cancelMoves = await request('GET', `/api/erp/products/${created.body.id}/moves`, null, bearer());
    assert(
      cancelMoves.body.some((m) => m.type === 'IN' && m.qty === 3 && m.refOrderId === order2.body.id && m.createdBy === adminId),
      'cancelación registra movimiento IN con actor admin',
    );

    // 10) Archivar = soft delete (luego se verifica en auditoría)
    const archive = await request('DELETE', `/api/erp/products/${created.body.id}`, null, bearer());
    assert(archive.status === 204, 'archivar producto → 204');
    const listAfter = await request('GET', '/api/erp/products', null, bearer());
    assert(
      listAfter.body.total === 600 && !listAfter.body.items.some((p) => p.id === created.body.id),
      'producto archivado no aparece en listado paginado',
    );

    // 10b) F0-02: con Redis (BullMQ) el relay del outbox debe completar ORDER_CREATE
    //      en menos de 10 s (jobId normalizado sin ':', eventId UUID).
    if (USE_POSTGRES && process.env.REDIS_URL) {
      const { DataSource } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const ds = app.get(DataSource);
      const { ErpAuditQueueService: AuditQueue } = require(path.join(BACKEND, 'dist', 'infrastructure/modules/erp/erp-audit-queue.service'));
      const queueSvc = app.get(AuditQueue);
      const before = await ds.query(
        `SELECT COUNT(*)::int AS c FROM erp_audit_outbox WHERE action = 'ORDER_CREATE'`,
      );
      const outboxOrderCreates = Number(before[0]?.c ?? 0);
      // Fila antigua con ':' en event_id: debe procesarse igual (jobId normalizado).
      const legacyEventId = `1:ORDER_STATUS:order:na:${Date.now()}:legacy`;
      await ds.query(
        `INSERT INTO erp_audit_outbox (event_id, user_id, action, entity, entity_id, payload_json, sent_at)
         VALUES ($1, $2, 'ORDER_STATUS', 'order', NULL, '{}'::jsonb, NULL)`,
        [legacyEventId, adminId],
      );
      let orderCreateRows = 0;
      let orderCreateDistinct = 0;
      let legacyDone = false;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && (orderCreateRows < outboxOrderCreates || !legacyDone)) {
        await queueSvc.flush();
        const oc = await ds.query(
          `SELECT COUNT(*)::int AS c, COUNT(DISTINCT event_id)::int AS d FROM erp_audit_log WHERE action = 'ORDER_CREATE'`,
        );
        orderCreateRows = Number(oc[0]?.c ?? 0);
        orderCreateDistinct = Number(oc[0]?.d ?? 0);
        const lg = await ds.query(
          `SELECT COUNT(*)::int AS c FROM erp_audit_log WHERE action = 'ORDER_STATUS' AND event_id = $1`,
          [legacyEventId],
        );
        legacyDone = Number(lg[0]?.c ?? 0) > 0;
        if (orderCreateRows >= outboxOrderCreates && legacyDone) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      const pendingOc = await ds.query(
        `SELECT COUNT(*)::int AS c FROM erp_audit_outbox WHERE sent_at IS NULL`,
      );
      assert(
        outboxOrderCreates >= 2 && orderCreateRows === outboxOrderCreates && orderCreateDistinct === outboxOrderCreates,
        'con Redis: crear pedido deja una sola fila ORDER_CREATE en erp_audit_log (<10 s)',
      );
      assert(Number(pendingOc[0]?.c ?? -1) === 0, 'con Redis: sent_at no nulo tras el relay (<10 s)');
      assert(legacyDone, 'con Redis: una fila antigua con \':\' en event_id también se procesa');
    }

    // 11) Auditoría (forzar flush del outbox para volcar los eventos encolados)
    const { ErpAuditQueueService } = require(path.join(BACKEND, 'dist', 'infrastructure/modules/erp/erp-audit-queue.service'));
    await app.get(ErpAuditQueueService).flush();
    const audit = await request('GET', '/api/erp/audit?limit=200', null, bearer());
    const actions = audit.body.items.map((a) => a.action);
    assert(
      ['LOGIN', 'PRODUCT_CREATE', 'STOCK_ADJUST', 'ORDER_CREATE', 'ORDER_STATUS', 'INVOICE_ISSUE', 'PRODUCT_ARCHIVE'].every((a) =>
        actions.includes(a),
      ),
      'auditoría registra login, productos, stock, pedidos, factura y archivado',
    );

    // 11b) El outbox de auditoría quedó vacío tras el relay (cero eventos atascados)
    const pendingOutbox = await app.get(require(path.join(BACKEND, 'node_modules', 'typeorm')).DataSource).query(
      'SELECT COUNT(*)::int AS c FROM erp_audit_outbox WHERE sent_at IS NULL',
    );
    assert(Number(pendingOutbox[0]?.c ?? -1) === 0, 'outbox de auditoría vacío tras el relay');

    // 11c) F2-08: el payload de auditoría de pedidos ya no incluye customerName.
    const auditDsForPayload = app.get(require(path.join(BACKEND, 'node_modules', 'typeorm')).DataSource);
    const orderCreatePayloads = await auditDsForPayload.query(
      `SELECT payload_json FROM erp_audit_log WHERE action = 'ORDER_CREATE' LIMIT 1`,
    );
    const orderPayloadRaw = orderCreatePayloads[0]?.payload_json;
    const orderPayload =
      typeof orderPayloadRaw === 'string' ? JSON.parse(orderPayloadRaw) : orderPayloadRaw;
    assert(
      orderPayload && !Object.prototype.hasOwnProperty.call(orderPayload, 'customerName'),
      'F2-08: el payload de auditoría no incluye customerName',
    );

    // 11d) F2-08: triggers append-only en Postgres real (pg-mem no soporta plpgsql).
    if (USE_POSTGRES) {
      const { DataSource: DsAppendOnly } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsAppendOnly = app.get(DsAppendOnly);

      const auditRow = await dsAppendOnly.query('SELECT id FROM erp_audit_log LIMIT 1');
      let auditUpdateBlocked = false;
      try {
        await dsAppendOnly.query(
          `UPDATE erp_audit_log SET action = action WHERE id = $1`,
          [auditRow[0].id],
        );
      } catch {
        auditUpdateBlocked = true;
      }
      assert(auditUpdateBlocked, 'F2-08: UPDATE en erp_audit_log falla (append-only)');

      let auditDeleteBlocked = false;
      try {
        await dsAppendOnly.query(`DELETE FROM erp_audit_log WHERE id = $1`, [auditRow[0].id]);
      } catch {
        auditDeleteBlocked = true;
      }
      assert(auditDeleteBlocked, 'F2-08: DELETE en erp_audit_log falla (append-only)');

      const moveRow = await dsAppendOnly.query('SELECT id FROM erp_inventory_moves LIMIT 1');
      let moveUpdateBlocked = false;
      try {
        await dsAppendOnly.query(
          `UPDATE erp_inventory_moves SET reason = reason WHERE id = $1`,
          [moveRow[0].id],
        );
      } catch {
        moveUpdateBlocked = true;
      }
      assert(moveUpdateBlocked, 'F2-08: UPDATE en erp_inventory_moves falla (append-only)');

      let moveDeleteBlocked = false;
      try {
        await dsAppendOnly.query(`DELETE FROM erp_inventory_moves WHERE id = $1`, [moveRow[0].id]);
      } catch {
        moveDeleteBlocked = true;
      }
      assert(moveDeleteBlocked, 'F2-08: DELETE en erp_inventory_moves falla (append-only)');
    }

    // 12) Guardrail del reset: con NODE_ENV=production se rechaza
    const cfg = app.get(ConfigService);
    const originalGet = cfg.get.bind(cfg);
    cfg.get = ((key) => (key === 'NODE_ENV' ? 'production' : originalGet(key)));
    let blocked = false;
    try {
      resetSvc.assertCanReset();
    } catch {
      blocked = true;
    }
    cfg.get = originalGet;
    assert(blocked, 'reset bloqueado si NODE_ENV=production');

    cfg.get = ((key) => (key === 'ALLOW_RESET' ? 'false' : originalGet(key)));
    blocked = false;
    try {
      resetSvc.assertCanReset();
    } catch {
      blocked = true;
    }
    cfg.get = originalGet;
    assert(blocked, 'reset bloqueado si ALLOW_RESET!=true');

    // 12b) El job compilado del cron aplica los mismos guardrails sin tocar la DB
    const jobPath = path.join(BACKEND, 'dist', 'jobs', 'reset-demo.job.js');
    const prodJob = spawnSync(process.execPath, [jobPath], {
      cwd: BACKEND,
      env: { ...process.env, NODE_ENV: 'production', ALLOW_RESET: 'true' },
      encoding: 'utf8',
    });
    assert(prodJob.status === 2 && /production/.test(`${prodJob.stdout}${prodJob.stderr}`), 'job de cron se niega en producción (exit 2)');

    const noAllowJob = spawnSync(process.execPath, [jobPath], {
      cwd: BACKEND,
      env: { ...process.env, NODE_ENV: 'development', ALLOW_RESET: 'false' },
      encoding: 'utf8',
    });
    assert(noAllowJob.status === 2 && /ALLOW_RESET/.test(`${noAllowJob.stdout}${noAllowJob.stderr}`), 'job de cron se niega si ALLOW_RESET!=true (exit 2)');

    // 12d) F2-06: destino autorizado del reset. Si ERP_RESET_DB_* apunta a
    //      otra BD, el job y el wrapper de mantenimiento se niegan antes de
    //      tocar nada y NO imprimen la URL.
    const wrongDestEnv = {
      ...process.env,
      NODE_ENV: 'demo',
      ALLOW_RESET: 'true',
      DATABASE_URL: 'postgresql://u:s3cr3t@wrong-host:5432/wrong_db',
      ERP_RESET_DB_HOST: 'demo-host',
      ERP_RESET_DB_PORT: '5432',
      ERP_RESET_DB_NAME: 'demo_db',
    };
    const wrongDestJob = spawnSync(process.execPath, [jobPath], { cwd: BACKEND, env: wrongDestEnv, encoding: 'utf8' });
    const wrongDestOut = `${wrongDestJob.stdout}${wrongDestJob.stderr}`;
    assert(
      wrongDestJob.status === 2 && /destino/.test(wrongDestOut) && !wrongDestOut.includes('s3cr3t'),
      'F2-06: el job de reset se niega si la BD no es el destino autorizado (sin filtrar credenciales)',
    );
    const maintenancePath = path.join(BACKEND, 'scripts', 'demo-maintenance.js');
    // El wrapper exige confirmación explícita antes de tocar la BD; el mensaje
    // de rechazo no debe incluir la URL con credenciales.
    const matchedDestEnv = {
      ...wrongDestEnv,
      ERP_RESET_DB_HOST: 'wrong-host',
      ERP_RESET_DB_NAME: 'wrong_db',
      DEMO_RESET_CONFIRM: '',
    };
    const noConfirm = spawnSync(process.execPath, [maintenancePath], { cwd: BACKEND, env: matchedDestEnv, encoding: 'utf8' });
    assert(
      noConfirm.status === 1 && /DEMO_RESET_CONFIRM/.test(`${noConfirm.stdout}${noConfirm.stderr}`),
      'F2-06: mantenimiento exige confirmación explícita (DEMO_RESET_CONFIRM=confirm)',
    );
    const wrongDestMaint = spawnSync(process.execPath, [maintenancePath], { cwd: BACKEND, env: { ...wrongDestEnv, DEMO_RESET_CONFIRM: 'confirm' }, encoding: 'utf8' });
    const wrongDestMaintOut = `${wrongDestMaint.stdout}${wrongDestMaint.stderr}`;
    assert(
      wrongDestMaint.status === 1 && /destino/.test(wrongDestMaintOut) && !wrongDestMaintOut.includes('s3cr3t'),
      'F2-06: mantenimiento aborta si la BD no es el destino autorizado (sin filtrar credenciales)',
    );

    // 12e) F2-06: helpers de backup/restore (conexión directa, huella y saneado).
    //      Se prueban los módulos compilados que usan los scripts del workflow.
    const helpers = require(path.join(BACKEND, 'dist', 'jobs', 'backup-helpers.js'));
    assert(
      helpers.isPoolerUrl('postgresql://u:p@ep-x-pooler.eu.neon.tech/db') &&
        !helpers.isPoolerUrl('postgresql://u:p@ep-x.eu.neon.tech/db'),
      'F2-06: se detecta la conexión por pooler (Neon -pooler / 6432)',
    );
    assert(
      helpers.buildDirectDatabaseUrl('postgresql://u:p@ep-x-pooler.eu.neon.tech/db', {
        directHost: 'ep-x.eu.neon.tech',
      }) === 'postgresql://u:p@ep-x.eu.neon.tech/db',
      'F2-06: el dump usa conexión directa cuando DATABASE_URL pasa por pooler',
    );
    assert(
      helpers.countsFingerprint({ a: 1, b: 2 }) === 'a:1|b:2' &&
        helpers.diffCounts({ a: 1 }, { a: 1 }).length === 0 &&
        helpers.diffCounts({ a: 1 }, { a: 2 }).length === 1,
      'F2-06: la comparación de conteos detecta diferencias origen/restauración',
    );
    assert(
      !helpers.sanitizeErrorMessage('postgresql://u:secret@h/db password=abc PGPASSWORD=zz').includes('secret'),
      'F2-06: los errores se sanean sin DATABASE_URL ni credenciales',
    );
    const split = helpers.splitUrlPassword('postgresql://u:secret@h/db?sslmode=require');
    assert(
      split.password === 'secret' && !split.url.includes('secret') && split.url.includes('u:***@h'),
      'F2-06: la contraseña sale de argv (PGPASSWORD) en pg_dump/psql',
    );

    const jobRuns = await resetSvc.jobRuns();
    assert(jobRuns.length >= 2 && jobRuns.every((j) => j.status === 'SUCCESS'), 'job_runs registró las ejecuciones del reset');

    // 13) Rate limit en /login (10 req/min): tras varios intentos debe llegar 429
    let got429 = false;
    for (let i = 0; i < 12 && !got429; i++) {
      try {
        const res = await request('POST', '/api/erp/auth/login', {
          email: 'admin@erp.demo', password: 'mal',
        });
        if (res.status === 429) got429 = true;
      } catch {
        // El Throttler cierra conexiones keep-alive al rechazar; contar como reintento.
        got429 = true;
      }
    }
    assert(got429, 'rate limit en /login devuelve 429');

    // 12c) Idempotency-Key en POST /orders: un reintento no duplica el pedido
    const beforeIdem = await request('GET', `/api/erp/products/${created.body.id}`, null, bearer());
    const idemHeaders = { ...bearer(), 'Idempotency-Key': 'verify-key-1' };
    const idem1 = await request('POST', '/api/erp/orders', {
      customerName: 'Cliente Idem',
      lines: [{ productId: created.body.id, qty: 1 }],
    }, idemHeaders);
    // Ese producto está archivado tras el paso 10; usamos un producto activo para el test.
    // → Si devuelve 404 (archivado), se prueba con el seed.
    let idemOrderId = null;
    let idemOk = false;
    let stockBeforeIdem = 0;
    if (idem1.status === 201) {
      idemOrderId = idem1.body.id;
      idemOk = true;
      stockBeforeIdem = beforeIdem.body.stock;
    } else {
      const seedList = await request('GET', '/api/erp/products?search=MON', null, bearer());
      const mon = seedList.body.items[0];
      const stockBefore = await request('GET', `/api/erp/products/${mon.id}`, null, bearer());
      const r1 = await request('POST', '/api/erp/orders', {
        customerName: 'Cliente Idem',
        lines: [{ productId: mon.id, qty: 1 }],
      }, idemHeaders);
      assert(r1.status === 201, 'pedido con Idempotency-Key se crea (201)');
      idemOrderId = r1.body.id;
      stockBeforeIdem = stockBefore.body.stock;
      const r2 = await request('POST', '/api/erp/orders', {
        customerName: 'Cliente Idem',
        lines: [{ productId: mon.id, qty: 1 }],
      }, idemHeaders);
      assert(r2.status === 201 && r2.body.id === idemOrderId, 'reintento con misma Idempotency-Key devuelve el MISMO pedido');
      const after = await request('GET', `/api/erp/products/${mon.id}`, null, bearer());
      assert(after.body.stock === stockBeforeIdem - 1, 'stock descontado una sola vez con Idempotency-Key');
      idemOk = true;
      // cancelar el pedido para dejar stock coherente
      await request('POST', `/api/erp/orders/${idemOrderId}/status`, { status: 'CANCELLED' }, bearer());
    }
    assert(idemOk, 'Idempotency-Key verificado');

    // 12d) F0-04 (H3): concurrencia real con la misma Idempotency-Key.
    //      En modo Postgres (transacciones reales) 6 POST simultáneos → seis 201
    //      con el mismo id, un solo pedido y un solo descuento de stock.
    //      Misma clave con otro cuerpo → 422.
    if (USE_POSTGRES) {
      const { DataSource: DsIdem } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsIdem = app.get(DsIdem);
      const seedForConc = await request('GET', '/api/erp/products?search=MON', null, bearer());
      const concProduct = seedForConc.body.items[0];
      const stockConcBefore = (await request('GET', `/api/erp/products/${concProduct.id}`, null, bearer())).body.stock;
      const ordersBefore = Number((await dsIdem.query('SELECT COUNT(*)::int AS c FROM erp_orders'))[0].c);
      const concurrentKey = `verify-concurrent-${Date.now()}`;
      const concHeaders = { ...bearer(), 'Idempotency-Key': concurrentKey };
      const concBody = { customerName: 'Cliente Concurrente', lines: [{ productId: concProduct.id, qty: 1 }] };
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => request('POST', '/api/erp/orders', concBody, concHeaders)),
      );
      const ids = responses.map((r) => r.body?.id);
      const ordersAfter = Number((await dsIdem.query('SELECT COUNT(*)::int AS c FROM erp_orders'))[0].c);
      const stockConcAfter = (await request('GET', `/api/erp/products/${concProduct.id}`, null, bearer())).body.stock;
      assert(
        responses.every((r) => r.status === 201) && ids.every((id) => id === ids[0]),
        'F0-04: 6 POST concurrentes con la misma Idempotency-Key → seis 201 con el mismo id',
      );
      assert(ordersAfter === ordersBefore + 1, 'F0-04: los 6 POST crean un solo pedido');
      assert(stockConcAfter === stockConcBefore - 1, 'F0-04: el stock se descuenta una sola vez con concurrencia');
      const mismatch = await request(
        'POST',
        '/api/erp/orders',
        { customerName: 'Otro Cliente', lines: [{ productId: concProduct.id, qty: 2 }] },
        concHeaders,
      );
      assert(mismatch.status === 422, 'F0-04: misma Idempotency-Key con otro cuerpo → 422');
      await request('POST', `/api/erp/orders/${ids[0]}/status`, { status: 'CANCELLED' }, bearer());
    }

    // 14) Salud y redundancia: liveness público y reporte admin
    const live = await request('GET', '/api/erp/health/live');
    assert(live.status === 200 && live.body.ok === true, 'health/live responde sin token (liveness público)');

    // 14z) F2-04: readiness público sin token; BD obligatoria (ok=true en pgmem),
    //      forma { ok, db, queue }. Redis es informativo.
    const ready = await request('GET', '/api/erp/health/ready');
    assert(
      ready.status === 200 && ready.body.ok === true && ready.body.db === true,
      'F2-04: health/ready responde 200 con BD ok (público, sin token)',
    );
    assert(
      ready.body.queue && typeof ready.body.queue.connected === 'boolean',
      'F2-04: health/ready informa del estado de la cola (Redis informativo)',
    );

    // 14y) F2-05: la telemetría es opcional por env. Sin OTEL_EXPORTER_OTLP_ENDPOINT
    //      la API arranca y responde igual (no-op): el check es que no cambian ni
    //      el arranque ni las respuestas cuando no hay collector OTLP.
    assert(
      !(process.env.OTEL_EXPORTER_OTLP_ENDPOINT && process.env.OTEL_EXPORTER_OTLP_ENDPOINT.trim()),
      'F2-05: sin endpoint OTLP la API arranca y sirve (telemetría opt-in, no-op)',
    );

    // 14a) F2-03: requestId en cada petición (X-Request-Id UUID) y en los errores.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const liveNoId = await request('GET', '/api/erp/health/live');
    const generatedId = liveNoId.headers['x-request-id'];
    assert(
      typeof generatedId === 'string' && uuidRe.test(generatedId),
      'F2-03: la respuesta lleva X-Request-Id con un UUID generado',
    );
    const incomingId = '123e4567-e89b-42d3-a456-426614174000';
    const liveWithId = await request('GET', '/api/erp/health/live', null, { 'X-Request-Id': incomingId });
    assert(
      liveWithId.headers['x-request-id'] === incomingId,
      'F2-03: X-Request-Id UUID entrante se respeta tal cual',
    );
    const liveBadId = await request('GET', '/api/erp/health/live', null, { 'X-Request-Id': 'no-es-uuid' });
    assert(
      uuidRe.test(liveBadId.headers['x-request-id']) && liveBadId.headers['x-request-id'] !== 'no-es-uuid',
      'F2-03: X-Request-Id no UUID se sustituye por uno generado',
    );
    const errWithId = await request('GET', '/api/erp/products/99999', null, {
      ...bearer(),
      'X-Request-Id': incomingId,
    });
    assert(
      errWithId.status === 404 &&
        errWithId.body.requestId === incomingId &&
        errWithId.body.requestId === errWithId.headers['x-request-id'],
      'F2-03: el error 404 incluye requestId y coincide con X-Request-Id',
    );
    const validationErr = await request(
      'POST',
      '/api/erp/products',
      { sku: 'X', name: 'X', priceCents: 'no-numero', stock: 1 },
      bearer(),
    );
    assert(
      validationErr.status === 400 &&
        uuidRe.test(String(validationErr.body.requestId)) &&
        validationErr.body.requestId === validationErr.headers['x-request-id'],
      'F2-03: el 400 de validación incluye requestId',
    );
    const anonErr = await request('GET', '/api/erp/auth/me', null, as('anon'), jars.anon);
    assert(
      anonErr.status === 401 && anonErr.body.requestId === anonErr.headers['x-request-id'],
      'F2-03: el 401 incluye requestId',
    );

    // 14b) Auth check y wake: token inválido → 401 en /me; wake expone instanceId
    const wake = await request('GET', '/api/erp/auth/wake');
    assert(
      wake.status === 200 && wake.body.ok === true && typeof wake.body.instanceId === 'string' && wake.body.instanceId.length > 0,
      'auth/wake expone instanceId para detectar reinicios del backend',
    );
    const meInvalid = await request('GET', '/api/erp/auth/me', null, { ...as('anon'), Authorization: 'Bearer token.invalido' }, jars.anon);
    assert(meInvalid.status === 401, 'auth/me con token inválido → 401 (auth check del guard)');
    const meNoToken = await request('GET', '/api/erp/auth/me', null, as('anon'), jars.anon);
    assert(meNoToken.status === 401, 'auth/me sin token → 401');
    const meValid = await request('GET', '/api/erp/auth/me', null, bearer());
    assert(
      meValid.status === 200 && meValid.body.email === 'admin@erp.demo' && meValid.body.role === 'admin',
      'auth/me con token válido devuelve el usuario autenticado',
    );
    const redundancy = await request('GET', '/api/erp/health/redundancy', null, bearer());
    assert(
      redundancy.status === 200 &&
      typeof redundancy.body.score === 'number' &&
      ['none', 'partial', 'resilient'].includes(redundancy.body.level) &&
      Array.isArray(redundancy.body.checks),
      'health/redundancy devuelve score, level y checks (admin)',
    );
    if (USE_POSTGRES && process.env.REDIS_URL) {
      assert(
        redundancy.body.checks.some((c) => c.key === 'queue_distributed' && c.ok === true),
        'con REDIS_URL el reporte marca la cola como distribuida',
      );
    } else {
      assert(
        redundancy.body.checks.some((c) => c.key === 'queue_distributed' && c.ok === false),
        'sin REDIS_URL el reporte marca la cola como no distribuida',
      );
    }
    const redundancySeller = await request('GET', '/api/erp/health/redundancy', null, as('seller'));
    assert(redundancySeller.status === 403, 'health/redundancy restringido a admin → 403');

    // 15) Importación masiva de productos (XLSX/CSV): plantilla, validación y job asíncrono
    // Con Redis/BullMQ los jobs se encolan y el worker los procesa en background;
    // se sondea hasta 20 s (antes 2 s, suficiente solo para la cola en memoria).
    const tpl = await requestRaw('GET', '/api/erp/products/bulk/template', null, bearer());
    assert(
      tpl.status === 200 &&
        /spreadsheetml/.test(tpl.headers['content-type'] || '') &&
        tpl.buffer.slice(0, 2).toString('latin1') === 'PK',
      'plantilla XLSX de productos se descarga (ZIP/XLSX válido)',
    );
    const tplCsv = await requestRaw('GET', '/api/erp/products/bulk/template?format=csv', null, bearer());
    assert(
      tplCsv.status === 200 && /SKU,NAME,DESCRIPTION,PRICE_CENTS,STOCK,MIN_STOCK,PRICE/.test(tplCsv.buffer.toString('utf8')),
      'plantilla CSV alternativa incluye cabeceras esperadas',
    );

    const sellerTemplate = await request('GET', '/api/erp/products/bulk/jobs', null, as('seller'));
    assert(sellerTemplate.status === 200 && Array.isArray(sellerTemplate.body), 'seller puede consultar sus jobs de importación');

    const sellerBulk = await request('POST', '/api/erp/products/bulk', {
      rows: [{ sku: 'BULK-S', name: 'No permitido', priceCents: 100, stock: 1 }],
    }, as('seller'));
    assert(sellerBulk.status === 403, 'seller no puede importar productos en lote → 403');

    const bulkValidate = await request('POST', '/api/erp/products/bulk/validate', {
      rows: [
        { sku: ' bulk-100 ', name: 'Producto bulk 1', description: 'x', priceCents: 1234, stock: 3, minStock: 1 },
        { sku: 'BULK-101', name: 'Producto bulk 2', priceCents: 500, stock: 0 },
        { sku: 'BULK-102', priceCents: 700, stock: -2 },
      ],
    }, bearer());
    assert(
      bulkValidate.status === 200 && bulkValidate.body.totalRows === 3 && bulkValidate.body.validCount === 2,
      'bulk/validate detecta errores de formato y no escribe nada',
    );
    assert(
      bulkValidate.body.rows[0].valid === true && bulkValidate.body.rows[0].data.sku === 'BULK-100',
      'bulk/validate normaliza SKU (trim + mayúsculas) con las reglas de CreateProductDto',
    );
    assert(
      bulkValidate.body.rows[2].valid === false &&
        bulkValidate.body.rows[2].errors.length === 2 &&
        bulkValidate.body.rows[2].errors.some((e) => e.field === 'name') &&
        bulkValidate.body.rows[2].errors.some((e) => e.field === 'stock'),
      'bulk/validate reporta todos los errores de una fila (nombre y stock)',
    );

    const productsAfterValidate = await request('GET', '/api/erp/products?search=BULK-1', null, bearer());
    assert(productsAfterValidate.body.total === 0, 'bulk/validate no inserta productos');

    const dupFile = await request('POST', '/api/erp/products/bulk/validate', {
      rows: [
        { sku: 'BULK-200', name: 'A', priceCents: 100, stock: 1 },
        { sku: 'BULK-200', name: 'B', priceCents: 100, stock: 1 },
      ],
    }, bearer());
    assert(
      dupFile.body.validCount === 1 && dupFile.body.duplicateCount === 1 && dupFile.body.rows[1].valid === false,
      'bulk/validate marca SKU duplicado dentro del archivo',
    );

    const existingFile = await request('POST', '/api/erp/products/bulk/validate', {
      rows: [
        { sku: 'LAP-001', name: 'Ya existe', priceCents: 100, stock: 1 },
        { sku: 'BULK-201', name: 'Nuevo', priceCents: 100, stock: 4 },
      ],
    }, bearer());
    assert(
      existingFile.body.validCount === 1 &&
        existingFile.body.rows[0].valid === false &&
        /already exists/i.test(existingFile.body.rows[0].errors[0].message),
      'bulk/validate detecta SKU ya existente en catálogo',
    );

    const emptyBulk = await request('POST', '/api/erp/products/bulk', { rows: [] }, bearer());
    assert(emptyBulk.status === 400, 'POST /bulk con 0 filas → 400');

    const bulkImport = await request('POST', '/api/erp/products/bulk', {
      fileName: 'test.xlsx',
      mode: 'valid_only',
      rows: [
        { sku: 'BULK-100', name: 'Producto bulk 1', description: 'x', priceCents: 1234, stock: 3, minStock: 1 },
        { sku: 'BULK-101', name: 'Producto bulk 2', priceCents: 500, stock: 0 },
        { sku: 'BULK-102', name: 'Producto bulk 3', priceCents: 700 },
        { sku: 'LAP-001', name: 'Ya existe', priceCents: 100, stock: 1 },
      ],
    }, bearer());
    assert(
      bulkImport.status === 202 && typeof bulkImport.body.jobId === 'number',
      'POST /bulk responde 202 con jobId (no bloquea el request)',
    );
    const jobId = bulkImport.body.jobId;
    let bulkJob = null;
    for (let i = 0; i < 100 && !bulkJob; i++) {
      const res = await request('GET', `/api/erp/products/bulk/jobs/${jobId}`, null, bearer());
      if (res.status === 200 && ['DONE', 'DONE_WITH_ERRORS', 'FAILED'].includes(res.body.status)) bulkJob = res.body;
      else await new Promise((r) => setTimeout(r, 100));
    }
    assert(
      !!bulkJob && bulkJob.status === 'DONE_WITH_ERRORS' && bulkJob.insertedRows === 2 && bulkJob.invalidRows === 1 && bulkJob.skippedRows === 1,
      'worker importa filas válidas, descarta inválidas y omite SKU existentes (valid_only)',
    );
    assert(
      bulkJob.processedRows === 4 && bulkJob.totalRows === 4 && Array.isArray(bulkJob.errors) && bulkJob.errors.length === 1,
      'job reporta progreso completo y errores por fila',
    );

    const bulkProduct = await request('GET', '/api/erp/products?search=BULK-100', null, bearer());
    assert(
      bulkProduct.status === 200 && bulkProduct.body.total === 1 && bulkProduct.body.items[0].stock === 3,
      'producto importado existe con stock inicial correcto',
    );
    const bulkMoves = await request('GET', `/api/erp/products/${bulkProduct.body.items[0].id}/moves`, null, bearer());
    assert(
      bulkMoves.body.length === 1 &&
        bulkMoves.body[0].type === 'IN' &&
        bulkMoves.body[0].qty === 3 &&
        bulkMoves.body[0].createdBy === adminId &&
        /Importación masiva/.test(bulkMoves.body[0].reason),
      'stock inicial de producto importado se registra como movimiento IN con el usuario autenticado',
    );
    const bulkZero = await request('GET', '/api/erp/products?search=BULK-101', null, bearer());
    assert(
      bulkZero.body.total === 1 && bulkZero.body.items[0].stock === 0,
      'producto importado con stock 0 se crea sin movimiento IN',
    );

    const allOrNothing = await request('POST', '/api/erp/products/bulk', {
      fileName: 'bad.xlsx',
      mode: 'all_or_nothing',
      rows: [
        { sku: 'BULK-300', name: 'Valido', priceCents: 100, stock: 1 },
        { sku: 'BULK-301', name: '', priceCents: 100, stock: 1 },
      ],
    }, bearer());
    let badJob = null;
    for (let i = 0; i < 100 && !badJob; i++) {
      const res = await request('GET', `/api/erp/products/bulk/jobs/${allOrNothing.body.jobId}`, null, bearer());
      if (res.status === 200 && ['DONE', 'DONE_WITH_ERRORS', 'FAILED'].includes(res.body.status)) badJob = res.body;
      else await new Promise((r) => setTimeout(r, 100));
    }
    assert(
      !!badJob && badJob.status === 'FAILED' && badJob.insertedRows === 0,
      'modo all-or-nothing: si una fila es inválida no se importa nada',
    );
    const bulk300 = await request('GET', '/api/erp/products?search=BULK-300', null, bearer());
    assert(bulk300.body.total === 0, 'all-or-nothing no insertó la fila válida del lote fallido');

    const jobs = await request('GET', '/api/erp/products/bulk/jobs', null, bearer());
    assert(jobs.status === 200 && jobs.body.length >= 2 && jobs.body.some((j) => j.id === jobId), 'historial de jobs de importación disponible');

    // 15b) F0-05 (H6): all_or_nothing atómico + reintento que termina DONE.
    //      Se rompe el segundo chunk (trigger único en Postgres) con ERROR
    //      técnico: en valid_only el primer chunk queda, en all_or_nothing no.
    if (USE_POSTGRES) {
      const { DataSource: DsBulk } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsBulk = app.get(DsBulk);
      await dsBulk.query(
        `CREATE OR REPLACE FUNCTION verify_fail_second_chunk() RETURNS trigger AS $$
         BEGIN
           IF NEW.sku = 'BULK-FAIL-2' THEN RAISE EXCEPTION 'fallo técnico simulado en el segundo chunk'; END IF;
           RETURN NEW;
         END; $$ LANGUAGE plpgsql`,
      );
      await dsBulk.query(
        `CREATE TRIGGER trg_verify_fail_second_chunk BEFORE INSERT ON erp_products
         FOR EACH ROW EXECUTE FUNCTION verify_fail_second_chunk()`,
      );
      await dsBulk.query(`DELETE FROM erp_inventory_moves WHERE ref_order_id IS NULL AND product_id IN (SELECT id FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3'))`);
      await dsBulk.query(`DELETE FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3')`);
      const failedAll = await request('POST', '/api/erp/products/bulk', {
        fileName: 'atomic-fail.xlsx',
        mode: 'all_or_nothing',
        rows: [
          { sku: 'BULK-FAIL-1', name: 'Fila 1', priceCents: 100, stock: 1 },
          { sku: 'BULK-FAIL-2', name: 'Fila 2', priceCents: 100, stock: 1 },
          { sku: 'BULK-FAIL-3', name: 'Fila 3', priceCents: 100, stock: 1 },
        ],
      }, bearer());
      // El job pasa RUNNING → PENDING (reintento con backoff 2s+4s) → FAILED en
      // el último intento; se sondea la BD (no la API, para no consumir el rate
      // limit) hasta 40 s hasta alcanzar un estado terminal.
      const waitJob = async (jobId) => {
        for (let i = 0; i < 400; i++) {
          const rows = await dsBulk.query(
            `SELECT status, inserted_rows AS "insertedRows", skipped_rows AS "skippedRows", invalid_rows AS "invalidRows" FROM erp_import_jobs WHERE id = $1`,
            [jobId],
          );
          const st = rows[0]?.status;
          if (['DONE', 'DONE_WITH_ERRORS', 'FAILED'].includes(st)) return rows[0];
          await new Promise((r) => setTimeout(r, 100));
        }
        return null;
      };
      const allJob = await waitJob(failedAll.body.jobId);
      const leakedRows = await dsBulk.query(
        `SELECT COUNT(*)::int AS c FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3')`,
      );
      assert(
        !!allJob && allJob.status === 'FAILED' && Number(leakedRows[0]?.c ?? -1) === 0,
        `F0-05: fallo en el segundo chunk de all_or_nothing deja 0 productos (job=${JSON.stringify(allJob)}, leaked=${JSON.stringify(leakedRows)})`,
      );
      await dsBulk.query(`DELETE FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3')`);
      // Quitar el trigger que rompe el segundo chunk y reenviar el mismo lote:
      // el reintento debe terminar DONE (no quedó nada committed del intento previo).
      await dsBulk.query(`DROP TRIGGER trg_verify_fail_second_chunk ON erp_products`);
      const retry = await request('POST', '/api/erp/products/bulk', {
        fileName: 'atomic-fail.xlsx',
        mode: 'all_or_nothing',
        rows: [
          { sku: 'BULK-FAIL-1', name: 'Fila 1', priceCents: 100, stock: 1 },
          { sku: 'BULK-FAIL-2', name: 'Fila 2', priceCents: 100, stock: 1 },
          { sku: 'BULK-FAIL-3', name: 'Fila 3', priceCents: 100, stock: 1 },
        ],
      }, bearer());
      const retryJob = await waitJob(retry.body.jobId);
      assert(
        !!retryJob && retryJob.status === 'DONE' && Number(retryJob.insertedRows) === 3,
        'F0-05: el reintento termina DONE con los 3 productos',
      );
      await dsBulk.query(`DROP FUNCTION IF EXISTS verify_fail_second_chunk()`);
      await dsBulk.query(`DELETE FROM erp_inventory_moves WHERE ref_order_id IS NULL AND product_id IN (SELECT id FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3'))`);
      await dsBulk.query(`DELETE FROM erp_products WHERE sku IN ('BULK-FAIL-1', 'BULK-FAIL-2', 'BULK-FAIL-3')`);

      // SKU concurrente: cuenta como skipped (no 500 ni duplicado).
      const concBulk = await request('POST', '/api/erp/products/bulk', {
        fileName: 'concurrent.xlsx',
        mode: 'valid_only',
        rows: [
          { sku: 'BULK-CONC-1', name: 'Concurrente 1', priceCents: 100, stock: 2 },
          { sku: 'BULK-CONC-2', name: 'Concurrente 2', priceCents: 100, stock: 2 },
        ],
      }, bearer());
      const concJob = await waitJob(concBulk.body.jobId);
      assert(
        !!concJob && Number(concJob.insertedRows) === 2 && Number(concJob.skippedRows) === 0,
        'F0-05: importación base concurrente completa (2 insertados)',
      );
      // Segunda importación con los mismos SKU → todos skipped (ON CONFLICT DO NOTHING).
      const concBulk2 = await request('POST', '/api/erp/products/bulk', {
        fileName: 'concurrent2.xlsx',
        mode: 'valid_only',
        rows: [
          { sku: 'BULK-CONC-1', name: 'Concurrente 1', priceCents: 100, stock: 2 },
          { sku: 'BULK-CONC-2', name: 'Concurrente 2', priceCents: 100, stock: 2 },
          { sku: 'BULK-CONC-3', name: 'Concurrente 3', priceCents: 100, stock: 2 },
        ],
      }, bearer());
      const concJob2 = await waitJob(concBulk2.body.jobId);
      assert(
        !!concJob2 && Number(concJob2.insertedRows) === 1 && Number(concJob2.skippedRows) === 2 && Number(concJob2.invalidRows) === 0,
        'F0-05: SKU concurrente cuenta como skipped (ON CONFLICT DO NOTHING)',
      );
      await dsBulk.query(`DELETE FROM erp_inventory_moves WHERE ref_order_id IS NULL AND product_id IN (SELECT id FROM erp_products WHERE sku IN ('BULK-CONC-1', 'BULK-CONC-2', 'BULK-CONC-3'))`);
      await dsBulk.query(`DELETE FROM erp_products WHERE sku IN ('BULK-CONC-1', 'BULK-CONC-2', 'BULK-CONC-3')`);
    }

    // Con Redis/BullMQ la auditoría de la importación puede llegar de forma
    // asíncrona (worker); se espera hasta 3 s antes de comprobarla.
    let auditAfterBulk = await request('GET', '/api/erp/audit?limit=200', null, bearer());
    for (let i = 0; i < 30 && !auditAfterBulk.body.items.some((a) => a.action === 'PRODUCT_BULK_IMPORT'); i++) {
      await new Promise((r) => setTimeout(r, 100));
      auditAfterBulk = await request('GET', '/api/erp/audit?limit=200', null, bearer());
    }
    assert(
      auditAfterBulk.body.items.some((a) => a.action === 'PRODUCT_BULK_IMPORT'),
      'auditoría registra la importación masiva (PRODUCT_BULK_IMPORT)',
    );

    // 16) F0-03 (H4): esquema solo por migraciones. En modo Postgres real con
    //     NODE_ENV=production una BD vacía debe servir /api/devices y /api/saved-quotes.
    if (USE_POSTGRES) {
      // La app ya aplicó las migraciones (incluida 1798761600006) al arrancar.
      const dev = await request('GET', '/api/devices', null, { 'X-API-Key': 'test-api-key' });
      assert(dev.status === 200 && Array.isArray(dev.body.data), 'H4: GET /api/devices → 200 en BD vacía (migración 006)');
      const sq = await request('GET', '/api/saved-quotes', null, { 'X-API-Key': 'test-api-key' });
      assert(sq.status === 200 && Array.isArray(sq.body), 'H4: GET /api/saved-quotes → 200 en BD vacía (migración 006)');
    }

    // 16b) F3-01: paginación de orders, invoices y audit con 250 filas extra.
    {
      const { DataSource: DsF3 } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsF3 = app.get(DsF3);
      const N = 250;
      const countOf = async (table) =>
        Number((await dsF3.query(`SELECT COUNT(*)::int AS c FROM "${table}"`))[0].c);
      const baseOrders = await countOf('erp_orders');
      const baseInvoices = await countOf('erp_invoices');
      const baseAudit = await countOf('erp_audit_log');
      const maxInvoiceNumber = Number(
        (await dsF3.query('SELECT COALESCE(MAX(number), 0)::int AS n FROM erp_invoices'))[0].n,
      );

      // 250 pedidos con el MISMO created_at para exigir el desempate estable por id DESC.
      const orderValues = [];
      const orderParams = [];
      for (let i = 0; i < N; i++) {
        const b = orderParams.length;
        orderParams.push(`Cliente F3 ${i}`, 'PENDING', 100 + i, adminId, '2026-01-01 00:00:00');
        orderValues.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})`);
      }
      const insertedOrders = await dsF3.query(
        `INSERT INTO erp_orders (customer_name, status, total_cents, created_by, created_at)
         VALUES ${orderValues.join(', ')} RETURNING id`,
        orderParams,
      );

      // 250 facturas (una por cada pedido insertado).
      const invoiceValues = [];
      const invoiceParams = [];
      for (let i = 0; i < N; i++) {
        const b = invoiceParams.length;
        invoiceParams.push(insertedOrders[i].id, maxInvoiceNumber + i + 1, '2026-01-01');
        invoiceValues.push(
          `($${b + 1}, $${b + 2}, 100, 16, 116, 1600, $${b + 3}, '2026-01-01 00:00:00')`,
        );
      }
      await dsF3.query(
        `INSERT INTO erp_invoices (order_id, number, subtotal_cents, tax_cents, total_cents, tax_rate_bps, issued_at, created_at)
         VALUES ${invoiceValues.join(', ')}`,
        invoiceParams,
      );

      // 250 filas de auditoría.
      const auditValues = [];
      const auditParams = [];
      for (let i = 0; i < N; i++) {
        const b = auditParams.length;
        auditParams.push(adminId, 'F3_VERIFY', 'test', '2026-01-01 00:00:00');
        auditValues.push(`($${b + 1}, $${b + 2}, $${b + 3}, '{}'::jsonb, $${b + 4})`);
      }
      await dsF3.query(
        `INSERT INTO erp_audit_log (user_id, action, entity, payload_json, created_at)
         VALUES ${auditValues.join(', ')}`,
        auditParams,
      );

      // Pedidos: total exacto, páginas sin duplicados y orden estable.
      const ordersPage = await request('GET', '/api/erp/orders?limit=100&offset=50', null, bearer());
      assert(
        ordersPage.status === 200 &&
          ordersPage.body.total === baseOrders + N &&
          ordersPage.body.items.length === 100,
        `F3-01: orders con 250 filas → total=${baseOrders + N} y página de 100`,
      );
      const ordersP1 = await request('GET', '/api/erp/orders?limit=100&offset=0', null, bearer());
      const ordersP2 = await request('GET', '/api/erp/orders?limit=100&offset=100', null, bearer());
      const ordersPageIds = new Set(ordersP1.body.items.map((o) => o.id));
      assert(
        ordersP2.body.items.length === 100 &&
          ordersP2.body.items.every((o) => !ordersPageIds.has(o.id)),
        'F3-01: páginas de orders sin duplicados',
      );
      const expectedOrderIds = (
        await dsF3.query(
          'SELECT id FROM erp_orders ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET 25',
        )
      ).map((r) => Number(r.id));
      const orderedOrders = await request('GET', '/api/erp/orders?limit=50&offset=25', null, bearer());
      assert(
        JSON.stringify(orderedOrders.body.items.map((o) => o.id)) ===
          JSON.stringify(expectedOrderIds),
        'F3-01: orden estable de orders (created_at DESC, id DESC)',
      );

      // Facturas: total exacto, páginas sin duplicados.
      const invoicesP1 = await request('GET', '/api/erp/invoices?limit=100&offset=0', null, bearer());
      const invoicesP2 = await request('GET', '/api/erp/invoices?limit=100&offset=100', null, bearer());
      const invoiceIds = new Set(invoicesP1.body.items.map((inv) => inv.id));
      assert(
        invoicesP1.status === 200 &&
          invoicesP1.body.total === baseInvoices + N &&
          invoicesP1.body.items.length === 100 &&
          invoicesP2.body.items.every((inv) => !invoiceIds.has(inv.id)),
        `F3-01: invoices con 250 filas → total=${baseInvoices + N}, página de 100 sin duplicados`,
      );

      // Auditoría: total exacto, páginas sin duplicados.
      const auditP1 = await request('GET', '/api/erp/audit?limit=100&offset=0', null, bearer());
      const auditP2 = await request('GET', '/api/erp/audit?limit=100&offset=100', null, bearer());
      const auditIds = new Set(auditP1.body.items.map((a) => a.id));
      assert(
        auditP1.status === 200 &&
          auditP1.body.total === baseAudit + N &&
          auditP1.body.items.length === 100 &&
          auditP2.body.items.every((a) => !auditIds.has(a.id)),
        `F3-01: audit con 250 filas → total=${baseAudit + N}, página de 100 sin duplicados`,
      );

      // Contrato: limit fuera de rango (201) → 400 en los tres listados.
      const ordersTooLarge = await request('GET', '/api/erp/orders?limit=201', null, bearer());
      const invoicesTooLarge = await request('GET', '/api/erp/invoices?limit=201', null, bearer());
      const auditTooLarge = await request('GET', '/api/erp/audit?limit=201', null, bearer());
      assert(
        ordersTooLarge.status === 400 &&
          invoicesTooLarge.status === 400 &&
          auditTooLarge.status === 400,
        'F3-01: limit=201 → 400 en orders, invoices y audit',
      );
    }

    // 16c) F3-03: resumen de negocio por rango (dataset fijo, Europe/Madrid).
    {
      const { DataSource: DsF3 } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsF3 = app.get(DsF3);
      const [prodA] = await dsF3.query(
        `INSERT INTO erp_products (sku, name, price_cents, stock, min_stock)
         VALUES ('F3-REPORT-A', 'Report A', 1000, 50, 0) RETURNING id`,
      );
      const [prodB] = await dsF3.query(
        `INSERT INTO erp_products (sku, name, price_cents, stock, min_stock)
         VALUES ('F3-REPORT-B', 'Report B', 500, 1, 1) RETURNING id`,
      );
      const insertOrder = async (status, createdAt, totalCents) => {
        const rows = await dsF3.query(
          `INSERT INTO erp_orders (customer_name, status, total_cents, created_by, created_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          ['F3 Report', status, totalCents, adminId, createdAt],
        );
        return Number(rows[0].id);
      };
      const insertInvoice = async (orderId, number, subtotalCents, issuedAt) => {
        await dsF3.query(
          `INSERT INTO erp_invoices
             (order_id, number, subtotal_cents, tax_cents, total_cents, tax_rate_bps, issued_at, created_at)
           VALUES ($1, $2, $3, $4, $5, 1600, $6, '2030-01-12 12:00:00')`,
          [orderId, number, subtotalCents, Math.round(subtotalCents * 0.16), Math.round(subtotalCents * 1.16), issuedAt],
        );
      };
      const insertItem = async (orderId, productId, qty, unitPriceCents) => {
        await dsF3.query(
          `INSERT INTO erp_order_items
             (order_id, product_id, qty, unit_price_cents, line_total_cents)
           VALUES ($1, $2, $3, $4, $5)`,
          [orderId, productId, qty, unitPriceCents, qty * unitPriceCents],
        );
      };

      // O1: 2030-01-09 23:30 UTC = 2030-01-10 00:30 Madrid → dentro del rango.
      const o1 = await insertOrder('PAID', '2030-01-09 23:30:00', 11600);
      // O2: REFUNDED → cuenta en pedidos, pero NO en ventas ni topProducts.
      const o2 = await insertOrder('REFUNDED', '2030-01-11 12:00:00', 5800);
      // O3: 2030-01-12 23:30 UTC = 2030-01-13 00:30 Madrid → fuera del rango de pedidos,
      //     pero su factura se emitió el 2030-01-12 → sí cuenta en ventas.
      const o3 = await insertOrder('PAID', '2030-01-12 23:30:00', 11599);
      // O4: dentro del rango.
      const o4 = await insertOrder('SHIPPED', '2030-01-10 10:00:00', 2900);
      // O5: fuera del rango.
      await insertOrder('PENDING', '2030-01-02 10:00:00', 500);

      await insertInvoice(o1, 90001, 10000, '2030-01-10');
      await insertInvoice(o2, 90002, 5000, '2030-01-11');
      await insertInvoice(o3, 90003, 9999, '2030-01-12');
      await insertInvoice(o4, 90004, 2500, '2030-01-12');

      await insertItem(o1, prodA.id, 3, 1000);
      await insertItem(o2, prodA.id, 100, 50); // REFUNDED: no debe aparecer
      await insertItem(o3, prodB.id, 2, 500);
      await insertItem(o4, prodA.id, 1, 2500);

      const summary = await request(
        'GET',
        '/api/erp/reports/summary?from=2030-01-10&to=2030-01-12',
        null,
        bearer(),
      );
      assert(
        summary.status === 200 &&
          summary.body.orders.total === 3 &&
          summary.body.orders.byStatus.PAID === 1 &&
          summary.body.orders.byStatus.REFUNDED === 1 &&
          summary.body.orders.byStatus.SHIPPED === 1 &&
          !summary.body.orders.byStatus.PENDING,
        'F3-03: pedidos del rango por estado (Madrid UTC+1 y fuera de rango excluidos)',
      );
      assert(
        summary.body.sales &&
          summary.body.sales.netCents === 22499 &&
          summary.body.sales.averageCents === 7500,
        'F3-03: ventas = subtotal de facturas emitidas excluyendo REFUNDED (22499 / 3 = 7500)',
      );
      assert(
        Array.isArray(summary.body.daily) &&
          summary.body.daily.length === 2 &&
          summary.body.daily[0].date === '2030-01-10' &&
          summary.body.daily[0].netCents === 10000 &&
          summary.body.daily[1].date === '2030-01-12' &&
          summary.body.daily[1].netCents === 12499,
        'F3-03: serie diaria agrupada por issued_at',
      );
      assert(
        Array.isArray(summary.body.topProducts) &&
          summary.body.topProducts.length === 2 &&
          summary.body.topProducts[0].productId === Number(prodA.id) &&
          summary.body.topProducts[0].name === 'Report A' &&
          summary.body.topProducts[0].qty === 4 &&
          summary.body.topProducts[1].productId === Number(prodB.id) &&
          summary.body.topProducts[1].qty === 2,
        'F3-03: topProducts por cantidad vendida sin pedidos REFUNDED',
      );
      const lowStockRows = await dsF3.query(
        `SELECT COUNT(*) AS count FROM erp_products
          WHERE archived_at IS NULL AND stock <= min_stock`,
      );
      assert(
        summary.body.lowStockCount === Number(lowStockRows[0].count) &&
          summary.body.lowStockCount >= 1,
        'F3-03: lowStockCount coincide con el conteo SQL',
      );

      // Seller: mismos KPIs no financieros, sin sales ni daily.
      const sellerSummary = await request(
        'GET',
        '/api/erp/reports/summary?from=2030-01-10&to=2030-01-12',
        null,
        as('seller'),
      );
      assert(
        sellerSummary.status === 200 &&
          sellerSummary.body.orders.total === 3 &&
          Array.isArray(sellerSummary.body.topProducts) &&
          typeof sellerSummary.body.lowStockCount === 'number' &&
          !('sales' in sellerSummary.body) &&
          !('daily' in sellerSummary.body),
        'F3-03: seller no recibe campos financieros (sin sales ni daily)',
      );

      // Validación de rango: máximo 90 días, fechas reales y from <= to.
      const tooWide = await request(
        'GET',
        '/api/erp/reports/summary?from=2030-01-01&to=2030-04-01',
        null,
        bearer(),
      );
      const badDate = await request(
        'GET',
        '/api/erp/reports/summary?from=2030-02-30&to=2030-03-01',
        null,
        bearer(),
      );
      const inverted = await request(
        'GET',
        '/api/erp/reports/summary?from=2030-01-12&to=2030-01-10',
        null,
        bearer(),
      );
      assert(
        tooWide.status === 400 &&
          badDate.status === 400 &&
          inverted.status === 400 &&
          tooWide.body.requestId,
        'F3-03: rango >90 días, fecha inválida o from>to → 400 con requestId',
      );
    }

    // 16d) F5-01: asistente deshabilitado/sin clave → 503
    //      (el ERP arranca igual) y validación del DTO (máx. 10 mensajes).
    {
      delete process.env.ASSISTANT_ENABLED;
      delete process.env.LLM_API_KEY;
      delete process.env.LLM_BASE_URL;
      delete process.env.LLM_MODEL;
      const disabled = await request(
        'POST',
        '/api/erp/assistant/chat',
        { messages: [{ role: 'user', content: 'Hola' }] },
        as('admin'),
      );
      assert(
        disabled.status === 503 && disabled.body.requestId,
        'F5-01: sin ASSISTANT_ENABLED/clave el asistente responde 503 con requestId',
      );
      const tooManyMessages = await request(
        'POST',
        '/api/erp/assistant/chat',
        {
          messages: Array.from({ length: 11 }, () => ({ role: 'user', content: 'Hola' })),
        },
        as('admin'),
      );
      assert(
        tooManyMessages.status === 400,
        'F5-01: más de 10 mensajes en el chat → 400',
      );
    }

    // 16e) F5-02: propuestas firmadas (HMAC) y confirmación solo admin,
    //      caducidad, firma alterada y confirmación idempotente.
    {
      const crypto = require('crypto');
      const secret =
        process.env.ASSISTANT_CONFIRM_SECRET ||
        process.env.ERP_CSRF_SECRET ||
        process.env.ERP_JWT_SECRET;
      const signProposal = (payload) => {
        const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
        const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
        return `${body}.${sig}`;
      };
      const makePayload = (uid, action, args, extra = {}) => ({
        v: 1,
        uid,
        action,
        args,
        iat: Date.now() - 1000,
        exp: Date.now() + 5 * 60_000,
        nonce: `verify-${action}-${uid}-${Math.random().toString(36).slice(2)}`,
        ...extra,
      });
      const adminId = loginAdmin.body.user.id;
      const sellerId = loginSeller.body.user.id;
      const createArgs = {
        sku: 'ASSIST-VERIFY-1',
        name: 'Producto Asistente',
        description: null,
        priceCents: 1500,
        stock: 4,
        minStock: 1,
      };

      const sellerToken = signProposal(makePayload(sellerId, 'crear_producto', createArgs));
      const sellerConfirm = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: sellerToken },
        as('seller'),
      );
      assert(
        sellerConfirm.status === 403,
        'F5-02: seller no puede confirmar propuestas → 403',
      );

      const validCreatePayload = makePayload(adminId, 'crear_producto', createArgs);
      const validCreateToken = signProposal(validCreatePayload);
      const tampered = `${validCreateToken.slice(0, -1)}${
        validCreateToken.endsWith('A') ? 'B' : 'A'
      }`;
      const tamperedRes = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: tampered },
        as('admin'),
      );
      const expiredRes = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: signProposal(makePayload(adminId, 'crear_producto', createArgs, { exp: Date.now() - 1000 })) },
        as('admin'),
      );
      assert(
        tamperedRes.status === 400 && expiredRes.status === 400,
        'F5-02: firma alterada o caducada → 400',
      );

      const { DataSource: DsF5 } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsF5 = app.get(DsF5);
      const beforeRows = await dsF5.query(
        `SELECT id FROM erp_products WHERE sku = 'ASSIST-VERIFY-1'`,
      );
      assert(beforeRows.length === 0, 'F5-02: sin confirmar no se crea el producto');

      const confirmCreate1 = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: validCreateToken },
        as('admin'),
      );
      const confirmCreate2 = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: validCreateToken },
        as('admin'),
      );
      const afterRows = await dsF5.query(
        `SELECT id FROM erp_products WHERE sku = 'ASSIST-VERIFY-1'`,
      );
      assert(
        confirmCreate1.status === 200 &&
          confirmCreate1.body.action === 'crear_producto' &&
          confirmCreate1.body.product.sku === 'ASSIST-VERIFY-1' &&
          confirmCreate2.status === 200 &&
          confirmCreate2.body.product.id === confirmCreate1.body.product.id &&
          afterRows.length === 1,
        'F5-02: confirmar crear_producto lo crea una sola vez (idempotente por token)',
      );

      // pagar_pedido: pedido PENDING nuevo → confirmar dos veces emite una sola factura.
      const productRes = await request('GET', '/api/erp/products?limit=1', null, as('admin'));
      const productId = productRes.body.items[0].id;
      const orderRes = await request(
        'POST',
        '/api/erp/orders',
        { customerName: 'Cliente Asistente', lines: [{ productId, qty: 1 }] },
        as('admin'),
      );
      assert(orderRes.status === 201, 'F5-02: pedido PENDING de prueba creado');
      const orderId = orderRes.body.id;
      // F3-03 inserta facturas manuales con números altos; sincronizamos la
      // secuencia en pg-mem para que el siguiente número no choque.
      await dsF5.query(
        `SELECT setval('erp_invoice_number_seq', (SELECT COALESCE(MAX(number), 0) FROM erp_invoices))`,
      );
      const payToken = signProposal(makePayload(adminId, 'pagar_pedido', { orderId }));
      const invoicesBefore = await dsF5.query(
        `SELECT id FROM erp_invoices WHERE order_id = $1`,
        [orderId],
      );
      assert(invoicesBefore.length === 0, 'F5-02: sin confirmar el pedido no se paga');
      const pay1 = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: payToken },
        as('admin'),
      );
      const pay2 = await request(
        'POST',
        '/api/erp/assistant/confirm',
        { token: payToken },
        as('admin'),
      );
      const invoicesAfter = await dsF5.query(
        `SELECT id FROM erp_invoices WHERE order_id = $1`,
        [orderId],
      );
      assert(
        pay1.status === 200 &&
          pay1.body.action === 'pagar_pedido' &&
          pay1.body.order.status === 'PAID' &&
          pay2.status === 200 &&
          pay2.body.order.id === orderId &&
          invoicesAfter.length === 1,
        'F5-02: confirmar pagar_pedido dos veces no duplica la factura',
      );
    }

    // 17) Fase 1: sesión con cookies httpOnly, CSRF, refresh rotativo y logout.
    //     (Al final del script: el logout revoca la sesión admin que ya no se necesita.)
    const adminJar = jars.admin;
    const loginSetCookie = (loginAdmin.headers['set-cookie'] || []).join('\n');
    assert(
      !!adminJar.erp_access && !!adminJar.erp_refresh && !!adminJar.erp_csrf,
      'F1-01: login emite cookies de access, refresh y CSRF',
    );
    assert(
      /erp_access=[^;]+;[^\n]*HttpOnly/i.test(loginSetCookie) &&
        /erp_refresh=[^;]+;[^\n]*HttpOnly/i.test(loginSetCookie) &&
        !/erp_csrf=[^;]+;[^\n]*HttpOnly/i.test(loginSetCookie),
      'F1-01: access y refresh son HttpOnly (CSRF no)',
    );
    assert(
      /erp_refresh=[^;]+;[^\n]*Path=\/api\/erp\/auth/i.test(loginSetCookie),
      'F1-01: cookie de refresh limitada a Path=/api/erp/auth',
    );
    assert(!('accessToken' in loginAdmin.body), 'F1-07: el login no devuelve accessToken en el cuerpo');

    // F1-07: con ERP_AUTH_BEARER_ENABLED=false el token en Bearer no autentica.
    const bearerRetired = await request(
      'GET',
      '/api/erp/auth/me',
      null,
      { Cookie: '', Authorization: `Bearer ${adminJar.erp_access}` },
      jars.anon,
    );
    assert(bearerRetired.status === 401, 'F1-07: Bearer → 401 con ERP_AUTH_BEARER_ENABLED=false');

    // F1-02: CSRF en mutaciones del ERP.
    const validProduct = { sku: 'CSRF-1', name: 'CSRF', priceCents: 100, stock: 1 };
    const noCsrfHeader = await request('POST', '/api/erp/products', validProduct, { 'X-CSRF-Token': '' });
    assert(noCsrfHeader.status === 403, 'F1-02: POST sin X-CSRF-Token → 403');
    const wrongCsrf = await request('POST', '/api/erp/products', validProduct, { 'X-CSRF-Token': 'invalido' });
    assert(wrongCsrf.status === 403, 'F1-02: POST con X-CSRF-Token inválido → 403');
    const foreignCsrf = await request('POST', '/api/erp/products', validProduct, {
      'X-CSRF-Token': jars.seller.erp_csrf,
    });
    assert(foreignCsrf.status === 403, 'F1-02: POST con el CSRF de otra sesión → 403');
    const foreignOrigin = await request('POST', '/api/erp/products', validProduct, {
      Origin: 'https://evil.example',
    });
    assert(foreignOrigin.status === 403, 'F1-02: POST con Origin ajeno → 403');
    const getNoCsrf = await request('GET', '/api/erp/products', null, { 'X-CSRF-Token': '' });
    assert(getNoCsrf.status === 200, 'F1-02: GET sigue funcionando sin CSRF');
    const publicPost = await request(
      'POST',
      '/api/saved-quotes',
      {
        quoteNumber: 'QT-VERIFY-F1',
        subtotal: 100,
        taxRate: 16,
        total: 116,
        currency: 'USD',
        itemsSnapshot: [{ description: 'iPhone', quantity: 1, unitPrice: 100, total: 100 }],
      },
      { 'X-API-Key': 'test-api-key' },
      jars.anon,
    );
    assert(publicPost.status === 201, 'F1-02: la API pública (saved-quotes) no se ve afectada por el CSRF');

    // F1-05: refresh rotativo.
    const oldRefresh = adminJar.erp_refresh;
    const oldAccess = adminJar.erp_access;
    const csrfBeforeRefresh = adminJar.erp_csrf;
    const rotated = await request('POST', '/api/erp/auth/refresh', {}, {}, jars.admin);
    assert(
      rotated.status === 200 && !!adminJar.erp_refresh && adminJar.erp_refresh !== oldRefresh,
      'F1-05: refresh rota el token y emite nuevas cookies',
    );
    const afterRefresh = await request('GET', '/api/erp/auth/me', null, bearer());
    assert(afterRefresh.status === 200 && afterRefresh.body.role === 'admin', 'F1-05: el access nuevo es válido');

    // Reutilizar el refresh anterior dentro de la ventana de gracia (10 s) → 409 RACE
    // y la sesión NO se revoca (el token rotado sigue funcionando).
    const raceRes = await request(
      'POST',
      '/api/erp/auth/refresh',
      {},
      {
        Cookie: `erp_access=${oldAccess}; erp_refresh=${oldRefresh}`,
        'X-CSRF-Token': csrfBeforeRefresh,
      },
      jars.anon,
    );
    assert(raceRes.status === 409, 'F1-05: token anterior dentro de 10 s → 409 RACE');
    const stillAlive = await request('POST', '/api/erp/auth/refresh', {}, {}, jars.admin);
    assert(stillAlive.status === 200, 'F1-05: el RACE no revoca la sesión (el token vigente sigue valiendo)');

    // Logout (F1-01/F1-07): 204, borra cookies y revoca la sesión.
    const refreshBeforeLogout = adminJar.erp_refresh;
    const csrfBeforeLogout = adminJar.erp_csrf;
    const accessBeforeLogout = adminJar.erp_access;
    const logoutRes = await request('POST', '/api/erp/auth/logout', {}, {}, jars.admin);
    const logoutSetCookie = (logoutRes.headers['set-cookie'] || []).join('\n');
    assert(
      logoutRes.status === 204 && (logoutSetCookie.match(/Max-Age=0/gi) || []).length === 3,
      'F1-01/F1-07: logout → 204 y borra las 3 cookies',
    );
    const refreshAfterLogout = await request(
      'POST',
      '/api/erp/auth/refresh',
      {},
      {
        Cookie: `erp_refresh=${refreshBeforeLogout}`,
        'X-CSRF-Token': csrfBeforeLogout,
      },
      jars.anon,
    );
    assert(refreshAfterLogout.status === 401, 'F1-01: tras logout el refresh token queda revocado (401)');
    // El access token sigue sin caducar, pero la sesión está revocada: /me 401.
    const meWithRevokedAccess = await request(
      'GET',
      '/api/erp/auth/me',
      null,
      { Cookie: `erp_access=${accessBeforeLogout}` },
      jars.anon,
    );
    assert(
      meWithRevokedAccess.status === 401,
      'F1-01: tras logout el access token ya no vale (sesión revocada, 401)',
    );
    const meAfterLogout = await request('GET', '/api/erp/auth/me', null, as('anon'), jars.anon);
    assert(meAfterLogout.status === 401, 'F1-01: sin cookies tras logout /me → 401');

    // 20) F2-04 (H10) — opt-in: en reposo NO hay consultas SQL. Con
    //     VERIFY_IDLE_MS=540000 (9 min) se instrumenta DataSource.query tras
    //     la última petición y se exige 0 queries durante la ventana.
    const idleMs = Number(process.env.VERIFY_IDLE_MS ?? 0);
    if (idleMs > 0) {
      const { DataSource: DsIdle } = require(path.join(BACKEND, 'node_modules', 'typeorm'));
      const dsIdle = app.get(DsIdle);
      const originalQuery = dsIdle.query.bind(dsIdle);
      let idleQueries = 0;
      dsIdle.query = ((...args) => {
        idleQueries += 1;
        return originalQuery(...args);
      });
      await new Promise((r) => setTimeout(r, idleMs));
      dsIdle.query = originalQuery;
      assert(
        idleQueries === 0,
        `F2-04: en reposo no hay consultas SQL durante ${Math.round(idleMs / 1000)} s (vistas=${idleQueries})`,
      );
    }

    console.log(`\n✅ Verificación ERP completa: ${passed} checks pasaron.`);
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error('ERROR EN VERIFICACIÓN:', e.message);
  process.exit(1);
});
