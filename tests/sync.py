"""One account on several devices, in a real browser against the Worker (dev/server.mjs) on a throwaway database.

    python3 tests/sync.py            # all scenarios; or name some: python3 tests/sync.py A C F
    needs Node and Playwright; CHROME=/path/to/chrome uses another browser, QOOT_SRC checks another copy

Every check looks at the records themselves (names, ids, values) on the server and on each device.
"""
import sqlite3, json, os, pathlib, shutil, subprocess, sys, tempfile, time, urllib.error, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(os.environ.get('QOOT_SRC') or pathlib.Path(__file__).resolve().parent.parent)
DIR = pathlib.Path(tempfile.mkdtemp(prefix='qoot-sync-'))
subprocess.run(['node', str(ROOT / 'scripts/build.mjs')], check=True, stdout=subprocess.DEVNULL)
PORT = int(os.environ.get('PORT_') or 8790); URL = f'http://localhost:{PORT}/'
DB = None
def sql(q, *v):
    at = next((f for f in DB.parent.rglob('*.sqlite') if f.name != 'metadata.sqlite'), DB)  # with QOOT_ENGINE=workerd
    c = sqlite3.connect(at, timeout=5); r = c.execute(q, v).fetchall(); c.commit(); c.close(); return r
def serve():
    s = subprocess.Popen(['node', str(ROOT / 'dev/server.mjs'), '--port', str(PORT), '--db', str(DB), '--auth-port', str(PORT + 5)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(200):
        try: urllib.request.urlopen(URL + 'healthz'); return s
        except Exception: time.sleep(0.1)
        if s.poll() is not None: break  # a port in use
    s.kill(); raise Exception('the test server did not start')
srv = None
def stop():
    if srv: srv.terminate(); srv.wait()
def fresh():  # no accounts and no sign-up counts from the scenario before: the server allows 10 new accounts an hour per address
    global srv, DB; stop(); srv = None; DB = pathlib.Path(tempfile.mkdtemp(dir=DIR)) / 'q.db'; srv = serve()
res, errors = [], []
def ok(name, cond, detail=''): res.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name, '' if cond else str(detail)[:400], flush=True)
top = lambda s: f'.layer.open:not(:has(~ .layer.open)) {s}'
# Sheets slide in steps, and a click on a slow computer can land between two of them: tests ask for no motion.
PW = 'orig-Pass-77'

class Device:
    def __init__(self, b, email, new=False, ctx=None, clock=None, blank=False):
        self.own = ctx is None; self.c = ctx or b.new_context(reduced_motion='reduce', viewport={'width': 390, 'height': 844}); self.c.set_default_timeout(9000)
        self.p = self.c.new_page(); self.p.on('pageerror', lambda e: errors.append(str(e)))
        if clock: self.p.clock.install(time=clock)
        self.p.goto(URL)
        if ctx: self.p.wait_for_selector('.week'); return
        if blank: self.p.wait_for_selector('.auth'); return
        self.sign_in(email, new)
    def sign_in(self, email, new=False):
        p = self.p; p.wait_for_selector('.auth')
        if new: p.click('[data-act=authMode][data-v=signup]')
        p.fill('#auth-email', email); p.fill('#auth-pw', PW)
        with p.expect_response(lambda r: r.url.endswith('/api/signup' if new else '/api/login')) as r: p.click('form.auth button[type=submit]')
        if r.value.status != 200: raise Exception(f'sign-in refused: {r.value.status} {r.value.text()}')
        if new: p.wait_for_selector('#ob-start'); p.click('#ob-start'); p.wait_for_selector('.track-setup'); p.click('#track-skip')
        p.wait_for_selector('.week'); self.sync()
    def sync(self):  # everything here has reached the account
        self.until("Qoot.cloud.state === 'on'"); self.p.wait_for_timeout(1650)
        self.until("Qoot.cloud.state === 'on' && Qoot.cloud.dirty.length === 0"); self.p.wait_for_timeout(150)
    def until(self, js, s=12):
        end = time.time() + s
        while not self.p.evaluate(js):
            if time.time() > end: raise Exception('never: ' + js + ' ' + json.dumps(self.p.evaluate('Qoot.cloud')))
            self.p.wait_for_timeout(60)
    def home(self): self.p.click('#tab-home')
    def eat(self, name, prot=20):
        p = self.p; self.home(); p.locator('#fab, [data-act=openAdd]').first.click(); p.click(top('[data-act=addTab][data-v=manual]')); p.fill(top('#qk-name'), name)
        for k, v in (('p', prot), ('f', 5), ('c', 30)): p.fill(top('#qk-' + k), str(v))
        if p.locator(top('[data-ch=qkSave]')).count() and p.is_checked(top('[data-ch=qkSave]')): p.uncheck(top('[data-ch=qkSave]'))
        p.click(top('#qk-go')); p.wait_for_selector('.layer', state='detached')
    def open(self, name): self.home(); self.p.locator('.ent', has_text=name).first.click(); self.p.wait_for_selector(top('#qk-name'))
    def edit(self, name, prot): self.open(name); self.p.fill(top('#qk-p'), str(prot)); self.p.fill(top('#qk-k'), ''); self.p.click(top('#qk-go')); self.p.wait_for_selector('.layer', state='detached')
    def remove(self, name): self.open(name); self.p.click(top('[data-act=deleteEntry]')); self.p.wait_for_selector('.layer', state='detached')
    def reload(self): self.p.reload(); self.p.wait_for_selector('.week'); self.sync()
    def log(self): return self.p.evaluate("Object.values(Qoot.state.days).flatMap(d => d.log).map(e => [e.id, e.name, Math.round(e.per.p)])")
    def names(self): return sorted(x[1] for x in self.log())
    def conflicts(self): return self.p.evaluate("Qoot.state.conflicts || []")
    def server(self): return {d['id']: d for d in self.p.evaluate("fetch('/api/data').then(r => r.json())")['docs']}
    def account(self): return sorted((e['id'], e['name'], round(e['per']['p'])) for i, d in self.server().items() if i[0] == 'd' and d.get('data') for x in d['data']['days'].values() for e in x['log'])
    def cut(self): self.c.set_offline(True)
    def back(self): self.c.set_offline(False)
    def end(self): self.c.close() if self.own else self.p.close()
def pair(b, tag, n=2, seed=()):
    a = Device(b, f'{tag}@t.io', True)
    for s in seed: a.eat(s)
    if seed: a.sync()
    return [a] + [Device(b, f'{tag}@t.io') for _ in range(n - 1)]
def settle(*ds):  # each device opens the app again, twice, so everyone has seen everyone
    for _ in range(2):
        for d in ds: d.reload()
def expire(d, unsent):  # the session ends while a change waits to be sent
    d.c.route('**/api/data/**', lambda r: r.abort()); d.eat(unsent); d.p.wait_for_timeout(1800); d.c.clear_cookies(); d.p.reload(); d.p.wait_for_selector('.auth'); d.c.unroute('**/api/data/**')
def erase(d): d.p.click('#tab-settings'); d.p.locator('[data-act=reset]').click(); d.p.click(top('#confirm-yes')); d.p.wait_for_selector('#ob-start')
def setup(d): d.p.click('#ob-start'); d.p.wait_for_selector('.track-setup'); d.p.click('#track-skip'); d.p.wait_for_selector('.week')
def ask_out(d): d.p.click('#tab-settings'); d.p.click('#logout-btn'); d.p.wait_for_selector(top('#confirm-yes')); return d.p.inner_text(top('.confirm'))
def leave(d): d.p.click(top('#confirm-yes')); d.p.wait_for_selector('.auth')
def reset_link(d, email, pw='fresh-Pass-88'):  # by the link Firebase would email
    urllib.request.urlopen(urllib.request.Request(URL + 'api/forgot', json.dumps({'email': email}).encode(), {'Content-Type': 'application/json', 'Origin': URL.rstrip('/')})); mail = json.loads(urllib.request.urlopen(f'http://localhost:{PORT + 5}/mails').read())
    d.p.goto(URL.rstrip('/') + mail[-1]['link']); d.p.wait_for_selector('#auth-pw'); d.p.fill('#auth-pw', pw); d.p.click('form.auth button[type=submit]')
def same(*ds): return len({json.dumps(sorted(d.log())) for d in ds}) == 1
def ids_once(d): i = [x[0] for x in d.log()]; return len(i) == len(set(i))

def A(b):
    a, c = pair(b, 'a'); a.eat('breakfast'); a.sync(); c.eat('lunch'); c.sync(); settle(a, c)
    ok('A. breakfast and lunch from two devices are both kept', a.names() == c.names() == ['breakfast', 'lunch'] and [x[1] for x in a.account()] and sorted(x[1] for x in a.account()) == ['breakfast', 'lunch'], (a.names(), c.names(), a.account()))
    a.p.click('#tab-water'); a.p.locator('[data-act=addWater]').first.click(); a.sync(); c.p.click('#tab-water'); c.p.locator('[data-act=addWater]').nth(1).click(); c.sync(); settle(a, c)
    ok('A. water from both too', all(d.p.evaluate("Object.values(Qoot.state.days).flatMap(d => d.water).length") == 2 for d in (a, c)))
    a.end(); c.end()
def B(b):
    a, c = pair(b, 'b', seed=['eggs']); i = a.log()[0][0]; a.edit('eggs', 44); a.sync(); c.eat('dates'); c.sync(); settle(a, c)
    ok('B. an edit here and an addition there are both kept', same(a, c) and [i, 'eggs', 44] in a.log() and a.names() == ['dates', 'eggs'] and len(a.account()) == 2, (a.log(), c.log())); ok('B. no conflict is reported for it', a.conflicts() == c.conflicts() == [], a.conflicts()); a.end(); c.end()
def C(b):
    a, c = pair(b, 'c', seed=['toast', 'milk']); a.remove('toast'); a.sync(); c.eat('rice'); c.sync(); settle(a, c)
    ok('C. a deleted meal stays deleted when an older device syncs', a.names() == c.names() == ['milk', 'rice'] and 'toast' not in json.dumps(a.server()), (a.names(), c.names()))
    c.cut(); c.eat('late'); a.remove('milk'); a.sync(); c.back(); c.reload(); settle(a, c)
    ok('C. and when that device was offline', a.names() == c.names() == ['late', 'rice'], (a.names(), c.names())); a.end(); c.end()
def D(b):
    a, c = pair(b, 'd', seed=['soup']); i = a.log()[0][0]; a.edit('soup', 11); a.sync(); c.edit('soup', 99); c.sync(); settle(a, c)
    now = a.log(); cf = a.conflicts(); both = {now[0][2]} | {round(x['mine']['per']['p']) for x in cf if x.get('mine')}
    ok('D. two edits of one meal: one is shown, the other is kept to recover', same(a, c) and len(now) == 1 and now[0][0] == i and both == {11, 99} and len(cf) == 1 and c.conflicts() == cf, (now, cf))
    a.home(); bar = a.p.locator('#conflict-bar').count(); ok('D. the person is told', bar == 1)
    if bar:
        a.p.click('#conflict-bar [data-act=openConflicts]'); other = ({11, 99} - {now[0][2]}).pop(); a.p.locator(top('[data-act=cfUse]')).first.click(); a.p.wait_for_selector('.layer', state='detached'); a.sync(); settle(a, c)
        ok('D. choosing the other version applies it everywhere', same(a, c) and a.log() == [[i, 'soup', other]] and a.conflicts() == c.conflicts() == [], (a.log(), c.log(), a.conflicts()))
    a.remove('soup'); a.sync(); c.edit('soup', 55); c.sync(); settle(a, c)
    ok('D. edited here, deleted there: the edit is kept, and reported', a.log() == c.log() == [[i, 'soup', 55]] and len(a.conflicts()) == 1, (a.log(), a.conflicts())); a.end(); c.end()
def E(b):
    now = time.time(); a = Device(b, 'e@t.io', True, clock=now - 48 * 3600); c = Device(b, 'e@t.io')
    a.cut(); a.eat('offline-1'); a.p.wait_for_timeout(500); a.p.reload(); a.p.wait_for_selector('.week'); a.eat('offline-2')  # survives a refresh with no connection
    for x in ('day-1', 'day-2'): c.eat(x)
    c.sync(); a.p.clock.set_system_time(now) if hasattr(a.p.clock, 'set_system_time') else None
    a.p.close(); a.back(); a.p = a.c.new_page(); a.p.goto(URL); a.p.wait_for_selector('.week'); a.sync(); settle(c, a)  # and closing the app
    ok('E. two days offline: everything from both is kept', same(a, c) and a.names() == ['day-1', 'day-2', 'offline-1', 'offline-2'] and ids_once(a), (a.names(), c.names())); a.end(); c.end()
    x = Device(b, 'e2@t.io', True, clock=now - 400 * 86400); y = Device(b, 'e2@t.io', clock=now + 400 * 86400); y.eat('future'); y.sync(); x.eat('past'); x.sync(); settle(x, y)
    ok('E. clocks a year wrong either way lose nothing', same(x, y) and x.names() == ['future', 'past'], (x.names(), y.names())); x.end(); y.end()
def F(b):
    a, c = pair(b, 'f', seed=['base']); n = [0]
    def lose(r):
        if r.request.method == 'PUT' and n[0] < 2: n[0] += 1; r.fetch(); r.abort()
        else: r.continue_()
    a.c.route('**/api/data/**', lose); a.eat('once'); a.p.wait_for_timeout(2600); arrived = [x[1] for x in c.account()]; c.eat('between'); c.sync(); a.p.reload(); a.p.wait_for_selector('.week'); a.sync(); settle(a, c)
    ok('F. saved on the server but the answer was lost: no duplicate, nothing lost', n[0] >= 1 and 'once' in arrived and same(a, c) and a.names() == ['base', 'between', 'once'] and ids_once(a) and a.conflicts() == [], (n, arrived, a.names(), a.conflicts())); a.end(); c.end()
def F2(b):  # the answer is lost, then each side deletes what was in it
    a, c = pair(b, 'f2', seed=['base']); lost = [0]
    def lose(r):
        if r.request.method == 'PUT' and not lost[0]: lost[0] = 1; r.fetch(); r.abort()
        else: r.abort() if r.request.method == 'PUT' else r.continue_()
    a.c.route('**/api/data/**', lose); a.eat('ghost-one'); a.p.wait_for_timeout(2300); a.cut(); a.eat('ghost-two'); a.remove('ghost-one'); c.reload(); arrived = 'ghost-one' in c.names(); a.c.unroute('**/api/data/**'); a.back(); a.reload(); settle(a, c)
    ok('F. deleted here after its lost answer: stays deleted', arrived and same(a, c) and a.names() == ['base', 'ghost-two'], (arrived, a.names(), c.names()))
    lost[0] = 0; a.c.route('**/api/data/**', lose); a.eat('ghost-three'); a.p.wait_for_timeout(2300); c.reload(); arrived = 'ghost-three' in c.names(); c.remove('ghost-three'); c.sync(); a.c.unroute('**/api/data/**'); a.reload(); settle(a, c)
    ok('F. deleted elsewhere after its lost answer: stays deleted', arrived and same(a, c) and a.names() == ['base', 'ghost-two'], (arrived, a.names(), c.names())); a.end(); c.end()
def G(b):
    a = Device(b, 'g1@t.io', True); a.eat('mine'); a.sync(); Device(b, 'g2@t.io', True).end()
    a.c.route('**/api/data/**', lambda r: r.abort()); a.eat('unsent'); a.p.wait_for_timeout(1800); a.c.clear_cookies(); a.p.reload(); a.p.wait_for_selector('.auth'); a.c.unroute('**/api/data/**')
    a.sign_in('g2@t.io'); a.eat('theirs'); a.sync(); ok('G. the second person sees and sends only their own', a.names() == ['theirs'] and [x[1] for x in a.account()] == ['theirs'], (a.names(), a.account()))
    a.p.click('#tab-settings'); a.p.click('#logout-btn'); a.p.click(top('#confirm-yes')); a.p.wait_for_selector('.auth'); a.sign_in('g1@t.io'); a.sync()
    ok('G. the first person\'s unsent change comes back to them alone', a.names() == ['mine', 'unsent'] and sorted(x[1] for x in a.account()) == ['mine', 'unsent'], (a.names(), a.account())); a.end()
def M(b):  # an update from 2.7.0, which kept other notes on the device
    a, c = pair(b, 'm', seed=['stay', 'drop', 'change'])
    old = "([u, dirty]) => { const s = JSON.parse(localStorage.getItem('qoot:v1')); const uid = s._sync.rec.uid; delete s._sync; delete s.conflicts; localStorage.setItem('qoot:v1', JSON.stringify(s)); localStorage.setItem('qoot:cloud', JSON.stringify({ uid, base: u, dirty, wipe: false })); }"
    uid = a.p.evaluate("JSON.parse(localStorage.getItem('qoot:acct')).id"); ids = dict(sql('SELECT id, u FROM docs WHERE user_id = ?', uid)); day = [i for i in ids if i[0] == 'd'][0]
    a.c.route('**/api/data/**', lambda r: r.abort()); a.remove('drop'); a.edit('change', 77); a.eat('unsent')
    for d, dirty in ((a, [day]), (c, [])): d.p.goto(URL + 'manifest.webmanifest'); d.p.evaluate(old, [ids, dirty])  # with the app closed
    a.c.unroute('**/api/data/**')
    for d in (a, c): d.p.goto(URL); d.p.wait_for_selector('.week'); d.sync()
    c.eat('after'); c.sync(); settle(a, c)
    ok('M. updating from 2.7.0 keeps what was unsent: an addition, an edit and a deletion', same(a, c) and a.names() == ['after', 'change', 'stay', 'unsent'] and [77] == [x[2] for x in a.log() if x[1] == 'change'] and a.conflicts() == [] and a.p.evaluate("localStorage.getItem('qoot:cloud')") is None, (a.log(), c.names(), a.conflicts())); a.end(); c.end()
def N(b):  # a form is open here when another device's change arrives
    a, c = pair(b, 'n', seed=['fish']); c.eat('elsewhere'); c.sync(); a.eat('quick'); a.open('fish'); a.p.fill(top('#qk-p'), '61'); a.p.wait_for_timeout(2600)
    kept = a.p.input_value(top('#qk-p')) == '61' and 'elsewhere' not in a.names(); a.p.fill(top('#qk-k'), ''); a.p.click(top('#qk-go')); a.p.wait_for_selector('.layer', state='detached'); a.sync(); settle(a, c)
    ok('N. an open form is left alone, then everything is merged', kept and same(a, c) and a.names() == ['elsewhere', 'fish', 'quick'] and [61] == [x[2] for x in a.log() if x[1] == 'fish'] and a.conflicts() == [], (kept, a.log())); a.end(); c.end()
def L(b):  # two tabs, one of them signs in as someone else
    a = Device(b, 'l1@t.io', True); a.eat('first-person'); a.sync(); Device(b, 'l2@t.io', True).end(); t2 = Device(b, '', ctx=a.c); t2.sync()
    a.c.route('**/js/none', lambda r: r.continue_()); t2.p.evaluate("fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'l2@t.io', password: '%s' }) }).then(r => r.status)" % PW)
    a.eat('typed-after'); a.p.wait_for_timeout(2500); other = Device(b, 'l2@t.io'); ok('L. a tab left open on one account sends nothing to the other', other.names() == [] and other.account() == [], other.account()); other.end()
    a.p.wait_for_selector('.auth'); a.sign_in('l1@t.io'); a.sync(); ok('L. and its last change is still there for its owner', a.names() == ['first-person', 'typed-after'] and len(a.account()) == 2, a.names()); a.end()
def H(b):
    a = Device(b, 'h@t.io', True); a.eat('start'); a.sync(); t2 = Device(b, '', ctx=a.c); t2.sync(); a.p.wait_for_timeout(500)
    w0 = a.p.evaluate("localStorage.getItem('qoot:v1')"); n = [0]; [q.on('request', lambda r: n.__setitem__(0, n[0] + ('/api/' in r.url))) for q in (a.p, t2.p)]; a.p.wait_for_timeout(2500)
    ok('H. two idle tabs stay idle: no writes, no requests', w0 == a.p.evaluate("localStorage.getItem('qoot:v1')") and n[0] == 0, n)
    a.eat('tab-one'); t2.eat('tab-two'); a.sync(); t2.sync(); a.reload(); t2.reload()
    ok('H. two tabs: both additions are kept', same(a, t2) and a.names() == ['start', 'tab-one', 'tab-two'], (a.names(), t2.names()))
    a.cut(); a.eat('off-one'); t2.eat('off-two'); a.remove('start'); a.p.wait_for_timeout(300); a.p.close(); t2.p.close(); a.back(); a.p = a.c.new_page(); a.p.goto(URL); a.p.wait_for_selector('.week'); a.sync()
    ok('H. two tabs offline, then both closed: kept, and the deletion too', a.names() == ['off-one', 'off-two', 'tab-one', 'tab-two'] and [x[1] for x in a.account()] and sorted(x[1] for x in a.account()) == a.names(), a.names()); a.end()
def I(b):
    a, c, d = pair(b, 'i', 3, ['shared']); [x.cut() for x in (a, c, d)]; a.eat('one'); c.eat('two'); c.edit('shared', 70); d.eat('three')
    for x in (a, c, d): x.back(); x.reload()
    settle(a, c, d); ok('I. three devices end the same, with everything', same(a, c, d) and a.names() == ['one', 'shared', 'three', 'two'] and sorted(map(list, a.account())) == sorted(a.log()) and [70] == [x[2] for x in a.log() if x[1] == 'shared'], (a.names(), c.names(), d.names()))
    a.p.click('#tab-home'); a.p.click('#weight-tile'); a.p.fill(top('#wt-in'), '80'); a.p.keyboard.press('Enter'); a.sync(); c.eat('four'); c.sync(); settle(a, c, d); w = [x.p.evaluate("Object.values(Qoot.state.days).map(d => d.weight).filter(Boolean)") for x in (a, c, d)]
    ok('I. a weight on one and a meal on another, same day', w == [[80]] * 3 and all('four' in x.names() for x in (a, c, d)), w); [x.end() for x in (a, c, d)]
def J(b):
    a, _ = pair(b, 'j', seed=['kept']); before = a.account(); doc = [i for i in a.server() if i[0] == 'd'][0]
    r = a.p.evaluate("([id]) => fetch('/api/data/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v: 1, u: Date.now() + 1e9, data: { days: {} } }) }).then(r => r.status)", [doc]); x = a.p.evaluate("([id]) => fetch('/api/data/' + id, { method: 'DELETE' }).then(r => r.status)", [doc])
    ok('J. an older app cannot overwrite or delete what is there', r >= 400 and x >= 400 and a.account() == before, (r, x)); a.end(); _.end()
def K(b):  # erase everything, and a server that lost a file
    a, c = pair(b, 'k', seed=['old']); c.cut(); a.p.click('#tab-settings'); a.p.locator('[data-act=reset]').click(); a.p.click(top('#confirm-yes')); a.p.wait_for_timeout(2500); c.back(); c.p.reload(); c.p.wait_for_timeout(2500)
    ok('K. erasing everything reaches the other device and stays erased', 'old' not in c.p.evaluate('JSON.stringify(Qoot.state.days)') and 'old' not in json.dumps(c.p.evaluate("fetch('/api/data').then(r => r.json())"))); a.end(); c.end()
    a, c = pair(b, 'k2', seed=['precious'])
    sql("DELETE FROM docs WHERE data LIKE '%precious%'")
    settle(a, c); ok('K. a file lost on the server is not taken for a deletion', a.names() == c.names() == ['precious'] and [x[1] for x in a.account()] == ['precious'], (a.names(), a.account())); a.end(); c.end()

PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
def P(b):  # photos live on the device only
    a = Device(b, 'p1@t.io', True); Device(b, 'p2@t.io', True).end(); a.eat('with-photo'); a.sync(); plain = ask_out(a); more = a.p.locator(top('[data-act=exportFile]')).count(); a.p.click(top('[data-act=confirmNo]')); a.p.wait_for_selector('.layer', state='detached')
    ok('P. no photos: the sign-out question says nothing about them', 'الصور' not in plain and more == 0, plain)
    def bring(text): a.p.click('#tab-settings'); a.p.click('[data-act=importData]'); a.p.fill(top('#imp-text'), text); a.p.click(top('#imp-do')); a.p.wait_for_selector('.layer', state='detached'); a.p.wait_for_timeout(300)
    s = a.p.evaluate('JSON.parse(JSON.stringify(Qoot.state))'); s['photos'] = {'ph_one': PNG}; [e.update(photo='ph_one') for d in s['days'].values() for e in d['log']]; bring(json.dumps(s)); a.sync()
    stored = lambda: a.p.evaluate("new Promise(r => { const q = indexedDB.open('qoot'); q.onsuccess = () => { const g = q.result.transaction('photos').objectStore('photos').getAllKeys(); g.onsuccess = () => { r(g.result); q.result.close(); }; }; })")
    said = ask_out(a); save = a.p.locator(top('[data-act=exportFile]')); there = save.count(); ok('P. signing out says how many photos go, and offers a backup first', 'الصور' in said and '1' in said and there == 1, said)
    if there:
        with a.p.expect_download() as dl: save.click()
        kept = pathlib.Path(dl.value.path()).read_text('utf-8'); ok('P. the backup holds the photo, and the question is still open', json.loads(kept)['photos'] == {'ph_one': PNG} and a.p.locator(top('#confirm-yes')).count() == 1)
    had = stored(); leave(a); ok('P. signing out still clears photos from the device', had == ['ph_one'] and stored() == [], (had, stored()))
    a.sign_in('p1@t.io')
    if there: bring(kept); ok('P. and the backup brings the photo back', stored() == ['ph_one'] and a.p.evaluate("Object.values(Qoot.state.days).flatMap(d => d.log).map(e => e.photo)") == ['ph_one'])
    expire(a, 'unsent'); a.sign_in('p2@t.io'); other = ask_out(a); a.p.click(top('[data-act=confirmNo]')); a.p.wait_for_selector('.layer', state='detached')
    with a.p.expect_download() as dl: a.p.click('#export-file')
    ok("P. another person is not told of the first one's photos, nor given them", stored() == ['ph_one'] and 'الصور' not in other and json.loads(pathlib.Path(dl.value.path()).read_text('utf-8'))['photos'] == {}, other); a.end()
def Q(b):  # the browser has no room left
    a = Device(b, 'q@t.io', True); a.eat('one'); a.sync(); a.cut()
    a.p.evaluate("() => { let s = 'x'.repeat(1 << 20), i = 0; while (s.length > 1) { try { localStorage.setItem('fill' + i++, s); } catch (e) { s = s.slice(s.length / 2); } } }")
    a.eat('two-' + 'y' * 30); said = a.p.inner_text('#toast'); a.p.wait_for_timeout(2600); a.p.click('#tab-water'); bar = a.p.locator('#store-bar').count()
    ok('Q. storage full: the message after adding says it was not saved here', 'تعذّر الحفظ في هذا الجهاز' in said, said); ok('Q. and a notice stays, on every tab', bar == 1 and a.p.is_visible('#store-bar'))
    a.p.evaluate("Object.keys(localStorage).filter(k => k.startsWith('fill')).forEach(k => localStorage.removeItem(k))"); a.p.locator('[data-act=addWater]').first.click(); a.p.wait_for_timeout(200); gone = a.p.locator('#store-bar').count() == 0; said = a.p.inner_text('#toast')
    ok('Q. it goes once a save works', gone and 'لا يسمح' not in said, said); a.p.reload(); a.p.wait_for_selector('.week'); ok('Q. and that save holds everything', a.names() == ['one', 'two-' + 'y' * 30], a.names()); a.end()
def R(b):  # something else is asked for while a save hangs
    def hold(d, held): d.c.route('**/api/data/**', lambda r: held.append(r) if r.request.method == 'PUT' and not held else r.continue_())
    a = Device(b, 'r@t.io', True); a.eat('secret'); a.sync(); held = []; hold(a, held); a.eat('last'); a.p.wait_for_timeout(1900); erase(a); a.p.wait_for_timeout(500); busy = len(held); held[0].continue_(); a.p.wait_for_timeout(2500)
    ok('R. "delete all" during a save erases the account', busy == 1 and not any(d.get('data') for d in a.server().values()), a.server())
    setup(a); a.eat('new-life'); a.p.wait_for_timeout(3000); ok('R. and later saves arrive', [x[1] for x in a.account()] == ['new-life'], (a.account(), a.p.evaluate('Qoot.cloud'))); a.end()
    x = Device(b, 'r3@t.io', True); x.eat('theirs'); x.sync(); x.end(); a = Device(b, 'r2@t.io', True); held = []; hold(a, held); a.eat('mine'); a.p.wait_for_timeout(1900); ask_out(a); leave(a)
    a.p.fill('#auth-email', 'r3@t.io'); a.p.fill('#auth-pw', PW); a.p.click('form.auth button[type=submit]'); a.p.wait_for_timeout(4000); now = a.p.evaluate('[Qoot.cloud.state, Qoot.state.onboarded]')
    ok("R. the next person's data comes although the save before them still hangs", len(held) == 1 and now == ['on', True] and a.names() == ['theirs'], (len(held), now, a.names())); held[0].abort(); a.end()
def T(b):  # a tour started from the sign-in page, then a password-reset link
    a = Device(b, 't@t.io', True); Device(b, 't2@t.io', True).end(); a.eat('sent'); a.sync(); aside = lambda: a.p.evaluate("localStorage.getItem('qoot:aside')")
    def tour(): a.p.click('[data-act=demo]'); a.p.wait_for_selector('.demo-bar')
    expire(a, 'unsent'); tour(); reset_link(a, 't@t.io'); a.p.wait_for_selector('.week'); a.sync()
    ok('T. the tour, then a reset link: the unsent meal is back and sent', a.names() == ['sent', 'unsent'] and [x[1] for x in sorted(a.account(), key=lambda x: x[1])] == ['sent', 'unsent'] and a.conflicts() == [] and aside() is None, (a.names(), a.account(), a.conflicts()))
    expire(a, 'unsent-2'); tour(); reset_link(a, 't2@t.io'); a.p.wait_for_selector('.week'); a.sync(); ok("T. someone else's link: they see only their own", a.names() == [] and a.account() == [], a.names())
    ask_out(a); leave(a); a.p.fill('#auth-email', 't@t.io'); a.p.fill('#auth-pw', 'fresh-Pass-88'); a.p.click('form.auth button[type=submit]'); a.p.wait_for_selector('.week'); a.sync(); ok('T. and the first person finds the unsent meal again', a.names() == ['sent', 'unsent', 'unsent-2'], a.names()); a.end()
def U(b):  # a big account on a slow connection, on a device that never saw it
    a = Device(b, 'u@t.io', True); a.eat('real'); a.sync(); uid = a.p.evaluate("JSON.parse(localStorage.getItem('qoot:acct')).id"); a.end()
    for m in range(1, 13):
        for h, r in (('a', range(1, 16)), ('b', range(16, 29))):
            t = json.dumps({'days': {f'2024-{m:02d}-{d:02d}': {'log': [{'id': f'{m}-{d}-{i}', 't': 1, 'type': 'lunch', 'kind': 'quick', 'name': 'meal ' + 'x' * 200, 'qty': 1, 'per': {'k': 100, 'p': 1, 'f': 1, 'c': 1}} for i in range(15)], 'water': [], 'workouts': [], 'weight': None, 'burn': None, 'steps': None, 'eod': None} for d in r}})
            sql('INSERT INTO docs(user_id, id, r, u, size, w, data) VALUES(?,?,?,?,?,?,?)', uid, f'd2024-{m:02d}{h}', '1-aa', 1, len(t), '[]', t)
    x = Device(b, None, blank=True); p = x.p; have = []
    def slow(r):
        have.append(len(json.loads(r.request.headers.get('x-qoot-have', '{}')))); time.sleep(3)
        r.fulfill(status=200, content_type='application/json', body='{"docs":[') if len(have) == 4 else r.continue_()  # the connection drops halfway through an answer
    x.c.route('**/api/data', slow); p.fill('#auth-email', 'u@t.io'); p.fill('#auth-pw', PW); p.click('form.auth button[type=submit]'); p.wait_for_timeout(2000)
    view = lambda: p.evaluate("[!!document.querySelector('#acct-load'), !!document.querySelector('#ob-start'), !!document.querySelector('[data-act=loadAgain]')]")
    ok('U. while the account loads, it says so, and shows no new-user setup', view() == [True, False, False], view())
    end = time.time() + 20
    while time.time() < end and p.evaluate('Qoot.cloud.state') != 'fail': p.wait_for_timeout(200)
    ok('U. a failed load says so too, with a way to try again', view() == [True, False, True], view()); got = len(have)
    if view()[2]: p.click('[data-act=loadAgain]')
    end = time.time() + 45
    while time.time() < end and not p.evaluate('Qoot.state.onboarded'): p.wait_for_timeout(300)
    ok('U. it loads whole though the parts take longer than one limit', p.evaluate('[Qoot.state.onboarded, Object.keys(Qoot.state.days).length]') == [True, 12 * 28 + 1] and len(have) * 3 > 15, (have, p.evaluate('Object.keys(Qoot.state.days).length')))
    ok('U. and what had arrived before the failure is not asked for again', got == 4 and len(have) > 4 and have[4] >= have[3] > have[2] > have[1] > have[0] == 0, have); x.end()
    x = Device(b, None, blank=True); p = x.p; x.c.route('**/api/data', lambda r: r.abort()); p.fill('#auth-email', 'u@t.io'); p.fill('#auth-pw', PW); p.click('form.auth button[type=submit]'); p.wait_for_timeout(1500); p.click('[data-act=loadSkip]'); setup(x); x.eat('meanwhile')
    x.c.unroute('**/api/data'); x.reload(); ok('U. going on without waiting: both are there once it loads', p.evaluate("[Object.keys(Qoot.state.days).length, JSON.stringify(Qoot.state).includes('meanwhile')]") == [12 * 28 + 1, True]); x.end()
def U2(b):  # what the loading page says, and what comes after it
    x = Device(b, None, blank=True); p = x.p; held = []; x.c.route('**/api/data', lambda r: held.append(r)); p.click('[data-act=authMode][data-v=signup]'); p.fill('#auth-email', 'u2@t.io'); p.fill('#auth-pw', PW); p.click('form.auth button[type=submit]')
    p.wait_for_selector('#ob-start, #acct-load'); ok('U. a new account has nothing to load, and says nothing about it', p.locator('#acct-load').count() == 0); [r.abort() for r in held]; x.end()
    a = Device(b, 'u3@t.io', True); a.eat('real'); a.sync(); a.end(); x = Device(b, None, blank=True); p = x.p; held = []; n = []
    x.c.route('**/api/data', lambda r: (n.append(1), r.abort() if len(n) == 1 else held.append(r))); p.fill('#auth-email', 'u3@t.io'); p.fill('#auth-pw', PW); p.click('form.auth button[type=submit]'); p.wait_for_selector('[data-act=loadAgain]')
    end = time.time() + 9
    while time.time() < end and not held: p.wait_for_timeout(100)
    said = p.inner_text('#acct-load'); ok('U. when it tries again by itself, the page says it is loading', 'جارٍ تحميل' in said and p.locator('[data-act=loadAgain]').count() == 0, said)
    p.click('[data-act=loadSkip]'); setup(x); late = 'ما زال تحميل' in p.inner_text('#view'); held[0].continue_(); x.until("JSON.stringify(Qoot.state).includes('real')"); p.wait_for_timeout(300)
    ok('U. started without waiting: the home page says more is coming, until it is there', late and 'ما زال تحميل' not in p.inner_text('#view') and x.names() == ['real'], (late, x.names())); x.end()
def W(b):  # "delete all data" with no connection
    a, c = pair(b, 'w'); a.p.evaluate("Qoot.state.days['2025-01-05'] = { log: [{ id: 'jan', t: 1, type: 'lunch', kind: 'quick', name: 'january', qty: 1, per: { k: 9, p: 1, f: 1, c: 1 } }], water: [], workouts: [], weight: null, burn: null, steps: null }"); a.eat('old'); a.sync(); c.reload()
    a.cut(); erase(a); setup(a); a.eat('a-after'); said = ask_out(a); a.p.click(top('[data-act=confirmNo]')); a.p.wait_for_selector('.layer', state='detached'); ok('W. signing out before the account is erased says that everything stays in it', 'لم يكتمل حذف' in said, said)
    c.eat('c-after'); c.sync(); a.back(); a.reload(); settle(a, c)
    ok('W. what another device logged since is kept, and what was erased is gone', same(a, c) and a.names() == ['a-after', 'c-after'] and sorted(x[1] for x in a.account()) == a.names() and 'january' not in json.dumps(a.server()), (a.names(), c.names(), a.account())); a.end(); c.end()
    a, c = pair(b, 'w2', seed=['old']); a.cut(); erase(a); a.p.wait_for_timeout(300); a.back(); a.p.evaluate("window.dispatchEvent(new Event('online'))"); a.p.wait_for_timeout(2500)
    ok('W. nothing new elsewhere: the account is erased as soon as it can be reached', not any(d.get('data') for d in a.server().values()), a.server()); a.end(); c.end()
    a, c = pair(b, 'w3', seed=['old']); c.eat('unseen'); c.sync(); erase(a); a.p.wait_for_timeout(2500); ok('W. with a connection, all that is in the account goes, seen here or not', not any(d.get('data') for d in a.server().values()), a.server()); a.end(); c.end()
    a = Device(b, 'w4@t.io', True); a.eat('kept'); a.sync(); a.cut(); erase(a); a.p.goto('about:blank'); a.back(); a.p.goto(URL + 'manifest.webmanifest')
    a.p.evaluate("() => { const s = JSON.parse(localStorage.getItem('qoot:v1')); s._sync.rec = { uid: s._sync.rec.uid, docs: {}, wipe: true }; localStorage.setItem('qoot:v1', JSON.stringify(s)); }"); a.p.goto(URL); a.p.wait_for_selector('.week'); a.sync()
    ok('W. an erasure left waiting by an older version, with no note of what it meant, erases nothing', a.names() == ['kept'] and [x[1] for x in a.account()] == ['kept'], a.names()); a.end()
def tab(ctx, page): d = Device.__new__(Device); d.own = False; d.c = ctx; d.p = page; return d
def names(d): return sorted(x[1] for x in d.account())
def photos(d): return d.p.evaluate("new Promise(r => { const q = indexedDB.open('qoot'); q.onsuccess = () => { const g = q.result.transaction('photos').objectStore('photos').getAllKeys(); g.onsuccess = () => { r(g.result); q.result.close(); }; }; })")
def bring(d, text): d.p.click('#tab-settings'); d.p.click('[data-act=importData]'); d.p.fill(top('#imp-text'), text); d.p.click(top('#imp-do')); d.p.wait_for_selector('.layer', state='detached'); d.p.wait_for_timeout(300)
def blank(b, email):  # a first visit left at the sign-in page, then a second tab signs in, saves one meal, and closes with another unsent
    c = b.new_context(reduced_motion='reduce', viewport={'width': 390, 'height': 844}); c.set_default_timeout(9000); t1 = c.new_page(); t1.on('pageerror', lambda e: errors.append(str(e))); t1.goto(URL); t1.wait_for_selector('.auth'); t1.wait_for_timeout(500)
    t2 = c.new_page(); t2.goto(URL); d = tab(c, t2); d.sign_in(email, True); d.eat('sent'); d.sync(); c.set_offline(True); d.eat('unsent'); t2.wait_for_timeout(2500); t2.close(); return tab(c, t1)
def V(b):  # a tab opened before there was any data here
    a = blank(b, 'v1@t.io'); a.c.set_offline(False); a.p.wait_for_timeout(4000)
    if a.p.locator('.auth').count(): a.sign_in('v1@t.io')
    a.sync(); ok('V. a tab left at the sign-in page does not write over what another one saved', a.names() == names(a) == ['sent', 'unsent'], (a.names(), names(a))); a.c.close()
    Device(b, 'v3@t.io', True).end(); a = blank(b, 'v2@t.io'); a.c.clear_cookies(); a.c.set_offline(False); a.p.wait_for_timeout(1500); a.sign_in('v3@t.io'); a.sync(); other = a.names(); ask_out(a); leave(a); a.sign_in('v2@t.io'); a.sync()
    ok('V. nor when someone else signs in there', other == [] and a.names() == names(a) == ['sent', 'unsent'], (other, a.names(), names(a))); a.c.close()
def V2(b):  # two tabs, and an answer that arrives late
    a = Device(b, 'v4@t.io', True); a.eat('base'); a.sync(); c = Device(b, 'v4@t.io'); t = Device(b, '', ctx=a.c); t.sync(); a.cut(); a.eat('mine'); t.eat('mine2'); a.p.wait_for_timeout(2500); c.eat('from-c'); c.sync(); held = []
    t.p.route('**/api/data', lambda r: held.append((r, r.fetch())) if r.request.method == 'GET' and not held else r.continue_()); a.back(); a.p.wait_for_timeout(4000); r, x = held[0]; r.fulfill(response=x); t.p.wait_for_timeout(1000)
    a.eat('next'); a.p.wait_for_timeout(3000); settle(a, c); all4 = ['base', 'from-c', 'mine', 'mine2', 'next']; ok('V. an older answer in one tab does not undo what another tab saved', a.names() == c.names() == names(a) == all4, (a.names(), c.names(), names(a))); a.end(); c.end()
def V3(b):  # a form is open as the connection returns
    a = Device(b, 'v5@t.io', True); a.eat('one'); a.sync(); a.cut(); a.eat('two'); a.p.wait_for_timeout(2500); a.home(); a.p.locator('#fab, [data-act=openAdd]').first.click(); a.p.click(top('[data-act=addTab][data-v=manual]')); a.p.fill(top('#qk-name'), 'three')
    a.back(); a.p.wait_for_timeout(2500); [a.p.fill(top('#qk-' + k), str(v)) for k, v in (('p', 1), ('f', 5), ('c', 30))]; a.p.click(top('#qk-go')); a.p.wait_for_selector('.layer', state='detached')
    end = time.time() + 8
    while time.time() < end and len(names(a)) < 3: a.p.wait_for_timeout(300)
    ok('V. what was typed as the connection returned is sent, without a reload', names(a) == ['one', 'three', 'two'], names(a)); a.end()
    a = Device(b, 'v6@t.io', True); a.eat('one'); a.sync(); n = []; a.c.route('**/api/data/**', lambda r: (n.append(1), r.fulfill(status=200, content_type='application/json', body='{"ok":tr') if len(n) == 1 and (r.fetch() or 1) else r.continue_())); a.eat('two'); a.p.wait_for_timeout(9000); a.sync()
    ok('V. an answer cut short is not taken for a save', a.names() == names(a) == ['one', 'two'], (a.names(), names(a))); a.end()
def V4(b):  # signing out: photos, a server that hangs, no room, another tab
    Device(b, 'v8@t.io', True).end(); a = Device(b, 'v7@t.io', True); a.eat('meal'); a.sync(); s = a.p.evaluate('JSON.parse(JSON.stringify(Qoot.state))'); s['photos'] = {'ph_one': PNG}; [e.update(photo='ph_one') for d in s['days'].values() for e in d['log']]; bring(a, json.dumps(s)); a.sync()
    a.c.clear_cookies(); a.p.reload(); a.sign_in('v8@t.io'); a.sync(); seen = a.names(); ask_out(a); leave(a); a.sign_in('v7@t.io'); ok('V. photos of all that was sent wait too when someone else signs in', seen == [] and photos(a) == ['ph_one'] and a.names() == ['meal'], (seen, photos(a), a.names())); a.end()
    a = Device(b, 'v9@t.io', True); a.eat('private'); a.sync(); a.c.route('**/api/logout', lambda r: None); ask_out(a); a.p.click(top('#confirm-yes')); a.p.wait_for_selector('.auth', timeout=2000); locked = a.p.is_disabled('form.auth [type=submit]'); a.p.close(); a.p = a.c.new_page(); a.p.goto(URL); a.p.wait_for_timeout(2000)
    ok('V. signed out at once though the server hangs, and still after closing the page', locked and a.p.locator('.auth').count() == 1 and 'private' not in a.p.evaluate('JSON.stringify(localStorage)'), locked); a.end()
def V5(b):
    a = Device(b, 'va@t.io', True); a.eat('one'); a.sync(); a.p.evaluate("() => { let s = 'x'.repeat(1 << 20), i = 0; while (s.length > 0) { try { localStorage.setItem('f' + i++, s); } catch (e) { s = s.slice(0, s.length >> 1); } } }")
    ask_out(a); leave(a); a.p.wait_for_timeout(800); a.p.reload(); a.p.wait_for_timeout(2000); ok('V. signing out works with no room left on the device', a.p.locator('.auth').count() == 1 and a.names() == [], a.names()); a.end()
    a = Device(b, 'vb@t.io', True); a.eat('one'); a.sync(); t = Device(b, '', ctx=a.c); t.sync(); first = ask_out(a); a.cut(); t.eat('two'); t.p.wait_for_timeout(500); t.p.close(); a.p.click(top('#confirm-yes')); a.p.wait_for_timeout(500); again = a.p.locator(top('.confirm')); said = again.inner_text() if again.count() else ''
    ok('V. asked again when another tab added something meanwhile', 'لم تُحفظ' not in first and 'لم تُحفظ' in said, (first, said)); a.end()
    a = Device(b, None, blank=True); a.p.click('[data-act=demo]'); a.p.wait_for_selector('.demo-bar'); tour = json.dumps(a.p.evaluate('JSON.parse(JSON.stringify(Qoot.state))')); a.end(); a = Device(b, 'vc@t.io', True); bring(a, tour); a.reload(); ok('V. a backup made during the tour becomes ordinary data', a.p.evaluate('Qoot.state.demo') is False and a.p.locator('[data-act=endDemo]').count() == 0 and len(names(a)) > 0, (a.p.evaluate('Qoot.state.demo'), len(names(a)))); a.end()
def V6(b):  # the server's data is put back to an earlier day
    a = Device(b, 've@t.io', True); a.eat('monday'); a.sync(); old = sql('SELECT user_id, id, r, u, size, w, data FROM docs'); a.eat('tuesday'); a.sync(); sql('DELETE FROM docs'); [sql('INSERT INTO docs(user_id, id, r, u, size, w, data) VALUES(?,?,?,?,?,?,?)', *x) for x in old]; a.reload(); a.p.wait_for_timeout(1500); a.sync()
    ok('V. after the server went back a day, what is newer here is sent again', a.names() == names(a) == ['monday', 'tuesday'], (a.names(), names(a))); a.end()
    a = Device(b, 'vf@t.io', True); a.eat('one'); a.sync(); a.p.evaluate("window.toasts = []; new MutationObserver(() => toasts.push(document.getElementById('toast').innerText)).observe(document.getElementById('toast'), { childList: true })"); a.cut(); erase(a); said = a.p.evaluate('toasts.join()')
    ok('V. all deleted with no connection: the message says the account follows later', 'عند الاتصال' in said, said); a.end()
def V7(b):  # what is kept on the device for whom
    Device(b, 'vh@t.io', True).end(); a = Device(b, 'vg@t.io', True); a.eat('kabsa'); a.sync(); s = a.p.evaluate('JSON.parse(JSON.stringify(Qoot.state))'); [e.update(photo='ph_elsewhere') for d in s['days'].values() for e in d['log']]; bring(a, json.dumps(s)); a.sync()
    a.c.clear_cookies(); a.p.reload(); a.p.wait_for_selector('.auth'); a.p.wait_for_timeout(500); a.sign_in('vh@t.io'); a.sync(); ok('V. all sent, and its photo on another device: nothing stays for the next person', 'kabsa' not in a.p.evaluate('JSON.stringify(localStorage)')); a.end()
    a = Device(b, 'vi@t.io', True); a.eat('sent'); a.sync(); f = a.p.evaluate('JSON.stringify(Qoot.state)'); expire(a, 'unsent'); a.p.click('[data-act=demo]'); a.p.wait_for_selector('.demo-bar'); a.p.click('#tab-settings'); a.p.click('[data-act=importData]'); a.p.fill(top('#imp-text'), f); a.p.click(top('#imp-do')); a.p.wait_for_timeout(800); a.p.reload(); a.sign_in('vi@t.io'); a.sync()
    ok('V. a tour ended by bringing in a backup gives back what it had set aside', 'unsent' in a.names() and 'unsent' in names(a), a.names()); a.end()
    a = Device(b, 'vj@t.io', True); a.eat('one'); a.sync(); t = Device(b, '', ctx=a.c); t.sync(); t.p.route('**/api/data/**', lambda r: r.abort()); a.p.route('**/api/data/**', lambda r: r.abort()); t.eat('secret'); a.p.click('#tab-settings'); a.p.click('[data-act=openDelAcct]'); a.p.fill('#del-pw', PW); a.p.click(top('[type=submit]')); a.p.wait_for_selector('.auth'); a.p.wait_for_timeout(1500)
    ok('V. a deleted account leaves nothing here, whatever another tab had', 'secret' not in a.p.evaluate('JSON.stringify(localStorage)'), a.p.evaluate('Object.keys(localStorage)')); a.end()
def X(b):  # the language is the device's, not part of what is erased
    a, c = pair(b, 'x1', seed=['old']); a.p.click('#tab-settings'); a.p.click('[data-act=lang][data-v=en]'); a.sync(); c.reload(); ok('X. the language reaches the other device', c.p.evaluate('Qoot.state.settings.lang') == 'en')
    erase(a); a.p.wait_for_timeout(2500); ok('X. an English user stays in English after deleting everything', a.p.evaluate('document.documentElement.lang') == 'en' and a.p.evaluate('Qoot.state.settings.lang') == 'en', a.p.evaluate('Qoot.state.settings.lang'))
    # Home may disappear before Playwright sees it when the remote deletion arrives.
    c.p.reload(); c.sync(); c.until("Object.values(Qoot.state.days).every(d => !(d.log || []).length)")
    ok('X. and so does their other device', c.p.evaluate("document.documentElement.lang === 'en' && Qoot.state.settings.lang === 'en'") and not c.names(), c.p.evaluate('Qoot.state.settings.lang')); a.end(); c.end()
def W2(b):  # an erasure still waiting to be sent when the session ends
    Device(b, 'w6@t.io', True).end(); a = Device(b, 'w5@t.io', True)
    def wait_out(): a.sync(); a.cut(); erase(a); a.p.goto('about:blank'); a.c.clear_cookies(); a.back(); a.p.goto(URL); a.p.wait_for_selector('.auth')
    def erased(): a.p.wait_for_selector('#ob-start'); a.p.wait_for_timeout(2500); return not any(d.get('data') for d in a.server().values())
    a.eat('old'); wait_out(); a.sign_in('w6@t.io'); ask_out(a); leave(a); a.p.fill('#auth-email', 'w5@t.io'); a.p.fill('#auth-pw', PW); a.p.click('form.auth button[type=submit]'); ok('W. an erasure waiting to be sent is not dropped when someone else signs in first', erased(), a.server())
    setup(a); a.eat('older'); wait_out(); a.p.click('[data-act=demo]'); a.p.wait_for_selector('.demo-bar'); reset_link(a, 'w5@t.io'); ok('W. nor by the tour', erased(), a.server()); a.end()

def W3(b):
    a, c = pair(b, 'w7', seed=['old']); p = a.p
    p.click('#tab-settings'); p.click('[data-act=reset]')
    c.eat('newer'); c.sync()
    # Offline at confirmation, but the deferred request can already reach the server.
    p.evaluate("Object.defineProperty(navigator,'onLine',{value:false, configurable:true})")
    ok('W3. offline at confirmation while sync still says on', p.evaluate("!navigator.onLine && Qoot.cloud.state === 'on'"))
    with p.expect_response('**/api/data') as read:
        p.click(top('#confirm-yes'))
    p.evaluate("delete navigator.onLine")
    said = p.inner_text('#toast')
    ok('W3. reset says the account will be erased on reconnect', 'عند الاتصال' in said, said)
    a.sync()
    ok('W3. newer edits on the other device survive immediate reconnect', read.value.ok and 'newer' in names(a))
    a.end(); c.end()

def V8(b, other=False):
    if other: Device(b, 'second@t.io', True).end()
    a = Device(b, 'vk@t.io', True); a.eat('sent'); a.sync(); p = a.p
    backup = p.evaluate('JSON.stringify(Qoot.state)'); expire(a, 'unsent')
    p.click('[data-act=demo]'); p.wait_for_selector('.demo-bar')
    aside = p.evaluate("localStorage.getItem('qoot:aside')")
    bring(a, backup); p.reload(); p.wait_for_selector('.auth')
    p.evaluate("""() => {
        const save = Storage.prototype.setItem;
        window.heldFailed = false;
        Storage.prototype.setItem = function(key, value) {
            if (this === localStorage && key === 'qoot:held') {
                window.heldFailed = true;
                throw new DOMException('full', 'QuotaExceededError');
            }
            return save.call(this, key, value);
        };
    }""")
    p.fill('#auth-email', 'second@t.io' if other else 'vk@t.io'); p.fill('#auth-pw', PW)
    with p.expect_response('**/api/logout') as logout:
        p.click('form.auth button[type=submit]')
    p.wait_for_selector('.auth')
    ok('V8. failed move from aside to held signs out', logout.value.ok and p.evaluate("heldFailed && !localStorage.getItem('qoot:acct')"))
    ok('V8. the unsent tour aside survives intact', aside and 'unsent' in aside and p.evaluate("localStorage.getItem('qoot:aside')") == aside)
    said = p.inner_text('#toast')
    ok('V8. the sign-in page shows heldNoRoom', 'لا توجد مساحة لحفظها جانبًا' in said and p.is_visible('#toast'), said)
    p.reload(); a.sign_in('vk@t.io'); a.sync()
    ok('V8. after freeing space the owner recovers the edit', 'unsent' in a.names() and 'unsent' in names(a))
    a.end()

def V9(b): V8(b, other=True)
def V10(b, only=0):  # copies set aside that can't be used as they are never stop a sign-in, and are never dropped
    for i, (what, js) in enumerate((('two different copies of one account', "x => { const o = JSON.parse(x), h = JSON.parse(x), k = o._sync.rec.uid, add = (s, n) => { const l = Object.values(s.days).find(d => d.log.length).log; l.push({ ...l[0], id: n, name: n }); }; add(o, 'aside'); add(h, 'held'); localStorage.setItem('qoot:held', JSON.stringify({ [k]: JSON.stringify(h) })); localStorage.setItem('qoot:aside', JSON.stringify(o)); }"),
                                    ('a damaged copy from the tour', "() => localStorage.setItem('qoot:aside', '{broken')"),
                                    ('a damaged held copy', "x => { localStorage.setItem('qoot:held', '{broken'); localStorage.setItem('qoot:aside', x); }"))):
        if i != only: continue
        for other in (False, True):
            mail = f'v10{i}{other:d}@t.io'; b2 = f'v10{i}{other:d}b@t.io'
            if other: Device(b, b2, True).end()
            a = Device(b, mail, True); a.eat('one'); a.sync(); raw = a.p.evaluate("localStorage.getItem('qoot:v1')")
            a.c.clear_cookies(); a.p.reload(); a.p.wait_for_selector('.auth'); a.p.evaluate(js, raw)
            if other: a.sign_in(b2); a.sync(); mixed = a.names(); a.c.clear_cookies(); a.p.reload(); a.p.wait_for_selector('.auth')
            else: mixed = []
            a.sign_in(mail); a.sync(); want = ['aside', 'held', 'one'] if i == 0 else ['one']; keys = a.p.evaluate('Object.entries(localStorage).filter(([k, v]) => k.includes(":damaged:") && v === "{broken").length')
            ok(f'V10. {what} (another person first: {other}): signs in, nothing lost or mixed', sorted(a.names()) == sorted(names(a)) == want and not mixed and keys == (i > 0), (a.names(), names(a), mixed, keys)); a.end()
def V11(b): V10(b, 1)
def V12(b): V10(b, 2)

def lost_tab(b, group, extra):
    a = Device(b, group.lower() + '@t.io', True)
    a.eat('base'); a.sync()
    t = Device(b, '', ctx=a.c); t.sync()
    accepted = []
    def hold(r):
        if r.request.method == 'PUT':
            accepted.append(r.fetch().status)  # commit, then close without delivering the response
        else: r.continue_()
    t.p.route('**/api/data/**', hold)
    t.eat('ghost')
    end = time.time() + 6
    while not accepted and time.time() < end: t.p.wait_for_timeout(50)
    t.end()
    a.until("Object.values(Qoot.state.days).some(d => d.log.some(e => e.name === 'ghost'))")
    ok(group + '. closed tab committed the entry', accepted == [200] and names(a) == ['base', 'ghost'], accepted)
    a.remove('ghost')
    if extra: a.eat('later')
    a.sync()
    expected = ['base', 'later'] if extra else ['base']
    ok(group + '. deletion reaches account before reload', names(a) == expected, names(a))
    a.reload()
    ok(group + '. deletion survives reload without conflicts', a.names() == names(a) == expected and ids_once(a) and not a.conflicts(), (a.names(), names(a), a.conflicts()))
    a.end()

def F3(b): lost_tab(b, 'F3', False)
def F4(b): lost_tab(b, 'F4', True)

def F5(b):  # a read sees the old revision while another tab's PUT is still in flight
    a = Device(b, 'f5@t.io', True)
    a.eat('base'); a.sync()
    t = Device(b, '', ctx=a.c); t.sync()
    original, retries = [], []
    def hold(queue):
        return lambda r: queue.append(r) if r.request.method == 'PUT' else r.continue_()
    t.p.route('**/api/data/**', hold(original))
    a.p.route('**/api/data/**', hold(retries))
    t.eat('ghost')
    end = time.time() + 6
    while not original and time.time() < end: t.p.wait_for_timeout(50)
    route = original[0]
    doc = route.request.url.rsplit('/', 1)[-1]
    body = route.request.post_data_json
    marker = "([id, w]) => JSON.stringify(JSON.parse(localStorage.getItem('qoot:v1'))._sync.rec.docs[id].sent || {}).includes(JSON.stringify(w))"
    assert a.p.evaluate(marker, [doc, body['w']])
    with a.p.expect_response(lambda r: r.url.endswith('/api/data') and r.request.method == 'GET') as read:
        a.p.reload()
    seen = next(d for d in read.value.json()['docs'] if d['id'] == doc)
    a.p.wait_for_selector('.week')
    a.until("Qoot.cloud.state === 'on'")
    ok('F5. same-revision read preserves the original pending write', seen['r'] == body['base'] and a.p.evaluate(marker, [doc, body['w']]), seen)
    response = route.fetch()
    t.end()  # never deliver the successful response
    ok('F5. original PUT committed after the read', response.status == 200 and names(a) == ['base', 'ghost'])
    a.remove('ghost')
    for retry in retries: retry.abort()  # before unroute, which would let them through
    a.p.unroute('**/api/data/**')
    a.reload()
    ok('F5. surviving tab propagates deletion after the lost answer', a.names() == names(a) == ['base'] and not a.conflicts(), (a.names(), names(a), a.conflicts()))
    a.end()

ALL = dict(F3=F3, F4=F4, F5=F5, A=A, B=B, C=C, D=D, E=E, F=F, F2=F2, G=G, H=H, I=I, J=J, K=K, L=L, M=M, N=N, P=P, Q=Q, R=R, T=T, U=U, U2=U2, W=W, W2=W2, W3=W3, X=X, V=V, V2=V2, V3=V3, V4=V4, V5=V5, V6=V6, V7=V7, V8=V8, V9=V9, V10=V10, V11=V11, V12=V12); want = sys.argv[1:] or list(ALL)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        for k in want:
            try: fresh(); ALL[k](b)
            except Exception as e: ok(f'{k}. ran to the end', False, e)
            for c in b.contexts: c.close()
        b.close()
finally: stop(); shutil.rmtree(DIR, ignore_errors=True)
ok('no page errors', not errors, errors)
print(f'{sum(res)}/{len(res)} sync checks passed'); sys.exit(0 if all(res) else 1)
