"""Accounts in a real browser, against server.js on a throwaway copy with made-up accounts.

    python3 tests/accounts.py       # needs Node and Playwright; set CHROME=/path/to/chrome to use another browser

Covers: the tour without an account (never synced, never replaces someone's data), signing in and out,
data kept apart on a shared device, sync of the end-of-day review, text that tries to run as code,
the content security policy, backup to a file, and opening offline.
"""
import json, os, pathlib, shutil, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIR = pathlib.Path(tempfile.mkdtemp(prefix='qoot-accounts-'))
for f in ['server.js', 'package.json', 'index.html', 'sw.js', 'manifest.webmanifest']: shutil.copy(ROOT / f, DIR / f)
for f in ['css', 'js', 'icons', 'fonts']: shutil.copytree(ROOT / f, DIR / f)
PORT = 8798; URL = f'http://localhost:{PORT}/'
srv = subprocess.Popen(['node', 'server.js'], cwd=DIR, env={**os.environ, 'PORT': str(PORT), 'SERVER_PORT': ''}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(50):
    try: urllib.request.urlopen(URL + 'healthz'); break
    except Exception: time.sleep(0.1)
res, problems = [], []
def ok(name, cond, detail=''):
    res.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name, '' if cond else detail)
top = lambda s: f'.layer.open:not(:has(~ .layer.open)) {s}'
def watch(pg, who):
    pg.on('pageerror', lambda e: problems.append(f'{who}: {e}'))
    pg.on('console', lambda m: problems.append(f'{who}: {m.text}') if m.type == 'error' and '401' not in m.text and 'ERR_INTERNET_DISCONNECTED' not in m.text and 'ERR_FAILED' not in m.text else None)  # signed out, and the tests' own cut connections
def auth(pg, email, pw, new=False):
    if new: pg.click('[data-act=authMode][data-v=signup]')
    pg.fill('#auth-email', email); pg.fill('#auth-pw', pw); pg.click('form.auth button[type=submit]')
def synced(pg): pg.wait_for_timeout(1700); pg.wait_for_function("Qoot.cloud.state === 'on' && Qoot.cloud.dirty.length === 0", timeout=10000)
def logout(pg): pg.click('#tab-settings'); pg.click('#logout-btn'); pg.click(top('#confirm-yes')); pg.wait_for_selector('.auth')
def end_demo(pg): pg.click('[data-act=endDemo]'); pg.click(top('#confirm-yes'))
docs = lambda pg: pg.evaluate("fetch('/api/data').then(r => r.json()).then(j => j.docs || [])")
def quick(pg, name):
    pg.locator('#fab, [data-act=openAdd]').first.click(); pg.click(top('[data-act=addTab][data-v=manual]'))
    pg.fill(top('#qk-name'), name); pg.fill(top('#qk-p'), '20'); pg.fill(top('#qk-f'), '5'); pg.fill(top('#qk-c'), '30'); pg.click(top('#qk-go')); pg.wait_for_timeout(400)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, accept_downloads=True)
        ctx.set_default_timeout(8000); pg = ctx.new_page(); watch(pg, 'main')
        sent = []; pg.on('request', lambda r: sent.append((r.method, r.url)) if r.method != 'GET' else None)
        outside = []; pg.on('request', lambda r: outside.append(r.url) if r.url.startswith('http') and not r.url.startswith(URL) else None)

        # ---- the tour, without an account
        pg.goto(URL); pg.wait_for_selector('.auth')
        ok('sign-in screen offers the tour', pg.locator('.auth [data-act=demo]').count() == 1)
        pg.click('.auth [data-act=demo]'); pg.wait_for_selector('.week')
        ok('no reminder and no notification request in the tour', pg.evaluate("Qoot.state.settings.remind.on === false && Notification.permission !== 'granted'"))
        for t in ['water', 'workout', 'reports', 'settings', 'home']: pg.click(f'#tab-{t}')
        pg.wait_for_timeout(2000)
        ok('the tour sends nothing', sent == [], sent)
        end_demo(pg); pg.wait_for_selector('.auth')
        ok('leaving the tour clears it and returns to sign-in', pg.evaluate("!Qoot.state.demo && Object.keys(Qoot.state.days).length === 0"))

        # ---- person A
        auth(pg, 'a@qoot.test', 'password-a1', new=True); pg.wait_for_selector('#ob-start'); pg.click('#ob-start'); pg.wait_for_selector('.track-setup')
        for k in ('steps', 'watch'): pg.check(f'.track-setup [data-ch=track][data-k={k}]')
        pg.click('#track-save'); pg.wait_for_selector('.week'); quick(pg, 'أكلة أحمد'); synced(pg)
        ok('A: food reached the account', 'أكلة أحمد' in json.dumps(docs(pg), ensure_ascii=False))
        pg.click('#eod-btn'); pg.click(top('#eod-next')); pg.fill(top('#eod-steps'), '7000'); pg.click(top('#eod-next'))
        pg.click(top('[data-act=eodType][data-v=walk]')); pg.fill(top('#eod-kcal'), '150'); pg.click(top('#eod-next'))
        ok('an activity typed but not added is kept when moving on', pg.locator(top('#eod-burn')).count() == 1)
        pg.fill(top('#eod-burn'), '200'); eaten = pg.evaluate("Math.round(Object.values(Qoot.state.days)[0].log.reduce((a, e) => a + e.per.k * e.qty, 0))")
        shown = int(''.join(c for c in pg.inner_text(top('#eod-bal-n')) if c.isdigit()))
        ok('eating more than the burn is a surplus', shown == eaten - 200 and pg.locator(top('.bal-r.sur')).count() == 1, (shown, eaten))
        pg.click(top('#eod-save')); pg.wait_for_selector('.layer', state='detached'); synced(pg)
        day = [d for x in docs(pg) if x['id'].startswith('d') for d in x['data']['days'].values()]
        ok('the review reached the account once', len(day) == 1 and day[0]['steps'] == 7000 and day[0]['burn'] == 200 and len(day[0]['workouts']) == 1 and day[0]['eod'], day)
        pg.evaluate("document.querySelector('#tab-settings').click()")
        pg.click('[data-act=aiProv][data-v=anthropic]'); pg.wait_for_selector('#ai-key')
        ok('AI note says what is sent', '150' in pg.inner_text('#ai-card'))
        pg.fill('#ai-key', 'sk-test-local-only'); pg.wait_for_timeout(300); synced(pg)
        ok('the AI key never reaches the server', 'sk-test-local-only' not in json.dumps(docs(pg)))
        with pg.expect_download() as dl: pg.click('#export-file')
        txt = pathlib.Path(dl.value.path()).read_text('utf-8')
        ok('backup to a file works, without the AI key', 'أكلة أحمد' in txt and 'sk-test-local-only' not in txt)

        # ---- the session ends with changes not yet sent; someone takes the tour on this device
        ctx.route('**/api/data/**', lambda r: r.abort()); pg.click('#tab-home'); quick(pg, 'لم تُرسل بعد'); pg.wait_for_timeout(1800)
        ctx.clear_cookies(); pg.reload(); pg.wait_for_selector('.auth')
        pg.click('.auth [data-act=demo]'); pg.wait_for_selector('.week'); pg.reload(); pg.wait_for_selector('.demo-bar')
        ok('the tour shows none of A\'s data', 'لم تُرسل بعد' not in pg.evaluate('JSON.stringify(Qoot.state)'))
        pg.click('#tab-settings'); pg.locator('[data-act=reset]').click(); pg.click(top('#confirm-yes')); pg.wait_for_selector('.auth')
        ctx.unroute('**/api/data/**'); auth(pg, 'a@qoot.test', 'password-a1'); pg.wait_for_selector('.week'); synced(pg)
        all_ = json.dumps(docs(pg), ensure_ascii=False)
        ok('after the tour A gets everything back, unsent changes too', 'أكلة أحمد' in all_ and 'لم تُرسل بعد' in all_)
        ok('no sample data in the account', 'شوفان بالحليب والموز' not in all_ and '"demo": true' not in all_)

        # ---- person B on the same device
        logout(pg); auth(pg, 'b@qoot.test', 'password-b1', new=True); pg.wait_for_selector('#ob-start')
        ok('B starts empty on a shared device', 'أكلة أحمد' not in pg.evaluate('JSON.stringify(Qoot.state) + JSON.stringify(localStorage)') and docs(pg) == [])

        # ---- text that tries to run as code, in every text field of the data
        bad = '"><img src=x onerror="window.__xss=1"><script>window.__xss=1</script>'
        pg.click('#ob-start'); pg.wait_for_selector('.track-setup'); pg.click('#track-skip'); pg.wait_for_selector('.week')
        k = pg.evaluate("(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); })()")
        per = {'k': 100, 'p': 5, 'f': 5, 'c': 5}; now = int(time.time() * 1000)
        evil = {'v': 2, 'onboarded': True, 'settings': {'lang': 'ar', 'name': bad, 'trackAsked': True, 'track': {'workouts': True, 'watch': True, 'steps': True}, 'ai': {'provider': 'openai', 'key': '', 'base': bad, 'model': bad}},
                'foods': [{'id': bad, 'name': bad, 'amt': 100, 'unit': bad, **per}], 'meals': [{'id': bad, 'name': bad, 'photo': bad, 'type': 'lunch', 'mode': 'manual', 'items': [], 'manual': per, 'servings': 1, 'used': 1, 'last': 1}],
                'days': {k: {'log': [{'id': bad, 't': now, 'type': 'lunch', 'kind': 'quick', 'ref': bad, 'name': bad, 'photo': bad, 'qty': 1, 'unit': bad, 'per': per}], 'water': [{'id': bad, 't': now, 'ml': 250}], 'workouts': [{'id': bad, 'type': 'other', 'name': bad, 'mins': 5, 'kcal': 50, 't': now}, {'id': bad + '2', 'type': 'gym', 'day': bad, 'mins': 5, 'kcal': 50, 't': now, 'ex': [{'id': bad, 'g': 'chest', 'p': bad, 'eq': bad, 'name': bad, 'sets': [{'w': 5, 'r': 5}]}]}], 'burn': 2000, 'steps': 5}},
                'weeks': {k: {'r': 5, 'note': bad, 't': now}}, 'photos': {bad: bad}}
        pg.click('#tab-settings'); pg.click('[data-act=importData]'); pg.fill(top('#imp-text'), json.dumps(evil)); pg.click(top('#imp-do')); pg.wait_for_timeout(500)
        seen = 0
        for t in ['home', 'water', 'workout', 'reports', 'settings', 'home']:
            pg.evaluate(f"document.querySelector('#tab-{t}').click()"); pg.wait_for_timeout(150); seen += pg.evaluate("document.querySelectorAll('img[src=x], #app script, #sheets script').length")
        for sel in ['[data-act=openAdd]', '#eod-btn', '.wk-open']:
            pg.evaluate("s => { document.querySelector(s === '.wk-open' ? '#tab-workout' : '#tab-home').click(); const e = document.querySelector(s); e && e.click(); }", sel); pg.wait_for_timeout(300)
            if sel == '#eod-btn':
                for _ in range(2): pg.click(top('#eod-next')); pg.wait_for_timeout(100)
            seen += pg.evaluate("document.querySelectorAll('img[src=x], #app script, #sheets script').length")
            pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        ok('text from data never becomes markup or code', seen == 0 and not pg.evaluate('window.__xss'), seen)
        csp = pg.evaluate("(() => { const i = document.createElement('img'); i.setAttribute('onerror', 'window.__csp=1'); i.src = 'data:,x'; document.body.append(i); const s = document.createElement('script'); s.textContent = 'window.__csp=1'; document.body.append(s); return new Promise(r => setTimeout(() => { i.remove(); s.remove(); r(!window.__csp); }, 300)); })()")
        ok('and the browser would refuse to run it anyway (CSP)', csp)
        problems[:] = [x for x in problems if 'Content Security Policy' not in x]  # the ones just provoked

        # ---- offline
        pg.evaluate("navigator.serviceWorker.ready"); pg.reload(); pg.wait_for_selector('.week'); pg.wait_for_timeout(500)
        ctx.set_offline(True); pg.reload(); pg.wait_for_selector('.week')
        ok('opens offline with the account\'s data', pg.evaluate("Object.keys(Qoot.state.days).length") == 1)
        quick(pg, 'بلا إنترنت'); ctx.set_offline(False); pg.reload(); pg.wait_for_selector('.week'); synced(pg)
        ok('what was logged offline is sent later', 'بلا إنترنت' in json.dumps(docs(pg), ensure_ascii=False))
        ok('no requests to other sites', outside == [], outside)

        # ---- a clean page raises no policy errors
        c2 = b.new_context(); p2 = c2.new_page(); watch(p2, 'clean'); p2.goto(URL); p2.wait_for_selector('.auth'); p2.click('.auth [data-act=demo]'); p2.wait_for_selector('.week')
        for t in ['reports', 'settings', 'workout', 'water']: p2.click(f'#tab-{t}'); p2.wait_for_timeout(100)
        b.close()
finally:
    srv.terminate(); srv.wait(); shutil.rmtree(DIR, ignore_errors=True)
ok('no page errors', not problems, problems)
print(f'{sum(res)}/{len(res)} account checks passed'); sys.exit(0 if all(res) else 1)
