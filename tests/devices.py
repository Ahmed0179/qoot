"""Two devices with their own browser profiles, one account, start to finish; then a password reset, and a count
of what an ordinary day asks of the Worker.

    python tests/devices.py [steps|day] [folder-for-screenshots]      one part, or both; needs Node and Playwright; CHROME=/path/to/chrome uses another browser
"""
import collections, json, os, pathlib, shutil, subprocess, sys, tempfile, time, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent; TMP = pathlib.Path(tempfile.mkdtemp(prefix='qoot-devices-'))
PART = next((x for x in sys.argv[1:] if x in ('steps', 'day')), ''); shots = pathlib.Path(next((x for x in sys.argv[1:] if x != PART), TMP / 'shots')); shots.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get('PORT_') or 8840); U = f'http://localhost:{PORT}/'; PW = 'orig-Pass-77'
subprocess.run(['node', str(ROOT / 'scripts/build.mjs')], check=True, stdout=subprocess.DEVNULL)
srv = subprocess.Popen(['node', str(ROOT / 'dev/server.mjs'), '--port', str(PORT), '--db', str(TMP / 'q.db'), '--auth-port', str(PORT + 100)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(200):
    try: urllib.request.urlopen(U + 'healthz'); break
    except Exception: time.sleep(0.1)
res, bad = [], []
def ok(n, c, d=''): res.append(bool(c)); print('PASS' if c else 'FAIL', n, '' if c else str(d)[:500], flush=True)
top = lambda s: f'.layer.open:not(:has(~ .layer.open)) {s}'
def sign(p, email, pw=PW, new=False):
    p.wait_for_selector('.auth')
    if new: p.click('[data-act=authMode][data-v=signup]')
    p.fill('#auth-email', email); p.fill('#auth-pw', pw); p.click('form.auth button[type=submit]')
    if new: p.wait_for_selector('#ob-start'); p.click('#ob-start'); p.wait_for_selector('.track-setup'); p.click('#track-skip')
    p.wait_for_selector('.week')
def until(g, js):  # wait_for_function would need eval, which the page refuses
    for _ in range(200):
        if g.evaluate(js): return
        g.wait_for_timeout(50)
    raise AssertionError('never: ' + js)
def sync(p): p.wait_for_timeout(1650); until(p, "Qoot.cloud.state === 'on' && !Qoot.cloud.dirty.length"); p.wait_for_timeout(100)
def again(p): p.reload(); p.wait_for_selector('.week'); sync(p)
def eat(p, name, prot=20):
    p.click('#tab-home'); p.locator('#fab, [data-act=openAdd]').first.click(); p.click(top('[data-act=addTab][data-v=manual]')); p.fill(top('#qk-name'), name)
    for k, v in (('p', prot), ('f', 5), ('c', 30)): p.fill(top('#qk-' + k), str(v))
    if p.locator(top('[data-ch=qkSave]')).count() and p.is_checked(top('[data-ch=qkSave]')): p.uncheck(top('[data-ch=qkSave]'))  # else it becomes a food, edited elsewhere
    p.click(top('#qk-go')); p.wait_for_selector('.layer', state='detached')
def edit(p, name, prot):
    p.click('#tab-home'); p.locator('.ent', has_text=name).first.click(); p.wait_for_selector(top('#qk-name')); p.fill(top('#qk-p'), str(prot)); p.fill(top('#qk-k'), ''); p.click(top('#qk-go')); p.wait_for_selector('.layer', state='detached')
def water(p, ml): p.click('#tab-water'); p.click(f'[data-act=addWater][data-ml="{ml}"]')
def log(p): return sorted(p.evaluate("Object.values(Qoot.state.days).flatMap(d => d.log).map(e => [e.name, Math.round(e.per.p)])"))
def names(p): return [x[0] for x in log(p)]
def drunk(p): return p.evaluate("Object.values(Qoot.state.days).flatMap(d => d.water).reduce((a, w) => a + w.ml, 0)")
def out(p): p.click('#tab-settings'); p.click('#logout-btn'); p.click(top('#confirm-yes')); p.wait_for_selector('.auth')
try:
    with sync_playwright() as pw:
        def device(name):
            c = pw.chromium.launch_persistent_context(str(TMP / name), executable_path=os.environ.get('CHROME') or None, viewport={'width': 390, 'height': 844}, reduced_motion='reduce'); c.set_default_timeout(9000)
            p = c.pages[0]; p.on('pageerror', lambda e: bad.append(f'{name}: {e}')); p.goto(U); return c, p
        if PART != 'day':
            ca, a = device('A'); cb, b = device('B')
            sign(a, 'one@qoot.test', new=True); sync(a); ok('1-3. registered on A, signed in on B', True); sign(b, 'one@qoot.test'); sync(b)
            eat(a, 'فطور من أ'); sync(a); again(b); ok('4-5. food added on A appears on B', names(b) == ['فطور من أ'], names(b))
            water(b, 500); sync(b); again(a); ok('6-7. water added on B appears on A', drunk(a) == 500, drunk(a))
            ca.set_offline(True); eat(a, 'بلا اتصال من أ'); water(a, 250); eat(b, 'متصل من ب'); sync(b); ok('8-9. A disconnected, both changed', 'متصل من ب' not in names(a) and 'بلا اتصال من أ' not in names(b))
            ca.set_offline(False); again(a); again(b); again(a); want = sorted(['فطور من أ', 'بلا اتصال من أ', 'متصل من ب'])
            ok('10-11. reconnected: both devices hold everything', names(a) == names(b) == want and drunk(a) == drunk(b) == 750, (names(a), names(b), drunk(a), drunk(b)))
            ca.set_offline(True); edit(a, 'فطور من أ', 11); edit(b, 'فطور من أ', 99); sync(b); ca.set_offline(False); again(a); again(b); again(a)
            now = [x[1] for x in log(a) if x[0] == 'فطور من أ']; n = a.evaluate('(Qoot.state.conflicts || []).length'); ok('12. the same meal edited on both: one shown, one kept, and said so', len(now) == 1 and now[0] in (11, 99) and n == 1 and a.locator('#conflict-bar').count() == 1, (now, n))
            a.click('#tab-home'); a.screenshot(path=str(shots / 'conflict-bar.png')); a.click('#conflict-bar [data-act=openConflicts]'); a.wait_for_timeout(300); a.screenshot(path=str(shots / 'conflict-sheet.png'))
            a.locator(top('[data-act=cfUse]')).first.click(); a.wait_for_selector('.layer', state='detached'); sync(a); again(b); other = ({11, 99} - set(now)).pop()
            ok('13. the other version recovered, on both', log(a) == log(b) and ['فطور من أ', other] in log(a) and not b.evaluate('(Qoot.state.conflicts || []).length'), (log(a), log(b)))
            out(a); left = a.evaluate('JSON.stringify(localStorage)'); sign(a, 'two@qoot.test', new=True); sync(a); docs = a.evaluate("fetch('/api/data').then(r => r.text())")
            ok('14. signed out: nothing of the first account stays on A', 'فطور من أ' not in left); ok('15. another account on A is empty, and B still has its own', names(a) == [] and 'فطور' not in docs and drunk(a) == 0 and len(names(b)) == 3, (names(a), names(b)))
            eat(a, 'سر الثاني'); sync(a); again(b); ok('and what the second adds never reaches the first', 'سر الثاني' not in b.evaluate("JSON.stringify(Qoot.state)") and 'سر الثاني' not in b.evaluate("fetch('/api/data').then(r => r.text())"))

            # ---- a forgotten password, by the link Firebase would email
            out(a); a.click('[data-act=authMode][data-v=forgot]'); a.fill('#auth-email', 'one@qoot.test'); a.click('form.auth button[type=submit]'); a.wait_for_timeout(700); a.screenshot(path=str(shots / 'forgot.png'))
            mail = json.loads(urllib.request.urlopen(f'http://localhost:{PORT + 100}/mails').read()); a.goto(U.rstrip('/') + mail[-1]['link']); a.wait_for_selector('#auth-pw'); a.screenshot(path=str(shots / 'reset.png'))
            a.fill('#auth-pw', 'fresh-Pass-88'); a.click('form.auth button[type=submit]'); a.wait_for_selector('.week'); sync(a); ok('the emailed link sets a new password and opens the account', len(names(a)) == 3 and 'reset=' not in a.url, (names(a), a.url))
            b.reload(); b.wait_for_selector('.auth'); ok('and signs the other device out', True); sign(b, 'one@qoot.test', 'fresh-Pass-88'); sync(b); ok('which signs in with the new one, nothing lost', len(names(b)) == 3)
            ca.close(); cb.close()
        if PART != 'steps':
            cb, b = device('C'); sign(b, 'day@qoot.test', new=True); sync(b)
            # ---- an ordinary day: the app opened four times, 6 foods, 8 waters, a weight, each saved on its own
            seen = collections.Counter(); b.on('request', lambda r: seen.update([r.method + ' ' + ('/api/data/:id' if '/api/data/' in r.url else urllib.parse.urlsplit(r.url).path)]) if '/api/' in r.url else None)
            for i in range(4):
                again(b)
                for k in range(2):
                    water(b, 250); b.wait_for_timeout(1900)
                if i < 3: eat(b, f'وجبة {i}'); b.wait_for_timeout(1900); eat(b, f'إضافة {i}'); b.wait_for_timeout(1900)
            b.click('#tab-home'); b.click('#weight-tile'); b.fill(top('#wt-in'), '80'); b.keyboard.press('Enter'); sync(b); before = sum(seen.values()); b.wait_for_timeout(4000)
            print('    requests in an ordinary day:', sum(seen.values()), dict(seen)); ok('15 saves and 4 visits take under 40 requests, and an idle app makes none', sum(seen.values()) < 40 and sum(seen.values()) == before, seen)
            cb.close()
except Exception as e: ok('ran to the end', False, e)
finally: srv.terminate(); srv.wait(); shutil.rmtree(TMP, ignore_errors=True)
ok('no page errors', not bad, bad)
print(f'{sum(res)}/{len(res)} device checks passed'); sys.exit(0 if all(res) else 1)
