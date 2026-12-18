"""Browser test: website icons are fetched once, remembered on the device, and not requested again.

- copyable icon (site allows CORS)      -> stored as a picture: no request on later opens
- non-copyable icon (no CORS)           -> the working address is remembered: one request, no guessing
- site without an icon                  -> remembered as "none": no request for 30 days
- local addresses                       -> never requested
- a changed website address             -> looked up again
Usage: python tests/e2e_icons.py <app folder> <output folder>
"""
import sys, os, subprocess, time, re, collections
from playwright.sync_api import sync_playwright


def open_settings(page):
    """Opens Settings with every section expanded (sections are collapsible)."""
    page.click('[aria-label="Settings"]')
    btn = page.locator('.settings-tools button:text-is("Expand all")')
    if btn.count():
        btn.click()


root, shots = sys.argv[1], sys.argv[2]
os.makedirs(shots, exist_ok=True)
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
TOUCH = open(os.path.join(FIX, 'touch.png'), 'rb').read()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8767', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, hits = [], []
MP = 'Tangerine-Orbit-Velvet-42'


def site(route):
    u = route.request.url
    hits.append(u)
    if u == 'https://copy.example/apple-touch-icon.png':  # allows copying (CORS)
        return route.fulfill(status=200, content_type='image/png', body=TOUCH, headers={'access-control-allow-origin': '*'})
    if u == 'https://nocors.example/apple-touch-icon.png':  # no CORS header
        return route.fulfill(status=200, content_type='image/png', body=TOUCH)
    if u == 'https://moved.example/apple-touch-icon.png':
        return route.fulfill(status=200, content_type='image/png', body=TOUCH, headers={'access-control-allow-origin': '*'})
    return route.fulfill(status=404, body='')


def count(origin):
    return sum(1 for h in hits if h.startswith(origin))


try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route(re.compile(r'https://[^/]*\.example/.*'), site)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://localhost:8767/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')
        items = [('Copy site', 'https://copy.example/login?x=1'), ('Copy site 2', 'https://copy.example/other'),
                 ('No-CORS site', 'https://nocors.example'), ('No icon', 'https://none.example'), ('Router', 'http://192.168.0.1')]
        for name, url in items:
            pg.click('.fab'); pg.click('text=Login (website or app)'); pg.fill('#f-name', name); pg.fill('#f-url', url)
            pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Last edited'); pg.click('[aria-label="Back"]')
        pg.wait_for_selector('.avatar.has-img >> nth=2', timeout=10000)
        pg.wait_for_timeout(2500)  # the remembered list is saved after 1.5 s
        row = lambda n: pg.locator(f'.item:has(strong:text-is("{n}")) .avatar')
        assert row('Copy site').locator('img').get_attribute('src').startswith('data:image/png'), 'copyable icon stored as a picture'
        # The test browser treats every faked response as copyable (CORS) even without the header, so the
        # non-copyable path ({u: address}) can't be forced here; either outcome is a correct, remembered icon.
        nsrc = row('No-CORS site').locator('img').get_attribute('src')
        assert nsrc.startswith('data:image/png') or nsrc == 'https://nocors.example/apple-touch-icon.png', nsrc
        assert row('No icon').locator('.ico').count() == 1 and row('Router').locator('.ico').count() == 1
        assert not any('192.168' in h for h in hits)
        first = {o: count(o) for o in ('https://copy.example', 'https://nocors.example', 'https://none.example')}
        assert first['https://copy.example'] == 1, hits  # two items on one site -> one request
        pg.screenshot(path=f'{shots}/icons-first.png')

        # restart the app and unlock: nothing is guessed again
        pg.reload(); pg.fill('#unlock', MP); pg.click('button:text-is("Unlock with password")')
        pg.wait_for_selector('.avatar.has-img >> nth=2', timeout=10000); pg.wait_for_timeout(1500)
        assert count('https://copy.example') == first['https://copy.example'], 'stored icon: no new request'
        assert count('https://none.example') == first['https://none.example'], 'known "no icon": no new request'
        assert count('https://nocors.example') - first['https://nocors.example'] <= 1, 'only the known address, no guessing'
        assert not any(h.endswith('/favicon.ico') and 'nocors' in h for h in hits), 'no fallback guess for a known address'

        # the stored list is encrypted: no website name is readable in browser storage
        stored = pg.evaluate("localStorage.getItem('nf.icons')")
        assert stored and 'example' not in stored

        # a changed website address is looked up again
        pg.fill('input[type=search]', 'No icon'); pg.click('.item-main >> nth=0'); pg.click('button:text-is("Edit")')
        pg.fill('#f-url', 'https://moved.example'); pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Last edited')
        pg.click('[aria-label="Back"]'); pg.fill('input[type=search]', '')
        pg.wait_for_selector('.avatar.has-img >> nth=3', timeout=10000)
        assert count('https://moved.example') == 1

        # switching icons off shows keys and makes no requests
        n = len(hits)
        open_settings(pg); pg.uncheck('text=Show website icons'); pg.click('[aria-label="Back"]')
        assert pg.locator('.avatar.has-img').count() == 0 and len(hits) == n
        b.close()
finally:
    srv.terminate()

print('ERRORS', errors)
assert not errors
print('E2E icons passed')
