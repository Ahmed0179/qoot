// Passwords live in Firebase Authentication (free plan, no card). Only this Worker talks to it, over its REST
// API: https://firebase.google.com/docs/reference/rest/auth. The browser never sees Firebase or its tokens.
const LOCAL = /^(127\.0\.0\.1|localhost):\d+$/;
// Tests stand in for Google's services on this computer, with the Firebase emulator's own setting and addresses.
export const google = (env, url) => (LOCAL.test(env.FIREBASE_AUTH_EMULATOR_HOST || '') ? url.replace('https://', `http://${env.FIREBASE_AUTH_EMULATOR_HOST}/`) : url);

// `wait`: whole minutes, with every 429.
export const fail = (status, error, wait) => Object.assign(new Error(error), { status, error, wait });

// Resolves to Firebase's answer. A refusal has `refused`, its reason; anything else is a 503.
async function call(env, what, body, headers = {}) {
  let r, j;
  try {
    r = await fetch(google(env, `https://identitytoolkit.googleapis.com/v1/accounts:${what}?key=${env.FIREBASE_API_KEY}`), {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    j = await r.json();
  } catch (e) { throw fail(503, 'server'); }
  if (r.ok) return j;
  const why = String((j.error && j.error.message) || '').split(/[ :]/)[0]; // "CODE : explanation"
  if (why === 'TOO_MANY_ATTEMPTS_TRY_LATER' || why === 'RESET_PASSWORD_EXCEED_LIMIT') throw fail(429, 'tooMany', 15); // Firebase doesn't say how long: a guess
  if (r.status >= 500 || r.status === 403 || !why) { console.error('Firebase', what, r.status); throw fail(503, 'server'); }
  throw Object.assign(fail(400, 'badRequest'), { refused: why });
}
const refusal = (codes, value) => e => { if (codes.includes(e.refused)) return value; if (e.refused) console.error('Firebase refused', e.refused); throw e; };

// { id, token } for a new account, or null when the email has one.
export const signUp = (env, email, password) => call(env, 'signUp', { email, password, returnSecureToken: true })
  .then(j => ({ id: j.localId, token: j.idToken }), refusal(['EMAIL_EXISTS'], null));
// { id, token } for the right password, else null.
export const signIn = (env, email, password) => call(env, 'signInWithPassword', { email, password, returnSecureToken: true })
  .then(j => ({ id: j.localId, token: j.idToken }), refusal(['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED', 'INVALID_EMAIL', 'MISSING_PASSWORD'], null));
// When the password last changed, in ms.
export const changedAt = async (env, token) => Math.round(+((await call(env, 'lookup', { idToken: token })).users || [{}])[0].passwordUpdatedAt || 0);
export const setPassword = (env, token, password) => call(env, 'update', { idToken: token, password, returnSecureToken: true });
export const remove = (env, token) => call(env, 'delete', { idToken: token });
// `home` is where Firebase's own page leads back to. If the project doesn't list that address, Firebase refuses to send: then without it.
export const mailReset = (env, email, lang, home) => call(env, 'sendOobCode', { requestType: 'PASSWORD_RESET', email, continueUrl: home }, { 'X-Firebase-Locale': lang }).catch(e => {
  if (!home || !e.refused || e.refused === 'EMAIL_NOT_FOUND') return refusal(['EMAIL_NOT_FOUND'], null)(e);
  console.error('Firebase refused a link back', e.refused); return mailReset(env, email, lang);
});
const DEAD = ['EXPIRED_OOB_CODE', 'INVALID_OOB_CODE', 'MISSING_OOB_CODE', 'USER_DISABLED', 'EMAIL_NOT_FOUND', 'USER_NOT_FOUND'];
// The email a reset link belongs to, or null. With a password, it also uses the link up.
export const useReset = (env, oobCode, newPassword) => call(env, 'resetPassword', newPassword ? { oobCode, newPassword } : { oobCode })
  .then(j => (j.requestType && j.requestType !== 'PASSWORD_RESET' ? null : j.email), refusal(DEAD, null));
