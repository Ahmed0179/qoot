"""End-to-end check of Qoot in a real browser.

    pip install playwright && playwright install chromium
    python3 tests/e2e.py            # set CHROME=/path/to/chrome to use another browser

Covers: onboarding with your own macro targets, a Friday-to-Thursday week with a rest
day, adding foods, building a meal with a photo, typing what you ate (your own foods and
AI, with the AI provider mocked), Open Food Facts search and barcode lookup (mocked),
quick add, weight, water, workouts and weights sessions (split day, muscle and part, equipment,
sets, repeating the last day, sets per muscle), the watch total and the daily/weekly deficit, the Claude link's copy in your account (and
recovery after a wiped browser), backups for people without it, unreadable data kept aside,
the weekly/monthly/yearly dashboard, the weekly rating,
printing, backup and restore, English/LTR, small screens and the single-file preview.
"""
from datetime import datetime
import json, os, re, struct, subprocess, sys, time, urllib.parse, zlib, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
SHOTS = ROOT / 'tests' / 'shots'; SHOTS.mkdir(parents=True, exist_ok=True)
subprocess.run(['node', str(ROOT / 'scripts' / 'build-single.mjs'), '--preview'], check=True)
PORT = int(os.environ.get('PORT_') or 8790); WWW = os.environ.get('QOOT_WWW') or str(ROOT)  # QOOT_WWW checks a built package instead
server = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-b', '127.0.0.1', '-d', WWW], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
# Sheets slide in steps, and a click on a slow computer can land between two of them: tests ask for no motion.
problems, checks = [], []

def ok(name, cond, detail=''):
    checks.append((name, bool(cond), detail))
    if not cond: print('FAIL', name, detail)

def watch(page, tag):
    # A static file server has no /api, so the app's account check gets a 404 there (and then runs without
    # accounts). The browser logs that as a console error; any other missing file is still a problem.
    page.on('console', lambda m: m.type == 'error' and 'status of 404' not in m.text and problems.append(f'[{tag}] console: {m.text}'))
    page.on('response', lambda r: r.status == 404 and '/api/' not in r.url and problems.append(f'[{tag}] 404: {r.url}'))
    page.on('pageerror', lambda e: problems.append(f'[{tag}] pageerror: {e} {getattr(e, "stack", "")}'))

def txt(page, sel): return page.locator(sel).first.inner_text().strip()

def open_add(page):
    """The floating + when the day has food, else the button in the empty "your meals" card."""
    page.locator('#fab, .meals .empty [data-act=openAdd]').first.click()

def finish_setup(page, on=()):
    """Step 1 (goals, week) then the optional tracking step: turn on what's asked for, or skip it."""
    page.click('#ob-start'); page.wait_for_selector('.track-setup')
    for k in on: page.check(f'.track-setup [data-ch=track][data-k={k}]')
    page.click('#track-save' if on else '#track-skip'); page.wait_for_selector('.week')
def top(sel): return f'.layer.open:not(:has(~ .layer.open)) {sel}'

def make_png(path, w=96, h=64):
    """A small gradient picture, made without any imaging library."""
    rows = b''.join(b'\x00' + b''.join(bytes((200 + x % 55, 80 + y * 2, 40 + x)) for x in range(w)) for y in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))

PHOTO = SHOTS / 'test-photo.png'; make_png(PHOTO)

# --- mocked outside services ---
AI_SEEN = []
def mock_anthropic(route):
    body = json.loads(route.request.post_data or '{}')
    AI_SEEN.append({'headers': route.request.headers, 'body': body})
    items = {'items': [
        {'name': 'بيض', 'qty': 5, 'unit': 'piece', 'kcal': 390, 'p': 31.5, 'f': 26.5, 'c': 3, 'mine': False},
        {'name': 'توست أسمر', 'qty': 2, 'unit': 'slice', 'kcal': 160, 'p': 8, 'f': 2.2, 'c': 27, 'mine': False},
    ]}
    route.fulfill(status=200, content_type='application/json', body=json.dumps({'content': [{'type': 'text', 'text': 'Here you go:\n' + json.dumps(items, ensure_ascii=False)}]}))
PRODUCT = {'code': '6281007000001', 'product_name_ar': 'لبن المراعي', 'product_name': 'Almarai Laban', 'brands': 'Almarai',
           'nutriments': {'energy-kcal_100g': 60, 'proteins_100g': 3.2, 'fat_100g': 3, 'carbohydrates_100g': 4.7}, 'serving_quantity': 180, 'serving_size': '180 ml'}
OFF_SEEN = []
def mock_off_search(route):  # search.openfoodfacts.org gives the brands as a list, each with a language in front
    q = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)['q'][0]; OFF_SEEN.append(q)
    if q.startswith('down'): return route.fulfill(status=503, body='')
    route.fulfill(status=200, content_type='application/json', body=json.dumps({'hits': [] if q.startswith('abroad') and 'countries:' in q else [{**PRODUCT, 'brands': ['xx:Almarai', 'xx:المراعي']}]}))
def mock_off_product(route): route.fulfill(status=200, content_type='application/json', body=json.dumps({'status': 1, 'code': PRODUCT['code'], 'product': PRODUCT}))

try:
    with sync_playwright() as p:
        exe = os.environ.get('CHROME')
        b = p.chromium.launch(executable_path=exe, headless=True) if exe else p.chromium.launch(headless=True)
        noon = f'Etc/GMT{time.gmtime().tm_hour - 12:+d}'  # somewhere it is midday: before 4 a.m. the end-of-day review is yesterday's
        mob = dict(timezone_id=noon, reduced_motion='reduce', viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)

        # ---------- First run on a phone ----------
        ctx = b.new_context(**mob, accept_downloads=True)
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=f'http://localhost:{PORT}')
        ctx.route('https://api.anthropic.com/v1/messages', mock_anthropic)
        ctx.route('https://search.openfoodfacts.org/search*', mock_off_search)
        ctx.route('https://world.openfoodfacts.org/api/v2/product/**', mock_off_product)
        pg = ctx.new_page(); watch(pg, 'app')
        pg.add_init_script('window.print = () => { window.__printed = (window.__printed || 0) + 1; };')
        pg.goto(f'http://localhost:{PORT}/'); pg.wait_for_selector('.onboard')
        ok('starts in Arabic, right to left', pg.evaluate('document.documentElement.dir') == 'rtl')
        ok('no food database is bundled', pg.evaluate('Qoot.state.foods.length') == 0)
        ok('pixel scene on the first screen', pg.locator('.onboard svg.scene').count() == 1)

        # Own macro targets; calories follow from them (4/9/4)
        pg.fill('#goal-p', '١٨٠')           # Arabic-Indic digits are accepted
        pg.fill('#goal-f', '76'); pg.fill('#goal-c', '200')
        ok('calories follow the macros (2,204)', pg.input_value('#goal-k') == '2204', pg.input_value('#goal-k'))
        pg.uncheck('#auto-kcal'); pg.fill('#goal-k', '2300')
        ok('calories can be set by hand', pg.evaluate('Qoot.goals().k') == 2300)
        pg.check('#auto-kcal')
        ok('back to automatic calories', pg.evaluate('Qoot.goals().k') == 2204)

        # Week runs Friday to Thursday; Thursday is the rest day
        pg.select_option('#week-start', '5')
        ok('hint names Friday and Thursday', 'الجمعة' in txt(pg, '#week-hint') and 'الخميس' in txt(pg, '#week-hint'), txt(pg, '#week-hint'))
        pg.click('[data-act=restDay][data-v="4"]')
        ok('Thursday marked as rest', pg.evaluate('Qoot.state.settings.restDays') == [4])
        pg.screenshot(path=str(SHOTS / '01-onboarding.png'), full_page=True)
        pg.click('#ob-start'); pg.wait_for_selector('.track-setup')
        ok('tracking step comes second, marked as step 2 of 2', 'الخطوة 2 من 2' in txt(pg, '.ob-step') and pg.locator('#track-skip').count() == 1)
        ok('only workouts are on by default', pg.evaluate('Qoot.state.settings.track') == {'workouts': True, 'watch': False, 'steps': False})
        ok('no goal field or device note until steps or the watch are chosen', pg.locator('#goal-steps-setup').count() == 0 and pg.locator('#dev-note-setup').count() == 0)
        pg.click('#track-back'); pg.wait_for_selector('#ob-start')
        ok('back returns to the goals step with its values', pg.input_value('#goal-p') == '180')
        pg.click('#ob-start'); pg.wait_for_selector('.track-setup')
        pg.check('.track-setup [data-ch=track][data-k=watch]'); pg.check('.track-setup [data-ch=track][data-k=steps]')
        ok('choosing steps shows the step goal (8,000)', pg.input_value('#goal-steps-setup') == '8000')
        ok('the device note explains there is no direct link', 'Health Connect' in txt(pg, '#dev-note-setup') and 'لا يطلب قوت أي صلاحية' in txt(pg, '#dev-note-setup'))
        pg.fill('#goal-steps-setup', '9000')
        pg.screenshot(path=str(SHOTS / '01b-tracking-step.png'), full_page=True)
        pg.click('#track-save'); pg.wait_for_selector('.week')
        ok('choices saved on their own', pg.evaluate('[Qoot.state.settings.track, Qoot.state.settings.trackAsked, Qoot.state.goals.steps]') == [{'workouts': True, 'watch': True, 'steps': True}, True, 9000])
        ok('home has a steps tile beside water, activity and weight', pg.locator('.tiles .tile').count() == 4 and pg.locator('#steps-tile').count() == 1)
        ok('week strip starts on Friday', txt(pg, '.wd .wd-n') == 'جمعة', txt(pg, '.wd .wd-n'))
        ok('weekStart() is a Friday', pg.evaluate('new Date(Qoot.weekStart(new Date().toISOString().slice(0,10)) + "T12:00").getDay()') == 5)
        ok('one rest day in the strip', pg.locator('.wd.rest').count() == 1)
        ok('a moon for each day', pg.locator('.wd svg.moon-s').count() == 7)
        ok('empty day shows the plate drawing', pg.locator('.meals .empty .plate-spr').count() == 1)
        pg.screenshot(path=str(SHOTS / '02-home-empty.png'))

        # ---------- Add a food from its label, then log 50 g ----------
        open_add(pg); pg.wait_for_selector(top('#ai-text'))
        ok('the add sheet opens on “type what you ate”', pg.locator(top('[data-act=addTab][data-v=ai].on')).count() == 1)
        pg.click(top('[data-act=addTab][data-v=saved]'))
        ok('nothing saved yet explains what to do', pg.locator(top('.hint')).count() == 1)
        pg.click(top('#new-food')); pg.wait_for_selector(top('#fe-name'))
        pg.fill(top('#fe-name'), 'شوفان'); pg.fill(top('#fe-amt'), '100')
        pg.fill(top('#fe-p'), '13'); pg.fill(top('#fe-f'), '7'); pg.fill(top('#fe-c'), '68')
        ok('food kcal placeholder from macros (387)', pg.get_attribute(top('#fe-k'), 'placeholder') == '387')
        pg.click(top('#food-form [type=submit]')); pg.wait_for_selector(top('#lg-qty'))
        ok('new food opens straight in the log sheet', txt(pg, top('.sh-head h2')) == 'شوفان')
        pg.fill(top('#lg-qty'), '50')
        ok('50 g of oats = 194 kcal', txt(pg, top('#lg-prev .prev-k b')) == '194', txt(pg, top('#lg-prev .prev-k b')))
        pg.click(top('[data-act=lgType][data-v=breakfast]')); pg.click(top('#lg-save'))
        pg.wait_for_selector('#grp-breakfast .ent')
        ok('oats logged to breakfast', 'شوفان' in txt(pg, '#grp-breakfast .ent-n'))
        ok('amount shown with its unit', '50' in txt(pg, '#grp-breakfast .ent-t'))

        # ---------- Build a meal from foods, with a photo ----------
        open_add(pg); pg.wait_for_selector(top('#new-meal'))
        pg.click(top('[data-act=addType][data-v=lunch]'))
        pg.click(top('#new-meal')); pg.wait_for_selector(top('#me-name'))
        pg.fill(top('#me-name'), 'شوفان بالحليب')
        pg.set_input_files(top('input[data-ch=photo]'), str(PHOTO)); pg.wait_for_selector(top('.pp img'))
        ok('photo is square-cropped', pg.evaluate("""() => new Promise(r => { const i = new Image(); i.onload = () => r(i.width === i.height); i.src = [...document.querySelectorAll('.layer.open .pp img')].pop().src; })"""))
        pg.click(top('#me-add')); pg.wait_for_selector(top('[data-act=pickFoodItem]'))
        pg.click(top('[data-act=pickFoodItem]')); pg.wait_for_selector(top('[data-in=meAmt]'))
        pg.fill(top('[data-in=meAmt][data-i="0"]'), '80')
        pg.click(top('#me-add')); pg.wait_for_selector(top('#new-food'))
        pg.click(top('#new-food')); pg.wait_for_selector(top('#fe-name'))
        pg.fill(top('#fe-name'), 'حليب'); pg.select_option(top('#fe-unit'), 'ml')
        pg.fill(top('#fe-p'), '3.3'); pg.fill(top('#fe-f'), '1.5'); pg.fill(top('#fe-c'), '4.9')
        pg.click(top('#food-form [type=submit]')); pg.wait_for_selector(top('[data-in=meAmt][data-i="1"]'))
        ok('meal editor kept the photo', pg.locator(top('.pp img')).count() == 1)
        pg.fill(top('[data-in=meAmt][data-i="1"]'), '250')
        ok('meal total 425 kcal', '425' in txt(pg, top('#me-sum')), txt(pg, top('#me-sum')))
        pg.screenshot(path=str(SHOTS / '03-meal-editor.png'))
        pg.click(top('#meal-form [type=submit]')); pg.wait_for_selector(top('#lg-save'))
        ok('saved meal opens in the log sheet with its photo', pg.locator(top('.photo-banner img')).count() == 1)
        pg.click(top('[data-act=lgStep][data-d="0.5"]'))
        ok('1.5 servings = 638 kcal', txt(pg, top('#lg-prev .prev-k b')) == '638', txt(pg, top('#lg-prev .prev-k b')))
        pg.click(top('[data-act=lgStep][data-d="-0.5"]'))
        pg.click(top('#lg-save')); pg.wait_for_selector('#grp-lunch .ent')
        ok('meal photo shows as a pixel thumbnail', pg.evaluate("(() => { const i = document.querySelector('#grp-lunch .thumb img'); return !!i && i.naturalWidth === 24; })()"))

        # ---------- Type what you ate: your own foods ----------
        open_add(pg); pg.wait_for_selector(top('[data-act=addTab][data-v=ai]'))
        pg.click(top('[data-act=addTab][data-v=ai]')); pg.click(top('[data-act=addType][data-v=snack]'))
        pg.fill(top('#ai-text'), '٥٠ جرام شوفان وكوب حليب')
        pg.click(top('#ai-go')); pg.wait_for_selector(top('.ai-it'))
        ok('two items from my foods', pg.locator(top('.ai-it')).count() == 2 and pg.locator(top('.tag.mine')).count() == 2)
        ok('50 g oats + a cup of milk = 305 kcal', '305' in txt(pg, top('.ai-tot')), txt(pg, top('.ai-tot')))
        ok('no AI call for known foods', len(AI_SEEN) == 0)
        pg.fill(top('#ai-text'), 'قهوة')
        pg.click(top('#ai-go')); pg.wait_for_selector(top('.ai-unk'))
        ok('unknown food offers to add it', pg.locator(top('[data-act=aiNewFood]')).count() == 1 and 'قهوة' in txt(pg, top('.ai-unk')))
        pg.fill(top('#ai-text'), '٥٠ جرام شوفان وكوب حليب'); pg.click(top('#ai-go')); pg.wait_for_selector(top('#ai-add'))
        pg.click(top('#ai-add')); pg.wait_for_selector('#grp-snack .ent')
        ok('typed items logged separately', pg.locator('#grp-snack .ent').count() == 2)

        # ---------- Turn on AI (Claude), then type foods that aren't saved ----------
        pg.click('#tab-settings'); pg.click('[data-act=aiProv][data-v=anthropic]'); pg.wait_for_selector('#ai-key')
        ok('Claude model filled in', pg.input_value('#ai-model') == 'claude-haiku-5-5', pg.input_value('#ai-model'))
        pg.fill('#ai-key', 'sk-test-123')
        pg.click('#tab-home'); open_add(pg); pg.wait_for_selector(top('#ai-text'))
        pg.click(top('[data-act=addType][data-v=dinner]'))
        pg.fill(top('#ai-text'), '٥ بيضات وتوست أسمر قطعتين'); pg.click(top('#ai-go')); pg.wait_for_selector(top('.ai-it'))
        ok('AI called once', len(AI_SEEN) == 1)
        ok('AI request sent the text and browser header', bool(AI_SEEN) and 'بيضات' in AI_SEEN[0]['body']['messages'][0]['content'] and AI_SEEN[0]['headers'].get('anthropic-dangerous-direct-browser-access') == 'true' and AI_SEEN[0]['headers'].get('x-api-key') == 'sk-test-123')
        ok('AI items marked as estimates', pg.locator(top('.ai-it')).count() == 2 and pg.locator(top('.tag:not(.mine)')).count() == 2)
        ok('5 eggs + 2 toast = 550 kcal', '550' in txt(pg, top('.ai-tot')), txt(pg, top('.ai-tot')))
        ok('Arabic plural for 5 pieces', 'حبات' in txt(pg, top('.ai-it')), txt(pg, top('.ai-it')))
        pg.check(top('#ai-save')); pg.wait_for_selector(top('#ai-name'))
        pg.fill(top('#ai-name'), 'فطور البيض')
        pg.screenshot(path=str(SHOTS / '04-ai.png'))
        pg.click(top('#ai-add')); pg.wait_for_selector('#grp-dinner .ent')
        ok('saved as one meal', pg.evaluate("Qoot.state.meals.some(m => m.name === 'فطور البيض' && Math.round(m.manual.k) === 550)"))

        # ---------- Open Food Facts search and barcode (mocked) ----------
        open_add(pg); pg.wait_for_selector(top('[data-act=addTab][data-v=off]'))
        pg.click(top('[data-act=addTab][data-v=off]')); pg.click(top('[data-act=addType][data-v=snack]'))
        pg.fill(top('#off-q'), 'Down'); pg.click(top('#off-go')); pg.wait_for_selector(top('#off-res .err'))
        ok('Open Food Facts not answering: the page says so', 'تعذّر الاتصال' in txt(pg, top('#off-res'))); problems[:] = [x for x in problems if 'status of 503' not in x]
        OFF_SEEN.clear(); pg.fill(top('#off-q'), 'Abroad "Lay’s" (3.5%): AND'); pg.click(top('#off-go')); pg.wait_for_selector(top('[data-act=offPick]'))
        ok('Saudi products are asked for first, then all, without the signs the service reads as commands', OFF_SEEN == ['abroad lay’s 3.5 and countries:"en:saudi-arabia"', 'abroad lay’s 3.5 and'], OFF_SEEN)
        pg.fill(top('#off-q'), 'لبن'); pg.click(top('#off-go')); pg.wait_for_selector(top('[data-act=offPick]'))
        ok('Open Food Facts result listed, with a clean brand', 'لبن المراعي' in txt(pg, top('#off-res')) and 'Almarai' in txt(pg, top('#off-res')) and 'xx:' not in txt(pg, top('#off-res')))
        pg.click(top('[data-act=offPick]')); pg.wait_for_selector(top('#lg-savefood'))
        ok('serving size prefilled (180 g)', pg.input_value(top('#lg-qty')) == '180')
        ok('180 g laban = 108 kcal', txt(pg, top('#lg-prev .prev-k b')) == '108', txt(pg, top('#lg-prev .prev-k b')))
        pg.click(top('#lg-save')); pg.wait_for_selector('#grp-snack .ent >> nth=2')
        ok('product saved to my foods with its barcode', pg.evaluate("Qoot.state.foods.some(f => f.code === '6281007000001')"))
        open_add(pg); pg.wait_for_selector(top('[data-act=addTab][data-v=off]'))
        pg.click(top('[data-act=addTab][data-v=off]'))
        pg.fill(top('#off-q'), '6281007000001'); pg.click(top('#off-go')); pg.wait_for_selector(top('#lg-qty'))
        ok('a barcode already in my foods opens directly', txt(pg, top('.sh-head h2')) == 'لبن المراعي')
        pg.click(top('[data-act=closeSheet].icon-btn')); pg.click(top('[data-act=closeSheet].icon-btn'))

        # ---------- Manual entry, saved to my meals ----------
        open_add(pg); pg.wait_for_selector(top('[data-act=addTab][data-v=manual]'))
        pg.click(top('[data-act=addType][data-v=dinner]'))
        pg.click(top('[data-act=addTab][data-v=manual]')); pg.wait_for_selector(top('#qk-name'))
        pg.fill(top('#qk-name'), 'شاورما'); pg.fill(top('#qk-p'), '30'); pg.fill(top('#qk-f'), '20'); pg.fill(top('#qk-c'), '50')
        ok('manual kcal placeholder 500', pg.get_attribute(top('#qk-k'), 'placeholder') == '500')
        pg.click(top('#qk-go')); pg.wait_for_selector('#grp-dinner .ent >> nth=1')
        ok('manual entry saved to my meals', pg.evaluate("Qoot.state.meals.some(m => m.name === 'شاورما')"))
        total = pg.evaluate("(() => { const d = Qoot.state.days[Object.keys(Qoot.state.days)[0]]; return Math.round(d.log.reduce((a, e) => a + e.per.k * e.qty, 0)); })()")
        # 193.5 + 425.35 + (193.5 + 111.12) + 550 + 108 + 500 = 2,081.5 -> 2,081
        ok('day total adds up', total == 2081, total)
        ok('hero shows the total', txt(pg, '#cal-n b') == '2,081', txt(pg, '#cal-n b'))
        ok('hero shows what is left (2,204 - 2,081)', '123' in txt(pg, '#cal-left'), txt(pg, '#cal-left'))
        pg.screenshot(path=str(SHOTS / '05-home.png'))

        # Saved list and search; delete an entry with undo
        open_add(pg); pg.wait_for_selector(top('[data-act=addTab][data-v=saved]'))
        pg.click(top('[data-act=addTab][data-v=saved]')); pg.wait_for_selector(top('[data-act=pickMeal]'))
        ok('saved list has my 3 meals', pg.locator(top('[data-act=pickMeal]')).count() == 3)
        pg.fill(top('.q-in'), 'شاورمه')     # taa marbuta / haa spelling variant
        ok('search tolerates spelling variants', pg.locator(top('[data-act=pickMeal]')).count() == 1 and pg.locator(top('[data-act=pickFoodItem]')).count() == 0)
        pg.click(top('[data-act=closeSheet].icon-btn'))
        pg.click('#grp-dinner .ent >> nth=1'); pg.wait_for_selector(top('[data-act=deleteEntry]'))
        pg.click(top('[data-act=deleteEntry]')); pg.wait_for_selector('#toast.show button')
        ok('entry deleted', pg.locator('#grp-dinner .ent').count() == 1)
        pg.click('#toast button'); pg.wait_for_selector('#grp-dinner .ent >> nth=1')
        ok('undo brings it back', pg.locator('#grp-dinner .ent').count() == 2)

        # ---------- Weight ----------
        pg.click('#weight-tile'); pg.wait_for_selector(top('#wt-in'))
        pg.fill(top('#wt-in'), '10'); pg.click(top('#wt-save'))
        ok('impossible weight refused', 'kg' in txt(pg, top('#wt-err')) or len(txt(pg, top('#wt-err'))) > 5)
        pg.fill(top('#wt-in'), '٨٢٫٤'); pg.click(top('#wt-save')); pg.wait_for_timeout(250)
        ok('weight saved (Arabic digits and decimal)', pg.evaluate("Object.values(Qoot.state.days).some(d => d.weight === 82.4)"))
        ok('weight tile shows it', '82.4' in txt(pg, '#weight-tile'))

        # ---------- Water ----------
        pg.click('#tab-water'); pg.wait_for_selector('.qgrid')
        pg.click('[data-act=addWater][data-ml="250"]'); pg.wait_for_selector('#toast.show button')
        ok('250 ml added', txt(pg, '#water-n b') == '250')
        pg.click('#toast button'); pg.wait_for_timeout(100)
        ok('undo water', txt(pg, '#water-n b') == '0')
        pg.click('[data-act=addWater][data-ml="500"]'); pg.click('[data-act=addWater][data-ml="500"]')
        pg.fill('#w-custom', '200'); pg.press('#w-custom', 'Enter')
        ok('1,200 ml after custom amount', txt(pg, '#water-n b') == '1,200', txt(pg, '#water-n b'))
        pg.click('.wlog [data-act=delWater] >> nth=0')
        ok('delete a glass', txt(pg, '#water-n b') == '1,000', txt(pg, '#water-n b'))
        ok('weekly bars start on Friday', txt(pg, '.wb-d') == 'جمعة')
        pg.screenshot(path=str(SHOTS / '06-water.png'), full_page=True)

        # ---------- Workouts / activity ----------
        pg.click('#tab-workout'); pg.wait_for_selector('#workout-n')
        ok('no workouts yet', txt(pg, '#workout-n') == '0')
        pg.click('[data-act=wType][data-v=bike]')
        pg.fill('#wk-mins', '30'); pg.fill('#wk-kcal', '250')
        pg.locator('form[data-submit=addWorkout] button[type=submit]').click()
        ok('workout burned 250 kcal', txt(pg, '#workout-n') == '250')
        ok('one session logged', pg.locator('.wlog.wk li').count() == 1)
        pg.click('[data-act=wType][data-v=other]'); pg.wait_for_selector('#wk-name')
        pg.fill('#wk-name', 'يوغا'); pg.fill('#wk-kcal', '120')
        pg.locator('form[data-submit=addWorkout] button[type=submit]').click()
        ok('workout total now 370 kcal', txt(pg, '#workout-n') == '370')
        ok('two sessions in the day log', pg.locator('.wlog.wk li').count() == 2)
        ok('named "other" session shows its name', 'يوغا' in txt(pg, '.wlog.wk'))
        pg.click('#tab-home'); pg.wait_for_timeout(120)
        ok('home shows calories earned back', '370' in txt(pg, '#cal-burn'))
        pg.click('#tab-workout')
        pg.click('.wlog.wk [data-act=delWorkout] >> nth=0'); pg.wait_for_selector('#toast.show button')
        ok('delete a session', pg.locator('.wlog.wk li').count() == 1)
        pg.click('#toast button'); pg.wait_for_timeout(100)
        ok('undo brings the workout back', pg.locator('.wlog.wk li').count() == 2)

        # ---------- Weights: split day, muscle and part, equipment, sets ----------
        pg.click('[data-act=wType][data-v=gym]'); pg.wait_for_selector('#gym-start')
        pg.click('#gym-start'); pg.wait_for_selector(top('#gx-add'))
        ok('a first weights session opens on adding an exercise', pg.locator(top('#gym-repeat')).count() == 0)
        pg.click(top('[data-act=gymDay][data-v=push]'))
        ok('split day picked', pg.locator(top('[data-act=gymDay].on')).count() == 1 and pg.locator(top('[data-act=gymDay][data-v=push].on')).count() == 1)
        pg.click(top('[data-act=gymG][data-v=chest]'))
        ok('chest splits into general, upper and lower', pg.locator(top('[data-act=gymP]')).count() == 3)
        pg.click(top('[data-act=gymP][data-v=upper]')); pg.click(top('[data-act=gymEq][data-v=db]'))
        pg.fill(top('#gx-name'), 'بنش مائل'); pg.click(top('#gx-add-do'))
        ok('exercise shows its part and equipment', 'أعلى الصدر' in txt(pg, top('.gx .gx-t small')) and 'دمبل' in txt(pg, top('.gx .gx-t small')))
        pg.fill(top('[data-in=gymSet][data-f=w] >> nth=0'), '٣٠')
        pg.fill(top('[data-in=gymSet][data-f=r] >> nth=0'), '10')
        pg.click(top('[data-act=gymAddSet]')); pg.click(top('[data-act=gymAddSet]'))
        ok('a new set copies the one before', pg.locator(top('.gx-row:not(.gx-hd)')).count() == 3 and pg.input_value(top('[data-in=gymSet][data-f=w] >> nth=2')) == '30')
        pg.fill(top('[data-in=gymSet][data-f=r] >> nth=2'), '8')
        pg.focus(top('[data-in=gymSet][data-f=w] >> nth=0')); pg.keyboard.press('Enter')
        ok('Enter moves from weight to reps', pg.evaluate('document.activeElement.dataset.f') == 'r')
        pg.click(top('#gym-add')); pg.click(top('[data-act=gymG][data-v=shoulders]'))
        ok('shoulders split into front, side and rear', [pg.locator(top(f'[data-act=gymP][data-v={v}]')).count() for v in ('front', 'side', 'rear')] == [1, 1, 1])
        pg.click(top('[data-act=gymP][data-v=side]')); pg.click(top('[data-act=gymEq][data-v=cable]')); pg.click(top('#gx-add-do'))
        g2 = pg.locator(top('.gx')).nth(1)
        g2.locator('[data-f=w]').first.fill('12.5'); g2.locator('[data-f=r]').first.fill('15')
        pg.click(top('#gym-add')); pg.click(top('[data-act=gymG][data-v=core]'))
        ok('core has no parts to pick', pg.locator(top('[data-act=gymP]')).count() == 0)
        pg.click(top('#gx-add-do'))  # left empty: dropped when the session closes
        pg.fill(top('#gym-kcal'), '300'); pg.fill(top('#gym-mins'), '55')
        pg.screenshot(path=str(SHOTS / '06b-gym.png'))
        pg.click(top('#gym-done')); pg.wait_for_selector('.wlog .gy')
        gw = pg.evaluate("Object.values(Qoot.state.days).flatMap(d => d.workouts || []).find(w => w.type === 'gym')")
        ok('session saved with its day, the empty exercise dropped', gw['day'] == 'push' and len(gw['ex']) == 2, gw)
        ok('sets saved as typed, Arabic digits too', [(s['w'], s['r']) for s in gw['ex'][0]['sets']] == [(30, 10), (30, 10), (30, 8)], gw['ex'][0]['sets'])
        ok('muscle, part and equipment saved', [gw['ex'][1][k] for k in ('g', 'p', 'eq')] == ['shoulders', 'side', 'cable'] and gw['ex'][1]['sets'] == [{'w': 12.5, 'r': 15}])
        ok('watch calories and minutes saved', gw['kcal'] == 300 and gw['mins'] == 55)
        ok('log row shows the split day and the counts', 'يوم دفع' in txt(pg, '.wlog .gy') and 'تمرينين' in txt(pg, '.wlog .gy') and '4 مجموعات' in txt(pg, '.wlog .gy'), txt(pg, '.wlog .gy'))
        ok('session calories count as burned', txt(pg, '#workout-n') == '670', txt(pg, '#workout-n'))
        ok('weekly sets per muscle', txt(pg, '#mv-chest .mv-n') == '3' and txt(pg, '#mv-shoulders .mv-n') == '1' and txt(pg, '#mv-back .mv-n') == '0')
        ok('parts listed under each muscle', 'أعلى الصدر 3' in txt(pg, '#mv-chest') and 'الكتف الجانبي 1' in txt(pg, '#mv-shoulders'))
        # The next session: Pull comes after Push, and the last Push day can be copied
        pg.click('#gym-start'); pg.wait_for_selector(top('.sh-head'))
        ok('next session suggests Pull after Push', pg.locator(top('[data-act=gymDay][data-v=pull].on')).count() == 1)
        ok('no Pull day to repeat yet', pg.locator(top('#gym-repeat')).count() == 0)
        pg.click(top('[data-act=gymDay][data-v=push]')); pg.wait_for_selector(top('#gym-repeat'))
        pg.click(top('#gym-repeat'))
        ok('repeat copies the last Push day with its weights', pg.locator(top('.gx')).count() == 2 and pg.input_value(top('[data-in=gymSet][data-f=r] >> nth=2')) == '8')
        ok('last time shown for each exercise', pg.locator(top('.gx-last')).count() == 2 and '30 kg' in txt(pg, top('.gx-last')), txt(pg, top('.gx-last')))
        pg.click(top('[data-act=gymDelEx] >> nth=1')); pg.wait_for_selector('#toast.show button')
        ok('exercise removed', pg.locator(top('.gx')).count() == 1)
        pg.click('#toast button'); pg.wait_for_timeout(100)
        ok('undo brings the exercise back', pg.locator(top('.gx')).count() == 2)
        pg.click(top('#gym-add')); pg.click(top('[data-act=gymG][data-v=chest]'))
        ok('your exercises leave out what is already in the session', pg.locator(top('.gx-pick')).count() == 0)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        ok('the session is kept when the sheet closes', pg.locator('.wlog .gy').count() == 2)
        pg.click('#gym-start'); pg.wait_for_selector(top('.sh-head')); pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        ok('an empty session is not kept', pg.locator('.wlog .gy').count() == 2)
        pg.click('.wlog .gy .wk-open >> nth=1'); pg.wait_for_selector(top('.gx'))
        ok('a saved session opens for editing', pg.locator(top('.gx')).count() == 2 and pg.input_value(top('#gym-kcal')) == '300')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.click('#tab-home'); pg.wait_for_timeout(120)
        ok('home counts the weights calories', '670' in txt(pg, '#cal-burn'))

        # ---------- Weights, the quick way: pick the day, type the calories ----------
        pg.click('#tab-workout'); pg.wait_for_selector('[data-act=wkDay]')
        ok('quick form suggests the next day', pg.locator('[data-act=wkDay].on').count() == 1 and pg.locator('[data-act=wkDay][data-v=pull].on').count() == 1)
        pg.click('[data-act=wkDay][data-v=upper]')
        ok('tapping a day picks it', pg.locator('[data-act=wkDay].on').count() == 1 and pg.locator('[data-act=wkDay][data-v=upper].on').count() == 1)
        pg.fill('#wk-kcal', '280'); pg.locator('form[data-submit=addWorkout] button[type=submit]').click()
        qw = pg.evaluate("Object.values(Qoot.state.days).flatMap(d => d.workouts || []).filter(w => w.type === 'gym').sort((a, b) => b.t - a.t)[0]")
        ok('quick session saved with its day and calories', qw['day'] == 'upper' and qw['kcal'] == 280 and qw['ex'] == [] and qw['mins'] is None, qw)
        ok('quick session in the log', 'يوم علوي' in txt(pg, '.wlog .gy') and '280' in txt(pg, '.wlog .gy'))
        ok('after Upper comes Lower', pg.locator('[data-act=wkDay][data-v=lower].on').count() == 1)
        pg.fill('#wk-kcal', '150'); pg.click('#gym-start'); pg.wait_for_selector(top('.sh-head'))
        ok('the detailed sheet keeps the day and calories typed', pg.locator(top('[data-act=gymDay][data-v=lower].on')).count() == 1 and pg.input_value(top('#gym-kcal')) == '150')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        ok('kept with its calories, even without exercises', pg.locator('.wlog .gy').count() == 4)
        pg.click('.wlog .gy [data-act=delWorkout] >> nth=0'); pg.wait_for_timeout(100)
        ok('three weights sessions', pg.locator('.wlog .gy').count() == 3)
        pg.click('[data-act=wType][data-v=walk]'); pg.wait_for_selector('#wk-kcal')
        boxes = pg.evaluate("['#wk-mins', '#wk-kcal', 'form[data-submit=addWorkout] button[type=submit]'].map(s => Math.round(document.querySelector(s).getBoundingClientRect().top))")
        ok('minutes and calories share a row, the button sits under them', boxes[0] == boxes[1] and boxes[2] > boxes[1], boxes)
        pg.click('#tab-home'); pg.wait_for_timeout(120)
        ok('home adds the quick session', '950' in txt(pg, '#cal-burn'), txt(pg, '#cal-burn'))

        # ---------- The watch's total and the daily deficit ----------
        TK = pg.evaluate("(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })()")
        goal_of = lambda s: int(re.search(r'/\s*([\d,]+)', s).group(1).replace(',', ''))
        goal_before = goal_of(txt(pg, '#cal-n'))
        pg.click('#tab-workout'); pg.wait_for_selector('#steps-card')
        ok('no steps yet says so', pg.locator('#steps-card #steps-left').inner_text().strip() == 'لم تسجّل خطوات لهذا اليوم بعد.')
        pg.fill('#steps-in', '٧٥٠٠'); pg.click('#steps-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('steps saved for the day (Arabic digits accepted)', pg.evaluate("Object.values(Qoot.state.days).some(d => d.steps === 7500)"))
        ok('progress toward the goal', txt(pg, '#steps-n') == '7,500' and '1,500' in txt(pg, '#steps-left'), txt(pg, '#steps-left'))
        pg.click('#steps-goal-btn'); pg.wait_for_selector(top('#steps-goal'))
        pg.fill(top('#steps-goal'), '100'); pg.click(top('form [type=submit]'))
        ok('a goal below 500 is refused', 'بين 500' in txt(pg, top('#steps-goal-err')))
        pg.click(top('[data-act=stepsPreset][data-v="6000"]')); pg.click(top('form [type=submit]')); pg.wait_for_timeout(250)
        ok('goal changed from a preset; goal reached', pg.evaluate('Qoot.state.goals.steps') == 6000 and 'بلغت هدف خطواتك' in txt(pg, '#steps-left'))
        ok('weekly steps chart', pg.locator('#steps-week .wb-c').count() == 7)
        pg.fill('#steps-in', '999999'); pg.click('#steps-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('an impossible count is refused', pg.evaluate("Object.values(Qoot.state.days).some(d => d.steps === 7500)"))
        pg.screenshot(path=str(SHOTS / '12b-steps.png'), full_page=True)
        pg.click('#tab-home'); ok('home tile shows today\'s steps', '7,500' in txt(pg, '#steps-tile'), txt(pg, '#steps-tile'))
        pg.click('#tab-settings'); pg.wait_for_selector('#track-card')
        for k in ('workouts', 'watch', 'steps'): pg.uncheck(f'#track-card [data-ch=track][data-k={k}]')
        ok('with nothing followed, the Activity tab goes away', pg.locator('#tab-workout').count() == 0 and pg.locator('.nav .nv').count() == 4)
        ok('turning options off keeps what was logged', pg.evaluate("Object.values(Qoot.state.days).some(d => d.steps === 7500)"))
        pg.click('#tab-home'); ok('home shows only water and weight', pg.locator('.tiles .tile').count() == 2)
        pg.click('#tab-settings')
        for k in ('workouts', 'watch', 'steps'): pg.check(f'#track-card [data-ch=track][data-k={k}]')
        ok('options back on', pg.evaluate('Qoot.state.settings.track') == {'workouts': True, 'watch': True, 'steps': True} and pg.locator('#tab-workout').count() == 1)
        pg.click('#tab-workout'); pg.wait_for_selector('#burn-in')
        eaten = int(txt(pg, '.hero-x .stats3 > div:nth-child(3) b').replace(',', ''))
        ok('no deficit until the watch total is in', pg.locator('#bal-card .bal').count() == 0 and pg.locator('#week-bal').count() == 0)
        pg.fill('#burn-in', '٣٢٠٠'); pg.click('#bal-card button[type=submit]'); pg.wait_for_selector('#bal-n')
        ok('watch total saved for the day (Arabic digits too)', pg.evaluate(f"Qoot.state.days['{TK}'].burn") == 3200)
        ok('deficit = watch total − eaten, "so far" today', txt(pg, '#bal-n') == f'{abs(3200 - eaten):,}' and 'العجز حتى الآن' in txt(pg, '#bal-card .bal-r'), (txt(pg, '#bal-n'), eaten))
        ok('the week adds it up', txt(pg, '#week-bal-n') == f'{3200 - eaten:,}' and pg.locator('#week-bal .dv-c.def').count() == 1)
        pg.click('#tab-home'); pg.wait_for_timeout(120)
        ok('home shows the watch burn and the deficit', '3,200' in txt(pg, '#cal-bal') and f'{3200 - eaten:,}' in txt(pg, '#cal-bal'))
        ok('workouts no longer raise the goal: the watch total has them', pg.locator('#cal-burn').count() == 0 and goal_of(txt(pg, '#cal-n')) == goal_before - 950, (goal_before, txt(pg, '#cal-n')))
        pg.click('#tab-workout'); pg.fill('#burn-in', str(eaten - 150)); pg.click('#bal-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('eating more than the watch total is a surplus', txt(pg, '#bal-n') == '150' and pg.locator('#bal-card .bal-r.sur').count() == 1 and '−150' in txt(pg, '#week-bal .dv'))
        pg.fill('#burn-in', '450'); pg.click('#bal-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('a number that looks like active calories gets a check-it note', 'الإجمالي' in txt(pg, '#toast'))
        pg.fill('#burn-in', '99999'); pg.click('#bal-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('an impossible number is not saved', pg.evaluate(f"Qoot.state.days['{TK}'].burn") == 450)
        pg.fill('#burn-in', ''); pg.click('#bal-card button[type=submit]'); pg.wait_for_timeout(120)
        ok('clearing the watch total', pg.evaluate(f"Qoot.state.days['{TK}'].burn") is None and pg.locator('#bal-card .bal').count() == 0 and pg.locator('#week-bal').count() == 0)
        pg.click('#tab-home'); pg.wait_for_timeout(120)
        ok('without it, workouts are earned back again', '950' in txt(pg, '#cal-burn') and goal_of(txt(pg, '#cal-n')) == goal_before)
        pg.click('#tab-workout'); pg.fill('#burn-in', '3200'); pg.click('#bal-card button[type=submit]'); pg.wait_for_timeout(120)

        # ---------- Dashboard, weekly rating and printing ----------
        pg.click('#tab-reports'); pg.wait_for_selector('.kpis')
        ok('dashboard has the watch average and the running deficit', '3,200' in txt(pg, '.kpi.k-k:nth-of-type(5)') and f'{3200 - eaten:,}' in txt(pg, '.kpi.k-def'), txt(pg, '.kpi.k-def'))
        ok('week has 7 columns', pg.locator('#ro-cal ~ .cw .col').count() == 7)
        ok('weight in the dashboard', '82.4' in txt(pg, '.kpi.k-wt'))
        pg.click('[data-act=openCi]'); pg.wait_for_selector(top('.rate'))
        pg.click(top('[data-act=ciR][data-v="8"]'))
        ok('rating word shows', 'ممتاز' in txt(pg, top('#ci-word')))
        pg.click(top('[data-act=ciSub][data-k=eat][data-v="4"]')); pg.click(top('[data-act=ciSub][data-k=train][data-v="5"]'))
        pg.fill(top('#ci-note'), 'أسبوع ممتاز')
        pg.click(top('#ci-save')); pg.wait_for_selector('.ciw')
        ok('weekly rating saved 8/10', txt(pg, '.ciw-r').startswith('8'))
        ok('rating stored on the Friday', pg.evaluate("Object.keys(Qoot.state.weeks).every(k => new Date(k + 'T12:00').getDay() === 5)"))
        pg.wait_for_timeout(300); pg.screenshot(path=str(SHOTS / '07-reports-week.png'), full_page=True)
        pg.click('#print-btn')
        ok('print called', pg.evaluate('window.__printed') == 1)
        ok('weekly report built', 'التقرير الأسبوعي' in txt(pg, '#print .rp-t h1'))
        ok('weekly report has 7 days with weight column', pg.locator('#print .rp-tbl tbody tr').count() == 7 and pg.locator('#print .rp-tbl th').count() == 9)
        ok('printed report has a deficit column and the running deficit', 'العجز' in pg.locator('#print .rp-tbl thead').inner_text() and f'{3200 - eaten:,}' in pg.locator('#print .rp-tbl tbody').inner_text() and 'العجز التراكمي' in txt(pg, '#print .rp-k'))
        pg.pdf(path=str(SHOTS / 'report-week.pdf'), format='A4', print_background=True)
        pg.emulate_media(media='print'); ok('the printed page is light, so its margins are not black', pg.evaluate('getComputedStyle(document.documentElement).colorScheme') == 'light'); pg.emulate_media(media='null')
        pg.click('[data-act=dmode][data-v=month]')
        ok('month has 28-31 columns', 28 <= pg.locator('#ro-cal ~ .cw .col').count() <= 31)
        pg.click('#print-btn'); ok('monthly report', 'التقرير الشهري' in txt(pg, '#print .rp-t h1'))
        pg.click('[data-act=dmode][data-v=year]')
        ok('year has 12 columns', pg.locator('#ro-cal ~ .cw .col').count() == 12)
        pg.click('#print-btn'); ok('yearly report has 12 months', pg.locator('#print .rp-tbl tbody tr').count() == 12)
        pg.pdf(path=str(SHOTS / 'report-year.pdf'), format='A4', print_background=True)
        pg.click('[data-act=period][data-d="-1"]'); pg.click('[data-act=period][data-d="1"]')
        pg.click('[data-act=dmode][data-v=week]')
        ok('back on this week after moving years', txt(pg, '#period-label') == 'هذا الأسبوع', txt(pg, '#period-label'))

        # ---------- Settings: language, backup ----------
        pg.click('#tab-settings'); pg.wait_for_selector('#export-copy')
        ok('library: 3 meals, 3 foods', pg.evaluate('[Qoot.state.meals.length, Qoot.state.foods.length]') == [3, 3] and txt(pg, '#lib-btn').count('(3)') == 2, txt(pg, '#lib-btn'))
        with pg.expect_download() as dl: pg.click('#export-file')
        ok('backup file name', dl.value.suggested_filename.startswith('qoot-backup-'))
        backup = json.loads(open(dl.value.path(), encoding='utf-8').read())
        ok('backup includes the meal photo', any(v.startswith('data:image/jpeg') for v in backup.get('photos', {}).values()))
        ok('backup leaves out the AI key', backup['settings']['ai']['key'] == '' and backup['settings']['ai']['provider'] == 'anthropic')
        pg.click('#export-copy'); pg.wait_for_timeout(200)
        ok('copy gives the same data', json.loads(pg.evaluate('navigator.clipboard.readText()'))['goals']['p'] == 180)
        pg.click('[data-act=lang][data-v=en]')
        ok('English is left to right', pg.evaluate('document.documentElement.dir') == 'ltr' and txt(pg, '#tab-home span') == 'Home')
        pg.click('#tab-workout'); pg.wait_for_selector('.wlog .gy')
        log_en = pg.locator('.wlog').inner_text()
        ok('English weights rows', 'Push day' in log_en and 'Upper day' in log_en and '4 sets' in log_en and 'Upper chest 6' in txt(pg, '#mv-chest') and '2 times' in txt(pg, '#mv-chest'), txt(pg, '#mv-chest'))
        pg.click('#tab-home'); pg.wait_for_selector('.week')
        ok('English week strip starts Fri', txt(pg, '.wd .wd-n') == 'Fri')
        pg.screenshot(path=str(SHOTS / '08-home-en.png'))
        pg.click('#tab-reports'); pg.screenshot(path=str(SHOTS / '09-reports-en.png'), full_page=True)
        pg.click('#tab-settings'); pg.click('[data-act=lang][data-v=ar]')

        # Reload: everything, photos included, survives
        pg.reload(); pg.wait_for_selector('.week'); pg.wait_for_timeout(300)
        ok('log survives reload', pg.locator('.ent').count() == 7, pg.locator('.ent').count())
        ok('photo survives reload (IndexedDB)', pg.locator('#grp-lunch .thumb img').count() == 1)
        ok('AI key kept on this device', pg.evaluate('Qoot.state.settings.ai.key') == 'sk-test-123')
        GYM_N = "Object.values(Qoot.state.days).flatMap(d => d.workouts || []).filter(w => w.type === 'gym' && w.ex.length).length"
        ok('weights sessions survive reload', pg.evaluate(GYM_N) == 2)

        # Reset, then restore from the backup file
        pg.click('#tab-settings'); pg.click('#reset-btn'); pg.click('#confirm-yes'); pg.wait_for_selector('.onboard')
        ok('reset returns to onboarding', pg.locator('.onboard').count() == 1)
        finish_setup(pg)
        ok('skipping the tracking step keeps the defaults', pg.evaluate('[Qoot.state.settings.track, Qoot.state.settings.trackAsked]') == [{'workouts': True, 'watch': False, 'steps': False}, True])
        pg.click('#tab-settings'); pg.click('#import-btn')
        pg.set_input_files(top('#imp-file'), dl.value.path()); pg.wait_for_selector('#grp-lunch .thumb img')
        ok('restore brings back log and photo', pg.locator('.ent').count() == 7)
        ok('restore keeps the Friday week', pg.evaluate('Qoot.state.settings.weekStart') == 5)
        ok('restore brings back the weights sessions', pg.evaluate(GYM_N) == 2)

        # Small screens: nothing sticks out sideways
        for w in (360, 320):
            pg.set_viewport_size({'width': w, 'height': 760})
            for tab in ('home', 'water', 'workout', 'reports', 'settings'):
                pg.click(f'#tab-{tab}'); pg.wait_for_timeout(120)
                sw = pg.evaluate('document.documentElement.scrollWidth')
                ok(f'no sideways scroll {tab} @{w}', sw <= w, sw)
            pg.click('#tab-workout'); pg.locator('.wlog .gy .wk-open', has_text='يوم دفع').first.click(); pg.wait_for_selector(top('.gx'))
            pg.click(top('#gym-add')); pg.click(top('[data-act=gymG][data-v=legs]')); pg.wait_for_timeout(150)
            fits = pg.evaluate("(() => { const s = document.querySelector('.layer.open .sheet'); return [s.scrollWidth, s.clientWidth]; })()")
            ok(f'weights sheet fits @{w}', fits[0] <= fits[1], fits)
            pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.set_viewport_size({'width': 390, 'height': 844})
        ctx.close()

        # ---------- Desktop with sample data ----------
        dctx = b.new_context(timezone_id=noon, reduced_motion='reduce', viewport={'width': 1280, 'height': 900})
        dp = dctx.new_page(); watch(dp, 'desktop')
        dp.goto(f'http://localhost:{PORT}/'); dp.click('#ob-demo'); dp.wait_for_selector('.week')
        ok('demo week runs Friday to Thursday', dp.evaluate('Qoot.state.settings.weekStart') == 5)
        ok('demo has daily weights', dp.evaluate("Object.values(Qoot.state.days).filter(d => d.weight).length") > 15)
        ok('demo follows a UL/PPL split', dp.evaluate("new Set(Object.values(Qoot.state.days).flatMap(d => d.workouts).filter(w => w.type === 'gym').map(w => w.day)).size") == 5)
        ok('demo has watch totals, with deficit and surplus days', dp.evaluate("Object.values(Qoot.state.days).filter(d => d.burn > 0).length") > 25)
        ok('demo sessions have exercises and sets', dp.evaluate("Object.values(Qoot.state.days).flatMap(d => d.workouts).filter(w => w.type === 'gym' && w.ex.length >= 5).length") > 15)
        dp.screenshot(path=str(SHOTS / '10-desktop-home.png'))
        dp.click('#tab-reports'); dp.wait_for_selector('.kpis'); dp.click('[data-act=dmode][data-v=month]'); dp.wait_for_timeout(300)
        ok('monthly weight chart drawn', dp.locator('#lc-w rect.ld').count() > 5)
        dp.screenshot(path=str(SHOTS / '11-desktop-month.png'), full_page=True)
        dctx.close()

        # ---------- End of day ----------
        ectx = b.new_context(**mob)
        ep = ectx.new_page(); watch(ep, 'eod')
        ep.goto(f'http://localhost:{PORT}/'); ep.click('#ob-demo'); ep.wait_for_selector('#eod-btn')
        ok('demo meals are all built from foods', ep.evaluate("Qoot.state.meals.every(m => m.mode === 'items' && m.items.length > 0)"))
        ok('demo foods: calories match their macros', ep.evaluate("Qoot.state.foods.every(f => Math.abs(4 * f.p + 4 * f.c + 9 * f.f - f.k) <= Math.max(12, f.k * 0.1))"))
        ok('demo banner says it is sample data, not a plan', 'ليست خطة غذائية' in ep.inner_text('.demo-bar:not(.install-bar):not(.backup-bar)'))
        ek = ep.evaluate('Object.keys(Qoot.state.days).sort().pop()')
        w0 = ep.evaluate(f"Qoot.state.days['{ek}'].workouts.length")
        ep.click('#eod-btn'); ep.wait_for_selector(top('#eod-s-sum'))
        ok('end of day: four steps with a progress indicator', ep.locator(top('#eod-prog span')).count() == 4 and 'الخطوة 1 من 4' in ep.inner_text(top('#eod-prog')))
        ok('end of day: summary lists what was logged', ep.locator(top('.eod-sum li')).count() == 5 and ep.locator(top('#eod-row-food.ok')).count() == 1)
        ok('end of day: back is disabled on the first step', ep.is_disabled(top('#eod-prev')))
        ep.screenshot(path=str(SHOTS / '13-eod-summary.png'))
        ep.click(top('#eod-next')); ep.wait_for_selector(top('#eod-steps'))
        ep.fill(top('#eod-steps'), '250000'); ep.click(top('#eod-next'))
        ok('end of day: impossible steps are caught', 'كبير' in ep.inner_text(top('#eod-err')) and ep.locator(top('#eod-steps')).count() == 1)
        ep.fill(top('#eod-steps'), '٩١٠٠'); ep.click(top('#eod-next')); ep.wait_for_selector(top('#eod-s-act'))
        ep.click(top('#eod-addw'))
        ok('end of day: an activity needs its calories', ep.inner_text(top('#eod-err')) != '')
        ep.click(top('[data-act=eodType][data-v=swim]')); ep.fill(top('#eod-mins'), '30'); ep.fill(top('#eod-kcal'), '250'); ep.click(top('#eod-addw'))
        ep.locator(top('#eod-ws li'), has_text='سباحة').locator('[data-act=eodEditW]').click(); ep.fill(top('#eod-kcal'), '260'); ep.click(top('#eod-addw'))
        ok('end of day: activity edited in place, nothing saved yet', ep.locator(top('#eod-ws li')).count() == w0 + 1 and '260' in ep.inner_text(top('#eod-ws')) and ep.evaluate(f"Qoot.state.days['{ek}'].workouts.length") == w0)
        ep.screenshot(path=str(SHOTS / '14-eod-activity.png'))
        ep.click(top('#eod-next')); ep.wait_for_selector(top('#eod-burn')); ep.fill(top('#eod-burn'), '2900')
        eaten = ep.evaluate(f"Math.round(Qoot.state.days['{ek}'].log.reduce((a, e) => a + e.per.k * e.qty, 0))")
        shown = int(''.join(ch for ch in ep.inner_text(top('#eod-bal-n')) if ch.isdigit()))
        ok('end of day: deficit is the watch total minus food, workouts not added again', shown == 2900 - eaten, (shown, eaten))
        ok('end of day: says workouts are inside the total', ep.locator(top('#eod-incl')).count() == 1)
        ep.screenshot(path=str(SHOTS / '15-eod-burn.png'))
        ep.click(top('#eod-save')); ep.wait_for_selector('.layer', state='detached')
        d = ep.evaluate(f"Qoot.state.days['{ek}']")
        ok('end of day: saved steps, burn and one new activity on the right day', d['steps'] == 9100 and d['burn'] == 2900 and len(d['workouts']) == w0 + 1 and d['eod'] > 0, d)
        for _ in range(2):
            ep.click('#eod-btn'); ep.wait_for_selector(top('#eod-s-sum'))
            for _ in range(3): ep.click(top('#eod-next'))
            ep.click(top('#eod-save')); ep.wait_for_selector('.layer', state='detached')
        ok('end of day: saving again twice adds nothing', len(ep.evaluate(f"Qoot.state.days['{ek}'].workouts")) == w0 + 1)
        ep.click('#eod-btn'); ep.wait_for_selector(top('#eod-s-sum')); ep.click(top('#eod-next')); ep.click(top('#eod-next'))
        ep.locator(top('#eod-ws li'), has_text='سباحة').locator('[data-act=eodDelW]').click(); ep.click(top('#eod-skip')); ep.click(top('#eod-skip'))
        ok('end of day: skip keeps the step as it was', ep.evaluate(f"Qoot.state.days['{ek}'].workouts.some(w => w.type === 'swim') && Qoot.state.days['{ek}'].burn === 2900"))
        ok('end of day: home shows the day is reviewed', 'done' in ep.get_attribute('#eod-btn', 'class'))
        ep.click('#tab-settings'); ep.wait_for_selector('#track-card')
        ok('reminder is off until turned on', ep.locator('#remind-time-settings').count() == 0)
        ep.check('#track-card [data-ch=remind]'); ep.wait_for_selector('#remind-time-settings')
        ep.fill('#remind-time-settings', '06:00'); ep.dispatch_event('#remind-time-settings', 'change')
        ok('reminder time saved', ep.evaluate('Qoot.state.settings.remind') == {'on': True, 'time': '06:00'})
        ep.locator('#track-card').screenshot(path=str(SHOTS / '16-eod-settings.png'))
        ectx.close()

        # A real (non-demo) day past the reminder time, at 1:30 am: the review is for the day before.
        nctx = b.new_context(**{**mob, 'timezone_id': None})  # the clock below is set in this computer's time
        np_ = nctx.new_page(); watch(np_, 'eod-night')
        np_.clock.install(time=datetime(2026, 3, 10, 1, 30))
        np_.goto(f'http://localhost:{PORT}/'); np_.wait_for_selector('.onboard')
        finish_setup(np_)
        np_.click('#eod-btn'); np_.wait_for_selector(top('#eod-s-sum'))
        ok('the page really has 1:30 at night', np_.evaluate('new Date().getHours()') == 1)
        ok('after midnight the review covers the day before', '9' in np_.inner_text(top('#eod-date')) and 'مارس' in np_.inner_text(top('#eod-date')))
        ok('only the steps you follow are shown (workouts on by default)', np_.locator(top('#eod-prog span')).count() == 2)
        np_.click(top('#eod-next')); np_.wait_for_selector(top('#eod-s-act'))
        ok('no activity yet: a hint to add one or skip', np_.locator(top('#eod-noact')).count() == 1)
        np_.click(top('#eod-save')); np_.wait_for_selector('.layer', state='detached')
        ok('the reviewed mark goes on the day before', np_.evaluate("!!(Qoot.state.days['2026-03-09'] || {}).eod && !(Qoot.state.days['2026-03-10'] || {}).eod"))
        nctx.close()

        # ---------- Stored data is tidied on load ----------
        mctx = b.new_context(**mob)
        mp = mctx.new_page(); watch(mp, 'migrate')
        mp.goto(f'http://localhost:{PORT}/'); mp.wait_for_selector('.onboard')
        legacy = {'v': 2, 'onboarded': True, 'days': {
            '2026-01-05': {'log': [], 'water': [], 'steps': 5000, 'burn': '2800'},
            '2026-01-06': {'log': [], 'water': [], 'burn': -5, 'workouts': [
                {'id': 'a', 'type': 'gym', 't': 1, 'kcal': None, 'mins': '45', 'day': 'push', 'ex': [
                    {'id': 'e1', 'g': 'chest', 'p': 'upper', 'eq': 'db', 'sets': [{'w': '30', 'r': '10'}, {'w': None, 'r': None}]},
                    {'id': 'e2', 'g': 'wings', 'sets': [{'w': 1, 'r': 1}]},
                    {'id': 'e3', 'g': 'shoulders', 'p': 'odd', 'eq': 'rope', 'sets': [{'w': 0, 'r': 12}]}]},
                {'id': 'b', 'type': 'gym', 'ex': []}]}}}
        mp.evaluate("s => localStorage.setItem('qoot:v1', JSON.stringify(s))", legacy); mp.reload(); mp.wait_for_selector('.week')
        wk = mp.evaluate("[Qoot.state.days['2026-01-05'].workouts, Qoot.state.days['2026-01-06'].workouts]")
        ok('old steps become an activity', len(wk[0]) == 1 and wk[0][0]['kcal'] == 200, wk[0])
        ok('existing users skip the setup step and keep the watch', mp.evaluate('[Qoot.state.settings.trackAsked, Qoot.state.settings.track.watch, Qoot.state.settings.track.steps]') == [True, True, False])
        ok('version 1 steps are not counted twice', mp.evaluate("Qoot.state.days['2026-01-05'].steps") is None)
        ok('a stored watch total is kept, a bad one dropped', mp.evaluate("[Qoot.state.days['2026-01-05'].burn, Qoot.state.days['2026-01-06'].burn]") == [2800, None])
        ok('a stored session is tidied', len(wk[1]) == 1 and [e['g'] for e in wk[1][0]['ex']] == ['chest', 'shoulders'] and wk[1][0]['ex'][0]['sets'] == [{'w': 30, 'r': 10}]
           and wk[1][0]['ex'][1]['p'] == 'front' and wk[1][0]['ex'][1]['eq'] is None and wk[1][0]['ex'][1]['sets'] == [{'w': None, 'r': 12}] and wk[1][0]['mins'] == 45, wk[1])
        mctx.close()

        # ---------- The Claude link, with Claude as the AI ----------
        # A stand-in for the Claude runtime: Claude for the AI, the artifact's database (its "server" lives
        # here in the test, so a wiped browser can meet the same account again), who is viewing, and file saves.
        # mode: owner (may write their own space), readonly (can't write there), out (signed out), nodb (a link without a database).
        MOCK = r"""(() => {
          const SRV = JSON.parse(%SRV%), MODE = %MODE%, meta = { fromCache: false, hasPendingWrites: false };
          window.__srv = SRV; window.__writes = 0;
          const clone = o => JSON.parse(JSON.stringify(o)), deny = () => { throw { code: 'invalid_argument', message: 'not allowed' }; };
          const snap = path => { const docs = Object.keys(SRV).filter(p => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')).sort()
            .map(p => ({ id: p.slice(path.length + 1), exists: true, data: () => clone(SRV[p]), metadata: meta }));
            return { docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: () => [] }; };
          const ref = path => ({ id: path.split('/').pop(), path,
            get: async () => ({ id: path.split('/').pop(), exists: path in SRV, data: () => (path in SRV ? clone(SRV[path]) : undefined), metadata: meta }),
            set: async d => { if (MODE !== 'owner') deny(); SRV[path] = clone(d); window.__writes++; },
            delete: async () => { if (MODE !== 'owner') deny(); delete SRV[path]; } });
          const db = { doc: ref, collection: path => ({ path, doc: id => ref(path + '/' + id), get: async () => snap(path),
            onSnapshot: next => { const tm = setTimeout(() => next(snap(path)), 20); return () => clearTimeout(tm); } }) };
          const user = { id: async () => (MODE === 'out' ? null : 'u_test'), isOwner: async () => MODE === 'owner', canEdit: async () => MODE === 'owner', can: async () => null };
          const downloads = { save: async f => { window.__saved = { filename: f.filename, data: String(f.data) }; return { status: 'saved' }; } };
          const sample = Object.assign(async () => ({ text: '' }), { json: async prompt => { window.__sampled = prompt;
            return { items: [{ name: 'قهوة عربية', qty: 1, unit: 'cup', kcal: 5, p: 0.3, f: 0, c: 0.8, mine: false }] }; } });
          window.claude = { use: async name => ((MODE === 'out' && name === 'sample') || (MODE === 'nodb' && name === 'db') ? null : ({ db, user, downloads, sample })[name] || null) };
        })();"""
        claude_mock = lambda srv, mode='owner': MOCK.replace('%SRV%', json.dumps(json.dumps(srv))).replace('%MODE%', json.dumps(mode))
        PREVIEW_URL = (ROOT / 'dist' / 'qoot-preview.html').as_uri()
        fctx = b.new_context(**mob)
        fp = fctx.new_page(); watch(fp, 'preview')
        fp.add_init_script(claude_mock({}))
        fp.goto(PREVIEW_URL); fp.wait_for_selector('.onboard')
        ok('shared link starts at the welcome screen', fp.locator('.onboard').count() == 1)
        fp.click('#ob-demo'); fp.wait_for_selector('.week')
        open_add(fp); fp.wait_for_selector(top('#ai-text'))
        ok('no food-search tab at the shared link', fp.locator(top('[data-act=addTab]')).count() == 3 and fp.locator(top('[data-act=addTab][data-v=off]')).count() == 0)
        fp.fill(top('#ai-text'), 'بيضتين وفنجال قهوة'); fp.click(top('#ai-go')); fp.wait_for_selector(top('.ai-it >> nth=1'))
        ok('link: own food plus Claude for the rest', fp.locator(top('.tag.mine')).count() == 1 and 'قهوة عربية' in txt(fp, top('.ai-list')))
        ok('link: only the unknown part went to Claude', 'قهوة' in fp.evaluate('window.__sampled') and 'بيضتين' not in fp.evaluate('window.__sampled.split("What they ate:")[1]'))
        fp.keyboard.press('Escape'); fp.wait_for_timeout(250)
        fp.click('#tab-reports')
        ok('link hides printing', fp.locator('#print-btn').count() == 0)
        fp.click('#tab-settings')
        ok('link offers a backup file and a copy', fp.locator('#export-file').count() == 1 and fp.locator('#export-copy').count() == 1)
        ok('demo data is never sent to the account', fp.evaluate('window.__writes') == 0 and fp.evaluate('Object.keys(window.__srv).length') == 0)
        fctx.close()

        # ---------- The Claude link keeps a copy in your account ----------
        octx = b.new_context(**mob)
        op = octx.new_page(); watch(op, 'owner')
        op.add_init_script(claude_mock({}))
        op.goto(PREVIEW_URL); op.wait_for_selector('.onboard')
        op.wait_for_function("document.getElementById('cloud-st').dataset.state === 'on'")
        ok('welcome screen says your data goes to your account', 'محفوظة في حسابك' in txt(op, '#cloud-st'))
        finish_setup(op, on=('watch',))
        open_add(op); op.wait_for_selector(top('[data-act=addTab][data-v=manual]'))
        op.click(top('[data-act=addTab][data-v=manual]')); op.wait_for_selector(top('#qk-name'))
        op.fill(top('#qk-name'), 'كبسة'); op.fill(top('#qk-p'), '35'); op.fill(top('#qk-f'), '25'); op.fill(top('#qk-c'), '90')
        op.click(top('#qk-go')); op.wait_for_timeout(250)
        op.click('#tab-workout'); op.fill('#burn-in', '2900'); op.click('#bal-card button[type=submit]')
        op.wait_for_function("Object.keys(window.__srv).some(p => /\\/d\\d{4}-\\d\\d[ab]$/.test(p)) && Qoot.cloud.dirty.length === 0", timeout=8000)
        srv = op.evaluate('window.__srv')
        ids = sorted(p.split('/')[-1] for p in srv)
        ok('your data went to your private space', all(p.startswith('data/users/u_test/') for p in srv) and {'meta', 'foods', 'meals'} <= set(ids) and any(re.match(r'd\d{4}-\d\d[ab]$', i) for i in ids), ids)
        ok('the AI key never leaves the browser', srv['data/users/u_test/meta']['data']['settings']['ai']['key'] == '')
        op.click('#tab-settings')
        ok('settings say it is saved to your account', op.get_attribute('#cloud-st', 'data-state') == 'on' and 'محفوظة في حسابك' in txt(op, '#cloud-st'))
        octx.close()

        # The browser forgets everything; the account brings it back
        wctx = b.new_context(**mob)
        wp = wctx.new_page(); watch(wp, 'wiped')
        wp.add_init_script(claude_mock(srv))
        wp.goto(PREVIEW_URL); wp.wait_for_selector('.week', timeout=8000)
        ok('after a wipe, your food comes back from the account', wp.evaluate("Object.values(Qoot.state.days).some(d => d.log.some(e => e.name === 'كبسة'))"))
        ok('and so does the watch total', wp.evaluate("Object.values(Qoot.state.days).some(d => d.burn === 2900)") and 'استُعيدت' in txt(wp, '#toast'))
        wp.click('#tab-settings'); wp.click('#reset-btn'); wp.click(top('[data-act=confirmYes]'))
        wp.wait_for_function('Object.keys(window.__srv).length === 0', timeout=8000)
        ok('erasing everything erases the account copy too', wp.evaluate('Object.keys(window.__srv).length') == 0)
        wctx.close()

        # ---------- A friend on the public link can't write to the account: browser + backups ----------
        rctx = b.new_context(**mob)
        rp = rctx.new_page(); watch(rp, 'friend')
        rp.add_init_script(claude_mock({}, 'readonly'))
        rp.goto(PREVIEW_URL); rp.wait_for_selector('.onboard'); finish_setup(rp)
        open_add(rp); rp.wait_for_selector(top('[data-act=addTab][data-v=manual]'))
        rp.click(top('[data-act=addTab][data-v=manual]')); rp.wait_for_selector(top('#qk-name'))
        rp.fill(top('#qk-name'), 'سلطة'); rp.fill(top('#qk-p'), '5'); rp.fill(top('#qk-f'), '10'); rp.fill(top('#qk-c'), '15')
        rp.click(top('#qk-go')); rp.wait_for_function("Qoot.cloud.state === 'local'", timeout=8000)
        rp.evaluate("""(() => { const s = Qoot.state, tk = Object.keys(s.days).find(k => s.days[k].log.length), e = s.days[tk].log[0], d = new Date(tk + 'T12:00');
          for (const n of [1, 2]) { const x = new Date(d); x.setDate(d.getDate() - n);
            const k = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
            s.days[k] = { log: [Object.assign({}, e, { id: e.id + n })], water: [], workouts: [], weight: null, burn: null }; } })()""")
        rp.click('#tab-water'); rp.click('#tab-home'); rp.wait_for_selector('#backup-bar')
        ok('after a few days, a nudge to save a backup', 'نسخة' in txt(rp, '#backup-bar'))
        rp.click('#backup-bar button'); rp.wait_for_function('window.__saved')
        saved = rp.evaluate('window.__saved')
        ok('the backup file is saved through Claude', saved['filename'].endswith('.json') and json.loads(saved['data'])['onboarded'] is True and len(json.loads(saved['data'])['days']) >= 3)
        rp.wait_for_timeout(150)
        ok('the nudge goes once you have a backup', rp.locator('#backup-bar').count() == 0)
        rp.click('#tab-settings')
        ok('a friend is told the data stays in this browser', rp.get_attribute('#cloud-st', 'data-state') == 'local' and 'المتصفح' in txt(rp, '#cloud-st'))
        rctx.close()

        # ---------- Saved data that can't be read is kept aside, not overwritten ----------
        xctx = b.new_context(**mob)
        xp = xctx.new_page(); watch(xp, 'rescue')
        xp.add_init_script("if (!sessionStorage.getItem('seeded')) { localStorage.setItem('qoot:v1', '{not json'); sessionStorage.setItem('seeded', '1'); }")
        xp.goto(f'http://localhost:{PORT}/'); xp.wait_for_selector('.onboard')
        ok('unreadable data is kept aside', xp.evaluate("localStorage.getItem('qoot:v1:rescue')") == '{not json' and xp.locator('.rescue').count() == 1)
        xctx.close()

        # ---------- The Claude link for a friend who isn't signed in ----------
        gctx = b.new_context(**mob)
        gp = gctx.new_page(); watch(gp, 'guest')
        gp.add_init_script(claude_mock({}, 'out'))
        gp.goto(PREVIEW_URL); gp.wait_for_selector('.onboard')
        gp.wait_for_function("document.getElementById('cloud-st').dataset.state === 'local'")
        ok('signed out: told data stays in this browser until you sign in', 'سجّل الدخول' in txt(gp, '#cloud-st'))
        nctx = b.new_context(**mob)
        np_ = nctx.new_page(); watch(np_, 'public')
        np_.add_init_script(claude_mock({}, 'nodb'))
        np_.goto(PREVIEW_URL); np_.wait_for_selector('.onboard')
        np_.wait_for_function("document.getElementById('cloud-st').dataset.state === 'local'")
        ok('a link without a database says so, and does not ask to sign in', 'غير متاح' in txt(np_, '#cloud-st') and 'سجّل الدخول' not in txt(np_, '#cloud-st'))
        nctx.close()
        gp.click('#ob-demo'); gp.wait_for_selector('.week')
        open_add(gp); gp.wait_for_selector(top('#ai-text'))
        ok('guest is told to sign in for any food', 'Claude' in txt(gp, top('.add-body .fine')))
        gp.fill(top('#ai-text'), 'بيضتين وقهوة'); gp.click(top('#ai-go')); gp.wait_for_selector(top('.ai-unk'))
        ok('guest: saved food counted, unknown one offered to add', gp.locator(top('.tag.mine')).count() == 1 and gp.locator(top('[data-act=aiNewFood]')).count() == 1 and gp.locator(top('[data-act=aiOff]')).count() == 0)
        gctx.close()
        b.close()
finally:
    server.terminate()

failed = [c for c in checks if not c[1]]
print(f'\n{len(checks) - len(failed)}/{len(checks)} checks passed')
for msg in problems: print('PROBLEM', msg)
sys.exit(1 if failed or problems else 0)
