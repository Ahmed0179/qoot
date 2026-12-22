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
const scrypt = require('util').promisify(crypto.scrypt);

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.SERVER_PORT || process.env.PORT || 8080);
// Only the app's own files are public. Everything else in this folder (accounts, keys, logs, this file)
// answers 404, however the address is written: the check runs on the final, normalized path.
const PUBLIC = /^(index\.html|sw\.js|manifest\.webmanifest|(css|js|icons|fonts)\/[\w][\w./-]*)$/;

/* ================= Storage ================= */
fs.mkdirSync(path.join(DATA, 'users'), { recursive: true });
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJSON(file, obj) { // write to a temp file, then rename: never a half-written file
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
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
// A missing file means a new server. One that can't be read must stop it: starting empty would let the
// next sign-up write over every account.
const DB = fs.existsSync(USERS_FILE) ? JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) : { users: {}, byEmail: {}, byGoogle: {} };
const saveDB = () => writeJSON(USERS_FILE, DB);
const userDir = id => path.join(DATA, 'users', id);

/* ================= Helpers ================= */
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', // Google sign-in opens a popup
};
// What a page may load. Inline scripts run only by their hash, so text that slips into the page can't run.
// connect-src allows any https address (and this computer) because people choose their own AI provider.
const csp = html => {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
  return ["default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...inline, 'https://accounts.google.com/gsi/client', 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/+esm'].join(' '),
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'",
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
    'frame-src https://accounts.google.com/gsi/', "worker-src 'self'", "manifest-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"].join('; ');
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

// scrypt runs off the main thread, so a burst of sign-ins doesn't freeze the site for everyone.
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}
// With no account to check, the same work is done against a dummy, so the time taken tells nothing.
const NOBODY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };
async function checkPassword(pw, rec) {
  if (pw.length > 200) return false;
  rec = rec || NOBODY;
  const hash = await scrypt(pw, Buffer.from(rec.salt, 'hex'), 64, { N: 16384, r: 8, p: 1 });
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

// Limits on tries. Per address (which a caller may fake) and, for guessing passwords, per account
// whatever the address.
const HITS = new Map(), MIN = 60000;
function recent(key, win) { const now = Date.now(), h = HITS.get(key); return h ? h.t.filter(t => now - t < win) : []; }
function over(key, max, win) { // counts this try; true when there were already too many
  const t = recent(key, win); if (t.length >= max) return true;
  if (HITS.size > 50000) HITS.clear();
  t.push(Date.now()); HITS.set(key, { t, win }); return false;
}
const limited = (req, key, max) => over(key + '|' + clientIp(req), max, MIN);
const GUESSES = 30, GUESS_WIN = 15 * MIN; // wrong passwords for one account before a pause
const guessKey = email => 'guess|' + sha256(email);
// true or false for the password; null when the account is paused. Counted before checking, so many
// tries sent at once are still limited; a right password takes its own try back.
async function tryPassword(email, pw, rec) {
  const key = guessKey(email);
  if (over(key, GUESSES, GUESS_WIN)) return null;
  const ok = await checkPassword(pw, rec);
  if (ok) { const h = HITS.get(key); if (h) h.t.pop(); }
  return ok;
}
setInterval(() => { const now = Date.now(); for (const [k, h] of HITS) if (!h.t.some(t => now - t < h.win)) HITS.delete(k); }, 5 * MIN).unref();

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!size) return resolve({});
      let b; try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { b = null; }
      if (b && typeof b === 'object' && !Array.isArray(b)) resolve(b); else reject(Object.assign(new Error('bad json'), { status: 400 }));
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
/* ================= Email ================= */
async function sendMail(to, subject, html) {
  const c = config();
  if (!c.resendKey || !c.mailFrom) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + c.resendKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: c.mailFrom, to: [to], subject, html }),
  });
  if (!r.ok) console.warn('Qoot: email failed', r.status); // the status only: the reply can name the person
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
const DOC_ID = /^(meta|foods|meals|d(19|20|21)\d{2}-(0[1-9]|1[0-2])[ab])$/;
const DOC_MAX = 1200000, USER_MAX = 40e6; // bytes: one document, and everything one account keeps
// Reset links are built only from the configured address: one taken from the request could be faked to
// send a person's link to someone else's site.
const canReset = c => !!(c.resendKey && c.mailFrom && /^https?:\/\//.test(c.appUrl));
function sizeOf(dir, skip) {
  let n = 0;
  try { for (const f of fs.readdirSync(dir)) if (f !== skip) n += fs.statSync(path.join(dir, f)).size; } catch (e) { /* none yet */ }
  return n;
}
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
    return json(res, 200, { google: c.googleClientId || null, reset: canReset(c) });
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
    if (over('signups', 300, 60 * MIN)) return json(res, 429, { error: 'tooMany' }); // the whole site, an hour
    const hash = await hashPassword(pw);
    if (DB.byEmail[email]) return json(res, 409, { error: 'emailTaken' }); // taken while hashing
    const u = newUser(email, b.name);
    u.pw = hash; saveDB();
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/login' && M === 'POST') {
    if (limited(req, 'login', 8)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), email = normEmail(b.email), pw = String(b.password || '');
    const u = DB.users[DB.byEmail[email]];
    if (u && !u.pw && u.google) return json(res, 401, { error: 'useGoogle' });
    const ok = await tryPassword(email, pw, u && u.pw);
    if (ok === null) return json(res, 429, { error: 'tooMany' });
    if (!ok || !u || !u.pw) return json(res, 401, { error: 'badLogin' });
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/google' && M === 'POST') {
    if (limited(req, 'google', 10)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 8192), g = await verifyGoogle(b.credential);
    if (!g) return json(res, 401, { error: 'badGoogle' });
    let u = DB.users[DB.byGoogle[g.sub]] || DB.users[DB.byEmail[g.email]]; // same email: the same account
    if (!u) u = newUser(g.email, g.name);
    // Sign-up doesn't prove who owns an email; Google does. On first linking, a password set before it
    // (perhaps by someone else) stops working and other devices are signed out.
    else if (!u.google) { delete u.pw; delete u.reset; u.tv = (u.tv || 0) + 1; }
    u.google = g.sub; DB.byGoogle[g.sub] = u.id; if (!u.name && g.name) u.name = g.name;
    saveDB();
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/logout' && M === 'POST') {
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) });
  }
  if (p === '/api/forgot' && M === 'POST') {
    if (limited(req, 'forgot', 3)) return json(res, 429, { error: 'tooMany' });
    if (!canReset(c)) return json(res, 503, { error: 'noMail' });
    const b = await readBody(req, 4096), email = normEmail(b.email), u = DB.users[DB.byEmail[email]];
    if (u && !over('mail|' + u.id, 3, 60 * MIN)) { // the answer is the same either way, so it never tells who has an account
      const token = crypto.randomBytes(32).toString('base64url');
      u.reset = { h: sha256(token), e: Date.now() + 3600e3 }; saveDB();
      const link = `${c.appUrl}/?reset=${token}`;
      sendMail(email, 'استعادة كلمة المرور في قوت',
        `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.7">
          <p>مرحبًا${u.name ? ' ' + escHtml(u.name) : ''}،</p>
          <p>وصلنا طلب لتعيين كلمة مرور جديدة لحسابك في قوت. اضغط الرابط التالي خلال ساعة:</p>
          <p><a href="${link}">تعيين كلمة مرور جديدة</a></p>
          <p>إذا لم تطلب ذلك فتجاهل هذه الرسالة، وستبقى كلمة مرورك كما هي.</p></div>`).catch(e => console.warn('Qoot: email failed', e && e.name));
    }
    return json(res, 200, { ok: true });
  }
  if (p === '/api/reset' && M === 'POST') {
    if (limited(req, 'reset', 10)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), pw = String(b.password || ''), h = sha256(String(b.token || ''));
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'shortPassword' });
    const u = Object.values(DB.users).find(x => x.reset && x.reset.h === h);
    if (!u || u.reset.e < Date.now()) return json(res, 400, { error: 'badToken' });
    delete u.reset; // one use only, even if two arrive together
    u.pw = await hashPassword(pw); u.tv = (u.tv || 0) + 1; saveDB(); // signs out every other device
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }
  if (p === '/api/password' && M === 'POST') {
    const u = readSession(req); if (!u) return json(res, 401, { error: 'signedOut' });
    if (limited(req, 'password', 5)) return json(res, 429, { error: 'tooMany' });
    const b = await readBody(req, 4096), pw = String(b.password || '');
    const ok = !u.pw || await tryPassword(u.email, String(b.current || ''), u.pw);
    if (!ok) return json(res, ok === null ? 429 : 401, { error: ok === null ? 'tooMany' : 'badCurrent' });
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'shortPassword' });
    u.pw = await hashPassword(pw); u.tv = (u.tv || 0) + 1; saveDB();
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
      if (over('put|' + u.id, 300, MIN)) return json(res, 429, { error: 'tooMany' });
      const b = await readBody(req, DOC_MAX);
      if (!b.data || typeof b.data !== 'object' || !Number.isFinite(+b.u)) return json(res, 400, { error: 'badDoc' });
      if (DB.users[u.id] !== u) return json(res, 401, { error: 'signedOut' }); // deleted while this was arriving
      if (sizeOf(userDir(u.id), id + '.json') + JSON.stringify(b.data).length > USER_MAX) return json(res, 507, { error: 'quota' });
      fs.mkdirSync(userDir(u.id), { recursive: true });
      writeJSON(file, { v: 1, u: +b.u, data: b.data });
      return json(res, 200, { ok: true });
    }
    if (M === 'DELETE') { try { fs.unlinkSync(file); } catch (e) { /* already gone */ } return json(res, 200, { ok: true }); }
  }
  if (p === '/api/account' && M === 'DELETE') { // removes the account and all its data
    if (!u) return json(res, 401, { error: 'signedOut' });
    const b = await readBody(req, 4096);
    const ok = !u.pw || await tryPassword(u.email, String(b.password || ''), u.pw);
    if (!ok) return json(res, ok === null ? 429 : 401, { error: ok === null ? 'tooMany' : 'badCurrent' });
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

const server = http.createServer((req, res) => {
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  // One bad request must never stop the server.
  handle(req, res).catch(e => { console.error('Qoot: request failed', e && e.message); if (!res.headersSent) send(res, 500, 'Server Error'); else res.destroy(); });
});
async function handle(req, res) {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad Request'); }
  if (/[\0\\]/.test(urlPath)) return send(res, 400, 'Bad Request');
  if (urlPath.startsWith('/api/')) {
    try { return await api(req, res, urlPath); } catch (e) {
      if (!e.status) console.error('Qoot API error', e && e.message);
      if (!res.headersSent) return json(res, e.status || 500, { error: e.status ? 'badRequest' : 'server' });
      return;
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  if (urlPath === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });

  const rel = path.posix.normalize(urlPath).replace(/^\/+/, '') || 'index.html';
  if (!PUBLIC.test(rel) || rel.split('/').some(x => x === '..')) return send(res, 404, 'Not Found');
  const file = path.join(ROOT, rel);
  let st; try { st = await fs.promises.stat(file); } catch (e) { st = null; }
  if (!st || !st.isFile()) return send(res, 404, 'Not Found');
  return serveFile(req, res, file, st);
}

async function serveFile(req, res, file, st) {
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
  if (ext === '.html') headers['Content-Security-Policy'] = csp(await fs.promises.readFile(file, 'utf8'));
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
