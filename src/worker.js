// Qoot on Cloudflare: the same /api as server.js 2.7.1, on Workers and D1. The app's files are static assets and
// don't pass through here. Nothing is remembered between requests except in D1: any two requests may run in
// different places, so every rule that matters is a condition inside one SQL statement or one batch.
import { createHash, randomBytes } from 'node:crypto';
import * as FB from './firebase.js';
const { fail } = FB;

const MIN = 60000, DAY = 864e5, IDLE = 30 * DAY, LONGEST = 180 * DAY, PER_USER = 20;
const sha256 = s => createHash('sha256').update(s).digest('hex');
const random = n => randomBytes(n).toString('base64url');

/* ================= Answers ================= */
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=15552000',
};
const answer = (status, text, headers = {}) => new Response(text, { status, headers: { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const json = (status, obj, headers) => answer(status, JSON.stringify(obj), headers);

/* ================= Requests ================= */
const isHttps = req => new URL(req.url).protocol === 'https:';
const isLocal = req => /^(localhost|127\.0\.0\.1)$/.test(new URL(req.url).hostname);
// Changes must come from this site's own pages.
function sameOrigin(req) {
  const site = req.headers.get('sec-fetch-site'), o = req.headers.get('origin');
  if (site) return site === 'same-origin' || site === 'none';
  return !o || o === new URL(req.url).origin;
}
async function readBody(req, limit) {
  if (+req.headers.get('content-length') > limit) throw fail(413, 'badRequest');
  let size = 0; const chunks = [];
  if (req.body) for await (const c of req.body) { size += c.length; if (size > limit) throw fail(413, 'badRequest'); chunks.push(c); }
  if (!size) return {};
  let b; try { b = JSON.parse(await new Blob(chunks).text()); } catch (e) { b = null; }
  if (plain(b)) return b;
  throw fail(400, 'badRequest');
}
const plain = x => !!x && typeof x === 'object' && !Array.isArray(x);
const normEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
// What's wrong with a new password, if anything: too short, or among the first anyone would try.
const COMMON = /^(?:(.)\1+|(?:0?1234567890?|0123456789|12345678|123456789|87654321|987654321|11223344|qwerty|qwertyuiop|asdfghjkl|1q2w3e4r|1qaz2wsx|abcd1234|abc12345|abcdefgh|a1b2c3d4|password|passw0rd|p@ssw0rd|iloveyou|letmein|welcome|admin|administrator|football|sunshine|princess|qoot|qootqoot)[\d!@#.]{0,4})$/i;
function badPassword(pw, email) {
  if (pw.length < 8 || pw.length > 200) return 'shortPassword';
  const low = pw.toLowerCase();
  return COMMON.test(pw) || low === email || low === email.split('@')[0] ? 'weakPassword' : '';
}

/* ================= Limits on tries ================= */
// Counted in D1, so they hold wherever the request runs. A window opens with the first try and lasts `win`.
// Resolves to 0, or past `max` to the whole minutes until the window ends.
async function over(env, key, max, win) {
  const now = Date.now();
  const h = await env.DB.prepare(`INSERT INTO hits (key, until, n) VALUES (?1, ?2, 1) ON CONFLICT (key) DO UPDATE SET
    n = CASE WHEN until <= ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until <= ?3 THEN ?2 ELSE until END RETURNING n, until`).bind(sha256(key), now + win, now).first();
  return h.n > max ? Math.ceil((h.until - now) / MIN) : 0;
}
// Cloudflare sets this header itself; a caller can't. One home or phone holds a whole /64 of IPv6 addresses.
function source(req) {
  const ip = req.headers.get('cf-connecting-ip') || ''; if (!ip.includes(':') || ip.includes('.')) return ip;
  const [a, b] = ip.toLowerCase().split('::').map(x => (x ? x.split(':') : []));
  return (b ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a).slice(0, 4).join(':');
}
const allow = wait => { if (wait) throw fail(429, 'tooMany', wait); };
const limit = async (env, req, what, max, win = MIN) => allow(await over(env, what + '|' + source(req), max, win));
// Before any account is made with a password: 60 an hour and 200 a day from one address (many phones can share one). Once the whole site
// passes 300 an hour, one each, so whoever made them can't shut the door on everyone else; and never more than 3,000.
async function newcomer(env, req) {
  const hour = 60 * MIN; await limit(env, req, 'signup-hour', 60, hour); await limit(env, req, 'signup-day', 200, DAY);
  if (await over(env, 'signups', 300, hour)) { await limit(env, req, 'signup-rush', 1, hour); allow(await over(env, 'signups-rush', 2700, hour)); }
}
// Reading and saving data happen often: Cloudflare's own counter is used, which costs no database writes.
async function pace(counter, uid) { if (counter && !(await counter.limit({ key: uid })).success) allow(1); }
// Firebase's { id, token } for the right password, else null. 30 wrong ones from one address pause the account for that
// address only, so a stranger can't lock its owner out; 300 an hour from everywhere pause it for all but the
// addresses that signed in to it in the last 30 days.
// Counted before checking, so many tries at once are still limited; a right password takes its own try back.
const guesses = (req, email) => [`guess|${source(req)}|${email}`, 'guess-all|' + email];
const known = (req, id) => sha256(`known|${source(req)}|${id}`);
async function tryPassword(env, req, email, pw, u) {
  const [here, all] = guesses(req, email);
  allow(await over(env, here, 30, 15 * MIN));
  const wait = await over(env, all, 300, 60 * MIN);
  if (wait && !(u && await env.DB.prepare('SELECT 1 FROM hits WHERE key = ? AND until > ?').bind(known(req, u.id), Date.now()).first())) allow(wait);
  const back = () => env.DB.prepare('UPDATE hits SET n = n - 1 WHERE key IN (?, ?)').bind(sha256(here), sha256(all)).run();
  let who; try { who = pw && pw.length <= 200 ? await FB.signIn(env, email, pw) : null; } catch (e) { await back(); throw e; } // not checked: no guess was made
  if (who) await back();
  return who;
}

/* ================= Sessions ================= */
// Over https the name starts with __Host-, which browsers accept only from this exact address: another
// workers.dev site can't plant a cookie here.
const cookieName = req => (isHttps(req) ? '__Host-qoot_s' : 'qoot_s');
const cookie = (req, value, age) => ({ 'Set-Cookie': `${cookieName(req)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}` });
function token(req) {
  const name = cookieName(req) + '=', c = (req.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(name));
  const [id, tok] = c ? c.slice(name.length).split('.') : [];
  return id && tok ? { id, hash: sha256(tok), value: `${id}.${tok}` } : null;
}
// The signed-in user (with `seen`, when the session was last renewed), or null.
async function session(env, req) {
  const t = token(req); if (!t) return null;
  const now = Date.now();
  return env.DB.prepare(`SELECT u.*, s.seen FROM sessions s JOIN users u ON u.id = s.user_id AND u.pv = s.pv
    WHERE s.hash = ? AND s.user_id = ? AND s.seen > ? AND s.created > ?`).bind(t.hash, t.id, now - IDLE, now - LONGEST).first();
}
// The page says whose data it holds: another tab may have signed in as someone else since, and one person's data must
// never be sent to, or mixed with, the other's, nor the other's account be changed or deleted.
async function mustSession(env, req) { const u = await session(env, req), says = req.headers.get('x-qoot-user'); if (!u || (says && says !== u.id)) throw fail(401, 'signedOut'); return u; }
const publicUser = u => ({ id: u.id, email: u.email, name: u.name || '', google: !!u.google, password: !!u.password, deletePassword: !!u.auth_id });

// Runs `changes` and signs this browser in, all or nothing. The session is made only if the account's `pv` is
// still `pv` at that moment, so a password checked before a change can't open the account after it.
async function signIn(env, req, id, pv, changes = []) {
  const tok = random(32), now = Date.now(), had = token(req), q = (sql, ...v) => env.DB.prepare(sql).bind(...v);
  let done; try {
    done = await env.DB.batch([
      q('INSERT INTO hits (key, until, n) VALUES (?1, ?2, 1) ON CONFLICT (key) DO UPDATE SET until = ?2', known(req, id), now + IDLE),
      ...(had ? [q('DELETE FROM sessions WHERE hash = ?', had.hash)] : []), // a browser always gets a new one
      ...changes,
      q('INSERT INTO sessions (hash, user_id, created, seen, pv) SELECT ?1, id, ?2, ?2, pv FROM users WHERE id = ?3 AND pv = ?4', sha256(tok), now, id, pv),
      q('DELETE FROM sessions WHERE user_id = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE user_id = ?1 ORDER BY seen DESC, created DESC LIMIT ?2)', id, PER_USER),
      q('SELECT * FROM users WHERE id = ?', id), // in the same batch: once this is saved, nothing more can fail
    ]);
  } catch (e) { console.error('saving a sign-in failed', e && e.name); throw /UNIQUE/.test(e && e.message) ? fail(409, 'emailTaken') : fail(503, 'server'); }
  if (!done.at(-3).meta.changes) return null;
  return json(200, { user: publicUser(done.at(-1).results[0]) }, cookie(req, `${id}.${tok}`, IDLE / 1000));
}
// A new password ends every other session. `apply` changes it at Firebase and returns when. The account's `pv`
// changes before, so only one of two changes at once goes on, and again after, so a sign-in with the old
// password that slips in between ends too.
async function newPassword(env, req, u, apply) {
  const claim = random(9), pv = random(9), id = u.id;
  if (!(await env.DB.prepare('UPDATE users SET pv = ? WHERE id = ? AND pv = ?').bind(claim, id, u.pv).run()).meta.changes) return null;
  let to; try { to = await apply(); } catch (e) { // not changed (or not known): this browser stays signed in, others sign in again
    const t = token(req); if (t && u.seen) await env.DB.prepare('UPDATE sessions SET pv = ? WHERE hash = ? AND user_id = ?').bind(claim, t.hash, id).run();
    throw e;
  }
  return signIn(env, req, id, pv, [
    env.DB.prepare('UPDATE users SET pv = ?, password = 1, auth_id = ?, pw_at = ? WHERE id = ? AND pv = ?').bind(pv, to.id, to.at, id, claim),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND pv <> (SELECT pv FROM users WHERE id = ?1)').bind(id), // if Google was linked meanwhile, that sign-in stays
  ]);
}
const byEmail = (env, email) => env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
const addUser = (env, u) => env.DB.prepare('INSERT INTO users (id, email, name, created, auth_id, password, pw_at, google, pv) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  .bind(u.id, u.email, String(u.name || '').trim().slice(0, 60), Date.now(), u.auth_id || null, u.auth_id ? 1 : 0, u.pw_at || 0, u.google || null, u.pv);

async function verifyGoogle(env, credential) {
  if (!env.GOOGLE_CLIENT_ID || typeof credential !== 'string' || credential.length > 4096) return null;
  const r = await fetch(FB.google(env, 'https://oauth2.googleapis.com/tokeninfo?id_token=') + encodeURIComponent(credential), { signal: AbortSignal.timeout(10000) }).catch(() => { throw fail(503, 'server'); });
  if (!r.ok) return null;
  const t = await r.json(), okIss = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  if (!okIss || t.aud !== env.GOOGLE_CLIENT_ID || +t.exp * 1000 < Date.now() || String(t.email_verified) !== 'true') return null;
  return { sub: String(t.sub), email: normEmail(t.email), name: String(t.name || '') };
}

/* ================= Documents ================= */
const DOC_ID = /^(meta|foods|meals|conflicts|d(19|20|21)\d{2}-(0[1-9]|1[0-2])[ab])$/;
const DOC_MAX = 1200000, USER_MAX = 5e6, NEW_MAX = 2e6, PART = 200000; // bytes: one document (D1 allows 2 MB a row), and everything one account keeps, after its first week and in it
const goodDoc = (id, d) => plain(d) && (id === 'meta' ? true : id[0] === 'd' ? plain(d.days) : Array.isArray(d.items));
const nextRev = r => (r ? parseInt(r, 10) + 1 : 1) + '-' + randomBytes(8).toString('hex');
// Stored text goes out as it is: no parsing, so a big account costs little processor time.
const docText = d => d.skip ? `{"id":${JSON.stringify(d.id)},"r":${JSON.stringify(d.r)},"${d.skip}":true}` : `{"id":${JSON.stringify(d.id)},"r":${JSON.stringify(d.r)},"u":${d.u},"w":${d.w},${d.data == null ? '"gone":true' : '"data":' + d.data}}`;
const readDoc = (env, uid, id) => env.DB.prepare('SELECT id, r, u, w, data FROM docs WHERE user_id = ? AND id = ?').bind(uid, id).first();
const conflict = d => answer(409, `{"error":"conflict","doc":${d ? docText(d) : 'null'}}`);
// Writes only on top of the version the device last saw (`base`, or null for none). Otherwise it answers 409
// with what's here now, for the device to merge. The comparison is part of the write itself.
// So is the limit on what an account keeps; past it, a document may still get smaller or go.
async function writeDoc(env, u, id, b, data) {
  const uid = u.id, now = await env.DB.prepare('SELECT (SELECT r FROM docs WHERE user_id = ?1 AND id = ?2) r, (SELECT w FROM docs WHERE user_id = ?1 AND id = ?2) w').bind(uid, id).first();
  if (!Object.hasOwn(b, 'base')) { if (now.r) return json(426, { error: 'upgrade' }); } // an app from before versions: it can't know what it would overwrite
  else if (now.r !== b.base) return conflict(await readDoc(env, uid, id));
  const size = data == null ? 0 : new TextEncoder().encode(data).length, max = Date.now() - u.created < 7 * DAY ? NEW_MAX : USER_MAX;
  const r = nextRev(now.r), names = now.w ? JSON.parse(now.w).slice(-49) : []; if (/^[\w-]{1,40}$/.test(b.w)) names.push(b.w);
  const w = JSON.stringify(names), t = Date.now(), fits = '(SELECT total(size) FROM docs WHERE user_id = ?6 AND id <> ?7) + ?3 <= ?8';
  const done = now.r
    ? await env.DB.prepare(`UPDATE docs SET r = ?1, u = ?2, size = ?3, w = ?4, data = ?5 WHERE user_id = ?6 AND id = ?7 AND r = ?9 AND (?3 <= size OR ${fits})`).bind(r, t, size, w, data, uid, id, max, now.r).run()
    : await env.DB.prepare(`INSERT INTO docs (r, u, size, w, data, user_id, id) SELECT ?1, ?2, ?3, ?4, ?5, id, ?7 FROM users WHERE id = ?6 AND ${fits} ON CONFLICT DO NOTHING`).bind(r, t, size, w, data, uid, id, max).run();
  if (done.meta.changes) return json(200, { ok: true, r });
  const there = await readDoc(env, uid, id); if (there && there.r !== now.r) return conflict(there); // someone was faster
  return await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(uid).first() ? json(507, { error: 'quota' }) : json(401, { error: 'signedOut' }); // no room, or the account was deleted meanwhile
}

/* ================= API ================= */
async function api(req, env, ctx, p) {
  const M = req.method, q = (sql, ...v) => env.DB.prepare(sql).bind(...v);
  if (M !== 'GET' && !isHttps(req) && !isLocal(req)) return json(403, { error: 'https' });
  if (M !== 'GET' && !sameOrigin(req)) return json(403, { error: 'origin' });

  if (p === '/api/config' && M === 'GET') return json(200, { google: env.GOOGLE_CLIENT_ID || null, reset: !!env.FIREBASE_API_KEY });
  if (p === '/api/me' && M === 'GET') {
    const u = await mustSession(env, req), t = token(req);
    if (Date.now() - u.seen < DAY) return json(200, { user: publicUser(u) });
    await q('UPDATE sessions SET seen = ? WHERE hash = ?', Date.now(), t.hash).run(); // in use: its 30 days start again
    return json(200, { user: publicUser(u) }, cookie(req, t.value, IDLE / 1000));
  }
  if (['/api/signup', '/api/login', '/api/reset', '/api/forgot'].includes(p) && !env.FIREBASE_API_KEY) return json(503, { error: p === '/api/forgot' ? 'noMail' : 'server' });

  if (p === '/api/signup' && M === 'POST') {
    await limit(env, req, 'signup', 5);
    const b = await readBody(req, 4096), email = normEmail(b.email), pw = String(b.password || '');
    if (!validEmail(email)) return json(400, { error: 'badEmail' });
    const weak = badPassword(pw, email); if (weak) return json(400, { error: weak });
    if (await byEmail(env, email)) return json(409, { error: 'emailTaken' });
    await newcomer(env, req);
    const who = await FB.signUp(env, email, pw); if (!who) return json(409, { error: 'emailTaken' });
    const u = { id: random(9), email, name: b.name, auth_id: who.id, pv: random(9) };
    try { u.pw_at = await FB.changedAt(env, who.token); return await signIn(env, req, u.id, u.pv, [addUser(env, u)]); } catch (e) { // all or nothing: the email stays free
      // Unless the account is there (saved without D1 saying so, or completed by a sign-in meanwhile), or nobody can tell: signing in opens or completes it.
      if (await q('SELECT 1 FROM users WHERE auth_id = ?', who.id).first().catch(() => true)) throw e;
      await FB.remove(env, who.token).catch(() => console.error('a half-made account stays at Firebase')); throw e;
    }
  }
  if (p === '/api/login' && M === 'POST') {
    await limit(env, req, 'login', 8);
    const b = await readBody(req, 4096), email = normEmail(b.email), u = await byEmail(env, email);
    if (u && !u.password && u.google) return json(401, { error: 'useGoogle' });
    const who = await tryPassword(env, req, email, String(b.password || ''), u), bad = () => json(401, { error: 'badLogin' });
    if (!who || (u && (!u.password || u.auth_id !== who.id))) return bad();
    const at = await FB.changedAt(env, who.token);
    if (!u) { await newcomer(env, req); const n = { id: random(9), email, auth_id: who.id, pw_at: at, pv: random(9) }; return signIn(env, req, n.id, n.pv, [addUser(env, n)]); } // known to Firebase only: a sign-up cut off half way
    if (at > u.pw_at) return (await newPassword(env, req, u, async () => ({ id: who.id, at }))) || bad(); // changed on Firebase's own page, where reset emails lead: other devices sign in again
    return (await signIn(env, req, u.id, u.pv)) || bad(); // null: the password changed while this was checked
  }
  if (p === '/api/google' && M === 'POST') {
    await limit(env, req, 'google', 10);
    const b = await readBody(req, 8192), g = await verifyGoogle(env, b.credential);
    if (!g) return json(401, { error: 'badGoogle' });
    const u = await q('SELECT * FROM users WHERE google = ?1 OR email = ?2 ORDER BY google = ?1 DESC LIMIT 1', g.sub, g.email).first(); // same email: the same account
    if (!u) { const n = { id: random(9), email: g.email, name: g.name, google: g.sub, pv: random(9) }; return signIn(env, req, n.id, n.pv, [addUser(env, n)]); }
    if (u.google === g.sub) return (await signIn(env, req, u.id, u.pv)) || json(401, { error: 'badGoogle' });
    // Sign-up doesn't prove who owns an email; Google does. On linking, a password set before it (perhaps by someone
    // else) stops working and other devices are signed out.
    // The same when another Google account takes over the email: with the password, whoever had it before would be back in.
    const pv = random(9);
    return (await signIn(env, req, u.id, pv, [
      q("UPDATE users SET google = ?1, name = CASE name WHEN '' THEN ?2 ELSE name END, password = 0, pv = ?3 WHERE id = ?4 AND pv = ?5", g.sub, g.name.trim().slice(0, 60), pv, u.id, u.pv),
      q('DELETE FROM sessions WHERE user_id = ?1 AND pv <> (SELECT pv FROM users WHERE id = ?1)', u.id),
    ])) || json(401, { error: 'badGoogle' });
  }
  if (p === '/api/logout' && M === 'POST') { // not called done until it is: the browser keeps the cookie to ask again
    const t = token(req); if (t) { try { await q('DELETE FROM sessions WHERE hash = ? AND user_id = ?', t.hash, t.id).run(); } catch (e) { return json(503, { error: 'server' }); } }
    return json(200, { ok: true }, cookie(req, '', 0));
  }
  if (p === '/api/forgot' && M === 'POST') {
    await limit(env, req, 'forgot', 3); await limit(env, req, 'forgot-day', 20, DAY); // Firebase sends 150 a day for the whole site
    const b = await readBody(req, 4096), email = normEmail(b.email);
    ctx.waitUntil((async () => { // after answering, so neither the answer nor its timing tells who has an account
      if (!validEmail(email) || await over(env, 'mail|' + email, 3, 60 * MIN)) return;
      // Firebase sends only to accounts it has, and may lack one: Google only so far, or lost when a sign-up broke off.
      // The new one's password is known to nobody. An account only Firebase knows gets its email too, and sign-in completes it.
      const u = await byEmail(env, email), made = u && await FB.signUp(env, email, random(32)).catch(e => console.error('no Firebase account made', e && e.error));
      // Sign-in accepts only the Firebase account named here, so a stranger's with the same email opens nothing.
      if (made) {
        const saved = await q('UPDATE users SET auth_id = ? WHERE id = ? AND auth_id IS ?', made.id, u.id, u.auth_id).run();
        if (!saved.meta.changes) { await FB.remove(env, made.token); return; } // deleted while the reset was in flight
      }
      await FB.mailReset(env, email, b.lang === 'en' ? 'en' : 'ar', new URL('/', req.url).href);
    })().catch(e => console.error('reset email failed', e && e.error)));
    return json(200, { ok: true });
  }
  if (p === '/api/reset' && M === 'POST') {
    await limit(env, req, 'reset', 10);
    const b = await readBody(req, 4096), pw = String(b.password || ''), code = String(b.token || ''), dead = () => json(400, { error: 'badToken' });
    const email = normEmail(code && await FB.useReset(env, code)); if (!email) return dead();
    const weak = badPassword(pw, email); if (weak) return json(400, { error: weak }); // the link is still whole
    // Older sessions end before the link is used up, so they are over whatever fails below. The new session's `pv` is
    // named after the link: another request with the same link that gets here late leaves it alone.
    const u = await byEmail(env, email), pv = sha256('reset|' + code);
    if (u) await q('UPDATE users SET pv = ? WHERE id = ? AND pv <> ?', random(9), u.id, pv).run(); else await newcomer(env, req);
    if (!(await FB.useReset(env, code, pw))) return dead(); // Firebase takes a link once, so of several requests at once only one gets past here
    const who = await FB.signIn(env, email, pw); if (!who) throw fail(503, 'server');
    const at = await FB.changedAt(env, who.token), id = u ? u.id : random(9);
    return (await signIn(env, req, id, pv, [
      u ? q('UPDATE users SET pv = ?, password = 1, auth_id = ?, pw_at = max(pw_at, ?) WHERE id = ?', pv, who.id, at, id) : addUser(env, { id, email, auth_id: who.id, pw_at: at, pv }),
      q('DELETE FROM sessions WHERE user_id = ?', id), q('DELETE FROM hits WHERE key IN (?, ?)', ...guesses(req, email).map(sha256)),
    ])) || dead();
  }
  if (p === '/api/password' && M === 'POST') {
    const u = await mustSession(env, req);
    await limit(env, req, 'password', 5);
    const b = await readBody(req, 4096), pw = String(b.password || '');
    if (!u.password) return json(401, { error: 'badCurrent' }); // Google only: a password is added with a reset link that opens the app's own form
    const who = await tryPassword(env, req, u.email, String(b.current || ''), u); if (!who || who.id !== u.auth_id) return json(401, { error: 'badCurrent' });
    const weak = badPassword(pw, u.email); if (weak) return json(400, { error: weak });
    if (!(await session(env, req))) return json(401, { error: 'signedOut' }); // signed out meanwhile
    return (await newPassword(env, req, u, async () => { const t = (await FB.setPassword(env, who.token, pw)).idToken; return { id: who.id, at: await FB.changedAt(env, t || who.token) }; })) || json(401, { error: 'signedOut' });
  }

  // The signed-in user's data, as small documents.
  const m = p.match(/^\/api\/data(?:\/([^/]+))?$/);
  if (m) {
    const u = await mustSession(env, req), id = m[1];
    if (!id && M === 'GET') {
      await pace(env.READS, u.id);
      // The app says which versions it holds ("X-Qoot-Have", id to version): those come back as "same", without their
      // data. Past PART bytes the rest is "later", and the app asks again. So no request handles a whole big account.
      const have = req.headers.get('x-qoot-have'); let h; try { h = have && JSON.parse(have); } catch (e) { /* below */ }
      if (have && !plain(h)) return json(400, { error: 'badRequest' });
      const { results } = !have ? await q('SELECT id, r, u, w, data FROM docs WHERE user_id = ?', u.id).all()
        : await q(`SELECT id, r, u, w, skip, CASE WHEN skip IS NULL THEN data END data FROM (
            SELECT id, r, u, w, data, CASE WHEN NOT need THEN 'same' WHEN sum(size * need) OVER (ORDER BY id) - size >= ?3 THEN 'later' END skip FROM (
              SELECT *, r IS NOT json_extract(?2, '$."' || id || '"') need FROM docs WHERE user_id = ?1))`, u.id, JSON.stringify(h), PART).all();
      return answer(200, `{"docs":[${results.map(docText).join()}]}`);
    }
    if (id && !DOC_ID.test(id)) return json(400, { error: 'badId' });
    if (id && M === 'PUT') {
      await pace(env.WRITES, u.id);
      const b = await readBody(req, DOC_MAX);
      if (!goodDoc(id, b.data) || !Number.isFinite(+b.u)) return json(400, { error: 'badDoc' });
      let text; try { text = JSON.stringify(b.data); } catch (e) { return json(400, { error: 'badDoc' }); } // nested too deep
      return writeDoc(env, u, id, b, text);
    }
    if (id && M === 'DELETE') {
      await pace(env.WRITES, u.id);
      const b = await readBody(req, 4096), now = await q('SELECT r, data IS NULL gone FROM docs WHERE user_id = ? AND id = ?', u.id, id).first();
      if (!now || now.gone) return json(200, { ok: true, r: now ? now.r : null });
      return writeDoc(env, u, id, b, null);
    }
  }
  if (p === '/api/account' && M === 'DELETE') { // removes the account and all its data
    const u = await mustSession(env, req), b = await readBody(req, 4096);
    // A Google link disables password login but does not remove the Firebase identity.
    // Reauthenticate for this operation only. Never use the email alone as proof.
    if (u.auth_id || u.password) {
      if (!b.password && !u.password) return json(409, { error: 'deletePassword' });
      const who = await tryPassword(env, req, u.email, String(b.password || ''), u);
      if (!who || who.id !== u.auth_id) return json(401, { error: 'badCurrent' });
      if (!(await q('SELECT 1 FROM users WHERE id = ? AND pv = ? AND auth_id = ?', u.id, u.pv, who.id).first())) return json(401, { error: 'signedOut' });
      await FB.remove(env, who.token); // leave D1 intact if Firebase refuses
    }
    // Both child tables use ON DELETE CASCADE. A concurrent reset must not leave a new identity behind.
    const done = await q('DELETE FROM users WHERE id = ? AND pv = ? AND auth_id IS ?', u.id, u.pv, u.auth_id).run();
    if (!done.meta.changes) return json(401, { error: 'signedOut' });
    return json(200, { ok: true }, cookie(req, '', 0));
  }
  return json(404, { error: 'notFound' });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    if (p.startsWith('/api/')) {
      try { return await api(req, env, ctx, p); } catch (e) {
        if (!e.status) console.error('Qoot API error', e && e.message);
        return json(e.status || 500, { error: e.error || 'server', wait: e.wait });
      }
    }
    if (p === '/healthz') return answer(200, 'ok', { 'Content-Type': 'text/plain' });
    // Firebase's emails link here (its "action URL"): the app has its own form for a new password.
    if (p === '/auth/action') { const code = url.searchParams.get('mode') === 'resetPassword' && url.searchParams.get('oobCode'); return answer(302, null, { Location: code ? '/?reset=' + encodeURIComponent(code) : '/' }); }
    return answer(404, 'Not Found', { 'Content-Type': 'text/plain' });
  },
  // Once a day: what has ended is cleared away.
  async scheduled(event, env) {
    const now = Date.now();
    await env.DB.batch([env.DB.prepare('DELETE FROM hits WHERE until < ?').bind(now), env.DB.prepare('DELETE FROM sessions WHERE seen < ? OR created < ?').bind(now - IDLE, now - LONGEST)]);
  },
};
