// Checks server.js on a throwaway copy with made-up accounts: node tests/server.mjs
// Emails and Google are faked, so nothing leaves this computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qoot-server-')), PORT = 8799;
for (const f of ['server.js', 'package.json', 'index.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'icons', 'fonts']) fs.cpSync(path.join(SRC, f), path.join(DIR, f), { recursive: true });
fs.writeFileSync(path.join(DIR, 'install.log'), 'private');
fs.writeFileSync(path.join(DIR, 'fake.cjs'), `const fs = require('fs');
global.fetch = async (url, o) => {
  if (String(url).includes('resend.com')) { fs.appendFileSync(__dirname + '/mail.txt', JSON.parse(o.body).html + '\\n'); return { ok: true, status: 200 }; }
  return { ok: true, json: async () => ({ iss: 'accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, email_verified: 'true', sub: '77', email: 'victim@qoot.test', name: 'V' }) };
};`);

let failed = 0, passed = 0;
const ok = (name, cond, detail = '') => { if (cond) passed++; else { failed++; console.log('FAIL', name, detail); } };
const req = (method, p, { body, raw, headers = {}, ip } = {}) => new Promise((res, rej) => {
  const data = raw != null ? raw : body ? JSON.stringify(body) : null;
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), ...headers } }, m => {
    const c = []; m.on('data', x => c.push(x)); m.on('end', () => { const text = Buffer.concat(c).toString(); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ } res({ s: m.statusCode, h: m.headers, text, j, cookie: String(m.headers['set-cookie'] || '').split(';')[0] }); });
  });
  r.on('error', rej); if (data) r.write(data); r.end();
});
let srv, log = '';
const start = async env => {
  srv = spawn(process.execPath, ['-r', './fake.cjs', 'server.js'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), SERVER_PORT: '', GOOGLE_CLIENT_ID: '', RESEND_API_KEY: '', MAIL_FROM: '', APP_URL: '', ...env } });
  srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) { try { await req('GET', '/healthz'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
};
const stop = () => new Promise(r => { if (srv.exitCode != null) return r(); srv.on('exit', r); srv.kill(); });
let n = 0; const ip = () => `10.0.${(n / 250) | 0}.${n++ % 250}`;

try {
  await start();
  // ---- files
  for (const p of ['/', '/index.html', '/sw.js', '/css/styles.css?v=1', '/js/app.js', '/manifest.webmanifest', '/icons/icon.svg']) ok('public ' + p, (await req('GET', p)).s === 200);
  for (const p of ['/data/users.json', '/DATA/secret.key', '/%2fdata/users.json', '//data/secret.key', '/x/..%2fdata/secret.key', '/css/..%2fdata%2fsecret.key', '/css/%2e%2e%2f%2e%2e%2fserver.js', '/css/..%5cdata%5csecret.key', '/css/..%2fdata%2fconfig.json', '/js/..%2fserver.js', '/server.js', '/install.log', '/package.json', '/.npm/x', '/README.md', '/css/', '/js']) {
    const r = await req('GET', p); ok('hidden ' + p, r.s === 404 || r.s === 400, r.s);
  }
  for (const p of ['/%00', '/css/%00.css', '/%', '/api/%00']) { const r = await req('GET', p); ok('bad path answered ' + p, r.s >= 400 && r.s < 500, r.s); }
  ok('server alive after bad paths', (await req('GET', '/healthz')).text === 'ok');
  const page = await req('GET', '/', { headers: { 'x-forwarded-proto': 'https' } });
  ok('content security policy', /script-src 'self'[^;]*'sha256-/.test(page.h['content-security-policy']) && !/script-src[^;]*unsafe-inline/.test(page.h['content-security-policy']));
  ok('security headers', page.h['x-content-type-options'] === 'nosniff' && page.h['x-frame-options'] && page.h['strict-transport-security'] && !page.h['access-control-allow-origin']);

  // ---- accounts
  const A = await req('POST', '/api/signup', { body: { email: 'A@Qoot.test ', password: 'password-a1' }, ip: ip(), headers: { 'x-forwarded-proto': 'https' } });
  const B = await req('POST', '/api/signup', { body: { email: 'b@qoot.test', password: 'password-b1' }, ip: ip() });
  const setC = String(A.h['set-cookie']);
  ok('sign-up', A.s === 200 && B.s === 200 && A.j.user.email === 'a@qoot.test');
  ok('cookie is HttpOnly, SameSite, Secure', /HttpOnly/.test(setC) && /SameSite=Lax/.test(setC) && /Secure/.test(setC));
  ok('answers never hold the hash', !/hash|salt/.test(A.text));
  const users = fs.readFileSync(path.join(DIR, 'data', 'users.json'), 'utf8');
  ok('password stored only as a salted hash', !users.includes('password-a1') && /"salt":"[0-9a-f]{32}"/.test(users));
  ok('short password refused', (await req('POST', '/api/signup', { body: { email: 'c@qoot.test', password: 'short' }, ip: ip() })).s === 400);
  ok('taken email refused', (await req('POST', '/api/signup', { body: { email: 'a@qoot.test', password: 'password-x' }, ip: ip() })).s === 409);
  const twin = await Promise.all([1, 2].map(() => req('POST', '/api/signup', { body: { email: 'twin@qoot.test', password: 'password-t1' }, ip: ip() })));
  ok('two sign-ups at once make one account', twin.map(r => r.s).sort().join() === '200,409', twin.map(r => r.s));

  // ---- each account's data is its own
  const as = c => ({ headers: { cookie: c.cookie } });
  ok('save a document', (await req('PUT', '/api/data/meta', { ...as(A), body: { u: 1, data: { secret: 'only A' } } })).s === 200);
  ok('B sees none of A', !(await req('GET', '/api/data', as(B))).text.includes('only A'));
  ok('A sees it', (await req('GET', '/api/data', as(A))).text.includes('only A'));
  for (const [m, p] of [['GET', '/api/data'], ['PUT', '/api/data/meta'], ['DELETE', '/api/data/meta'], ['DELETE', '/api/account'], ['POST', '/api/password']]) ok(`signed out: ${m} ${p}`, (await req(m, p, m === 'GET' ? {} : { body: { u: 1, data: {} } })).s === 401);
  const [bd, sg] = A.cookie.replace('qoot_s=', '').split('.'), bid = B.j.user.id;
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(bd, 'base64url')), i: bid })).toString('base64url');
  ok('a changed cookie is refused', (await req('GET', '/api/me', { headers: { cookie: `qoot_s=${forged}.${sg}` } })).s === 401);
  for (const id of ['..%2f..%2fusers', 'x', 'd2026-13a', 'd9999-01a', '__proto__']) { const r = await req('PUT', '/api/data/' + id, { ...as(A), body: { u: 1, data: {} } }); ok('bad document id ' + id, r.s === 400 || r.s === 404, r.s); }
  for (const raw of ['null', '[]', '"x"', '{', '{"u":1,"data":null}', '{"u":"x","data":{}}']) { const r = await req('PUT', '/api/data/foods', { ...as(A), raw }); ok('bad body ' + raw, r.s === 400, r.s); }
  const big = await req('PUT', '/api/data/foods', { ...as(A), body: { u: 1, data: { x: 'x'.repeat(1300000) } } }).catch(() => ({ s: 413 }));
  ok('oversized document refused', big.s === 413, big.s);
  ok('Arabic document at the app\'s size limit fits', (await req('PUT', '/api/data/foods', { ...as(A), body: { u: 1, data: { x: 'ق'.repeat(249000) } } })).s === 200);

  // ---- requests from other sites
  ok('other site refused (fetch metadata)', (await req('PUT', '/api/data/meta', { headers: { cookie: A.cookie, 'sec-fetch-site': 'cross-site' }, body: { u: 2, data: {} } })).s === 403);
  ok('sibling site refused', (await req('POST', '/api/logout', { headers: { cookie: A.cookie, 'sec-fetch-site': 'same-site' }, body: {} })).s === 403);
  ok('other origin refused', (await req('PUT', '/api/data/meta', { headers: { cookie: A.cookie, origin: 'https://evil.test' }, body: { u: 2, data: {} } })).s === 403);

  // ---- guessing
  let last; for (let i = 0; i < 9; i++) last = await req('POST', '/api/login', { body: { email: 'nobody@qoot.test', password: 'x' }, ip: '9.9.9.9' });
  ok('one address is limited', last.s === 429, last.s);
  const burst = await Promise.all(Array.from({ length: 45 }, () => req('POST', '/api/login', { body: { email: 'b@qoot.test', password: 'wrong-pass' }, ip: ip() })));
  ok('one account is limited across faked addresses, even at once', burst.filter(r => r.s === 401).length <= 30 && burst.some(r => r.s === 429), burst.filter(r => r.s === 401).length);
  ok('another account still signs in', (await req('POST', '/api/login', { body: { email: 'a@qoot.test', password: 'password-a1' }, ip: ip() })).s === 200);
  ok('an open session is not affected', (await req('GET', '/api/me', as(B))).s === 200);
  ok('unknown email and wrong password answer alike', (await req('POST', '/api/login', { body: { email: 'zz@qoot.test', password: 'wrong-pass' }, ip: ip() })).text === (await req('POST', '/api/login', { body: { email: 'a@qoot.test', password: 'wrong-pass' }, ip: ip() })).text);

  // ---- changing the password signs out other devices
  const A2 = await req('POST', '/api/login', { body: { email: 'a@qoot.test', password: 'password-a1' }, ip: ip() });
  ok('wrong current password', (await req('POST', '/api/password', { ...as(A), body: { current: 'nope', password: 'password-a2' } })).s === 401);
  const ch = await req('POST', '/api/password', { ...as(A), body: { current: 'password-a1', password: 'password-a2' } });
  ok('password changed, other device signed out', ch.s === 200 && (await req('GET', '/api/me', as(A2))).s === 401 && (await req('GET', '/api/me', as(ch))).s === 200);
  ok('reset is off without mail settings', (await req('POST', '/api/forgot', { body: { email: 'a@qoot.test' }, ip: ip() })).s === 503);
  await stop();

  // ---- reset and Google (faked)
  await start({ RESEND_API_KEY: 'test-key', MAIL_FROM: 'Q <q@qoot.test>' });
  ok('reset stays off without the site address', (await req('GET', '/api/config')).j.reset === false);
  await stop();
  await start({ RESEND_API_KEY: 'test-key', MAIL_FROM: 'Q <q@qoot.test>', APP_URL: 'https://qoot.test', GOOGLE_CLIENT_ID: 'cid' });
  ok('accounts survive a restart', (await req('GET', '/api/me', as(ch))).s === 200);
  const f1 = await req('POST', '/api/forgot', { body: { email: 'a@qoot.test' }, ip: ip(), headers: { 'x-forwarded-host': 'evil.test', host: 'evil.test' } });
  const f2 = await req('POST', '/api/forgot', { body: { email: 'none@qoot.test' }, ip: ip() });
  ok('forgot answers the same for unknown emails', f1.s === 200 && f1.text === f2.text);
  const mail = () => fs.readFileSync(path.join(DIR, 'mail.txt'), 'utf8').trim().split('\n').filter(l => l.includes('reset='));
  ok('reset link uses the configured address, not the request', mail().length === 1 && mail()[0].includes('https://qoot.test/?reset=') && !mail()[0].includes('evil'));
  for (let i = 0; i < 5; i++) await req('POST', '/api/forgot', { body: { email: 'a@qoot.test' }, ip: ip() });
  ok('reset emails to one person are limited', mail().length === 3, mail().length);
  const token = mail().pop().match(/reset=([\w-]+)/)[1];
  ok('reset token kept only as a hash', !fs.readFileSync(path.join(DIR, 'data', 'users.json'), 'utf8').includes(token));
  ok('wrong token', (await req('POST', '/api/reset', { body: { token: 'x'.repeat(43), password: 'password-a3' }, ip: ip() })).s === 400);
  const rs = await req('POST', '/api/reset', { body: { token, password: 'password-a3' }, ip: ip() });
  ok('reset works once and signs out other devices', rs.s === 200 && (await req('POST', '/api/reset', { body: { token, password: 'password-a4' }, ip: ip() })).s === 400 && (await req('GET', '/api/me', as(ch))).s === 401);
  const V = await req('POST', '/api/signup', { body: { email: 'victim@qoot.test', password: 'attacker-pass' }, ip: ip() });
  const G = await req('POST', '/api/google', { body: { credential: 'x' }, ip: ip() });
  ok('Google proves the email: an earlier password stops working', G.s === 200 && G.j.user.id === V.j.user.id && (await req('GET', '/api/me', as(V))).s === 401 && (await req('POST', '/api/login', { body: { email: 'victim@qoot.test', password: 'attacker-pass' }, ip: ip() })).s === 401);

  // ---- deleting an account
  const dir = path.join(DIR, 'data', 'users', rs.j.user.id);
  ok('delete needs the password', (await req('DELETE', '/api/account', { ...as(rs), body: { password: 'no' } })).s === 401 && fs.existsSync(dir));
  ok('delete removes the data and the session', (await req('DELETE', '/api/account', { ...as(rs), body: { password: 'password-a3' } })).s === 200 && !fs.existsSync(dir) && (await req('GET', '/api/me', as(rs))).s === 401);
  ok('logs hold no emails, passwords, keys or tokens', !/qoot\.test|password-|test-key|attacker/.test(log) && !log.includes(token), log);
  await stop();
  // ---- a damaged accounts file stops the server instead of starting empty
  fs.writeFileSync(path.join(DIR, 'data', 'users.json'), '{broken');
  srv = spawn(process.execPath, ['server.js'], { cwd: DIR, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  const code = await Promise.race([new Promise(r => srv.on('exit', r)), new Promise(r => setTimeout(() => r('running'), 3000))]);
  ok('a damaged accounts file is never replaced', code !== 'running' && code !== 0 && fs.readFileSync(path.join(DIR, 'data', 'users.json'), 'utf8') === '{broken', code);
} catch (e) { failed++; console.log('FAIL stopped early:', e, log); }
finally { if (srv) await stop(); fs.rmSync(DIR, { recursive: true, force: true }); }
console.log(`${passed}/${passed + failed} server checks passed`);
process.exit(failed ? 1 : 0);
