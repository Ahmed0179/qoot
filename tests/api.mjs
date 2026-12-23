// The Worker's API, on a throwaway database with made-up accounts: node tests/api.mjs
// Carries over tests/server.mjs, auth-races.mjs and limits.mjs of 2.7.1 (docs/TEST-MAP.md says which check went
// where). Three copies of the Worker take turns, and every database call waits a random moment, so what passes
// here does not rest on one process's memory. Firebase and Google are stand-ins: nothing leaves this computer.
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { start } from '../dev/server.mjs';

spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'ignore' });
let failed = 0, passed = 0, log = '';
const ok = (name, cond, detail = '') => { if (cond) passed++; else { failed++; console.log('FAIL', name, detail); } };
for (const k of ['error', 'warn']) console[k] = (...a) => { log += a.join(' ') + '\n'; };
let fbDown = null, fbSays = null, fbSlow = null, S; const waits = [], noWait = [];
const { firebase } = await import('../dev/firebase.mjs');
const boot = async (env = {}) => { const fb = await firebase({ down: w => fbDown === w && (fbSays || true), slow: w => (fbSlow && fbSlow[w]) || 0 }); S = await start({ port: 0, fb, env: { GOOGLE_CLIENT_ID: 'cid', ...env } }); };
const shut = async () => { await S.idle(); await S.close(); await S.fb.close(); };
const req = (method, p, { body, raw, headers = {}, ip } = {}) => new Promise((res, rej) => {
  const data = raw != null ? raw : body ? JSON.stringify(body) : null;
  const r = http.request({ host: '127.0.0.1', port: S.port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), ...headers } }, m => {
    const c = []; m.on('data', x => c.push(x)); m.on('end', () => { const text = Buffer.concat(c).toString(); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ } if (m.statusCode === 429) (j && j.error === 'tooMany' && Number.isInteger(j.wait) && j.wait >= 1 ? waits : noWait).push(p); res({ s: m.statusCode, h: m.headers, text, j, cookie: String(m.headers['set-cookie'] || '').split(';')[0] }); });
  });
  r.on('error', rej); if (data) r.write(data); r.end();
});
let n = 0; const ip = () => `10.${(n / 62500) | 0}.${((n / 250) | 0) % 250}.${n++ % 250}`;
const post = (p, body, o = {}) => req('POST', '/api/' + p, { body, ip: ip(), ...o });
const as = c => ({ headers: { cookie: c.cookie, ...(c.cookie.startsWith('__Host-') ? { 'x-dev-origin': 'https://qoot.test' } : {}) } });
const me = async c => (await req('GET', '/api/me', as(c))).s;
const sql = (q, ...v) => S.db.prepare(q).all(...v), dump = () => JSON.stringify(['users', 'sessions', 'docs', 'hits'].map(t => sql('SELECT * FROM ' + t)));
const many = (k, f) => Promise.all(Array.from({ length: k }, (_, i) => f(i)));
const fault = (what, table) => S.db.exec(`CREATE TRIGGER fault BEFORE ${what} ON ${table} BEGIN SELECT RAISE(ABORT, 'made to fail'); END`); // the database refuses it, whatever runs the Worker
const sha = s => crypto.createHash('sha256').update(s).digest('hex'), forget = (...k) => k.forEach(x => S.db.prepare('DELETE FROM hits WHERE key = ?').run(sha(x))); // as if that window had ended
const mails = e => S.fb.mails.filter(m => m.email === e), linkFor = async (email, more, o) => { forget('mail|' + email); await post('forgot', { email, ...more }, o); await S.idle(); return (mails(email).pop() || {}).code; };
const atFirebase = (what, body) => fetch(`http://${S.fb.host}/identitytoolkit.googleapis.com/v1/accounts:${what}`, { method: 'POST', body: JSON.stringify(body) }); // past the Worker: Firebase's own page, or anyone with the key
const tick = ms => new Promise(r => setTimeout(r, ms));

try {
  await boot();
  // ---- files
  for (const p of ['/', '/sw.js', '/css/styles.css?v=1', '/js/app.js', '/manifest.webmanifest', '/icons/icon.svg']) ok('public ' + p, (await req('GET', p)).s === 200);
  for (const p of ['/src/worker.js', '/js/..%2f..%2fsrc/worker.js', '/wrangler.jsonc', '/.dev.vars', '/migrations/0001_init.sql', '/_headers', '/css/..%5c..%5cpackage.json', '/package.json', '/README.md', '/css/', '/js', '/%00', '/%']) { const r = await req('GET', p); ok('hidden ' + p, r.s === 404 || r.s === 400, r.s); }
  ok('still answering after bad paths', (await req('GET', '/healthz')).text === 'ok');
  const page = await req('GET', '/'), csp = page.h['content-security-policy'];
  ok('content security policy', /script-src 'self'[^;]*'sha256-/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp));
  ok('security headers', page.h['x-content-type-options'] === 'nosniff' && page.h['x-frame-options'] && page.h['strict-transport-security'] && !page.h['access-control-allow-origin']);
  const cfg = await req('GET', '/api/config'); ok('answers are never cached, and carry security headers too', cfg.h['cache-control'] === 'no-store' && cfg.h['x-content-type-options'] === 'nosniff' && cfg.j.reset === true && cfg.j.google === 'cid');
  ok('the settings sent to the browser hold no key', !cfg.text.includes('fake'));

  // ---- accounts
  const web = { 'x-dev-origin': 'https://qoot.test' };
  const A = await post('signup', { email: 'A@Qoot.test ', password: 'password-a1', name: 'Aa' }, { headers: web }), B = await post('signup', { email: 'b@qoot.test', password: 'password-b1' }), set = String(A.h['set-cookie']);
  ok('sign-up', A.s === 200 && B.s === 200 && A.j.user.email === 'a@qoot.test' && A.j.user.password === true && A.j.user.google === false && A.j.user.name === 'Aa', A.text);
  ok('cookie is __Host-, HttpOnly, SameSite, Secure', /HttpOnly/.test(set) && /^__Host-/.test(set) && /SameSite=Strict/.test(set) && /Secure/.test(set));
  ok('no password, or hash of one, is in the database or the answers', !/password-/.test(dump()) && !/hash|salt|idToken/.test(A.text));
  ok('sign-in from a plain http page on a real address is refused', (await post('login', { email: 'a@qoot.test', password: 'password-a1' }, { headers: { 'x-dev-origin': 'http://qoot.test' } })).s === 403);
  ok('short password refused', (await post('signup', { email: 'c@qoot.test', password: 'short' })).j.error === 'shortPassword');
  for (const password of ['12345678', 'Password1', 'aaaaaaaaaa', 'qwerty123!', 'c@qoot.test']) ok('easy password refused ' + password, (await post('signup', { email: 'c@qoot.test', password })).j.error === 'weakPassword');
  ok('bad email refused', (await post('signup', { email: 'nope', password: 'password-x' })).j.error === 'badEmail');
  ok('taken email refused', (await post('signup', { email: 'a@qoot.test', password: 'password-x' })).s === 409);
  for (let i = 0; i < 5; i++) { const twin = await many(3, () => post('signup', { email: `twin${i}@qoot.test`, password: 'password-t1' })); ok('sign-ups at once make one account ' + i, twin.map(r => r.s).sort().join() === '200,409,409' && sql('SELECT 1 FROM users WHERE email = ?', `twin${i}@qoot.test`).length === 1, twin.map(r => r.s)); }
  const X = await post('signup', { email: 'extra@qoot.test', password: 'password-e1', id: B.j.user.id, admin: true, google: 'x', pv: 'x' });
  ok('extra fields at sign-up are ignored', X.s === 200 && X.j.user.id !== B.j.user.id && X.j.user.google === false && !('admin' in X.j.user));

  // ---- each account's data is its own
  ok('save a document', (await req('PUT', '/api/data/meta', { ...as(A), body: { u: 1, data: { secret: 'only A' } } })).s === 200);
  ok('B sees none of A', !(await req('GET', '/api/data', as(B))).text.includes('only A'));
  ok('A sees it', (await req('GET', '/api/data', as(A))).text.includes('only A'));
  for (const [m, p] of [['GET', '/api/data'], ['PUT', '/api/data/meta'], ['DELETE', '/api/data/meta'], ['DELETE', '/api/account'], ['POST', '/api/password'], ['GET', '/api/me']]) ok(`signed out: ${m} ${p}`, (await req(m, p, m === 'GET' ? {} : { body: { u: 1, data: {} } })).s === 401);
  const [aid, atok] = A.cookie.replace('__Host-qoot_s=', '').split('.');
  ok('A\'s token with B\'s id is refused', (await req('GET', '/api/me', { headers: { cookie: `__Host-qoot_s=${B.j.user.id}.${atok}`, ...web } })).s === 401);
  for (const v of ['__proto__.x', `${aid}.__proto__`, `${aid}.`, aid, '.', `${aid}.' OR 1=1 --`]) ok('made-up session ' + v.replace(aid, 'id'), (await req('GET', '/api/me', { headers: { cookie: 'qoot_s=' + v } })).s === 401);
  ok('over https, a cookie another site could plant is ignored', (await req('GET', '/api/me', { headers: { cookie: B.cookie, ...web } })).s === 401);
  for (const id of ['..%2f..%2fusers', 'x', 'd2026-13a', 'd9999-01a', '__proto__', "meta'--"]) { const r = await req('PUT', '/api/data/' + id, { ...as(A), body: { u: 1, data: {} } }); ok('bad document id ' + id, r.s === 400 || r.s === 404, r.s); }
  for (const raw of ['null', '[]', '"x"', '{', '{"u":1,"data":null}', '{"u":"x","data":{"items":[]}}', '{"u":1,"data":{}}', '{"u":1,"data":[]}']) { const r = await req('PUT', '/api/data/foods', { ...as(A), raw }); ok('bad body ' + raw, r.s === 400, r.s); }
  ok('oversized document refused', (await req('PUT', '/api/data/foods', { ...as(A), body: { u: 1, data: { items: ['x'.repeat(1300000)] } } }).catch(() => ({ s: 413 }))).s === 413);
  ok('Arabic document at the app\'s size limit fits', (await req('PUT', '/api/data/foods', { ...as(A), body: { u: 1, data: { items: ['ق'.repeat(249000)] } } })).s === 200);
  const doc = async (c, id) => (await req('GET', '/api/data', as(c))).j.docs.find(d => d.id === id);
  ok('and comes back whole', (await doc(A, 'foods')).data.items[0] === 'ق'.repeat(249000));
  let deep = '1'; for (let i = 0; i < 50000; i++) deep = '[' + deep + ']';
  ok('very deep JSON stops nothing', (await req('PUT', '/api/data/meals', { ...as(A), raw: `{"u":1,"data":{"items":${deep}}}` })).s >= 200 && (await req('GET', '/healthz')).s === 200);
  await req('DELETE', '/api/data/meals', { ...as(A), body: { base: ((await doc(A, 'meals')) || {}).r } });
  ok('__proto__ in data is stored as plain data', (await req('PUT', '/api/data/meta', { ...as(A), raw: `{"u":1,"base":"${(await doc(A, 'meta')).r}","data":{"__proto__":{"admin":true},"secret":"only A"}}` })).s === 200 && !('admin' in (await req('GET', '/api/me', as(B))).j.user));
  const odd = { days: { 'x"y': { log: [{ name: '"},{"id":"meta","\u2028\\' }] } } }; await req('PUT', '/api/data/d2026-01a', { ...as(B), body: { u: 1, base: null, w: 'a"b', data: odd } });
  ok('quotes and odd characters in data stay data', JSON.stringify((await doc(B, 'd2026-01a')).data) === JSON.stringify(odd) && (await doc(B, 'd2026-01a')).w.length === 0);

  // ---- versions of a document
  {
    const put = (id, base, x, w, c = A) => req('PUT', '/api/data/' + id, { ...as(c), body: { u: 1, base, w, data: { items: [{ id: x }] } } }), del = (id, base) => req('DELETE', '/api/data/' + id, { ...as(A), body: { base } });
    await del('foods', (await doc(A, 'foods')).r); const at = (await doc(A, 'foods')).r, one = await put('foods', at, 'first', 'name-1');
    ok('a write on the current version works, and names the new one', one.s === 200 && one.j.r && one.j.r !== at);
    const stale = await put('foods', at, 'stale'); ok('a write on an older version is refused, with what is there now', stale.s === 409 && stale.j.error === 'conflict' && stale.j.doc.r === one.j.r && stale.j.doc.data.items[0].id === 'first' && stale.j.doc.w.includes('name-1'));
    let base = one.j.r; for (let round = 0; round < 8; round++) {
      const all = await many(25, i => put('foods', base, `n${round}-${i}`)), won = all.findIndex(r => r.s === 200), now = await doc(A, 'foods');
      ok('of 25 writes at once on one version, exactly one is kept ' + round, all.filter(r => r.s === 200).length === 1 && all.filter(r => r.s === 409).length === 24 && now.data.items[0].id === `n${round}-${won}` && now.r === all[won].j.r, all.map(r => r.s).join()); base = now.r;
    }
    const born = await many(25, i => put('conflicts', null, 'b' + i)); ok('of 25 first writes at once, exactly one is kept', born.filter(r => r.s === 200).length === 1 && born.filter(r => r.s === 409 && r.j.doc.r).length === 24, born.map(r => r.s).join());
    const twice = await many(2, () => put('meals', (sql("SELECT r FROM docs WHERE user_id = ? AND id = 'meals'", aid)[0] || { r: null }).r, 'same', 'again-1')), lost = twice.find(r => r.s === 409);
    ok('the same write sent twice counts once, and the second learns it arrived', twice.filter(r => r.s === 200).length === 1 && lost.j.doc.w.includes('again-1') && lost.j.doc.data.items.length === 1);
    ok('deleting an older version is refused', (await del('foods', one.j.r)).s === 409); const gone = await del('foods', base), mark = await doc(A, 'foods');
    ok('a deletion leaves a mark, without the data', gone.s === 200 && mark.gone === true && !('data' in mark) && sql("SELECT data FROM docs WHERE user_id = ? AND id = 'foods'", aid)[0].data === null);
    ok('deleting it again changes nothing', (await del('foods', base)).j.r === mark.r); const again = await put('foods', mark.r, 'back'); ok('versions never repeat', again.s === 200 && new Set([at, one.j.r, base, mark.r, again.j.r]).size === 5);
    ok('an app from before versions can neither write over nor delete', (await req('PUT', '/api/data/foods', { ...as(A), body: { u: 9e15, data: { items: [] } } })).s === 426 && (await req('DELETE', '/api/data/foods', as(A))).s === 426 && (await doc(A, 'foods')).data.items[0].id === 'back');
    await S.counters.clear(); let r = again.j.r; for (let i = 0; i < 55; i++) r = (await put('foods', r, 'x', 'w' + i)).j.r; const w = (await doc(A, 'foods')).w; ok('the latest 50 write names are kept', w.length === 50 && w[49] === 'w54' && w[0] === 'w5', w.length);
    const h = as(A).headers; ok('data for one account is refused under another\'s cookie', (await req('GET', '/api/data', { headers: { ...h, 'x-qoot-user': B.j.user.id } })).s === 401 && (await req('PUT', '/api/data/meals', { headers: { ...h, 'x-qoot-user': B.j.user.id }, body: { u: 1, base: null, data: { items: [] } } })).s === 401 && (await req('GET', '/api/data', { headers: { ...h, 'x-qoot-user': aid } })).s === 200);
    const big = (c, id, size, base = null) => req('PUT', '/api/data/' + id, { ...as(c), body: { u: 1, base, data: { days: { x: 'x'.repeat(size) } } } }), made = at => S.db.prepare('UPDATE users SET created = ? WHERE id = ?').run(at, B.j.user.id);
    let i = 0; const fill = async () => { let s; do s = (await big(B, `d20${30 + i}-01a`, 400000)).s; while (s === 200 && ++i < 30); return s; };
    ok('an account has a limit of 2 MB in its first week', (await fill()) === 507 && i === 4, i); made(Date.now() - 7.1 * 864e5); ok('and of 5 MB after it', (await fill()) === 507 && i === 12, i);
    made(Date.now()); const v = (await doc(B, 'd2030-01a')).r, more = await big(B, 'd2030-01a', 400001, v), same = await big(B, 'd2030-01a', 400000, v), less = await big(B, 'd2030-01a', 390000, same.j.r), off = await req('DELETE', '/api/data/d2031-01a', { ...as(B), body: { base: (await doc(B, 'd2031-01a')).r } });
    ok('over the limit: nothing grows, but a document can shrink or go', more.s === 507 && more.j.error === 'quota' && same.s === 200 && less.s === 200 && off.s === 200, [more.s, same.s, less.s, off.s]); made(1);
    const all = await many(12, k => big(X, `d20${30 + k}-01a`, 400000)), kept = sql('SELECT total(size) n FROM docs WHERE user_id = ?', X.j.user.id)[0].n; ok('saves at once do not pass the limit either', kept < 2e6 && all.filter(r => r.s === 200).length === 4 && all.filter(r => r.s === 507).length === 8, [kept, all.map(r => r.s).join()]);
  }

  // ---- only what changed, in parts
  {
    const get = async (have, c = B) => (await req('GET', '/api/data', { headers: { ...as(c).headers, 'x-qoot-have': typeof have === 'string' ? have : JSON.stringify(have) } })), full = (await req('GET', '/api/data', as(B))).j.docs, have = Object.fromEntries(full.map(d => [d.id, d.r]));
    const none = await get(have); ok('nothing new: names and versions only', none.j.docs.length === full.length && none.j.docs.every(d => d.same && !('data' in d) && d.r === have[d.id]) && none.text.length < 2000, none.text.slice(0, 200));
    const one = (await get({ ...have, 'd2026-01a': 'older' })).j.docs; ok('one changed: only its data', one.filter(d => d.data).map(d => d.id).join() === 'd2026-01a' && one.filter(d => d.same).length === full.length - 1);
    const hold = {}, got = {}; let turns = 0, more = true; while (more && turns < 40) { const r = (await get(hold)).j.docs; turns++; more = r.some(d => d.later); for (const d of r) if (d.data || d.gone) { got[d.id] = d; hold[d.id] = d.r; } } ok('a big account comes in parts, and all of it arrives', turns > 5 && JSON.stringify(Object.values(got).sort((a, b) => (a.id < b.id ? -1 : 1))) === JSON.stringify([...full].sort((a, b) => (a.id < b.id ? -1 : 1))), turns);
    await req('DELETE', '/api/data/conflicts', { ...as(A), body: { base: (await doc(A, 'conflicts')).r } }); ok('a deletion is told to a device that held the document', (await get({ conflicts: '1-x' }, A)).j.docs.find(d => d.id === 'conflicts').gone === true);
    for (const bad of ['[]', 'x', '{', '"a"', '7']) ok('odd list of versions refused ' + bad, (await get(bad)).s === 400); ok('and an odd one inside stays data', (await get({ "a' OR 1=1": '1', meta: { x: 1 } })).s === 200);
  }

  // ---- requests from other sites
  const rush = []; for (let i = 0; i < 7; i++) rush.push(...await many(50, () => req('DELETE', '/api/data/meals', { ...as(B), body: { base: null } }))); ok('saving is limited to 300 a minute', rush.filter(r => r.s === 429).length > 0 && rush.filter(r => r.s === 200).length <= 300); await S.counters.clear();
  const H = as(A).headers;
  ok('other site refused (fetch metadata)', (await req('PUT', '/api/data/meta', { headers: { ...H, 'sec-fetch-site': 'cross-site' }, body: { u: 2, data: {} } })).s === 403);
  ok('sibling workers.dev site refused', (await req('POST', '/api/logout', { headers: { ...H, 'sec-fetch-site': 'same-site' }, body: {} })).s === 403);
  ok('other origin refused', (await req('PUT', '/api/data/meta', { headers: { ...H, origin: 'https://evil.test' }, body: { u: 2, data: {} } })).s === 403);
  ok('own origin accepted', (await req('PUT', '/api/data/meta', { headers: { ...H, origin: 'https://qoot.test' }, body: { u: 2, data: {} } })).s === 426);

  // ---- a page left open while another tab signed in as someone else
  { const old = await post('signup', { email: 'page-a@qoot.test', password: 'password-1a' }), now = await post('signup', { email: 'page-b@qoot.test', password: 'password-1a' }), h = { ...as(now).headers, 'x-qoot-user': old.j.user.id };
    const d = await req('DELETE', '/api/account', { headers: h, body: { password: 'password-1a' } }), c = await req('POST', '/api/password', { headers: h, body: { current: 'password-1a', password: 'password-2a' } });
    ok('it can neither delete nor change the other account', d.j.error === 'signedOut' && c.j.error === 'signedOut' && (await post('login', { email: 'page-b@qoot.test', password: 'password-1a' })).s === 200, [d.s, c.s]); }
  // ---- guessing
  let last; for (let i = 0; i < 9; i++) last = await post('login', { email: 'nobody@qoot.test', password: 'x' }, { ip: '9.9.9.9' }); ok('one address is limited', last.s === 429, last.s);
  for (let i = 0; i < 9; i++) last = await post('login', { email: 'nobody@qoot.test', password: 'x' }, { ip: `2001:db8:1:2:${i}::1` }); ok('one IPv6 network counts as one address', last.s === 429, last.s);
  const tries = async (k, email, password, at) => { const out = []; while (out.length < k) { out.push(...await many(8, () => post('login', { email, password }, { ip: at }))); forget('login|' + at); } return out; }, count = (a, s) => a.filter(r => r.s === s).length; // the limit of 8 a minute set aside
  for (const [email, right] of [['b@qoot.test', 'password-b1'], ['twin1@qoot.test', 'password-t1']]) {
    const home = '44.4.4.4'; await post('login', { email, password: right }, { ip: home });
    const near = await tries(48, email, 'wrong-pass', '8.8.8.8'), w = near.at(-1).j.wait; ok('guesses from one address are limited, even at once ' + email, count(near, 401) === 30 && count(near, 429) === 18 && w >= 14 && w <= 15, [count(near, 401), w]);
    ok('and do not lock out the owner elsewhere ' + email, (await post('login', { email, password: right })).s === 200);
    const far = []; for (let i = 0; i < 5; i++) far.push(...await many(62, () => post('login', { email, password: 'wrong-pass' }))); const f = (far.find(r => r.s === 429) || { j: {} }).j.wait; ok('guesses from everywhere are limited too, even at once ' + email, count(far, 401) === 270 && count(far, 429) === 40 && f >= 58 && f <= 60, [count(far, 401), f]);
    ok('but the owner gets in where they signed in before, and only there ' + email, (await post('login', { email, password: right }, { ip: home })).s === 200 && (await post('login', { email, password: right })).s === 429);
    const at = await tries(40, email, 'wrong-pass', home); ok('and guesses there have their own limit ' + email, count(at, 401) === 30 && count(at, 429) === 10, count(at, 401));
  }
  const freed = await post('reset', { token: await linkFor('twin1@qoot.test'), password: 'password-t2' }, { ip: '8.8.8.8' }); ok('a reset ends both pauses', freed.s === 200 && (await post('login', { email: 'twin1@qoot.test', password: 'password-t2' }, { ip: '8.8.8.8' })).s === 200 && (await post('login', { email: 'twin1@qoot.test', password: 'password-t2' })).s === 200);
  await S.restart(); ok('the pause does not end when the Worker restarts', (await post('login', { email: 'b@qoot.test', password: 'password-b1' })).s === 429);
  S.db.exec("UPDATE hits SET until = 1"); ok('it ends with time', (await post('login', { email: 'b@qoot.test', password: 'password-b1' })).s === 200);
  ok('right passwords are not counted as guesses', count(await tries(40, 'extra@qoot.test', 'password-e1', '8.8.4.4'), 200) === 40 && (sql('SELECT n FROM hits WHERE key = ?', sha('guess-all|extra@qoot.test'))[0] || {}).n === 0);
  ok('another account still signs in', (await post('login', { email: 'a@qoot.test', password: 'password-a1' })).s === 200); ok('an open session is not affected', (await me(B)) === 200);
  ok('unknown email and wrong password answer alike', (await post('login', { email: 'zz@qoot.test', password: 'wrong-pass' })).text === (await post('login', { email: 'a@qoot.test', password: 'wrong-pass' })).text);
  ok('the counters hold no address or email', !/9\.9\.9\.9|nobody|qoot/.test(JSON.stringify(sql('SELECT * FROM hits'))));

  // ---- sessions
  const s1 = await post('login', { email: 'extra@qoot.test', password: 'password-e1' }), s2 = await post('login', { email: 'extra@qoot.test', password: 'password-e1' }, as(s1));
  ok('signing in makes a new session and ends the old one', s2.s === 200 && s1.cookie !== s2.cookie && (await me(s1)) === 401 && (await me(s2)) === 200);
  ok('at most 20 sessions an account', sql('SELECT count(*) n FROM sessions WHERE user_id = ?', X.j.user.id)[0].n === 20);
  await S.restart(); ok('sessions outlive the Worker', (await me(s2)) === 200);
  fault('DELETE', 'sessions'); const bye = await req('POST', '/api/logout', { ...as(s2), body: {} }); S.db.exec('DROP TRIGGER fault'); ok('a sign-out that could not be saved says so, and keeps the cookie to ask again', bye.s === 503 && !bye.h['set-cookie']);
  await req('POST', '/api/logout', { ...as(s2), body: {} }); ok('a copied cookie stops working after sign-out', (await me(s2)) === 401); ok('signing out twice is fine', (await req('POST', '/api/logout', { ...as(s2), body: {} })).s === 200);
  ok('the database holds no usable session', !dump().includes(atok));
  {
    const DAY = 864e5, now = Date.now(), u = sql("SELECT * FROM users WHERE email = 'twin0@qoot.test'")[0], add = (t, c, s) => S.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(crypto.createHash('sha256').update(t).digest('hex'), u.id, now - c * DAY, now - s * DAY, u.pv);
    add('fresh', 40, 2); add('idle', 40, 31); add('old', 181, .5); const c = t => ({ cookie: `qoot_s=${u.id}.${t}` }), fresh = await req('GET', '/api/me', as(c('fresh')));
    ok('a session in use is renewed', fresh.s === 200 && fresh.cookie.includes('fresh') && Date.now() - sql('SELECT max(seen) s FROM sessions WHERE user_id = ?', u.id)[0].s < 5000); ok('unused for 30 days: ended', (await me(c('idle'))) === 401); ok('older than 180 days: ended', (await me(c('old'))) === 401);
    await S.worker.scheduled({}, S.env); ok('the daily clean-up removes only what has ended', sql('SELECT count(*) n FROM sessions WHERE user_id = ?', u.id)[0].n === 2 && sql('SELECT count(*) n FROM hits WHERE until < ?', Date.now()).at(0).n === 0);
  }

  // ---- changing the password signs out other devices
  const A2 = await post('login', { email: 'a@qoot.test', password: 'password-a1' });
  ok('wrong current password', (await post('password', { current: 'nope', password: 'password-a2' }, as(A))).j.error === 'badCurrent'); ok('easy new password refused', (await post('password', { current: 'password-a1', password: '12345678' }, as(A))).j.error === 'weakPassword');
  fbDown = 'update'; const cut = await post('password', { current: 'password-a1', password: 'password-a2' }, as(A)); fbDown = null;
  ok('Firebase fails half way: the old password and this session stay', cut.s === 503 && (await me(A)) === 200 && (await post('login', { email: 'a@qoot.test', password: 'password-a1' })).s === 200);
  const ch = await post('password', { current: 'password-a1', password: 'password-a2' }, as(A));
  ok('password changed, other device signed out', ch.s === 200 && (await me(A2)) === 401 && (await me(A)) === 401 && (await me(ch)) === 200 && (await post('login', { email: 'a@qoot.test', password: 'password-a1' })).s === 401);
  fbDown = 'signInWithPassword'; const off = []; for (let i = 0; i < 5; i++) off.push(...await many(7, () => post('login', { email: 'a@qoot.test', password: 'password-a2' }))); fbDown = null; ok('Firebase unreachable: said so, and not counted as wrong guesses', off.every(r => r.s === 503) && (await post('login', { email: 'a@qoot.test', password: 'password-a2' })).s === 200);
  S.fb.outside.reset('a@qoot.test', 'password-out'); const A3 = await post('login', { email: 'a@qoot.test', password: 'password-out' }); ok('changed at Firebase itself: the next sign-in ends older sessions', A3.s === 200 && (await me(ch)) === 401 && (await me(A3)) === 200);

  // ---- overlaps, many rounds each
  {
    const R = 15; let slip = 0, both = 0, none = 0, half = 0, stray = 0;
    for (let i = 0; i < R; i++) {
      const email = `race${i}@qoot.test`, u = await post('signup', { email, password: 'password-1' }), v = await post('login', { email, password: 'password-1' });
      fbSlow = { signInWithPassword: i % 3 * 8, update: i % 2 * 20, lookup: i % 4 * 5 };
      const logins = [], change = post('password', { current: 'password-1', password: 'password-2' }, as(u)); for (let k = 0; k < 6; k++) { logins.push(post('login', { email, password: 'password-1' })); await tick(6); }
      const c = await change, ins = await Promise.all(logins); fbSlow = null; if (c.s !== 200) none++;
      for (const l of ins) if (l.s === 200 && (await me(l)) === 200) slip++; if ((await me(v)) === 200) slip++;
      const x = await post('login', { email, password: 'password-2' }), two = await Promise.all([post('password', { current: 'password-2', password: 'password-3a' }, as(c)), post('password', { current: 'password-2', password: 'password-3b' }, as(x))]);
      if (two.filter(r => r.s === 200).length !== 1) both++; const win = two[0].s === 200 ? 'password-3a' : 'password-3b', lose = win.endsWith('a') ? 'password-3b' : 'password-3a'; if ((await post('login', { email, password: win })).s !== 200 || (await post('login', { email, password: lose })).s !== 401) half++;
      const y = await post('login', { email, password: win }), [d] = await Promise.all([req('DELETE', '/api/account', { ...as(y), body: { password: win } }), many(4, k => req('PUT', `/api/data/d2026-0${k + 1}a`, { ...as(y), body: { u: 1, base: null, data: { days: {} } } }))]); if (d.s !== 200 || sql('SELECT 1 FROM docs WHERE user_id = ?', y.j.user.id).length || [...S.fb.users.values()].some(u => u.email === email)) stray++;
    }
    ok(`changing a password (${R} rounds): it always goes through`, none === 0, none); ok('and no sign-in with the old one outlives it', slip === 0, slip); ok('two changes at once: exactly one counts', both === 0, both); ok('and the one that counts is the password that works', half === 0, half); ok('deleting an account while it saves leaves nothing behind', stray === 0, stray);
  }

  // ---- half-made accounts
  fault('INSERT', 'users'); const no = await post('signup', { email: 'half@qoot.test', password: 'password-h1' }); S.db.exec('DROP TRIGGER fault'); ok('a sign-up that could not be saved leaves the email free', no.s === 503 && (await post('signup', { email: 'half@qoot.test', password: 'password-h1' })).s === 200);
  S.db.exec("DELETE FROM users WHERE email = 'half@qoot.test'"); ok('an account only Firebase knows is completed at sign-in', (await post('login', { email: 'half@qoot.test', password: 'password-h1' })).s === 200);

  if (process.env.QOOT_ENGINE !== 'workerd') { // the stand-in for D1 can be cut off right after a sign-up is saved
    const lost = async (email, answered, later) => { // whether the answer to the save arrives, and whether D1 answers after it
      const DB = S.env.DB, no = () => { throw new Error('D1_ERROR: Network connection lost.'); }, dead = { bind: () => dead, first: async () => no(), run: async () => no() }; let cut = false;
      S.env.DB = { prepare: s => (cut && !later ? dead : DB.prepare(s)), batch: async l => { if (cut && !later) no(); const r = await DB.batch(l); cut = true; return answered ? r : no(); } };
      const r = await post('signup', { email, password: 'password-c1' }); S.env.DB = DB; return [r, await post('login', { email, password: 'password-c1' })];
    };
    const [a, a2] = await lost('cut1@qoot.test', true, false); ok('D1 gone right after a sign-up is saved: signed up all the same', a.s === 200 && a.j.user.email === 'cut1@qoot.test' && (await me(a)) === 200 && a2.s === 200, [a.s, a2.s]);
    for (const later of [true, false]) { const [b, b2] = await lost(`cut2${later}@qoot.test`, false, later); ok('a sign-up saved without D1 saying so can sign in, later calls work: ' + later, b.s === 503 && b2.s === 200, [b.s, b2.s]); }
  }
  { // signing in completes the account while its sign-up is still on the way
    fbSlow = { lookup: 300 }; const up = post('signup', { email: 'both@qoot.test', password: 'password-2b' }); await tick(150); fbSlow = null; const inn = await post('login', { email: 'both@qoot.test', password: 'password-2b' }), late = await up;
    ok('a sign-up overtaken by a sign-in leaves the account whole', inn.s === 200 && late.s === 409 && (await post('login', { email: 'both@qoot.test', password: 'password-2b' })).s === 200, [inn.s, late.s]);
  }
  const orphan = async email => { const r = await post('signup', { email, password: 'password-o1' }); S.fb.users.delete([...S.fb.users.values()].find(u => u.email === email).localId); return r; }; // a row whose Firebase account is gone
  {
    const o = await orphan('orphan@qoot.test'), back = await post('reset', { token: await linkFor('orphan@qoot.test'), password: 'password-o2' }); ok('an account Firebase lost is opened again by email', back.s === 200 && back.j.user.id === o.j.user.id && (await me(o)) === 401 && (await post('login', { email: 'orphan@qoot.test', password: 'password-o2' })).s === 200, back.s);
    await atFirebase('signUp', { email: 'only@qoot.test', password: 'password-f1' }); const said = await many(5, () => post('forgot', { email: 'only@qoot.test' })); await S.idle(); ok('an account only Firebase knows gets its email too, within the same limit', mails('only@qoot.test').length === 3 && said.every(r => r.s === 200 && r.text === '{"ok":true}'), mails('only@qoot.test').length);
    const token = (mails('only@qoot.test').pop() || {}).code, weak = await post('reset', { token, password: '12345678' }), three = await many(3, () => post('reset', { token, password: 'password-f2' })), won = three.find(r => r.s === 200);
    ok('and the link completes it, once', weak.j.error === 'weakPassword' && three.filter(r => r.s === 200).length === 1 && three.filter(r => r.s === 400).length === 2 && won && (await me(won)) === 200 && won.j.user.password && sql("SELECT 1 FROM users WHERE email = 'only@qoot.test'").length === 1 && (await post('login', { email: 'only@qoot.test', password: 'password-f2' })).s === 200, three.map(r => r.s));
    const m0 = mails('b@qoot.test').length; fbDown = 'signUp'; await linkFor('b@qoot.test'); fbDown = null; ok('the email is sent even when Firebase takes no sign-ups', mails('b@qoot.test').length === m0 + 1);
  }

  // ---- reset on Firebase's own page: this server only sees the next sign-in
  {
    const email = 'hosted@qoot.test', set = (oobCode, newPassword) => atFirebase('resetPassword', { oobCode, newPassword }), enter = (email, password, at) => post('login', { email, password }, at ? { ip: at } : {}), old = await post('signup', { email, password: 'password-h1' });
    await tries(24, email, 'wrong-pass', '8.8.1.1'); await set(await linkFor(email), 'password-h2'); const open = await me(old), wrong = await enter(email, 'password-h1'), still = await me(old), right = await enter(email, 'password-h2', '8.8.1.1');
    ok('a password set on Firebase\'s page works at once, even after 24 wrong tries, and the old one does not', right.s === 200 && right.j.user.id === old.j.user.id && wrong.j.error === 'badLogin' && (await enter(email, 'password-h1')).s === 401, [right.s, wrong.s]);
    ok('that sign-in ends the sessions from before, and later ones do not end it', open === 200 && still === 200 && (await me(old)) === 401 && (await enter(email, 'password-h2')).s === 200 && (await me(right)) === 200);
    const o = await orphan('orphan2@qoot.test'); await set(await linkFor('orphan2@qoot.test'), 'password-o2'); const back = await enter('orphan2@qoot.test', 'password-o2'); ok('an account Firebase lost is opened again that way too', back.s === 200 && back.j.user.id === o.j.user.id && (await me(o)) === 401, back.s);
    const p = await orphan('orphan3@qoot.test'); await atFirebase('signUp', { email: 'orphan3@qoot.test', password: 'stranger-pass' }); ok('but not by whoever takes its email at Firebase', (await enter('orphan3@qoot.test', 'stranger-pass')).j.error === 'badLogin' && (await me(p)) === 200);
    await atFirebase('signUp', { email: 'only2@qoot.test', password: 'password-f1' }); await set(await linkFor('only2@qoot.test'), 'password-f2'); ok('and an account only Firebase knows', (await enter('only2@qoot.test', 'password-f2')).s === 200);
    const v = await post('signup', { email: 'taken@qoot.test', password: 'attacker-pass' }), g = await post('google', { credential: 'fake:66:taken@qoot.test' }), again = async pw => { const r = await enter('taken@qoot.test', pw); return r.s === 401 && r.j.error === 'useGoogle'; };
    S.fb.outside.reset('taken@qoot.test', 'attacker-new'); const a = await again('attacker-new'); await set(await linkFor('taken@qoot.test'), 'password-v2'); ok('a password changed at Firebase never opens an account that Google took over', g.j.user.id === v.j.user.id && a && await again('password-v2') && await again('attacker-pass') && (await me(g)) === 200 && (await me(v)) === 401);
    const sent = async (more, o) => { const k = mails(email).length; await linkFor(email, more, o); const m = mails(email); return m.length === k + 1 ? [m[k].lang, m[k].back] : null; }, home = `http://127.0.0.1:${S.port}/`, all = [await sent({}), await sent({ lang: 'en' }), await sent({ lang: 'ar' }), await sent({ lang: 'fr' }), await sent({ lang: ['en'] }), await sent({ lang: 'en' }, { headers: { 'x-dev-origin': 'https://qoot.test' } })];
    ok('the email is in the person\'s language and leads back here', JSON.stringify(all) === JSON.stringify([['ar', home], ['en', home], ['ar', home], ['ar', home], ['ar', home], ['en', 'https://qoot.test/']]), JSON.stringify(all));
    const far = await sent({ lang: 'en' }, { headers: { 'x-dev-origin': 'https://elsewhere.test' } }); ok('an address Firebase does not accept: the email goes out without it', far && far[0] === 'en' && far[1] == null, JSON.stringify(far));
  }

  // ---- reset
  await S.idle(); const f1 = await post('forgot', { email: 'a@qoot.test' }), f2 = await post('forgot', { email: 'none@qoot.test' }); await S.idle();
  ok('forgot answers the same for unknown emails', f1.s === 200 && f1.text === f2.text && mails('a@qoot.test').length === 1 && mails('none@qoot.test').length === 0);
  for (let i = 0; i < 5; i++) await post('forgot', { email: 'a@qoot.test' }); await S.idle(); ok('reset emails to one person are limited', mails('a@qoot.test').length === 3, mails('a@qoot.test').length);
  const m = mails('a@qoot.test').pop(), link = await req('GET', m.link); ok('the link in the email opens the app\'s own form', link.s === 302 && link.h.location === '/?reset=' + m.code && /[?&]reset=([\w-]{20,})$/.test(link.h.location)); ok('a link to elsewhere goes home', (await req('GET', '/auth/action?mode=verifyEmail&oobCode=x&continueUrl=https://evil.test')).h.location === '/');
  ok('wrong token', (await post('reset', { token: 'x'.repeat(43), password: 'password-a3' })).j.error === 'badToken'); ok('easy password refused, the link stays whole', (await post('reset', { token: m.code, password: '12345678' })).j.error === 'weakPassword');
  const rr = await many(3, () => post('reset', { token: m.code, password: 'password-a3' })), rs = rr.find(r => r.s === 200); ok('a reset link works once, even at once, and signs out other devices', rr.filter(r => r.s === 200).length === 1 && (await post('reset', { token: m.code, password: 'password-a4' })).s === 400 && (await me(A3)) === 401 && (await me(rs)) === 200, rr.map(r => r.s));

  { // the link and D1 fail apart, and several requests with one link
    const email = 'twin2@qoot.test', old = await post('login', { email, password: 'password-t1' }), token = await linkFor(email);
    fault('UPDATE', 'users'); const x = await post('reset', { token, password: 'password-r1' }); S.db.exec('DROP TRIGGER fault'); const y = await post('reset', { token, password: 'password-r1' });
    ok('D1 fails before a reset is saved: the link still works', x.s >= 500 && y.s === 200 && (await me(old)) === 401 && (await me(y)) === 200, [x.s, y.s]);
    const t2 = await linkFor(email); fault('INSERT', 'sessions'); const z = await post('reset', { token: t2, password: 'password-r2' }); S.db.exec('DROP TRIGGER fault'); ok('D1 fails after the link is used up: older sessions are over, and the new password works', z.s === 503 && (await me(y)) === 401 && (await post('login', { email, password: 'password-r2' })).s === 200, z.s);
    let bad = 0; fbSlow = { get resetPassword() { return Math.random() * 40; } }; for (let i = 0; i < 15; i++) { const t = await linkFor(email), all = await many(4, async k => { await tick(k * 15); return post('reset', { token: t, password: 'password-r' + i + k }); }), won = all.filter(r => r.s === 200); if (won.length !== 1 || all.some(r => ![200, 400].includes(r.s)) || (await me(won[0])) !== 200) bad++; } fbSlow = null; ok('of several resets with one link, one counts, and its session lives (15 rounds)', bad === 0, bad);
  }

  // ---- Google
  const V = await post('signup', { email: 'victim@qoot.test', password: 'attacker-pass' }), G = await post('google', { credential: 'fake:77:victim@qoot.test' });
  ok('Google proves the email: an earlier password stops working', G.s === 200 && G.j.user.id === V.j.user.id && G.j.user.google && !G.j.user.password && (await me(V)) === 401 && (await post('login', { email: 'victim@qoot.test', password: 'attacker-pass' })).j.error === 'useGoogle');
  const G2 = await post('google', { credential: 'fake:77:victim@qoot.test' }); ok('signing in with Google again keeps other devices', G2.s === 200 && (await me(G)) === 200);
  ok('a Google token for another app is refused', (await post('google', { credential: 'fake:77:victim@qoot.test:other' })).s === 401 && (await post('google', { credential: 'x' })).s === 401 && (await post('google', {})).s === 401);
  const N = await post('google', { credential: 'fake:88:new@qoot.test' }); ok('a new person with Google', N.s === 200 && N.j.user.name === 'G' && !N.j.user.password && (await post('signup', { email: 'new@qoot.test', password: 'password-n1' })).s === 409);
  await post('forgot', { email: 'new@qoot.test' }); await S.idle(); const nm = mails('new@qoot.test'), nr = await post('reset', { token: (nm[0] || {}).code, password: 'password-n1' }); ok('a Google account can add a password by email, and keeps Google', nm.length === 1 && nr.s === 200 && nr.j.user.google && nr.j.user.password && (await post('login', { email: 'new@qoot.test', password: 'password-n1' })).s === 200 && (await post('google', { credential: 'fake:88:new@qoot.test' })).j.user.id === N.j.user.id);
  const g3 = await many(4, () => post('google', { credential: 'fake:99:gg@qoot.test' })); ok('first Google sign-ins at once make one account', sql("SELECT 1 FROM users WHERE email = 'gg@qoot.test'").length === 1 && g3.some(r => r.s === 200), g3.map(r => r.s));

  { const G4 = await post('google', { credential: 'fake:89:new@qoot.test' }); ok('another Google account with the same email takes over: earlier sessions and the password end', G4.s === 200 && G4.j.user.id === N.j.user.id && (await me(G4)) === 200 && (await me(N)) === 401 && (await me(nr)) === 401 && (await post('login', { email: 'new@qoot.test', password: 'password-n1' })).j.error === 'useGoogle');
    const back = await post('reset', { token: await linkFor('new@qoot.test'), password: 'password-n2' }); ok('and the app\'s own form brings a password back', back.s === 200 && back.j.user.google && back.j.user.password); }

  // ---- deleting an account
  await req('PUT', '/api/data/meta', { ...as(rs), body: { u: 1, base: ((await doc(rs, 'meta')) || { r: null }).r, data: { a: 1 } } });
  const mine = () => sql('SELECT (SELECT count(*) FROM docs WHERE user_id = ?1) + (SELECT count(*) FROM sessions WHERE user_id = ?1) + (SELECT count(*) FROM users WHERE id = ?1) n', aid)[0].n;
  ok('delete needs the password', (await req('DELETE', '/api/account', { ...as(rs), body: { password: 'no' } })).s === 401 && mine() > 2); ok('delete removes the data, the sessions and the Firebase account', (await req('DELETE', '/api/account', { ...as(rs), body: { password: 'password-a3' } })).s === 200 && mine() === 0 && (await me(rs)) === 401 && ![...S.fb.users.values()].some(u => u.email === 'a@qoot.test'));
  const gd = await post('google', { credential: 'fake:99:gg@qoot.test' }); ok('a Google-only account is deleted too', (await req('DELETE', '/api/account', { ...as(gd), body: {} })).s === 200 && !sql("SELECT 1 FROM users WHERE email = 'gg@qoot.test'").length);
  fbSays = 'TOO_MANY_ATTEMPTS_TRY_LATER'; fbDown = 'signInWithPassword'; const pause = await post('login', { email: 'b@qoot.test', password: 'password-b1' }); fbDown = fbSays = null; ok('a pause at Firebase is passed on', pause.s === 429 && pause.j.wait >= 1, pause.text);
  ok('logs hold no emails, passwords, keys or tokens', !/qoot\.test|password-|attacker|fake:/.test(log) && !log.includes(m.code), log);
  await shut();

  await boot();
  {
    const email = 'linked@qoot.test', password = 'password-link1';
    await post('signup', { email, password });
    const g = await post('google', { credential: 'fake:123:' + email });
    const remove = (account, pw) => req('DELETE', '/api/account', { ...as(account), body: { password: pw } });
    const exists = address => [...S.fb.users.values()].some(u => u.email === address);
    ok('Google link requires reauthentication for deletion only', g.j.user.deletePassword && !g.j.user.password && (await remove(g)).s === 409);
    ok('wrong password keeps both records', (await remove(g, 'wrong')).s === 401 && await me(g) === 200 && exists(email));
    fbDown = 'delete'; const refused = await remove(g, password); fbDown = null;
    ok('Firebase refusal preserves Qoot and allows retry', refused.s === 503 && await me(g) === 200 && exists(email));
    ok('retry removes linked identity and Qoot session', (await remove(g, password)).s === 200 && !exists(email) && await me(g) === 401);
    ok('deleted Firebase password cannot recreate an empty account', (await post('login', {email, password})).s === 401);
    const another = 'recover-link@qoot.test', other = await post('google', { credential: 'fake:124:' + another });
    await post('forgot', {email: another}); await S.idle();
    ok('reset creates a linked identity and stale deletion stops', exists(another) && (await remove(other)).s === 409);
    S.fb.outside.reset(another, password);
    ok('hosted reset cannot enable password login for Google', (await post('login', {email: another, password})).j.error === 'useGoogle');
    ok('hosted reset password can authorize deletion', (await remove(other, password)).s === 200 && !exists(another));
  }
  await shut();
  // ---- many sign-ups
  await boot(); const cr = await many(12, i => post('signup', { email: `net${i}@qoot.test`, password: 'password-1' }, { ip: `2001:db8:9:9::${i}` })); ok('one network makes a few accounts a minute, whichever of its addresses it uses', cr.filter(r => r.s === 200).length === 5, cr.map(r => r.s).join());
  {
    const at = '6.6.6.6', up = i => post('signup', { email: `day${i}@qoot.test`, password: 'password-1' }, { ip: at }), first = []; for (let i = 0; i < 61; i++) { first.push(await up(i)); forget('signup|' + at); }
    ok('sixty sign-ups an hour from one address', first.filter(r => r.s === 200).length === 60 && first[60].s === 429 && first[60].j.wait >= 59 && first[60].j.wait <= 60, first[60].text);
    const rest = []; for (let i = 61; i < 202; i++) { forget('signup|' + at, 'signup-hour|' + at); rest.push(await up(i)); } ok('and 200 a day', rest.filter(r => r.s === 200).length === 140 && rest[140].s === 429 && rest[140].j.wait > 1400 && rest[140].j.wait <= 1440, rest.map(r => r.s).join());
    await atFirebase('signUp', { email: 'direct@qoot.test', password: 'password-1' }); const enter = ip => { forget('signup-hour|' + ip); return post('login', { email: 'direct@qoot.test', password: 'password-1' }, { ip }); }; ok('accounts made at Firebase directly count too', (await enter(at)).s === 429 && (await enter('6.6.6.7')).s === 200);
    S.db.prepare('INSERT INTO hits VALUES (?, ?, 1)').run('ended', Date.now() - 1); await S.worker.scheduled({}, S.env); forget('signup|' + at, 'signup-hour|' + at); ok('the daily clean-up keeps counters still open', (await up(999)).s === 429 && !sql("SELECT 1 FROM hits WHERE key = 'ended'").length);
    const ask = []; for (let i = 0; i < 21; i++) { ask.push(await post('forgot', { email: i % 2 ? 'nobody@qoot.test' : 'day1@qoot.test' }, { ip: '5.5.5.5' })); forget('forgot|5.5.5.5'); } const no = ask.pop(), other = await post('forgot', { email: 'nobody@qoot.test' }, { ip: '5.5.5.5' });
    ok('one address asks for twenty reset emails a day, known or not', ask.every(r => r.s === 200 && r.text === ask[0].text) && no.s === 429 && no.j.wait > 1400 && no.text === other.text, [no.text, other.text]);
  }
  S.db.prepare('INSERT OR REPLACE INTO hits VALUES (?, ?, 300)').run(crypto.createHash('sha256').update('signups').digest('hex'), Date.now() + 1e6);
  ok('after a burst of 300 sign-ups a new visitor still gets in, once', (await post('signup', { email: 'late@qoot.test', password: 'password-1' }, { ip: '7.7.7.7' })).s === 200 && (await post('signup', { email: 'late2@qoot.test', password: 'password-1' }, { ip: '7.7.7.7' })).s === 429); await shut();

  // ---- without settings
  await boot({ FIREBASE_API_KEY: '', GOOGLE_CLIENT_ID: '' }); const c0 = await req('GET', '/api/config'); ok('no settings: said so, nothing opens', c0.j.reset === false && c0.j.google === null && (await post('signup', { email: 'q@qoot.test', password: 'password-1' })).s === 503 && (await post('forgot', { email: 'q@qoot.test' })).j.error === 'noMail' && (await post('google', { credential: 'fake:1:q@qoot.test:' })).s === 401); await shut();
} catch (e) { failed++; console.log('FAIL stopped early:', e, log.slice(0, 800)); }
ok('every "too many" says how many minutes to wait', waits.length > 100 && !noWait.length, [waits.length, noWait.length, [...new Set(noWait)].join()]);
console.log(`${passed}/${passed + failed} API checks passed`);
process.exit(failed ? 1 : 0);
