#!/usr/bin/env node
/**
 * F2-07 · Verificación de IaC: blueprint de Render y rewrites por host de Vercel.
 *
 * Qué comprueba (sin red, sin secretos, sin paneles):
 *  1. `render.yaml` es YAML válido y declara los dos servicios: producción
 *     (`portfolio-api`, plan pagado) y staging (`portfolio-api-staging`, plan
 *     `free`), ambos con `NODE_ENV`, `DB_SSL`, `CORS_ALLOW_VERCEL`,
 *     `ERP_AUTH_BEARER_ENABLED=false`, `healthCheckPath` y `runtime: node`.
 *  2. Las variables sensibles llevan `sync: false` (se rellenan en el panel,
 *     nunca en el repo) y ninguna variable tiene un valor de secreto
 *     hardcodeado. Los secretos se comprueban por **servicio**: un secreto
 *     presente en producción sin `sync: false` falla, aunque staging lo tenga.
 *  3. `frontend/vercel.json` valida y los rewrites de `/api/erp` están separados
 *     por host: producción (`PROD_HOST`) → API de producción; cualquier otro
 *     host (preview/staging) → API de staging. El orden importa: el rewrite
 *     específico de producción va antes del catch-all de staging.
 *  4. Ninguno de los hosts de staging coincide con el de producción (para que
 *     un preview no pueda escribir en la BD de producción).
 *  5. Si `frontend/vercel.ts` existe (configuración programática), se comprueba
 *     que resuelve el backend por `VERCEL_ENV` y no tiene el rewrite de prod
 *     escrito en `vercel.json` (Vercel no permite ambos archivos).
 *
 * Uso: node scripts/verify-iac.js  (o `npm run verify:iac` desde la raíz)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Host de producción. Si se cambia (dominio propio o proyecto nuevo), hay que
// cambiarlo aquí y en el rewrite de producción de `frontend/vercel.json`.
const PROD_HOST = 'portfolio-monorepo-two.vercel.app';
// Patrones de host de preview (excluyendo el host de producción).
const PREVIEW_HOST_RE = /-git-[a-z0-9-]+\.vercel\.app$/;

// Prefijo del nombre del servicio de staging en Render. Render deriva el
// subdominio del nombre (p. ej. `portfolio-api-staging.onrender.com`), así que
// todo lo que empiece por este prefijo es staging y nunca producción.
const STAGING_SERVICE_PREFIX = 'portfolio-api-staging';

// Secretos: en el blueprint deben declararse con `sync: false` (se rellenan en
// el panel de Render) y jamás con `value`.
const SECRET_KEYS = [
  'API_KEY',
  'DATABASE_URL',
  'DATABASE_URL_DIRECT',
  'DB_DIRECT_HOST',
  'DB_PASSWORD',
  'ERP_JWT_SECRET',
  'ERP_CSRF_SECRET',
  'DEMO_PASSWORD',
  'REDIS_URL',
  'OTEL_EXPORTER_OTLP_HEADERS',
];

// Variables que debe tener cada servicio (valor fijo o secreto).
const COMMON_ENV = {
  DB_SSL: 'true',
  CORS_ALLOW_VERCEL: 'true',
  ERP_AUTH_BEARER_ENABLED: 'false',
};

let passed = 0;
function assert(condition, message) {
  if (!condition) {
    console.error(`✗ ${message}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`✓ ${message}`);
}

function loadYaml() {
  // js-yaml vive en backend/node_modules (dependencia transitiva de ESLint).
  // Se resuelve explícitamente para no añadir una dependencia nueva.
  const modulePath = require.resolve('js-yaml', { paths: [path.join(ROOT, 'backend')] });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require(modulePath);
}

function loadBlueprint(yaml, root) {
  const raw = fs.readFileSync(path.join(root || ROOT, 'render.yaml'), 'utf8');
  let doc;
  try {
    doc = yaml.load(raw);
  } catch (err) {
    console.error(`✗ render.yaml no es YAML válido: ${err.message}`);
    process.exit(1);
  }
  assert(!!doc && typeof doc === 'object', 'render.yaml es YAML válido');
  assert(Array.isArray(doc.services) && doc.services.length >= 2, 'render.yaml declara al menos dos servicios');
  return doc;
}

function envMap(service) {
  const map = new Map();
  for (const item of service.envVars || []) {
    if (item && item.key) map.set(item.key, item);
  }
  return map;
}

function checkService(service, { expectProd }) {
  const name = service.name;
  assert(service.type === 'web' && service.runtime === 'node', `${name}: servicio web Node en Render`);
  assert(service.rootDir === 'backend', `${name}: rootDir backend`);
  assert(service.buildCommand === 'npm ci && npm run build', `${name}: buildCommand (npm ci && npm run build)`);
  assert(service.startCommand === 'npm run start:prod', `${name}: startCommand (npm run start:prod)`);
  assert(service.healthCheckPath === '/api/erp/health/live', `${name}: healthCheckPath apunta a health/live`);
  assert(service.autoDeployTrigger === 'commit', `${name}: autoDeployTrigger=commit (despliega en cada push a la rama)`);
  if (expectProd) {
    assert(service.plan !== 'free', `${name}: producción no usa el plan gratuito (evita la suspensión a los 15 min)`);
  } else {
    assert(service.plan === 'free', `${name}: staging usa el plan gratuito`);
  }

  const env = envMap(service);
  assert(env.get('NODE_ENV')?.value === 'production', `${name}: NODE_ENV=production`);
  for (const [key, value] of Object.entries(COMMON_ENV)) {
    // YAML puede parsear `true` como booleano; se compara como texto.
    assert(String(env.get(key)?.value) === value, `${name}: ${key}=${value}`);
  }
  assert(env.get('ERP_AUTH_BEARER_ENABLED')?.value === 'false', `${name}: Bearer deshabilitado en producción`);

  // Secretos: declarados y con sync:false; nunca con value.
  for (const key of SECRET_KEYS) {
    const item = env.get(key);
    if (!item) continue;
    assert(item.sync === false, `${name}: ${key} se declara con sync:false (se rellena en el panel)`);
    assert(item.value === undefined, `${name}: ${key} no lleva valor hardcodeado`);
  }
  // API_KEY es obligatoria en ambos servicios.
  assert(env.get('API_KEY')?.sync === false, `${name}: API_KEY declarada y sin valor (sync:false)`);

  // Ninguna variable del blueprint puede llevar un valor de secreto evidente.
  for (const [key, item] of env.entries()) {
    if (item.value === undefined) continue;
    assert(
      !/^postgres(ql)?:\/\//i.test(String(item.value)),
      `${name}: ${key} no tiene una URL de conexión con credenciales en el YAML`,
    );
    assert(
      !/^(sk_|ghp_|glpat-|re_|whsec_)/.test(String(item.value)),
      `${name}: ${key} no tiene un secreto con formato de token en el YAML`,
    );
  }

  // CORS_ORIGIN no se fija en el blueprint: se define en el panel (depende del host).
  assert(!env.has('CORS_ORIGIN') || env.get('CORS_ORIGIN').sync === false, `${name}: CORS_ORIGIN se define en el panel (sin valor en el YAML)`);

  return env;
}

function checkBlueprint(root) {
  const yaml = loadYaml();
  const doc = loadBlueprint(yaml, root);
  const prod = doc.services.find((s) => s.name === 'portfolio-api');
  const staging = doc.services.find((s) => s.name === STAGING_SERVICE_PREFIX);
  assert(!!prod, 'render.yaml declara el servicio de producción portfolio-api');
  assert(!!staging, `render.yaml declara el servicio de staging ${STAGING_SERVICE_PREFIX}`);
  assert(prod.name !== staging.name, 'producción y staging son servicios distintos');

  const prodEnv = checkService(prod, { expectProd: true });
  const stagingEnv = checkService(staging, { expectProd: false });

  // Producción: base de datos obligatoria (se rellena en el panel).
  assert(prodEnv.get('DATABASE_URL')?.sync === false, 'producción: DATABASE_URL con sync:false');
  assert(prodEnv.get('ERP_JWT_SECRET')?.sync === false, 'producción: ERP_JWT_SECRET con sync:false');
  assert(prodEnv.get('ERP_CSRF_SECRET')?.sync === false, 'producción: ERP_CSRF_SECRET con sync:false');
  assert(String(prodEnv.get('ALLOW_RESET')?.value) === 'false', 'producción: ALLOW_RESET=false (el reset nunca corre aquí)');

  // Staging: su propia BD (rama de Neon) y nunca la de producción.
  assert(stagingEnv.get('DATABASE_URL')?.sync === false, 'staging: DATABASE_URL con sync:false (rama de Neon propia)');
  assert(stagingEnv.get('ERP_JWT_SECRET')?.sync === false, 'staging: ERP_JWT_SECRET con sync:false');
  assert(stagingEnv.get('ERP_CSRF_SECRET')?.sync === false, 'staging: ERP_CSRF_SECRET con sync:false');
  assert(String(stagingEnv.get('ALLOW_RESET')?.value ?? 'false') !== 'true', 'staging: ALLOW_RESET no se activa en el blueprint');

  // Guardrail extra: el nombre de staging empieza por el prefijo acordado.
  assert(staging.name.startsWith(STAGING_SERVICE_PREFIX), 'el servicio de staging respeta el prefijo del host de staging');

  return { prod, staging };
}

function loadVercel(root) {
  const raw = fs.readFileSync(path.join(root || ROOT, 'frontend', 'vercel.json'), 'utf8');
  let config;
  try {
    config = JSON.parse(raw);
  } catch (err) {
    console.error(`✗ frontend/vercel.json no es JSON válido: ${err.message}`);
    process.exit(1);
  }
  assert(!!config && typeof config === 'object', 'frontend/vercel.json es JSON válido');
  assert(Array.isArray(config.rewrites), 'frontend/vercel.json declara rewrites');
  return config;
}

function hostConditions(rewrite) {
  return Array.isArray(rewrite.has) ? rewrite.has.filter((h) => h && h.type === 'host') : [];
}

/**
 * Evalúa una condición `has` de tipo host contra un host concreto.
 *
 * - `value` string: match exacto (es lo que hace Vercel con un host literal).
 * - `value` objeto: se aplican TODOS los operadores presentes (`suf` + `neq`,
 *   `eq`, `pre`, `re`), que es como Vercel combina los campos del objeto.
 * - `value` undefined: cualquier host.
 */
function hostConditionMatches(cond, host) {
  const value = cond.value;
  if (value === undefined) return true;
  if (typeof value === 'string') return host === value;
  if (typeof value === 'object' && value !== null) {
    let ok = true;
    if (value.eq !== undefined) ok = ok && host === value.eq;
    if (value.neq !== undefined) ok = ok && host !== value.neq;
    if (value.re !== undefined) ok = ok && new RegExp(value.re).test(host);
    if (value.suf !== undefined) ok = ok && host.endsWith(value.suf);
    if (value.pre !== undefined) ok = ok && host.startsWith(value.pre);
    return ok;
  }
  return false;
}

/** ¿La condición de host aplica exactamente al host de producción? */
function isProdCondition(conditions) {
  return conditions.length === 1 && hostConditionMatches(conditions[0], PROD_HOST);
}

/** ¿Cualquier host de preview/staging que no sea el de producción? */
function isNonProdCondition(conditions) {
  if (conditions.length !== 1) return false;
  return (
    !hostConditionMatches(conditions[0], PROD_HOST) &&
    hostConditionMatches(conditions[0], 'my-project-git-feature-xyz.vercel.app')
  );
}

function checkVercel(root) {
  const config = loadVercel(root);
  const rewrites = config.rewrites;
  const erpRewrites = rewrites.filter((r) => /^\/api\/erp(\/|$)/.test(String(r.source)));

  // 1) El rewrite de producción usa exactamente el backend de prod.
  const prodRewrites = erpRewrites.filter((r) => isProdCondition(hostConditions(r)));
  assert(prodRewrites.length === 1, 'vercel.json: hay exactamente un rewrite de /api/erp para el host de producción');
  const prodRule = prodRewrites[0];
  const prodDest = String(prodRule.destination);
  assert(/^https:\/\/portfolio-api-(?!staging)[^/]+\.onrender\.com\/api\/erp\//.test(prodDest), 'vercel.json: producción apunta al backend portfolio-api (no al de staging)');
  assert(!/staging/i.test(prodDest), 'vercel.json: el rewrite de producción no apunta a staging');
  assert(!/^https:\/\/portfolio-api-staging/.test(prodDest), 'vercel.json: producción no apunta al servicio de staging');

  // 2) Hay un rewrite para "cualquier otro host" (preview/staging) que apunta a staging.
  const stagingRewrites = erpRewrites.filter((r) => isNonProdCondition(hostConditions(r)));
  assert(stagingRewrites.length === 1, 'vercel.json: hay un rewrite de /api/erp para hosts que no son producción (preview/staging)');
  const stagingRule = stagingRewrites[0];
  const stagingDest = String(stagingRule.destination);
  assert(
    /^https:\/\/portfolio-api-staging[^/]*\.onrender\.com\/api\/erp\//.test(stagingDest),
    'vercel.json: preview/staging apuntan al backend de staging',
  );
  assert(stagingDest !== prodDest, 'vercel.json: staging y producción tienen destinos distintos');

  // 3) Orden: la regla de producción va antes que la de "cualquier otro host".
  const prodIndex = rewrites.indexOf(prodRule);
  const stagingIndex = rewrites.indexOf(stagingRule);
  assert(prodIndex < stagingIndex, 'vercel.json: el rewrite de producción se evalúa antes que el de staging/preview');

  // 4) Ningún rewrite de /api/erp sin condición de host: si hubiera uno, se
  //    aplicarían a todos los hosts y el filtro de producción se perdería.
  const hostlessErp = erpRewrites.filter((r) => hostConditions(r).length === 0);
  assert(hostlessErp.length === 0, 'vercel.json: ningún rewrite de /api/erp sin condición de host (no se puede filtrar a producción)');

  // 5) El catch-all SPA sigue después de los de la API y no captura /api/erp.
  const spa = rewrites.find((r) => r.destination === '/index.html');
  assert(!!spa, 'vercel.json: existe el fallback SPA a /index.html');
  assert(rewrites.indexOf(spa) > Math.max(prodIndex, stagingIndex), 'vercel.json: el fallback SPA va después de los rewrites de API');

  // 6) Contramuestras: el host de producción matchea SOLO el rewrite de prod;
  //    un preview/staging matchea SOLO el de staging y nunca el de prod.
  const picks = (host) => erpRewrites.filter((r) => hostConditions(r).every((c) => hostConditionMatches(c, host)));
  const prodPicks = picks(PROD_HOST);
  assert(prodPicks.length === 1 && prodPicks[0] === prodRule, 'vercel.json: el host de producción matchea solo su rewrite de producción');
  for (const host of ['portfolio-monorepo-two-git-feature-f2-07-team.vercel.app', 'portfolio-monorepo-two-git-main-team.vercel.app']) {
    const staged = picks(host);
    assert(staged.length === 1 && staged[0] === stagingRule, `vercel.json: el preview ${host} matchea solo el rewrite de staging`);
    assert(PREVIEW_HOST_RE.test(host), `vercel.json: ${host} tiene forma de host de preview`);
  }
  assert(!PREVIEW_HOST_RE.test(PROD_HOST), 'vercel.json: el host de producción no tiene forma de host de preview');

  return { prodRewrites, stagingRewrites };
}

function checkProgrammatic(root) {
  // Vercel solo permite un archivo de configuración: `vercel.json` o
  // `vercel.ts`. Si en el futuro se migra a `vercel.ts`, debe resolver el
  // backend por entorno (VERCEL_ENV) y no coexistir con el JSON.
  const vercelTs = path.join(root || ROOT, 'frontend', 'vercel.ts');
  const vercelJson = path.join(root || ROOT, 'frontend', 'vercel.json');
  if (!fs.existsSync(vercelTs)) {
    assert(fs.existsSync(vercelJson), 'configuración de Vercel en un único archivo (vercel.json)');
    return;
  }
  const ts = fs.readFileSync(vercelTs, 'utf8');
  assert(!fs.existsSync(vercelJson), '`vercel.ts` y `vercel.json` no coexisten (Vercel solo permite uno)');
  assert(/VERCEL_ENV/.test(ts), 'vercel.ts resuelve el backend según VERCEL_ENV');
}

function main() {
  // Raíz del repo (para pruebas de regresión con un directorio alternativo).
  const root = process.env.VERIFY_IAC_ROOT ? path.resolve(process.env.VERIFY_IAC_ROOT) : undefined;
  const { prod, staging } = checkBlueprint(root);
  checkVercel(root);
  checkProgrammatic(root);
  console.log(`\n${passed} checks OK — IaC (blueprint + rewrites por host) verificada`);
  console.log(`  producción: ${prod.name} (${prod.plan || 'free por defecto'})`);
  console.log(`  staging:    ${staging.name} (${staging.plan || 'free por defecto'})`);
}

main();
