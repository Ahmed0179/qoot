# Qoot 3.0 on Cloudflare Workers and D1

Status: `3.0.0-dev`. A trial version is online since 2026-12-22 at https://qoot.qoot-app.workers.dev (free plan, D1 database `qoot` in Western Europe). The Firebase key and the Google Client ID are set there. No automated check signs in online: accounts, sync and reset emails are tested against local stand-ins. The owner tried sign-up, sign-in, Google, the reset email and account deletion on the live site on 2026-12-23, and all worked.

## Architecture

```
Browser (PWA, js/app.js + js/sync.js)
   |  same origin: https://<name>.<account>.workers.dev
   +-- static files -------> Workers Static Assets (dist/public, _headers). The Worker does not run; free and unlimited.
   +-- /api/*, /auth/action -> src/worker.js
                                 +-- D1 "DB": users, sessions, documents, try counters
                                 +-- Firebase Authentication (REST, src/firebase.js): passwords and reset emails
                                 +-- Google tokeninfo: checks a Google sign-in
```

- The Worker keeps nothing in memory between requests. Every rule that matters is a condition inside one SQL statement or one D1 `batch()` (a transaction).
- Sessions are Qoot's own, as in 2.7.1: a random token in a `__Host-` HttpOnly SameSite=Strict cookie, its SHA-256 in D1, 30 days idle, 180 days at most, 20 per account, revoked at once. Firebase tokens never reach the browser.
- Photos stay on the device (IndexedDB), as before. Only JSON documents are stored, up to 250,000 characters each in the app and 1.2 MB in the Worker (D1 allows 2 MB a row).

## Why Firebase Authentication for passwords

The Workers free plan gives 10 ms of processor time a request. One scrypt hash with 2.7.1's settings took 550-620 ms and 64 MB here, so it cannot run there, and a weaker hash was ruled out.

| Option | Email + password | Google | Recovery email | Free-plan problem |
| --- | --- | --- | --- | --- |
| A. Current scrypt on Workers | yes | yes | needs a mail service | ~60 times over the CPU limit; needs the $5/month plan |
| B. Supabase Auth | yes | yes | needs own SMTP (built-in mail: team only, 2/hour) | project pauses after about a week of low activity |
| **C. Firebase Auth (chosen)** | yes | kept in the Worker, as in 2.7.1 | built in, 150 a day | 3,000 daily sign-ins, 100 new accounts an hour per IP |
| D. Cloudflare Access and similar | one-time codes | yes | not applicable | made for staff, not public sign-up; no passwords |
| E. Google only | no | yes | not applicable | removes email + password |

Only the Worker calls Firebase. The routes, the sign-in screens and the session rules did not change, and Firebase can be replaced in one file (`src/firebase.js`).

Trade-offs: Google holds the emails and password hashes; if Firebase is down, open sessions keep working but new sign-ins answer 503. Firebase sees Cloudflare's shared addresses, so its per-IP limit (100 new accounts an hour) may be reached sooner than for one site; the app then says "too many tries".

## Endpoint compatibility with server.js 2.7.1

| Route | Same | Different |
| --- | --- | --- |
| `GET /api/config`, `GET /api/me`, `POST /api/logout` | format, codes | |
| `POST /api/signup`, `POST /api/login`, `POST /api/password`, `DELETE /api/account` | format, codes, password rules | password checked by Firebase; 503 `server` if it can't be reached; limits below |
| `POST /api/google` | all | |
| `POST /api/forgot`, `POST /api/reset` | format, codes, 3 mails an hour per email | Firebase sends the email, in the language given as `lang` (`ar` or `en`), and its link opens Firebase's own page (see "Password reset"). `/auth/action` and `/api/reset` work, but no email leads to them today |
| `GET /api/data` | without the new header, all | with `X-Qoot-Have` (`{"id":"version"}`), unchanged documents come back as `{id,r,same:true}`, and past 200 KB the rest as `{id,r,later:true}` |
| `PUT`, `DELETE /api/data/:id` | versions, 409 with the current document, 426, 413, tombstones, write names | an account may keep 5 MB, and 2 MB in its first 7 days (was 40 MB), because the whole database is 500 MB. Past that: 507 `quota`, but documents can still shrink or be deleted |
| `/healthz` | yes | |

The 120 reads and 300 saves a minute per person use Cloudflare's rate-limit binding, which counts per location and approximately. The limits below are exact, in D1. "Address" is an IPv4 address or an IPv6 /64 network.

| What | Limit |
| --- | --- |
| Wrong passwords for one email | 30 in 15 minutes from one address, 300 an hour from all, except from addresses that signed in to that account in the last 30 days; right ones don't count |
| Sign-in requests | 8 a minute per address |
| New accounts with a password | 5 a minute, 60 an hour, 200 a day per address; past 300 an hour in all, 1 an hour per address, and never more than 3,000 |
| Reset emails | 3 an hour per email; requests 3 a minute and 20 a day per address, known email or not |

Every 429 is `{"error":"tooMany","wait":<whole minutes, at least 1>}`.

## Speed

Measured from Saudi Arabia on 2026-12-23, first byte, connection already open. The Worker runs in Dammam and D1 is in Western Europe, about 110 ms a trip.

| Request | As deployed | With `"placement": { "region": "aws:eu-central-1" }` (it ran in Frankfurt) |
| --- | --- | --- |
| no database (`/api/config`) | 32-56 ms | 199-317 ms |
| one trip to the database | 142-184 ms | 245-354 ms |

So a placement near the database helps only requests with more than about three trips, such as a sign-in (about six), and slows every opening of the app. It was tried and taken out.

Cloudflare's own numbers for the first day (187 requests): processor time 0.5 ms at the median, 1.4 ms at P90, 7.6 ms at P99 (the limit is 10), and none was cut off. A sign-in takes longest, 1 to 3 seconds, mostly waiting for Google.

## Password reset

This Firebase project refuses a custom action URL (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`, seen on 2026-12-22), so the link in the email opens `https://<project>.firebaseapp.com/__/auth/action`. The person sets the new password there, and a button leads back to the app. The Worker learns of it only at the next sign-in, when Firebase reports a newer password. So:

- **Older sessions end at the first sign-in with the new password, not at the reset itself.** Someone who resets because another person got in should sign in right away.
- Wrong tries are not forgiven by a reset. Whoever used up all 30 waits at most 15 minutes. Someone with many addresses (one home's IPv6 network is enough) can keep the hourly pause going; open sessions, Google, and the addresses the owner signed in from before keep working.
- Firebase's page checks its own password policy, not the app's list of common passwords.
- An account linked to Google stays Google only, whatever its password at Firebase: the first owner of that password may be a stranger who signed up with the email. Only the app's own form (`/api/reset`) can add a password to it.

If a custom action URL ever becomes possible, set it to `https://<name>.<account>.workers.dev/auth/action`: the app's own form then opens, and a reset ends older sessions at once and clears the counters of wrong tries.

## Free plan

Limits read on 2026-12-22:

| Service | Free limit | Source |
| --- | --- | --- |
| Workers | 100,000 requests/day, 10 ms CPU and 50 subrequests a request | https://developers.cloudflare.com/workers/platform/limits/ |
| Static assets | free and unlimited | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| D1 | 500 MB a database, 5M rows read/day, 100,000 rows written/day, 50 queries a request | https://developers.cloudflare.com/d1/platform/limits/ , https://developers.cloudflare.com/d1/platform/pricing/ |
| Firebase Auth (Spark) | 3,000 daily active users, 150 reset emails/day, 100 new accounts/hour/IP | https://firebase.google.com/docs/auth/limits |
| Supabase (not chosen) | pausing, mail limits | https://supabase.com/pricing , https://supabase.com/docs/guides/auth/auth-smtp |

Without a payment method, passing a limit makes requests fail until it resets; it does not create a bill. Do not add the Workers Paid plan or Firebase's Blaze plan if zero cost is a must. `workers.dev` is free; Cloudflare recommends a custom domain for production.

**Measured** (tests/devices.py, dev/measure.mjs): a day with 4 visits and 15 separate saves makes 27 Worker requests (4 `me`, 4 `config`, 4 `data`, 15 `PUT`). An idle app makes none. A full year of a keen person (8 foods, 8 waters, one detailed workout, weight and steps every day) is 956 KB in 27 documents.

**Estimated from those**, every person active every day, one device, 20 rows written and about 800 rows read a day each (counted from the SQL by hand, not by D1):

| People active daily | Requests/day | Rows written/day | Rows read/day | Storage/year, all keen | 500 MB lasts |
| --- | --- | --- | --- | --- | --- |
| 10 | 270 (0.3%) | 200 (0.2%) | 8,000 (0.2%) | 10 MB | decades |
| 100 | 2,700 (2.7%) | 2,000 (2%) | 80,000 (1.6%) | 96 MB | about 5 years |
| 1,000 | 27,000 (27%) | 20,000 (20%) | 800,000 (16%) | 960 MB | about 6 months |

Requests alone would allow about 3,700 such people a day. **Storage is the first limit**: about 520 person-years. Someone who logs a third as much uses about a third of the space.

**Processor time** online is in "Speed" below: under the limit so far, with small accounts. On this computer, database stand-in included: reading with nothing new 2.5 ms, a new device's first part 4.7 ms, a normal save 4.5 ms, the largest possible save 8.1 ms, sign-in 8.6 ms (that figure includes the stand-in for Firebase, in the same process). Keep looking at CPU time in the Worker's metrics, and for error 1102, as accounts grow.

## Run it here

Needs Node 24. Nothing to install, except for the last part.

```
npm run dev                       # http://localhost:8787, database .local/qoot.db, migrations applied by itself
npm run db                        # rows per table and document sizes
node dev/inspect.mjs .local/qoot.db "SELECT id, size FROM docs"
npm test                          # merge rules and API
python tests/accounts.py          # browser suites need Playwright and Chrome (CHROME=path)
python tests/sync.py
python tests/devices.py
python tests/package.py
python tests/e2e.py
node dev/measure.mjs
npm run build                     # dist/public
```

`dev/server.mjs` runs the real `src/worker.js`, three copies in turn, over stand-ins: D1 is `node:sqlite`, Firebase and Google are a small local service (accounts there are forgotten when it stops; reset links are listed at the address it prints). It is not Cloudflare's runtime. For that, see below. To start with an empty database, use another file: `node dev/server.mjs --db .local/other.db`.

### On Cloudflare's own runtime

`npm install` brings Wrangler (4.176.2) with workerd and local D1. No Cloudflare account is needed. Set `QOOT_ENGINE=workerd` and the same tests and `dev/server.mjs` run the bundle Wrangler would upload; Firebase stays a stand-in.

```
$env:QOOT_ENGINE='workerd'; node tests/api.mjs     # PowerShell; Remove-Item Env:QOOT_ENGINE goes back
npx wrangler deploy --dry-run                      # checks the settings and builds; uploads nothing
```

Local workerd does not apply the 10 ms CPU limit.

## Deploy (each step needs the owner's go-ahead; 1, 5, 6 and 8 done on 2026-12-22)

1. `npm install`, then the API checks with `QOOT_ENGINE=workerd` (done on 2026-12-22, all passed).
2. Firebase console: create a project on the Spark plan (no card). Authentication > Sign-in method: enable Email/Password. Settings > User actions: keep email enumeration protection on. Settings > Password policy: at least 8 characters.
3. Authentication > Settings > Authorized domains: add `<name>.<account>.workers.dev`, or the reset email has no way back to the app (it is still sent). The action URL can't be changed in this project: see "Password reset".
4. Optional Google button: in Google Cloud > Credentials, add the workers.dev address to the OAuth client's authorized JavaScript origins, and put the client id in `wrangler.jsonc` (`GOOGLE_CLIENT_ID`).
5. `npx wrangler login --scopes account:read user:read workers:write workers_scripts:write workers_tail:read d1:write` (enough for all of this; the default asks for much more, billing included), then `npx wrangler d1 create qoot`, and put the id it prints in `wrangler.jsonc`.
6. `npx wrangler d1 migrations apply qoot --remote`
7. `npx wrangler secret put FIREBASE_API_KEY` (Firebase > Project settings > Web API key). Do not restrict the key by web address: the Worker calls it, not a page. Restrict it to the Identity Toolkit API.
   The key is not a secret in practice: every reset email carries it in its link, and with it anyone can call Firebase directly, past the Worker's limits. That is how Firebase is meant to work, but it makes two settings matter: email enumeration protection stays on (step 2), and the key opens no other API.
8. On another address: put it in the `og:url` and `og:image` lines of `index.html`. Then `npm run build` and `npx wrangler deploy`.
9. Check with a throwaway account: sign-up, sign-in on two devices, a save, a real reset email, Google, deleting the account. Then look at CPU time.

## Backup and recovery

- D1 Time Travel goes back up to 7 days on the free plan: `npx wrangler d1 time-travel info qoot`, then `npx wrangler d1 time-travel restore qoot --timestamp=<time>`. Devices that are ahead of the restored copy send back what they have that is newer. That works while the restored account's versions are lower than the device's; one that saves a lot from another device first can pass it, and then the newer entries look deleted. So restore soon after the mistake, and ask people to open the app on the device they use most first.
- Weekly copy: `npx wrangler d1 export qoot --remote --output=qoot-<date>.sql`. It holds personal data: keep it private and out of git.
- Passwords are in Firebase, not in that copy: `firebase auth:export` saves them (needs the Firebase CLI).
- After restoring an older copy, devices merge again and send what the account lacks.
- Each person can save and restore a file from Settings.

## Rollback

- A bad release: `npx wrangler rollback`. Migrations only add, so older code keeps working.
- Leaving Cloudflare: 2.7.1 (folder `qoot`, and `release/2.7.1-rc2`) is unchanged and still what runs on Altare. The two do not share accounts. A person moves data with Settings > backup file, export then import.

## Known limits

- Accounts are not moved from Altare. scrypt hashes can be imported to Firebase only with an administrator key, and that was not asked for.
- Emails are not verified at sign-up, as in 2.7.1. The first Google sign-in with the same email turns off an unproven password and ends its sessions. So does a different Google account with that email, later on.
- An account linked to Google that also has an entry in Firebase (it had a password, or anyone asked for a reset email for it) needs its Qoot password to be deleted, so that both are removed. The owner can set one from the emailed link. Deleting removes the Firebase entry first: if D1 then fails, a new reset email repairs the account, and it can be deleted again.
- Someone who signs up with another person's email, then deletes that entry at Firebase with the public key and makes it again, leaves an email that can't sign in with a password: the account here names the first Firebase entry. The owner gets in with Google. Trusting Firebase's `emailVerified` instead was turned down: a verification mail opened by mistake would then open the account to whoever asked for it. By hand: delete that row in D1.
- Many made-up accounts could fill the 500 MB database (2 MB each in their first week, about 250 of them); then nothing can be saved until rows are deleted. Look at the size in the dashboard now and then.
- Two people editing one document at once retry up to five times, then wait a few seconds, as before.
