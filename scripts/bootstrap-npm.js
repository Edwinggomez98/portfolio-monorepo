// Bootstrap mínimo de npm usando solo el node disponible (Electron como node).
// Descarga el tarball oficial de npm, lo extrae a <projects>/.tools/npm y lo ejecuta.
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const DEST = path.resolve(__dirname, '..', '.tools', 'npm');
const NPM_VERSION = process.argv[2] || '10.9.2';
const TARBALL = `https://registry.npmjs.org/npm/-/npm-${NPM_VERSION}.tgz`;

function download(url, file, redirects = 0) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirects > 5) return reject(new Error('too many redirects'));
          return download(res.headers.location, file, redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          fs.writeFileSync(file, Buffer.concat(chunks));
          resolve();
        });
      })
      .on('error', reject);
  });
}

function extractTgz(file, dir) {
  const buf = fs.readFileSync(file);
  const tar = zlib.gunzipSync(buf);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    if (!name) break;
    const sizeField = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeField, 8) || 0;
    const type = String.fromCharCode(header[156] || 48);
    offset += 512;
    const data = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    if (!name.startsWith('package/')) continue;
    const rel = name.slice('package/'.length);
    const out = path.join(dir, rel);
    if (type === '5') {
      fs.mkdirSync(out, { recursive: true });
    } else if (type === '0') {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, data);
    }
  }
}

(async () => {
  fs.mkdirSync(DEST, { recursive: true });
  const tgz = path.join(DEST, 'npm.tgz');
  console.log(`Descargando ${TARBALL} ...`);
  await download(TARBALL, tgz);
  console.log('Extrayendo...');
  extractTgz(tgz, DEST);
  fs.rmSync(tgz, { force: true });
  const cli = path.join(DEST, 'bin', 'npm-cli.js');
  console.log('npm listo en', cli);

  const out = execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  console.log('npm version:', out.trim());
})().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
