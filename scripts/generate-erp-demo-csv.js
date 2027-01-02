const fs = require('node:fs');
const path = require('node:path');

const OUTPUT = path.join(__dirname, '..', 'frontend', 'public', 'assets', 'data', 'erp-products-demo-7000.csv');
const ROW_COUNT = 7000;
const CATEGORIES = [
  { code: 'LAP', name: 'Portátil', baseCents: 69900 },
  { code: 'MON', name: 'Monitor', baseCents: 12900 },
  { code: 'KEY', name: 'Teclado', baseCents: 1900 },
  { code: 'MOU', name: 'Ratón', baseCents: 900 },
  { code: 'HEA', name: 'Auriculares', baseCents: 2400 },
  { code: 'DOC', name: 'Docking station', baseCents: 2900 },
  { code: 'CAM', name: 'Webcam', baseCents: 3900 },
  { code: 'NET', name: 'Router', baseCents: 1500 },
  { code: 'STO', name: 'SSD externo', baseCents: 1200 },
  { code: 'CAB', name: 'Cable USB-C', baseCents: 300 },
  { code: 'POW', name: 'Cargador', baseCents: 900 },
  { code: 'PRI', name: 'Impresora', baseCents: 5900 },
  { code: 'TAB', name: 'Tablet', baseCents: 12900 },
  { code: 'ACC', name: 'Accesorio de oficina', baseCents: 500 },
  { code: 'LIC', name: 'Licencia de software', baseCents: 1900 },
  { code: 'OFF', name: 'Periférico de oficina', baseCents: 1500 },
  { code: 'SEC', name: 'Cámara de seguridad', baseCents: 2900 },
  { code: 'GAM', name: 'Periférico gaming', baseCents: 1900 },
  { code: 'MOB', name: 'Soporte ergonómico', baseCents: 2500 },
  { code: 'CON', name: 'Consumible', baseCents: 400 },
];
const MAKERS = ['Aster', 'Nexa', 'Volta', 'Kairo', 'Orbis', 'Lumina', 'Vertex', 'Mira'];
const SERIES = ['Core', 'Business', 'Pro', 'Advanced', 'Compact', 'Wireless', 'Plus', 'Premium', 'Studio', 'Travel', 'Enterprise', 'Ultra', 'Smart', 'Creator', 'Eco', 'Performance'];
const HEADER = ['SKU', 'NAME', 'DESCRIPTION', 'PRICE_CENTS', 'STOCK', 'MIN_STOCK'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '"')}"` : text;
}

const rows = [HEADER.join(',')];
for (let i = 1; i <= ROW_COUNT; i += 1) {
  const category = CATEGORIES[(i - 1) % CATEGORIES.length];
  const maker = MAKERS[Math.floor((i - 1) / CATEGORIES.length) % MAKERS.length];
  const series = SERIES[Math.floor((i - 1) / (CATEGORIES.length * MAKERS.length)) % SERIES.length];
  const model = String(100 + ((i * 37) % 900)).padStart(3, '0');
  const sku = `DEMO-${category.code}-${String(i).padStart(5, '0')}`;
  const name = `${maker} ${category.name} ${series} ${model}`;
  const description = `${category.name} de la línea ${series} de ${maker}; referencia demo ${sku}`;
  const priceCents = category.baseCents + ((i * 7919) % 95000);
  const stock = 1 + ((i * 17) % 120);
  const minStock = 4 + ((i * 7) % 13);
  rows.push([sku, name, description, priceCents, stock, minStock].map(csvCell).join(','));
}

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, `\uFEFF${rows.join('\r\n')}\r\n`, 'utf8');
console.log(`Generado ${OUTPUT}: ${ROW_COUNT.toLocaleString('es-ES')} productos demo.`);
