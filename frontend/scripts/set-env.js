/**
 * Genera environment.ts (dev) o environment.prod.ts (prod) desde frontend/.env
 * o variables de entorno (Vercel / CI).
 *
 * Dev:  node scripts/set-env.js --dev
 * Prod: node scripts/set-env.js
 *
 * F0-07 (H7): environment.ts ya no se versiona; si falta se regenera aquí,
 * también en modo prod (un clon limpio no lo tiene y un build/dev de Angular
 * sin --configuration production lo necesita).
 */
const fs = require('fs');
const path = require('path');

const isDev = process.argv.includes('--dev');
const rootDir = path.join(__dirname, '..');
const envFilePath = path.join(rootDir, '.env');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const vars = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function resolveVar(name, fileVars, fallback) {
  return process.env[name] || fileVars[name] || fallback;
}

const fileVars = loadEnvFile(envFilePath);

const apiUrl = resolveVar(
  'API_URL',
  fileVars,
  isDev ? 'http://localhost:3000/api' : undefined,
);
const apiKey = resolveVar('API_KEY', fileVars, undefined);
const formspreeId = resolveVar('FORMSPREE_ID', fileVars, '');
// F1-03: misma origen para /api/erp (cookies httpOnly). apiUrl sigue para la API pública (devices/saved-quotes).
const erpApiUrl = resolveVar(
  'ERP_API_URL',
  fileVars,
  isDev ? '/api' : undefined,
);

if (!apiUrl) {
  console.error('ERROR: API_URL no está definida.');
  console.error('Copia frontend/.env.example → frontend/.env y configura API_URL.');
  process.exit(1);
}

if (!apiKey) {
  console.error('ERROR: API_KEY no está definida.');
  console.error('Copia frontend/.env.example → frontend/.env (mismo valor que backend/.env).');
  process.exit(1);
}

const normalized = apiUrl.replace(/\/$/, '');
const erpApiNormalized = erpApiUrl ? erpApiUrl.replace(/\/$/, '') : '/api';
const escapedKey = apiKey.replace(/'/g, "\\'");
const escapedFormspreeId = formspreeId.replace(/'/g, "\\'");
const environmentsDir = path.join(rootDir, 'src', 'environments');
const outFile = isDev ? 'environment.ts' : 'environment.prod.ts';
const outPath = path.join(environmentsDir, outFile);

function render(production) {
  return `// Generado por scripts/set-env.js — no editar ni commitear
export const environment = {
  production: ${production},
  apiUrl: '${normalized}',
  erpApiUrl: '${erpApiNormalized}',
  apiKey: '${escapedKey}',
  formspreeId: '${escapedFormspreeId}',
};
`;
}

fs.mkdirSync(environmentsDir, { recursive: true });
fs.writeFileSync(outPath, render(isDev ? 'false' : 'true'), 'utf8');

// environment.ts: en dev siempre se regenera; en prod solo si falta.
const devPath = path.join(environmentsDir, 'environment.ts');
if (isDev || !fs.existsSync(devPath)) {
  fs.writeFileSync(devPath, render('false'), 'utf8');
}

// No se imprimen claves: solo la URL y el archivo generado.
console.log(`${outFile} → apiUrl: ${normalized}`);
if (!isDev && fs.existsSync(devPath)) {
  console.log('environment.ts presente (se regenera solo si falta)');
}