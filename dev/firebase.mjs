// Stands in for Firebase Authentication and Google's token check on this computer: the few REST calls
// src/firebase.js makes, answering as Google documents them. No email is sent: `mails` holds the links.
import http from 'node:http';
import crypto from 'node:crypto';

export async function firebase({ port = 0, down = () => false, slow = () => 0 } = {}) {
  const users = new Map(), codes = new Map(), mails = [], calls = [], id = () => crypto.randomBytes(21).toString('base64url'), tokens = new Map();
  const hash = (pw, salt) => crypto.createHash('sha256').update(salt + pw).digest('hex'); // a stand-in: real hashing is Firebase's job
  const no = m => { throw Object.assign(new Error(m), { code: m }); };
  const find = email => [...users.values()].find(u => u.email === String(email).toLowerCase());
  const grant = u => { const t = id(); tokens.set(t, { u, at: u.passwordUpdatedAt }); return { localId: u.localId, email: u.email, idToken: t, refreshToken: id(), expiresIn: '3600' }; };
  const owner = t => { const x = tokens.get(t); if (!x || !users.has(x.u.localId)) no('INVALID_ID_TOKEN'); if (x.at < x.u.passwordUpdatedAt) no('TOKEN_EXPIRED'); return x.u; };
  let clock = 0; const set = (u, pw) => { if (String(pw).length < 6) no('WEAK_PASSWORD : Password should be at least 6 characters'); u.salt = id(); u.hash = hash(pw, u.salt); u.passwordUpdatedAt = clock = Math.max(Date.now(), clock + 1); };
  const act = {
    signUp({ email, password }) { if (find(email)) no('EMAIL_EXISTS'); const u = { localId: id(), email: String(email).toLowerCase() }; set(u, password); users.set(u.localId, u); return grant(u); },
    signInWithPassword({ email, password }) { const u = find(email); if (!u || hash(password, u.salt) !== u.hash) no('INVALID_LOGIN_CREDENTIALS'); return grant(u); },
    lookup({ idToken }) { const u = owner(idToken); return { users: [{ localId: u.localId, email: u.email, emailVerified: false, passwordUpdatedAt: u.passwordUpdatedAt }] }; },
    update({ idToken, password }) { const u = owner(idToken); set(u, password); return grant(u); },
    delete({ idToken }) { users.delete(owner(idToken).localId); return {}; },
    sendOobCode({ email, continueUrl }, lang) { if (continueUrl && !/^(localhost|127\.0\.0\.1|qoot\.test)$/.test(new URL(continueUrl).hostname)) no('UNAUTHORIZED_DOMAIN : Domain not allowlisted by project'); const u = find(email); if (u) { const c = id() + id(); codes.set(c, u); mails.push({ email: u.email, code: c, lang, back: continueUrl, link: `/auth/action?mode=resetPassword&oobCode=${c}&apiKey=fake&lang=ar` }); } return { email }; },
    resetPassword({ oobCode, newPassword }) { const u = codes.get(oobCode); if (!u) no('INVALID_OOB_CODE'); if (newPassword) { set(u, newPassword); codes.delete(oobCode); } return { email: u.email, requestType: 'PASSWORD_RESET' }; },
  };
  const srv = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); }, u = new URL(req.url, 'http://x');
    if (u.pathname === '/mails') return send(200, mails);
    if (u.pathname.endsWith('/tokeninfo')) { const m = u.searchParams.get('id_token').match(/^fake:([^:]+):([^:]+)(?::(.*))?$/); return m ? send(200, { iss: 'accounts.google.com', aud: m[3] || 'cid', exp: Date.now() / 1000 + 60, email_verified: 'true', sub: m[1], email: m[2], name: 'G' }) : send(400, { error: 'invalid_token' }); }
    const what = u.pathname.split('accounts:')[1]; calls.push(what);
    const why = down(what); if (why) return why === true ? send(500, { error: { code: 500, message: 'INTERNAL' } }) : send(400, { error: { code: 400, message: why } }); // a text is Firebase's own refusal
    try { const r = act[what](JSON.parse(raw), req.headers['x-firebase-locale']), w = slow(what); if (w) await new Promise(x => setTimeout(x, w)); send(200, r); } catch (e) { send(400, { error: { code: 400, message: e.code || String(e) } }); }
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  return { host: `127.0.0.1:${srv.address().port}`, users, mails, calls, outside: { reset: (email, pw) => set(find(email), pw) }, close: () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }) };
}
