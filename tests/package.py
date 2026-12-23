"""The built files, served with their headers by dev/server.mjs, in Chrome with an account.

    python tests/package.py [folder-for-screenshots]      needs Node and Playwright; CHROME=/path/to/chrome uses another browser

Carries over tests/pages.py of 2.7.1 RC2: security headers, manifest, icons, installability, the offline copy, saved data
across reloads and restarts, backup into a fresh profile, and every main screen at four widths in both languages, sign-in too.
"""
import json, os, pathlib, shutil, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent; TMP = pathlib.Path(tempfile.mkdtemp(prefix='qoot-package-'))
shots = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else TMP / 'shots'); shots.mkdir(parents=True, exist_ok=True)
port = int(os.environ.get('PORT_') or 8794); U = f'http://localhost:{port}/'
subprocess.run(['node', str(ROOT / 'scripts/build.mjs')], check=True, stdout=subprocess.DEVNULL)
def serve():
    s = subprocess.Popen(['node', str(ROOT / 'dev/server.mjs'), '--port', str(port), '--db', str(TMP / 'q.db'), '--auth-port', str(port + 100)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(200):
        try: urllib.request.urlopen(U + 'healthz'); return s
        except Exception: time.sleep(0.1)
    raise Exception('the test server did not start')
def stop(s): s.terminate(); s.wait()
s=serve(); res=[]; bad=[]
def ok(n,c,d=''): res.append(bool(c)); print('PASS' if c else 'FAIL',n,'' if c else str(d)[:600],flush=True)
def watch(p):
    p.on('console',lambda m:m.type=='error' and '401' not in m.text and bad.append('console '+m.text)); p.on('pageerror',lambda e:bad.append('page '+str(e)))  # 401: signed out; aborted: the page was left meanwhile
    p.on('response',lambda r:r.status>=400 and r.status!=401 and bad.append(f'{r.status} {r.url}')); p.on('requestfailed',lambda r:'ERR_ABORTED' not in (r.failure or '') and bad.append(f'failed {r.url} {r.failure}'))
def join(g,email):
    g.wait_for_selector('.auth'); g.click('[data-act=authMode][data-v=signup]'); g.fill('#auth-email',email); g.fill('#auth-pw','password-p1'); g.click('form.auth button[type=submit]'); g.wait_for_selector('#ob-start')
def until(g, js):  # wait_for_function would need eval, which the page refuses
    for _ in range(200):
        if g.evaluate(js): return
        g.wait_for_timeout(50)
    raise AssertionError('never: ' + js)
def synced(g): g.wait_for_timeout(1800); until(g,"Qoot.cloud.state==='on'&&!Qoot.cloud.dirty.length")
top=lambda x:f'.layer.open:not(:has(~ .layer.open)) {x}'
OVER="""() => { const w=innerWidth,out=[]; if(document.documentElement.scrollWidth>w) out.push('scroll '+document.documentElement.scrollWidth);
 for(const e of document.querySelectorAll('button,h1,h2,h3,label,.tile,nav *')){ const r=e.getBoundingClientRect(); if(!r.width||getComputedStyle(e).visibility==='hidden') continue;
  let p=e.parentElement,scr=false; while(p){ const o=getComputedStyle(p).overflowX; if(o==='auto'||o==='scroll'||o==='hidden'){scr=true;break} p=p.parentElement }
  if(!scr&&(r.left<-1||r.right>w+1)) out.push('outside '+(e.id||e.className)+' '+Math.round(r.left)+'..'+Math.round(r.right));
  if(e.tagName==='BUTTON'&&e.scrollWidth>e.clientWidth+2&&getComputedStyle(e).overflow!=='visible') out.push('clipped '+(e.id||e.className)+' '+e.innerText.slice(0,30)) }
 return out }"""
SNAP="JSON.stringify([Object.values(Qoot.state.days).map(d=>[d.log.map(e=>[e.name,e.per]),d.water.map(x=>x.ml??x),d.weight]),Qoot.goals()])"
kw=dict(executable_path=os.environ.get('CHROME') or None,viewport={'width':390,'height':844},accept_downloads=True)
try:
    with sync_playwright() as p:
        prof=str(TMP / 'one'); c=p.chromium.launch_persistent_context(prof,**kw); g=c.pages[0]; watch(g)
        r=g.goto(U); g.wait_for_selector('.auth'); ok('opens on sign-in',g.locator('#ob-start').count()==0 and g.locator('#auth-pw').count()==1)
        og=dict(g.evaluate("[...document.querySelectorAll('meta[property^=\"og:\"]')].map(m=>[m.getAttribute('property'),m.content])")); im=g.request.get(U+og.get('og:image','').split('/',3)[-1]); b=im.body()
        ok('shared links have a title, a text and a 1200x630 picture',og.get('og:title') and og.get('og:description')==g.get_attribute('meta[name=description]','content') and im.status==200 and b[:4]==b'\x89PNG' and (int.from_bytes(b[16:20],'big'),int.from_bytes(b[20:24],'big'))==(1200,630),(og,im.status))
        h=r.all_headers(); ok('policy header applied','sha256-' in h.get('content-security-policy',''),h)
        reg=g.evaluate("navigator.serviceWorker.ready.then(r=>[r.scope,r.active.state])"); g.wait_for_timeout(1500); keys=g.evaluate("caches.keys()"); n=g.evaluate("caches.open('%s').then(c=>c.keys()).then(k=>k.length)"%keys[0]) if keys else 0
        ok('service worker active, one cache with its own name',reg[0]==U and len(keys)==1 and "const VERSION = '%s';"%keys[0] in g.request.get(U+'sw.js').text() and n>=15,(reg,keys,n)); print('   ',reg,keys,n)
        cdp=c.new_cdp_session(g); m=cdp.send('Page.getAppManifest'); mf=json.loads(m['data']); ok('manifest valid',m['errors']==[] and mf['display']=='standalone' and mf['start_url']=='./' and mf['scope']=='./',m['errors'])
        ok('icons load at their sizes, one maskable',g.evaluate("async i=>{for(const x of i){const im=new Image();im.src=x.src;await im.decode();if(x.sizes!=='any'&&im.naturalWidth+'x'+im.naturalHeight!==x.sizes)return false}return i.some(x=>x.purpose==='maskable')}",mf['icons']))
        g.reload(); g.wait_for_selector('.auth'); inst=cdp.send('Page.getInstallabilityErrors')['installabilityErrors']; ok('Chrome reports it installable',inst==[],inst)
        join(g,'one@qoot.test')
        g.fill('#goal-p','١٨٠'); g.fill('#goal-f','70'); g.fill('#goal-c','210'); g.click('#ob-start'); g.wait_for_selector('.track-setup'); g.click('#track-skip'); g.wait_for_selector('.week')
        ok('Arabic digits understood',g.evaluate('Qoot.goals().p')==180)
        g.locator('#fab, .meals .empty [data-act=openAdd]').first.click(); g.click(top('[data-act=addTab][data-v=manual]')); g.fill(top('#qk-name'),'شوفان'); [g.fill(top('#qk-'+k),v) for k,v in(('p','20'),('f','5'),('c','٣٠'))]; g.click(top('#qk-go')); g.wait_for_selector('.layer',state='detached')
        g.click('#tab-water'); g.click('[data-act=addWater][data-ml="500"]'); g.click('#tab-home'); g.click('#weight-tile'); g.fill(top('#wt-in'),'٨٢٫٤'); g.click(top('#wt-save')); synced(g)
        snap=g.evaluate(SNAP); ok('food, water, weight saved','شوفان' in snap and '82.4' in snap and '500' in snap,snap)
        ok('clean before going offline',not bad,bad)
        def opens(path):
            q=c.new_page()
            try: q.goto(U+path,timeout=8000); q.wait_for_selector('.week',timeout=5000); return True
            except Exception: return False
            finally: q.close()
        ok('every way in opens online',all([opens(x) for x in('index.html','?source=pwa')]))
        kept=g.evaluate("caches.keys().then(k=>Promise.all(k.map(n=>caches.open(n).then(c=>c.keys())))).then(x=>x.flat().map(r=>new URL(r.url).pathname))"); ok('no account answer is kept in the offline copy',kept and not [x for x in kept if x.startswith('/api/') or x.startswith('/auth/')],kept)
        c.set_offline(True); stop(s); g.reload(); g.wait_for_selector('.week'); ok('offline reload keeps everything',g.evaluate(SNAP)==snap); ok('every way in opens offline, a new address too',all([opens(x) for x in('index.html','?source=pwa','never-seen')]))
        c.close(); c=p.chromium.launch_persistent_context(prof,offline=True,**kw); g=c.pages[0]; watch(g); g.goto(U); g.wait_for_selector('.week'); ok('browser closed and reopened offline: still there',g.evaluate(SNAP)==snap)
        g.wait_for_timeout(500); off=[x for x in bad if 'ERR_INTERNET_DISCONNECTED' in x or 'ERR_CONNECTION_REFUSED' in x or 'failed ' in x]; [bad.remove(x) for x in off]
        s=serve(); c.set_offline(False); g.reload(); g.wait_for_selector('.week'); g.click('#tab-settings')
        with g.expect_download() as d: g.click('#export-file')
        f=str(TMP / 'backup.json'); d.value.save_as(f)
        c2=p.chromium.launch_persistent_context(str(TMP / 'two'),**kw); q=c2.pages[0]; watch(q); q.goto(U); join(q,'two@qoot.test'); q.click('#ob-start'); q.click('#track-skip'); q.wait_for_selector('.week'); q.click('#tab-settings'); q.click('#import-btn'); q.set_input_files(top('#imp-file'),f); until(q,"Object.values(Qoot.state.days).some(d=>d.log.length)"); synced(q)
        ok('backup restored in a fresh profile, identical',q.evaluate(SNAP)==snap,(q.evaluate(SNAP),snap)); c2.close(); c.close()
        # layouts
        b=p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        for lang in('ar','en'):
            c=b.new_context(viewport={'width':390,'height':844},locale='ar-SA' if lang=='ar' else 'en-US'); g=c.new_page(); watch(g); g.goto(U); g.wait_for_selector('.auth')
            if g.evaluate('document.documentElement.lang')!=lang: g.click(f'[data-act=lang][data-v={lang}]')
            issues=[]
            def look(name,w):
                g.wait_for_timeout(350); o=g.evaluate(OVER)
                if o: issues.append((name,w,o[:4]))
                g.screenshot(path=str(shots/f'{lang}-{w}-{name}.png'),full_page=not name.startswith('sheet'))
            for w in(320,390,768,1280): g.set_viewport_size({'width':w,'height':844}); look('signin',w)
            join(g,f'look-{lang}@qoot.test')
            for w in(320,390,768,1280): g.set_viewport_size({'width':w,'height':844}); look('onboarding',w)
            g.click('#ob-demo'); g.wait_for_selector('.week')
            for w in(320,390,768,1280):
                g.set_viewport_size({'width':w,'height':844})
                for t in('home','water','workout','reports','settings'): g.click(f'#tab-{t}'); look(t,w)
                g.click('#tab-home'); g.locator('#fab, [data-act=openAdd]').first.click(); g.wait_for_selector(top('[data-act=addTab]')); look('sheet-food',w); g.keyboard.press('Escape'); g.wait_for_selector('.layer',state='detached')
                g.click('#weight-tile'); g.wait_for_selector(top('#wt-in')); look('sheet-weight',w); g.keyboard.press('Escape'); g.wait_for_selector('.layer',state='detached')
            fonts=g.evaluate("[...document.fonts].filter(f=>f.status==='loaded').length"); ok(f'{lang}: direction, fonts',g.evaluate('document.documentElement.dir')==('rtl' if lang=='ar' else 'ltr') and fonts>=2,fonts)
            ok(f'{lang}: nothing outside or clipped at 4 widths',not issues,issues); g.click('#tab-settings'); ok(f'{lang}: account section shown',g.locator('#account-card').count()==1); other='en' if lang=='ar' else 'ar'; g.click('#tab-settings'); g.click(f'[data-act=lang][data-v={other}]'); ok(f'{lang}: switches to {other}',g.evaluate('document.documentElement.lang')==other); c.close()
        b.close()
    ok('no console or network errors while online',not bad,bad)
finally: stop(s); shutil.rmtree(TMP, ignore_errors=True)
print(f'{sum(res)}/{len(res)} package checks passed'); sys.exit(0 if all(res) else 1)
