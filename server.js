// Qoot server: serves the app and keeps each user's account and data. No dependencies (Node 18+),
// for hosts like Altare (Pterodactyl / Node.js). Port comes from SERVER_PORT or PORT, default 8080.
//
// Accounts: email + password (scrypt), and Google sign-in when a Client ID is configured.
// "Forgot password" emails go through Resend when an API key is configured.
// Settings live in data/config.json (never served) or environment variables:
//   GOOGLE_CLIENT_ID, RESEND_API_KEY, MAIL_FROM (e.g. "Qoot <no-reply@your-domain>"), APP_URL.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.SERVER_PORT || process.env.PORT || 8080);
const HIDDEN = /^\/(server\.js|package(-lock)?\.json|data|tests|tools|scripts|node_modules|\.)/i;

/* ================= Storage ================= */
fs.mkdirSync(path.join(DATA, 'users'), { recursive: true });
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJSON(file, obj) { // write to a temp file, then rename: never a half-written file
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}
const CONFIG_FILE = path.join(DATA, 'config.json');
function config() {
  const c = readJSON(CONFIG_FILE, {});
  return {
    googleClientId: process.env.GOOGLE_CLIENT_ID || c.googleClientId || '',
    resendKey: process.env.RESEND_API_KEY || c.resendKey || '',
    mailFrom: process.env.MAIL_FROM || c.mailFrom || '',
    appUrl: (process.env.APP_URL || c.appUrl || '').replace(/\/+$/, ''),
  };
}
if (!fs.existsSync(CONFIG_FILE)) writeJSON(CONFIG_FILE, { googleClientId: '', resendKey: '', mailFrom: '', appUrl: '' });

// The key that signs session cookies, made once and kept.
const SECRET_FILE = path.join(DATA, 'secret.key');
if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();

const USERS_FILE = path.join(DATA, 'users.json');
let DB = readJSON(USERS_FILE, { users: {}, byEmail: {}, byGoogle: {} });
const saveDB = () => writeJSON(USERS_FILE, DB);
const userDir = id => path.join(DATA, 'users', id);

/* ================= Helpers ================= */
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}
function json(res, status, obj, headers = {}) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}
const b64u = buf => Buffer.from(buf).toString('base64url');
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const normEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const clientIp = req => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const publicUser = u => ({ id: u.id, email: u.email, name: u.name || '', google: !!u.google, password: !!u.pw });

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}
function checkPassword(pw, rec) {
  if (!rec) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(rec.salt, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(hash, Buffer.from(rec.hash, 'hex'));
}

// Sessions: a signed cookie holding the user id, an expiry, and the user's token version
// (bumped on password change or reset, which signs out every other device).
const SESSION_DAYS = 180;
const COOKIE = 'qoot_s';
function makeSession(u) {
  const body = b64u(JSON.stringify({ i: u.id, v: u.tv || 0, e: Date.now() + SESSION_DAYS * 864e5 }));
  const sig = b64u(crypto.createHmac('sha256', SECRET).update(body).digest());
  return body + '.' + sig;
}
function readSession(req) {
  const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return null;
  const [body, sig] = m[1].split('.');
  if (!body || !sig) return null;
  const good = b64u(crypto.createHmac('sha256', SECRET).update(body).digest());
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  let s; try { s = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch (e) { return null; }
  const u = DB.users[s.i];
  if (!u || s.e < Date.now() || (u.tv || 0) !== s.v) return null;
  return u;
}
const isHttps = req => req.headers['x-forwarded-proto'] === 'https' || /https/.test(req.headers['cf-visitor'] || '') || !!req.headers['cf-ray'] || /^https:/.test(req.headers.origin || '');
function sessionCookie(req, u) {
  const v = u ? makeSession(u) : '';
  const age = u ? SESSION_DAYS * 86400 : 0;
  return `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}`;
}

// A few tries a minute per address for sign-in and the like.
const HITS = new Map();
function limited(req, key, max) {
  const k = key + '|' + clientIp(req), now = Date.now();
  const arr = (HITS.get(k) || []).filter(t => now - t < 60000);
  arr.push(now); HITS.set(k, arr);
  return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of HITS) if (!v.some(t => now - t < 60000)) HITS.delete(k); }, 300000).unref();

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!size) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
// Changes must come from this site's own pages (blocks forms posted from elsewhere). Behind a proxy
// (Altare, Cloudflare) the Host header names the backend, so the browser's own Sec-Fetch-Site and the
// forwarded host are what tell.
function siteHosts(req) {
  const hosts = new Set([req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).map(h => String(h).split(',')[0].trim()));
  const app = config().appUrl; if (app) { try { hosts.add(new URL(app).host); } catch (e) { /* ignore */ } }
  return hosts;
}
function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site === 'same-origin' || site === 'none';
  const o = req.headers.origin;
  if (!o) return true; // not a browser form or fetch from another site; the cookie is SameSite=Lax anyway
  try { return siteHosts(req).has(new URL(o).host); } catch (e) { return false; }
}
// The address people use (for links in emails): the page's own origin, else the configured one.
function publicBase(req) {
  const c = config();
  if (c.appUrl) return c.appUrl;
  const o = req.headers.origin;
  if (o && sameOrigin(req)) return o.replace(/\/+$/, '');
  return (isHttps(req) ? 'https://' : 'http://') + (req.headers['x-forwarded-host'] || req.headers.host);
}

/* ================= Email ================= */
async function sendMail(to, subject, html) {
  const c = config();
  if (!c.resendKey || !c.mailFrom) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + c.resendKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: c.mailFrom, to: [to], subject, html }),
  });
  if (!r.ok) console.warn('Qoot: email failed', r.status, await r.text().catch(() => ''));
  return r.ok;
}
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/* ================= Google ================= */
async function verifyGoogle(credential) {
  const c = config();
  if (!c.googleClientId || typeof credential !== 'string' || credential.length > 4096) return null;
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
  if (!r.ok) return null;
  const t = await r.json();
  const okIss = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  if (!okIss || t.aud !== c.googleClientId || +t.exp * 1000 < Date.now() || String(t.email_verified) !== 'true') return null;
  return { sub: String(t.sub), email: normEmail(t.email), name: String(t.name || '').slice(0, 60) };
}

/* ================= API ================= */
const DOC_ID = /^(meta|foods|meals|d\d{4}-\d{2}[ab])$/;
function newUser(email, name) {
  let id; do { id = crypto.randomBytes(9).toString('base64url'); } while (DB.users[id]);
  const u = { id, email, name: String(name || '').trim().slice(0, 60), created: Date.now(), tv: 0 };
  DB.users[id] = u; DB.byEmail[email] = id;
  fs.mkdirSync(userDir(id), { recursive: true });
  return u;
}
function listDocs(u) {
  const dir = userDir(u.id), docs = [];
  let names = []; try { names = fs.readdirSync(dir); } catch (e) { /* none yet */ }
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const id = n.slice(0, -5); if (!DOC_ID.test(id)) continue;
    const d = readJSON(path.join(dir, n), null);
    if (d && d.data) docs.push({ id, u: d.u, data: d.data });
  }
  return docs;
}

async function api(req, res, p) {
  const c = config();
  const M = req.method;
  if (M !== 'GET' && !sameOrigin(req)) return json(res, 403, { error: 'origin' });

  if (p === '/api/config' && M === 'GET') {
    return json(res, 200, { google: c.googleClientId || null, reset: !!(c.resendKey && c.mailFrom) });
  }
  if (p === '/api/me' && M === 'GET') {
    const u = readSession(req);
    return u ? json(res, 200, { user: publicUser(u) }) : json(res, 401, { error: 'signedOut' });
  }
  if (p === '/api/signup' && M === 'POST') {
    if (limited(req, 'signup', 5)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), email = normEmail(b.email), pw = String(b.password || '');
    if (!validEmail(email)) return json(res, 400, { error: 'badEmail' });
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'shortPassword' });
    if (DB.byEmail[email]) return json(res, 409, { error: 'emailTaken' });
    const u = newUser(email, b.name);
    u.pw = hashPassword(pw); saveDB();
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/login' && M === 'POST') {
    if (limited(req, 'login', 8)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), email = normEmail(b.email), pw = String(b.password || '');
    const u = DB.users[DB.byEmail[email]];
    if (!u || !u.pw) { if (u && u.google) return json(res, 401, { error: 'useGoogle' }); checkPassword(pw, hashPassword('x')); return json(res, 401, { error: 'badLogin' }); }
    if (!checkPassword(pw, u.pw)) return json(res, 401, { error: 'badLogin' });
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/google' && M === 'POST') {
    if (limited(req, 'google', 10)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 8192), g = await verifyGoogle(b.credential);
    if (!g) return json(res, 401, { error: 'badGoogle' });
    let u = DB.users[DB.byGoogle[g.sub]] || DB.users[DB.byEmail[g.email]]; // same email: the same account
    if (!u) u = newUser(g.email, g.name);
    u.google = g.sub; DB.byGoogle[g.sub] = u.id; if (!u.name && g.name) u.name = g.name;
    saveDB();
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/logout' && M === 'POST') {
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) });
  }
  if (p === '/api/forgot' && M === 'POST') {
    if (limited(req, 'forgot', 3)) return json(res, 429, { error: 'tooMany' });
    if (!c.resendKey || !c.mailFrom) return json(res, 503, { error: 'noMail' });
    const b = await readBody(req, 4096), email = normEmail(b.email), u = DB.users[DB.byEmail[email]];
    if (u) { // the answer is the same either way, so it never tells who has an account
      const token = crypto.randomBytes(32).toString('base64url');
      u.reset = { h: sha256(token), e: Date.now() + 3600e3 }; saveDB();
      const link = `${publicBase(req)}/?reset=${token}`;
      sendMail(email, 'استعادة كلمة المرور في قوت',
        `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.7">
          <p>مرحبًا${u.name ? ' ' + escHtml(u.name) : ''}،</p>
          <p>وصلنا طلب لتعيين كلمة مرور جديدة لحسابك في قوت. اضغط الرابط التالي خلال ساعة:</p>
          <p><a href="${link}">تعيين كلمة مرور جديدة</a></p>
          <p>إذا لم تطلب ذلك فتجاهل هذه الرسالة، وستبقى كلمة مرورك كما هي.</p></div>`).catch(e => console.warn('Qoot: email failed', e));
    }
    return json(res, 200, { ok: true });
  }
  if (p === '/api/reset' && M === 'POST') {
    if (limited(req, 'reset', 10)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), pw = String(b.password || ''), h = sha256(String(b.token || ''));
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'shortPassword' });
    const u = Object.values(DB.users).find(x => x.reset && x.reset.h === h);
    if (!u || u.reset.e < Date.now()) return json(res, 400, { error: 'badToken' });
    u.pw = hashPassword(pw); delete u.reset; u.tv = (u.tv || 0) + 1; saveDB(); // signs out every other device
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/password' && M === 'POST') {
    const u = readSession(req); if (!u) return json(res, 401, { error: 'signedOut' });
    if (limited(req, 'password', 5)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), pw = String(b.password || '');
    if (u.pw && !checkPassword(String(b.current || ''), u.pw)) return json(res, 401, { error: 'badCurrent' });
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'shortPassword' });
    u.pw = hashPassword(pw); u.tv = (u.tv || 0) + 1; saveDB();
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }

  // The signed-in user's data, as small documents (settings, foods, meals, and each half month of days).
  const u = readSession(req);
  if (p === '/api/data' && M === 'GET') {
    if (!u) return json(res, 401, { error: 'signedOut' });
    return json(res, 200, { docs: listDocs(u) });
  }
  const m = p.match(/^\/api\/data\/([^/]+)$/);
  if (m) {
    if (!u) return json(res, 401, { error: 'signedOut' });
    const id = m[1]; if (!DOC_ID.test(id)) return json(res, 400, { error: 'badId' });
    const file = path.join(userDir(u.id), id + '.json');
    if (M === 'PUT') {
      const b = await readBody(req, 400000);
      if (!b || typeof b.data !== 'object' || !Number.isFinite(+b.u)) return json(res, 400, { error: 'badDoc' });
      fs.mkdirSync(userDir(u.id), { recursive: true });
      writeJSON(file, { v: 1, u: +b.u, data: b.data });
      return json(res, 200, { ok: true });
    }
    if (M === 'DELETE') { try { fs.unlinkSync(file); } catch (e) { /* already gone */ } return json(res, 200, { ok: true }); }
  }
  if (p === '/api/account' && M === 'DELETE') { // removes the account and all its data
    if (!u) return json(res, 401, { error: 'signedOut' });
    const b = await readBody(req, 4096);
    if (u.pw && !checkPassword(String(b.password || ''), u.pw)) return json(res, 401, { error: 'badCurrent' });
    delete DB.byEmail[u.email]; if (u.google) delete DB.byGoogle[u.google]; delete DB.users[u.id]; saveDB();
    fs.rmSync(userDir(u.id), { recursive: true, force: true });
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) });
  }
  return json(res, 404, { error: 'notFound' });
}

/* ================= Static files ================= */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};
const COMPRESS = /\.(html|js|mjs|css|json|webmanifest|svg|txt|md)$/;

const server = http.createServer(async (req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad Request'); }
  if (urlPath.startsWith('/api/')) {
    try { return await api(req, res, urlPath); } catch (e) {
      if (!res.headersSent) return json(res, e.status || 500, { error: e.status ? 'badRequest' : 'server' });
      console.error('Qoot API error', e); return;
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  if (urlPath === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });
  if (HIDDEN.test(urlPath)) return send(res, 404, 'Not Found');
  if (urlPath.endsWith('/')) urlPath += 'index.html';

  const file = path.join(ROOT, urlPath);
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (!path.extname(urlPath)) return serveFile(req, res, path.join(ROOT, 'index.html'));
      return send(res, 404, 'Not Found');
    }
    serveFile(req, res, file, st);
  });
});

function serveFile(req, res, file, st) {
  st = st || fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  const name = path.basename(file);
  const etag = `W/"${st.size.toString(16)}-${st.mtimeMs.toString(16)}"`;
  // Code and pages always revalidate (cheap, thanks to ETag) so updates reach users and
  // Cloudflare never holds an old copy; only fonts and images are cached long.
  const fresh = !/^\.(woff2|png|jpg|ico|svg)$/.test(ext);
  const headers = {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': fresh ? 'no-cache' : 'public, max-age=604800',
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (name === 'sw.js') headers['Service-Worker-Allowed'] = '/';
  if (req.headers['if-none-match'] === etag) return send(res, 304, null, headers);

  const gzip = COMPRESS.test(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gzip) headers['Content-Encoding'] = 'gzip';
  else headers['Content-Length'] = st.size;
  res.writeHead(200, { ...SECURITY, ...headers });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  (gzip ? stream.pipe(zlib.createGzip()) : stream).pipe(res);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Qoot is running on port ${PORT}`);
});
