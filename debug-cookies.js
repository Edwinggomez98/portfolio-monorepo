const http = require('http');

function request(method, url, body, headers = {}) {
  const payload = body ? JSON.stringify(body) : null;
  const opts = {
    method, path: url, host: '127.0.0.1', port: 3999,
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'http://localhost:4200',
      ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...headers,
    },
  };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = text; }
        resolve({ status: res.statusCode, body: json, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let cookies = {};
function setCookiesFromResponse(res) {
  const sc = res.headers['set-cookie'];
  if (!sc) return;
  const headers = Array.isArray(sc) ? sc : [sc];
  for (const h of headers) {
    const m = h.match(/^([^=]+)=([^;]*);?/);
    if (m) cookies[m[1].trim()] = m[2];
  }
}

function getCookieHeader() {
  const e = Object.entries(cookies);
  return e.length ? e.map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
}

(async () => {
  console.log('=== Login ===');
  const login = await request('POST', '/api/erp/auth/login', {
    email: 'admin@erp.demo',
    password: 'j3kl12j53425a',
  });
  console.log('status:', login.status);
  console.log('body:', JSON.stringify(login.body));
  console.log('set-cookie:', login.headers['set-cookie']);
  setCookiesFromResponse(login);
  console.log('cookies jar:', JSON.stringify(cookies, null, 2));

  console.log('\n=== GET /me con cookies ===');
  const cookieHeader = getCookieHeader();
  console.log('Cookie header:', cookieHeader);
  const me = await request('GET', '/api/erp/auth/me', null, {
    Cookie: cookieHeader || '',
  });
  console.log('status:', me.status);
  console.log('body:', JSON.stringify(me.body));
})().catch(e => console.error('ERR:', e.message));
