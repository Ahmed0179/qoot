"""Takes the README screenshots with the sample data.

    python3 tools/screenshots.py      # set CHROME=/path/to/chrome to use another browser
"""
import os, pathlib, shutil, subprocess, sys, time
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
        pg.click('#print-btn'); pg.pdf(path=str(OUT / 'report-week.pdf'), format='A4', print_background=True)
        pg.click('#tab-settings'); pg.wait_for_selector('#week-start')
        pg.evaluate("document.querySelector('#week-start').closest('.card').scrollIntoView({block: 'start'}); scrollBy(0, -12)"); shot('settings.png')
        pg.click('[data-act=lang][data-v=en]'); pg.click('#tab-home'); pg.evaluate('scrollTo(0, 0)'); shot('home-en.png')
        b.close()
finally:
    server.terminate()
if shutil.which('pdftoppm'):
    subprocess.run(['pdftoppm', '-png', '-r', '80', '-f', '1', '-l', '1', '-singlefile', str(OUT / 'report-week.pdf'), str(OUT / 'report-week')], check=True)
(OUT / 'report-week.pdf').unlink(missing_ok=True)
print('saved to', OUT)
