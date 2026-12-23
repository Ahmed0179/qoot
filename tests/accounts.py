"""Accounts in a real browser, against the Worker (dev/server.mjs) on a throwaway database with made-up accounts.

    python3 tests/accounts.py       # needs Node and Playwright; set CHROME=/path/to/chrome to use another browser

Covers: the tour without an account (never synced, never replaces someone's data), signing in and out,
data kept apart on a shared device, sync of the end-of-day review, text that tries to run as code,
the content security policy, backup to a file, opening offline, and the account screens: what was typed,
mistakes, focus, reset links, no connection, being signed out from elsewhere.
"""
import json, os, pathlib, shutil, subprocess, sys, tempfile, time, urllib.error, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIR = pathlib.Path(tempfile.mkdtemp(prefix='qoot-accounts-'))
subprocess.run(['node', str(ROOT / 'scripts/build.mjs')], check=True, stdout=subprocess.DEVNULL)
# Sheets slide in steps, and a click on a slow computer can land between two of them: tests ask for no motion.
PORT = int(os.environ.get('PORT_') or 8798); URL = f'http://localhost:{PORT}/'
srv = subprocess.Popen(['node', str(ROOT / 'dev/server.mjs'), '--port', str(PORT), '--db', str(DIR / 'q.db'), '--auth-port', str(PORT + 1)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(200):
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
        noon = f'Etc/GMT{time.gmtime().tm_hour - 12:+d}'  # somewhere it is midday: before 4 a.m. the end-of-day review is yesterday's
        ctx = b.new_context(reduced_motion='reduce', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, accept_downloads=True, timezone_id=noon)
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

        # ---- signing out with no connection
        sid = next(c['value'] for c in ctx.cookies() if c['name'].endswith('qoot_s')); ctx.set_offline(True); pg.click('#tab-settings'); pg.click('#logout-btn'); pg.click(top('#confirm-yes')); pg.wait_for_selector('.auth')
        pg.reload(); pg.wait_for_selector('.auth'); ctx.set_offline(False); pg.reload(); pg.wait_for_selector('.auth'); pg.wait_for_timeout(1500)
        ok('signed out offline: still signed out once back online', pg.locator('.auth').count() == 1 and pg.locator('.week').count() == 0 and 'بلا إنترنت' not in pg.evaluate('JSON.stringify(localStorage)'))
        def me(v):
            try: return urllib.request.urlopen(urllib.request.Request(URL + 'api/me', headers={'Cookie': 'qoot_s=' + v})).status
            except urllib.error.HTTPError as e: return e.code
        ok('and the server ended that session', me(sid) == 401, me(sid)); auth(pg, 'b@qoot.test', 'password-b1'); pg.wait_for_selector('.week'); pg.reload(); pg.wait_for_selector('.week')
        ok('signing in again works and stays', pg.locator('.auth').count() == 0)

        # ---- on an https address, as online (2.7.1 checked Altare's proxy here)
        c3 = b.new_context(reduced_motion='reduce', service_workers='block'); c3.set_default_timeout(8000); p3 = c3.new_page(); p3.on('pageerror', lambda e: problems.append(f'https: {e}')); went = []
        p3.on('request', lambda r: went.append(r.url) if r.is_navigation_request() else None)
        def online(r):
            h = {k: v for k, v in r.request.all_headers().items() if not k.startswith(':')}; h.update({'x-dev-origin': 'https://qoot.test', 'sec-fetch-site': 'same-origin'})  # the last one is the browser's own; intercepting drops it
            r.fulfill(response=r.fetch(url=URL + r.request.url.split('/', 3)[3], headers=h))
        c3.route('**://qoot.test/**', online); p3.goto('https://qoot.test/?x=1'); p3.wait_for_selector('.auth'); p3.wait_for_timeout(800)
        ok('https: the page opens once, without moving', went == ['https://qoot.test/?x=1'], went)
        auth(p3, 'c@qoot.test', 'password-c1', new=True); p3.wait_for_selector('#ob-start'); p3.click('#ob-start'); p3.wait_for_selector('.track-setup'); p3.click('#track-skip'); p3.wait_for_selector('.week'); quick(p3, 'عبر https'); p3.wait_for_timeout(2500)
        ck = [c for c in c3.cookies() if 'qoot_s' in c['name'] and c['domain'] == 'qoot.test']; ok('https: signed in with a __Host- Secure HttpOnly cookie, and synced', len(ck) == 1 and ck[0]['name'] == '__Host-qoot_s' and ck[0]['secure'] and ck[0]['httpOnly'] and 'عبر https' in json.dumps(docs(p3), ensure_ascii=False), ck)
        p3.reload(); p3.wait_for_selector('.week'); logout(p3); p3.reload(); p3.wait_for_selector('.auth'); ok('https: sign-out works and stays', p3.evaluate("fetch('/api/me').then(r => r.status)") == 401)

        # ---- the account screens, each check as a new visitor with an address of its own (tries are counted by address)
        ips = iter(range(1, 250)); el = lambda g: g.evaluate("(e => e.id || e.type + ':' + (e.dataset.act || '') + ':' + (e.dataset.v || ''))(document.activeElement)")
        err = lambda g, i='auth-err': g.inner_text('#' + i); txt_ = lambda g: g.inner_text('.auth-page')
        def visit(path='', **k):
            c = b.new_context(reduced_motion='reduce', service_workers='block', extra_http_headers={'cf-connecting-ip': f'10.0.0.{next(ips)}'}, **{'viewport': {'width': 390, 'height': 844}, **k}); c.set_default_timeout(5000)
            g = c.new_page(); g.on('pageerror', lambda e: problems.append(f'screens: {e}')); g.goto(URL + path); g.wait_for_selector('.auth'); return c, g
        def case(name, f, path='', **k):  # f gives what was seen and what should be
            c, g = visit(path, **k)
            try: got, want = f(c, g); ok(name, got == want, f'{got} instead of {want}')
            except Exception as e: ok(name, False, str(e)[:300])
            c.close()
        def member(g, email, pw='password-s1'):
            auth(g, email, pw, new=True); g.wait_for_selector('#ob-start'); g.click('#ob-start'); g.wait_for_selector('.track-setup'); g.click('#track-skip'); g.wait_for_selector('.week'); synced(g)
        def posts(g, what): s = []; g.on('request', lambda r: s.append(r) if r.method != 'GET' and r.url.endswith(what) else None); return s
        def hold(c, what): h = []; c.route('**' + what, lambda r: h.append(r)); return h
        def answer(c, what, status, **body): c.unroute('**' + what); c.route('**' + what, lambda r: r.fulfill(status=status, json=body))
        def until(g, js):  # wait_for_function would need eval, which the page refuses
            for _ in range(80):
                if g.evaluate(js): return
                g.wait_for_timeout(50)
            raise AssertionError('never: ' + js)
        send = lambda g: g.click('form.auth button[type=submit]')
        OLD = '?reset=' + 'x' * 40

        # a reset link
        def f(c, g):
            member(g, 'r1@qoot.test'); g.goto(URL + OLD); g.wait_for_selector('.auth h2'); g.wait_for_timeout(500); g.click('.auth [data-act=authMode][data-v=login]'); g.wait_for_selector('.week')
            until(g, "Qoot.cloud.state === 'on'"); u = g.url; g.reload(); g.wait_for_selector('.week', timeout=3000); return u, URL
        case('leaving an old reset link while signed in: the app syncs, and the link is gone from the address', f)
        def f(c, g):
            g.fill('#auth-pw', 'password-new1'); send(g); until(g, "document.querySelector('#auth-err').textContent"); at = el(g); e = err(g)
            g.click('.auth [data-act=authMode][data-v=forgot]'); g.wait_for_selector('.auth[data-submit=authForgot]'); return (at, 'رابطًا جديدًا' in e, el(g), g.url), ('button:authMode:forgot', True, 'auth-email', URL)
        case('a dead reset link leads to a new one', f, OLD)
        def f(c, g):
            member(g, 'r2@qoot.test'); g.goto(URL + OLD); g.wait_for_selector('.auth h2'); g.fill('#auth-pw', 'password-new1'); send(g); g.click('.auth [data-act=authMode][data-v=forgot]'); return g.locator('.auth[data-submit=authForgot]').count(), 1
        case('also for someone signed in', f)
        def f(c, g):
            member(g, 'r3@qoot.test'); logout(g); g.click('.auth [data-v=forgot]'); g.fill('#auth-email', 'r3@qoot.test'); send(g); until(g, "document.querySelector('#auth-err').textContent"); time.sleep(0.5)
            link = json.loads(urllib.request.urlopen(f'http://localhost:{PORT + 1}/mails').read())[-1]['link']; g.goto(URL.rstrip('/') + link); g.wait_for_selector('.auth h2'); g.evaluate("window.__u = document.querySelector('.auth [autocomplete=username]')")
            g.fill('#auth-pw', 'password-s2'); send(g); g.wait_for_selector('.week'); return (g.url, g.evaluate('[__u.value, __u.hidden]')), (URL, ['r3@qoot.test', True])
        case('a good reset link opens the account, and tells a password manager whose it is', f)

        # changing the password, deleting the account
        def f(c, g):
            member(g, 'p1@qoot.test'); s = posts(g, '/api/password'); h = hold(c, '/api/password'); g.click('#tab-settings'); g.click('[data-act=openPw]'); who = g.evaluate("(e => e && [e.value, getComputedStyle(e).display])(document.querySelector('.sheet [autocomplete=username]'))")
            g.fill('#pw-cur', 'password-s1'); g.fill('#pw-new', 'password-s2'); g.dblclick(top('[type=submit]')); g.evaluate("document.querySelector('[data-submit=changePw]').requestSubmit()"); busy = g.is_disabled(top('[type=submit]'))
            for r in h: r.continue_()
            g.wait_for_selector('.layer', state='detached'); g.wait_for_timeout(800); return (len(s), busy, g.locator('.auth').count(), g.inner_text('#toast'), who), (1, True, 0, 'تم تغيير كلمة المرور', ['p1@qoot.test', 'none'])
        case('Save pressed twice changes the password once, stays signed in, and names the account to a password manager', f)
        def f(c, g):
            member(g, 'p2@qoot.test'); s = posts(g, '/api/account'); g.click('#tab-settings'); assert g.evaluate("document.querySelector('.page').lastElementChild.id === 'del-acct' && !document.querySelector('#account-card [data-act=openDelAcct]')"), 'deleting the account is last on the page'; g.click('[data-act=openDelAcct]'); g.click(top('[type=submit]')); g.wait_for_timeout(300); need = (err(g, 'del-err'), el(g), len(s))
            g.fill('#del-pw', 'not-it-at-all'); g.click(top('[type=submit]')); until(g, "document.querySelector('#del-err').textContent.includes('غير صحيحة')"); at = el(g)
            h = hold(c, '/api/account'); g.fill('#del-pw', 'password-s1'); g.dblclick(top('[type=submit]')); busy = g.is_disabled(top('[type=submit]'))
            for r in h: r.continue_()
            g.wait_for_selector('.auth'); g.wait_for_timeout(300); return (need, at, len(s), busy, 'جلستك' in txt_(g)), (('أدخل كلمة المرور الحالية.', 'del-pw', 0), 'del-pw', 2, True, False)
        case('Delete pressed twice asks once; an empty or wrong password is said and focused', f)
        def f(c, g):
            member(g, 'linked-ui@qoot.test')
            def linked(r):
                response = r.fetch()
                body = response.json()
                body['user'].update(google=True, password=False, deletePassword=True)
                r.fulfill(response=response, json=body)
            c.route('**/api/me', linked)
            g.reload(); g.wait_for_selector('.week'); synced(g)
            g.click('#tab-settings'); g.click('[data-act=openDelAcct]')
            with g.expect_request('**/api/forgot') as reset: g.click('[data-act=deleteReset]')
            g.wait_for_selector('#del-err.ok')
            return (g.is_visible('#del-pw'), reset.value.post_data_json['email'], 'Google' in g.inner_text('form.acct')), (True, 'linked-ui@qoot.test', True)
        case('Google link deletion offers Qoot reset without entering a password first', f)
        def f(c, g):
            member(g, 'p3@qoot.test'); s = posts(g, '/api/password'); g.click('#tab-settings'); g.click('[data-act=openPw]'); out = []
            for cur, new in (('', ''), ('password-s1', ''), ('not-it-at-all', 'password-s2'), ('password-s1', 'short')):
                g.fill('#pw-cur', cur); g.fill('#pw-new', new); g.click(top('[type=submit]')); g.wait_for_timeout(500); out.append((err(g, 'pw-err'), el(g), len(s)))
            c.route('**/api/password', lambda r: r.abort()); g.fill('#pw-new', 'password-s2'); g.click(top('[type=submit]')); g.wait_for_timeout(300); out.append(err(g, 'pw-err')); g.keyboard.press('Escape'); logout(g); out.append('تعذّر' in txt_(g))
            return out, [('أدخل كلمة المرور الحالية.', 'pw-cur', 0), ('أدخل كلمة المرور الجديدة.', 'pw-new', 0), ('كلمة المرور الحالية غير صحيحة.', 'pw-cur', 1), ('يجب ألا تقل كلمة المرور عن ثمانية أحرف.', 'pw-new', 2), 'تعذّر الوصول إلى الخادم. تحقّق من اتصالك أو حاول بعد قليل.', False]
        case('change password: each mistake is named and its field focused, and none follows to the sign-in page', f)

        # what was typed
        def f(c, g):
            h = hold(c, '/api/config'); g.reload(); g.wait_for_selector('.auth'); g.click('[data-act=authMode][data-v=signup]'); g.fill('#auth-name', 'سارة'); g.fill('#auth-pw', 'half-typed'); g.click('#auth-email'); g.keyboard.type('sara@x.io'); [g.keyboard.press('ArrowLeft') for _ in range(4)]
            g.wait_for_timeout(300); [r.continue_() for r in h]; g.wait_for_timeout(500); g.keyboard.type('1'); g.evaluate("dispatchEvent(new Event('beforeinstallprompt'))"); g.keyboard.type('2'); one = [g.input_value('#auth-' + x) for x in ('name', 'email', 'pw')]
            g.click('[data-act=lang][data-v=en]'); at = el(g); two = [g.input_value('#auth-' + x) for x in ('name', 'email', 'pw')]
            g.click('[data-act=authMode][data-v=login]'); three = [g.input_value('#auth-' + x) for x in ('email', 'pw')]; g.click('[data-v=forgot]'); three.append(g.input_value('#auth-email')); g.click('[data-act=authMode][data-v=login]'); g.click('[data-act=authMode][data-v=signup]'); three += [g.input_value('#auth-' + x) for x in ('name', 'email', 'pw')]
            kept = ['سارة', 'sara@12x.io', 'half-typed']; return (one, two, at, three, g.evaluate("/sara@|half-typed/.test(JSON.stringify([localStorage, sessionStorage]) + document.cookie + location)")), (kept, kept, 'button:lang:en', ['sara@12x.io', '', 'sara@12x.io', 'سارة', 'sara@12x.io', ''], False)
        case('typed text, its caret and the focus stay when the form is drawn again; a password only on the same form; nothing is stored', f)
        def f(c, g):
            g.click('[data-act=authMode][data-v=signup]'); g.fill('#auth-name', 'أول'); g.click('[data-act=authMode][data-v=login]'); member(g, 't1@qoot.test'); logout(g); a = g.input_value('#auth-email'); g.click('[data-act=authMode][data-v=signup]'); return (a, [g.input_value('#auth-' + x) for x in ('name', 'email', 'pw')]), ('', ['', '', ''])
        case('and is forgotten after signing in', f)
        def f(c, g):
            h = hold(c, '/api/me'); g.reload(); g.wait_for_selector('.auth'); g.click('[data-act=authMode][data-v=signup]'); g.fill('#auth-email', 'late@x.io'); g.wait_for_timeout(200); [r.continue_() for r in h]; g.wait_for_timeout(500); return (g.locator('#auth-name').count(), g.input_value('#auth-email')), (1, 'late@x.io')
        case('a late first answer does not close the sign-up form', f)
        def f(c, g):
            h = hold(c, '/api/me'); g.reload(); g.wait_for_selector('.auth'); g.wait_for_timeout(200); member(g, 't2@qoot.test'); [r.fulfill(status=401, json={'error': 'signedOut'}) for r in h]; g.wait_for_timeout(500); return (len(h), g.locator('.auth').count()), (1, 0)
        case('nor signs out whoever signed in before it came', f)
        def f(c, g):
            email = 't3@qoot.test'
            member(g, email); logout(g)
            h = hold(c, '/api/me')
            with g.expect_request('**/api/me'):
                g.reload()
            g.wait_for_selector('.auth')
            auth(g, email, 'password-s1'); g.wait_for_selector('.week'); synced(g)
            stale = {'id': 'old-account', 'email': 'old@qoot.test', 'name': '', 'google': False, 'password': True}
            with g.expect_response('**/api/me') as response:
                h[0].fulfill(status=200, json={'user': stale})
            response.value.finished()
            g.wait_for_timeout(500); g.click('#tab-settings')
            g.wait_for_selector('#logout-btn')
            body = g.inner_text('body')
            return (len(h), email in body, stale['email'] in body), (1, True, False)
        case('a late successful /api/me cannot replace the account from a newer login', f)
        def f(c, g):
            h = hold(c, '/api/login'); g.fill('#auth-email', 'a@x.io'); g.fill('#auth-pw', 'password-x'); s = posts(g, '/api/login'); send(g); g.wait_for_timeout(200); g.evaluate("document.querySelector('[data-act=lang][data-v=en]').click()"); busy = g.is_disabled('.auth [type=submit]'); [r.continue_() for r in h]; until(g, "document.querySelector('#auth-err').textContent"); return (busy, err(g), g.is_disabled('.auth [type=submit]')), (True, 'Wrong email or password.', False)
        case('a form drawn again while it is working still shows it, and gets the answer', f)

        # checks before asking, and where the keyboard goes
        def f(c, g):
            s = posts(g, '/api/forgot'); g.click('.auth [data-v=forgot]'); out = [el(g)]
            for v in ('', 'abc', 'a b@x.io', 'a@x'): g.fill('#auth-email', v); send(g); g.wait_for_timeout(150); out.append((err(g), el(g), len(s)))
            g.click('[data-act=lang][data-v=en]'); out.append(err(g)); g.fill('#auth-email', 'nobody@x.io'); send(g); until(g, "document.querySelector('#auth-err.ok')"); out += [err(g), el(g), s[0].post_data_json]; g.click('[data-act=lang][data-v=ar]'); out.append(err(g)); g.click('.auth [data-v=login]'); out.append(el(g))
            bad = ('أدخل عنوان بريد إلكتروني صحيحًا.', 'auth-email', 0)
            return out, ['auth-email', bad, bad, bad, bad, 'Enter a valid email.', 'If that email has an account, a message is on its way. Check your spam folder too. Once you’ve set a new password, come back here and sign in with it. If your account uses Google, use the Google button.', 'submit::', {'email': 'nobody@x.io', 'lang': 'en'},
                         'إذا كان البريد مسجّلًا لدينا، فستصلك رسالة خلال دقائق. تحقّق أيضًا من مجلد الرسائل غير المرغوب فيها. بعد إنشاء كلمة المرور الجديدة، عُد إلى هنا وسجّل الدخول بها. إذا كان حسابك مسجّلًا عبر Google، فاستخدم زر Google.', 'button:authMode:login']
        case('forgot password checks the email first, sends the language, and says to come back', f)
        def f(c, g):
            s = posts(g, '/api/login'); out = []
            for e, p in (('', ''), ('a@x.io', ''), ('abc', 'password-x'), ('nobody@x.io', 'password-x')): g.fill('#auth-email', e); g.fill('#auth-pw', p); send(g); g.wait_for_timeout(500); out.append((err(g), el(g), len(s)))
            answer(c, '/api/login', 503, error='server'); send(g); g.wait_for_timeout(300); out.append((err(g), el(g))); g.focus('#auth-pw'); g.keyboard.press('Enter'); g.wait_for_timeout(300); out.append(el(g))
            return out, [('أدخل البريد الإلكتروني.', 'auth-email', 0), ('أدخل كلمة المرور.', 'auth-pw', 0), ('أدخل عنوان بريد إلكتروني صحيحًا.', 'auth-email', 0), ('البريد الإلكتروني أو كلمة المرور غير صحيحة.', 'auth-pw', 1), ('حدث خطأ في الخادم. حاول بعد قليل.', 'submit::'), 'auth-pw']
        case('sign in: an empty field is named, not called wrong, and an error puts the keyboard back', f)
        def f(c, g):
            g.focus('#auth-pw'); g.keyboard.press('Tab'); g.keyboard.press('Tab'); return (el(g), g.evaluate("getComputedStyle(document.activeElement).boxShadow !== 'none' || getComputedStyle(document.activeElement).outlineStyle !== 'none'")), ('button:authMode:forgot', True)
        case('"Forgot your password?" shows the keyboard focus', f)
        def f(c, g):
            out = []; g.fill('#auth-email', 'a@x.io'); g.fill('#auth-pw', 'password-x')
            for l, w in (('ar', 1), ('ar', 2), ('ar', 3), ('ar', 15), ('ar', 1439), ('ar', None), ('en', 1), ('en', 15), ('en', None)):
                if g.evaluate('document.documentElement.lang') != l: g.click(f'[data-act=lang][data-v={l}]')
                answer(c, '/api/login', 429, error='tooMany', **({'wait': w} if w else {})); send(g); g.wait_for_timeout(200); out.append(err(g))
            many = 'عدد المحاولات كبير. '; return out, [many + 'حاول مجددًا بعد دقيقة واحدة.', many + 'حاول مجددًا بعد دقيقتين.', many + 'حاول مجددًا بعد 3 دقائق.', many + 'حاول مجددًا بعد 15 دقيقة.', many + 'حاول مجددًا بعد 24 ساعة.', many + 'انتظر دقيقة ثم حاول مجددًا.', 'Too many tries. Try again in 1 minute.', 'Too many tries. Try again in 15 minutes.', 'Too many tries. Wait a minute and try again.']
        case('too many tries: how long to wait, in words', f)

        # no connection
        OFF, GONE = 'لا يوجد اتصال بالإنترنت', 'تعذّر الوصول إلى الخادم. تحقّق من اتصالك أو حاول بعد قليل.'
        def f(c, g):
            c.route('**/api/**', lambda r: r.abort()); g.reload(); g.wait_for_selector('.auth'); g.wait_for_timeout(400); out = [GONE in txt_(g), OFF in txt_(g), g.locator('[data-v=forgot]').count()]
            c.set_offline(True); g.fill('#auth-email', 'nobody@x.io'); g.fill('#auth-pw', 'password-x'); send(g); g.wait_for_timeout(300); out.append(err(g)); c.unroute('**/api/**'); c.set_offline(False); g.wait_for_selector('.auth [data-v=forgot]'); g.wait_for_timeout(200); return out + [OFF in txt_(g), GONE in txt_(g), g.input_value('#auth-pw')], [True, False, 0, OFF + '.', False, False, 'password-x']
        case('back online: the note and the message go, and "forgot" comes, without reloading', f)
        def f(c, g):
            c.route('**/api/**', lambda r: r.abort()); g.reload(); g.wait_for_selector('.auth'); g.fill('#auth-email', 'nobody@x.io'); g.fill('#auth-pw', 'password-x'); send(g); g.wait_for_timeout(300); a = err(g); c.unroute('**/api/**'); send(g); until(g, "document.querySelector('#auth-err').textContent.includes('غير صحيحة')"); g.wait_for_selector('.auth [data-v=forgot]'); return (a, GONE in txt_(g), OFF in txt_(g), err(g)), (GONE, False, False, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.')
        case('the server unreachable is not called offline, and any answer ends the note', f)

        # signed out from elsewhere
        def f(c, g):
            member(g, 'e1@qoot.test'); c4, g4 = visit(); auth(g4, 'e1@qoot.test', 'password-s1'); g4.wait_for_selector('.week'); synced(g4)
            g4.evaluate("fetch('/api/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current: 'password-s1', password: 'password-s2' }) }).then(r => r.status)"); c4.close()
            g.reload(); g.wait_for_selector('.auth'); g.wait_for_timeout(500); out = ['جلستك' in txt_(g), g.locator('#auth-err').inner_text()]; auth(g, 'e1@qoot.test', 'password-s2'); g.wait_for_selector('.week'); synced(g); two = c.new_page(); two.goto(URL); two.wait_for_selector('.week'); two.wait_for_timeout(1500)
            logout(g); out.append('جلستك' in txt_(g)); two.wait_for_selector('.auth'); return out + ['جلستك' in txt_(two)], [True, '', False, False]
        case('a device signed out from elsewhere says why; an ordinary sign-out says nothing, in other tabs too', f)

        def f(c, g):
            member(g, 'e2@qoot.test'); g.click('#tab-water'); g.click('[data-act=addWater] >> nth=0'); g.wait_for_selector('#toast.show'); c.clear_cookies(); g.evaluate("fetch('/api/me')"); g.click('#tab-settings'); g.click('#logout-btn'); g.wait_for_selector(top('#confirm-yes')); g.wait_for_timeout(300)
            return (g.locator('#toast.show').count(), g.evaluate('document.activeElement.dataset.act')), (0, 'confirmNo')
        case('a question is not covered by an earlier message, and Enter twice does not say yes', f)
        def f(c, g):
            g.set_viewport_size({'width': 390, 'height': 470}); g.click('[data-act=authMode][data-v=signup]'); g.fill('#auth-email', 'abc'); g.focus('#auth-pw'); g.keyboard.press('Enter'); g.wait_for_timeout(300)
            return g.evaluate("(r => r.height > 0 && r.top >= 0 && r.bottom <= innerHeight)(document.querySelector('#auth-err').getBoundingClientRect())"), True
        case('with a keyboard open, the message is on the screen', f)
        def f(c, g):
            member(g, 'e3@qoot.test'); s = []; g.on('request', lambda r: '/api/' in r.url and s.append((r.url.split('/api/')[1], 'x-qoot-user' in r.headers))); g.click('#tab-settings'); g.click('[data-act=openPw]'); g.fill('#pw-cur', 'password-s1'); g.fill('#pw-new', 'password-s2'); g.click(top('[type=submit]')); g.wait_for_selector('.layer', state='detached')
            g.click('[data-act=openDelAcct]'); g.fill('#del-pw', 'password-s2'); g.click(top('[type=submit]')); g.wait_for_selector('.auth'); return [x for x in s if x[0] in ('password', 'account')], [('password', True), ('account', True)]
        case('changing or deleting an account names whose page it is', f)

        def f(c, g):
            member(g, 'e4@qoot.test'); h = hold(c, '/api/logout'); g.click('#tab-settings'); g.click('#logout-btn'); g.click(top('#confirm-yes')); g.wait_for_selector('.auth'); a = err(g); g.wait_for_timeout(1000); out = [a, err(g), g.is_disabled('form.auth [type=submit]')]
            for r in h: r.continue_()
            g.wait_for_timeout(500); return out + [err(g), g.is_disabled('form.auth [type=submit]')], ['', 'جارٍ إنهاء جلستك على الخادم…', True, '', False]
        case('signing out from a slow server says why the form waits', f)

        # narrow
        def f(c, g):
            out = []
            for w in (320, 360, 390):
                g.set_viewport_size({'width': w, 'height': 700}); out.append(g.evaluate("(e => { const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect(), b = e.getBoundingClientRect(); return t.left >= b.left + 4 && t.right <= b.right - 4 && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ob-head .sg')].every(x => x.scrollWidth <= x.clientWidth); })(document.querySelector('.auth-page .beta-tag'))"))
            return out, [True, True, True]
        case('the beta tag is whole on a narrow phone', f)

        # ---- a clean page raises no policy errors
        c2 = b.new_context(reduced_motion='reduce'); p2 = c2.new_page(); watch(p2, 'clean'); p2.goto(URL); p2.wait_for_selector('.auth'); p2.click('.auth [data-act=demo]'); p2.wait_for_selector('.week')
        for t in ['reports', 'settings', 'workout', 'water']: p2.click(f'#tab-{t}'); p2.wait_for_timeout(100)
        b.close()
finally:
    srv.terminate(); srv.wait(); shutil.rmtree(DIR, ignore_errors=True)
ok('no page errors', not problems, problems)
print(f'{sum(res)}/{len(res)} account checks passed'); sys.exit(0 if all(res) else 1)
