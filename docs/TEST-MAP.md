# Where each 2.7.1 check went

| 2.7.1 suite | In 3.0 | Notes |
| --- | --- | --- |
| merge.mjs (16) | merge.mjs (18) | and two about writes whose answers were lost |
| e2e.py (236) | e2e.py (240) | run on `dist/public` with `QOOT_WWW`; the browser's clock is at midday, except for the night check, which also makes sure that it is night |
| accounts.py (27) | accounts.py (53) | the Worker instead of server.js; three checks about Altare's proxy became the same checks on an https address |
| sync.py (30) | sync.py (102) | the Worker instead of server.js; files on disk became rows in D1. M no longer strips versions from stored documents: D1 has none without |
| pages.py (23) | package.py (25) | with an account; also: no account answer in the offline copy, and what a shared link shows |
| server.mjs (128), auth-races.mjs (23), limits.mjs (16) | api.mjs (218) | below |

Checks of server.js that have no meaning on Workers, and what covers the risk now:

| Old check | Now |
| --- | --- |
| scrypt salt and strength, old hashes made stronger | passwords are at Firebase; checked that no password or hash is in D1 or in an answer |
| at most 2 hashes at once, a waiting line, pages served meanwhile | no hashing in the Worker |
| cut-off downloads leave no file open | static files are served by Cloudflare |
| damaged users.json or document kept aside, server refuses to start empty | D1 transactions; a failed save leaves nothing half made; a lost document is sent again by the device (sync K) |
| an unsaved sign-out retried by the server | answers 503 and keeps the cookie, and the app asks again |
| Altare's proxy headers, http moved to https by a script | https is known from the address; http sign-in refused; HSTS |
| reset token kept only as a hash | the token is Firebase's and is never stored |

Added on 2026-12-23, most of them seen failing on the code before the fix: photos at sign-out and on a shared device (P, V4, V7), full storage (Q, V5), a sync asked for during another (R), erasing with no connection (W, W2, V6), the tour and reset links (T, V7), big accounts part by part (U, U2), idle tabs, late and cut answers, open forms (V, V2, V3), a server put back to an earlier day (V6), language (X); limits that spare the owner, half-made accounts, an old page against another account (api.mjs); what the sign-in screens say and where the focus goes (accounts.py).

New in 3.0: Worker restarts, three Worker copies in turn, 25 first writes at once, one write sent twice, a password changed at Firebase itself, Firebase failing half way, half-made accounts, deletion during saves, reset links used at once, only-what-changed reads in parts, two browser profiles through 15 steps, reset by link in the browser, requests in an ordinary day.
