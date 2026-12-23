// Runs src/worker.js on this computer without wrangler: node dev/server.mjs [--port 8787] [--db .local/qoot.db]
// The Worker's code is the real one. D1, Firebase, Google and the static files are stand-ins (see dev/).
// Several copies of the Worker take turns, each with its own memory, as Cloudflare may run them.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { open, d1 } from './d1.mjs';
import { firebase } from './firebase.mjs';
import { workerd } from './workerd.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

export async function start({ port = 8787, file = ':memory:', copies = 3, env = {}, fb, d1opts = {}, www = path.join(ROOT, 'dist/public'), engine = process.env.QOOT_ENGINE } = {}) {
  if (engine === 'workerd') file = await workerd.prepare(file);
  const db = open(file, path.join(ROOT, 'migrations')), own = !fb; fb = fb || await firebase();
  const stats = { requests: 0, statics: 0 }, waiting = new Set(), counters = new Map();
  const counter = max => ({ async limit({ key }) { const k = max + key + Math.floor(Date.now() / 60000), n = (counters.get(k) || 0) + 1; counters.set(k, n); return { success: n <= max }; } });
  const E = { DB: d1(db, { stats, ...d1opts }), READS: counter(120), WRITES: counter(300), FIREBASE_API_KEY: 'fake', FIREBASE_AUTH_EMULATOR_HOST: fb.host, GOOGLE_CLIENT_ID: '', ...env };
  const load = n => Promise.all(Array.from({ length: n }, () => import(pathToFileURL(path.join(ROOT, 'src/worker.js')).href + '?copy=' + Math.random()).then(m => m.default)));
  const real = engine === 'workerd' ? await workerd.start(E, file) : null; // Cloudflare's own runtime and D1 in place of the stand-ins
  if (real) counters.clear = () => real.restart(true); // miniflare keeps these counts on disk
  let workers = real ? [real] : await load(copies), turn = 0;
  const headers = fs.existsSync(path.join(www, '_headers')) ? fs.readFileSync(path.join(www, '_headers'), 'utf8').split('\n').filter(l => l.startsWith(' ')).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]) : [];
  // Static files as Cloudflare serves them: /index.html moves to /, _headers apply, and a miss goes to the Worker.
  function asset(req, res, url) {
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method)) return false;
    if (url.pathname === '/index.html') { res.writeHead(307, { Location: '/' + url.search }); res.end(); return true; }
    let rel; try { rel = decodeURIComponent(url.pathname); } catch { return false; }
    const f = path.join(www, rel === '/' ? 'index.html' : rel); if (rel === '/_headers' || !f.startsWith(www + path.sep) || rel.includes('\0') || !fs.existsSync(f) || !fs.statSync(f).isFile()) return false;
    stats.statics++; res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=0, must-revalidate', ...Object.fromEntries(headers) }); res.end(req.method === 'HEAD' ? null : fs.readFileSync(f)); return true;
  }
  const srv = http.createServer(async (req, res) => {
    try {
      const { 'x-dev-origin': origin, ...h } = req.headers; // tests stand in for an https address with it
      const url = new URL(req.url, origin || 'http://' + (h.host || 'localhost'));
      if (asset(req, res, url)) return;
      const chunks = []; for await (const c of req) chunks.push(c);
      stats.requests++; if (stats.log) stats.log.push(req.method + ' ' + url.pathname);
      const body = chunks.length ? Buffer.concat(chunks) : undefined, r = new Request(url, { method: req.method, headers: Object.entries(h).filter(([k]) => !['host', 'connection', 'transfer-encoding', 'content-length', 'expect'].includes(k)).concat(body ? [['content-length', String(body.length)]] : []), body });
      const cpu = process.cpuUsage(), a = await workers[turn++ % workers.length].fetch(r, E, { waitUntil: p => { waiting.add(p); p.finally(() => waiting.delete(p)); } }), used = process.cpuUsage(cpu);
      if (stats.cpu) stats.cpu.push([req.method + ' ' + url.pathname.replace(/\/d\d.*/, '/d…'), (used.user + used.system) / 1000]);
      res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
    } catch (e) { if (!res.headersSent) res.writeHead(e instanceof TypeError || e.code === 'ERR_INVALID_URL' ? 400 : 500); res.end(); }
  });
  await new Promise((r, no) => { srv.on('error', no); srv.listen(port, '127.0.0.1', r); });
  return { port: srv.address().port, db, fb, stats, counters, env: E, worker: workers[0], idle: async () => { if (real) return real.idle(); while (waiting.size) await Promise.all(waiting); }, restart: async () => { if (real) return real.restart(); workers = await load(copies); }, close: async () => { srv.closeAllConnections(); await new Promise(r => srv.close(r)); db.close(); if (real) await real.close(); if (own) await fb.close(); } };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; }, file = arg('db', path.join(ROOT, '.local/qoot.db'));
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const s = await start({ port: +arg('port', 8787), file, fb: await firebase({ port: +arg('auth-port', 0) }) });
  console.log(`Qoot (local) http://localhost:${s.port}  database ${file}\nPasswords are made up and forgotten when this stops. Reset links: http://${s.fb.host}/mails`);
}
