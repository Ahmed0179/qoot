"""Takes the README screenshots with the sample data, and the picture shown with the link (icons/share.png).

    python3 tools/screenshots.py      # set CHROME=/path/to/chrome to use another browser
"""
import datetime, os, pathlib, shutil, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs' / 'screenshots'
shutil.rmtree(OUT, ignore_errors=True); OUT.mkdir(parents=True)
PORT = 8791
server = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(ROOT)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
TOP = '.layer.open:not(:has(~ .layer.open))'
try:
    with sync_playwright() as p:
        exe = os.environ.get('CHROME')
        b = p.chromium.launch(executable_path=exe) if exe else p.chromium.launch()
        pg = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pg.add_init_script('window.print = () => {};')
        pg.clock.set_fixed_time(datetime.datetime.now().replace(hour=13, minute=30))  # lunch, whenever this runs
        pg.goto(f'http://localhost:{PORT}/'); pg.wait_for_selector('.onboard')
        pg.add_style_tag(content='#toast{display:none!important}')
        def shot(name): pg.wait_for_timeout(450); pg.screenshot(path=str(OUT / name))
        shot('welcome.png')
        pg.click('#ob-demo'); pg.wait_for_selector('.week')
        pg.add_style_tag(content='#toast{display:none!important} .demo-bar{display:none!important}')
        shot('home.png')
        # Type what you ate: your own foods are matched on the phone, no AI needed
        pg.click('#fab'); pg.wait_for_selector(f'{TOP} #ai-text')
        pg.fill(f'{TOP} #ai-text', '٥ بيضات وتوست أسمر قطعتين'); pg.click(f'{TOP} #ai-go'); pg.wait_for_selector(f'{TOP} .ai-tot')
        shot('add-ai.png')
        pg.click(f'{TOP} [data-act=addTab][data-v=saved]'); shot('add-saved.png')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.click('#weight-tile'); pg.wait_for_selector(f'{TOP} #wt-in'); shot('weight.png')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.click('#tab-water'); shot('water.png')
        pg.click('#tab-workout'); shot('workout.png')
        pg.click('.wlog .gy .wk-open'); pg.wait_for_selector(f'{TOP} .gx'); shot('gym.png')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.click('#tab-reports'); shot('reports.png')
        pg.click('[data-act=dmode][data-v=month]'); pg.evaluate('scrollTo(0, 520)'); shot('reports-month.png')
        pg.click('[data-act=dmode][data-v=week]'); pg.evaluate('scrollTo(0, 0)')
        pg.click('[data-act=period][data-d="-1"]'); pg.click('[data-act=openCi]'); pg.wait_for_selector(f'{TOP} .rate'); shot('rating.png')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        pg.click('#print-btn'); report = pg.inner_html('#print')
        pg.click('#tab-settings'); pg.wait_for_selector('#week-start')
        pg.evaluate("document.querySelector('#week-start').closest('.card').scrollIntoView({block: 'start'}); scrollBy(0, -12)"); shot('settings.png')
        pg.click('[data-act=lang][data-v=en]'); pg.click('#tab-home'); pg.evaluate('scrollTo(0, 0)'); shot('home-en.png')
        # The printed report, on an A4 page
        pg = b.new_page(viewport={'width': 794, 'height': 1123}); pg.goto(f'http://localhost:{PORT}/'); pg.wait_for_selector('.scene')
        pg.evaluate("h => { document.getElementById('print').innerHTML = h; }", report); pg.emulate_media(media='print')
        pg.add_style_tag(content='@media print { body { padding: 14mm } }'); shot('report-week.png')
        # The picture shown with the link on LinkedIn, WhatsApp and X: og:image in index.html
        pg.emulate_media(media='screen'); pg.set_viewport_size({'width': 1200, 'height': 630})
        pg.evaluate('''() => { const [logo, scene] = ['.wm-hero', '.scene'].map(q => document.querySelector(q).outerHTML);
            document.body.innerHTML = `<div class="share" dir="rtl"><div>${logo}<h1>يومًا بعد يوم،<br>حتى يكتمل البدر</h1><p>لمتابعة السعرات والماكروز والماء والوزن</p></div>${scene}</div>`; }''')
        pg.add_style_tag(content='.share{display:flex;align-items:center;justify-content:center;gap:72px;height:630px} .share div{width:470px} .share .wm-hero{width:400px;height:auto;color:var(--moon)} .share .scene{width:500px;height:auto;margin:0} .share h1{margin:44px 0 0;font:600 50px/1.25 var(--pixel)} .share p{margin:18px 0 0;color:var(--ink2);font-size:25px}')
        pg.wait_for_timeout(450); pg.screenshot(path=str(ROOT / 'icons' / 'share.png'))
        b.close()
finally:
    server.terminate()
print('saved to', OUT)
