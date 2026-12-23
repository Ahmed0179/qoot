// What each request costs: database calls, rows, and processor time here. node dev/measure.mjs
// The time is this computer's, stand-ins included: a comparison between requests, not proof of Cloudflare's 10 ms.
import { start } from './server.mjs';
const S = await start({ port: 0, d1opts: { delay: 0 } }), B = `http://localhost:${S.port}`; let cookie = '';
const call = async (m, p, body, h = {}) => { const r = await S.worker.fetch(new Request(B + p, { method: m, headers: { cookie, 'content-type': 'application/json', ...h }, body: body && JSON.stringify(body) }), S.env, { waitUntil() {} }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return [r.status, await r.text()]; };
const out = [];
async function cost(name, times, f) {
  const a = { ...S.stats }, t = process.cpuUsage(); let s, x; for (let i = 0; i < times; i++) { S.counters.clear(); [s, x] = await f(i); } const u = process.cpuUsage(t), b = S.stats, d = k => +(((b[k] || 0) - (a[k] || 0)) / times).toFixed(2);
  out.push({ request: name, status: s, 'KB out': +(x.length / 1024).toFixed(1), 'D1 calls': d('trips'), queries: d('queries'), 'rows returned': d('returned'), 'rows changed': d('changed'), 'CPU ms here': +((u.user + u.system) / 1000 / times).toFixed(2), 'of it database': d('ms') });
}
await call('POST', '/api/signup', { email: 'm@qoot.test', password: 'password-m1' });
// A year of a keen person: 8 foods, 8 waters, a workout and a weight each day.
const day = i => ({ log: Array.from({ length: 8 }, (_, k) => ({ id: 'mf3k2j1x' + i + k, t: 1766400000000 + k, type: 'lunch', kind: 'food', ref: 'mf3k2abc' + k, name: 'صدر دجاج مشوي مع أرز', qty: 1.5, unit: 'g', per: { k: 165.4, p: 31.2, f: 3.6, c: 12.1 } })), water: Array.from({ length: 8 }, (_, k) => ({ id: 'mw3k2j1x' + i + k, t: 1766400000000 + k, ml: 250 })), workouts: [{ id: 'mx' + i, type: 'gym', name: 'صدر', mins: 60, kcal: 350, t: 1766400000000, ex: Array.from({ length: 5 }, (_, k) => ({ id: 'e' + k, g: 'chest', name: 'Bench press', sets: Array.from({ length: 4 }, () => ({ w: 60, r: 10 })) })) }], weight: 80.4, burn: 2500, steps: 9000 });
const half = { days: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`2026-01-${String(i + 1).padStart(2, '0')}`, day(i)])) }, rev = {};
const save = async (id, data) => { const r = await call('PUT', '/api/data/' + id, { base: rev[id] ?? null, w: 'w' + Math.random().toString(36).slice(2), u: 1, data }); rev[id] = JSON.parse(r[1]).r; return r; };
for (let m = 1; m <= 12; m++) for (const h of 'ab') await save(`d2026-${String(m).padStart(2, '0')}${h}`, half); await save('meta', { goals: {} }); await save('foods', { items: day(0).log }); await save('meals', { items: [] });
const year = S.db.prepare('SELECT sum(size) + sum(length(w)) n, count(*) c FROM docs').get();
await cost('GET /api/config', 200, () => call('GET', '/api/config')); await cost('GET /api/me', 200, () => call('GET', '/api/me')); await cost('GET /api/data, a year without parts', 100, () => call('GET', '/api/data'));
const all = { 'x-qoot-have': JSON.stringify(Object.fromEntries(Object.entries(rev))) }, most = { 'x-qoot-have': JSON.stringify({ ...rev, 'd2026-12b': 'old' }) };
await cost('GET /api/data, nothing new', 200, () => call('GET', '/api/data', null, all)); await cost('GET /api/data, one half month new', 200, () => call('GET', '/api/data', null, most)); await cost('GET /api/data, a new device, one part', 100, () => call('GET', '/api/data', null, { 'x-qoot-have': '{}' }));
await cost('PUT half a month, full', 200, () => save('d2026-12b', half)); await cost('PUT 250,000 characters (the app\'s limit)', 50, () => save('foods', { items: ['ق'.repeat(249000)] }));
await cost('POST /api/login', 100, () => { S.db.exec('DELETE FROM hits'); return call('POST', '/api/login', { email: 'm@qoot.test', password: 'password-m1' }); });
await cost('POST /api/signup', 50, i => { S.db.exec('DELETE FROM hits'); return call('POST', '/api/signup', { email: `s${i}@qoot.test`, password: 'password-m1' }); });
console.table(out); console.log(`A full year of one person: ${(year.n / 1024).toFixed(0)} KB in ${year.c} documents; one full half month ${(JSON.stringify(half).length / 1024).toFixed(0)} thousand characters.`);
await S.close();
