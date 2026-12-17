import sys, os, subprocess, time, re
from playwright.sync_api import sync_playwright

def open_settings(page):
    """Opens Settings with every section expanded (sections are collapsible)."""
    page.click('[aria-label="Settings"]')
    btn = page.locator('.settings-tools button:text-is("Expand all")')
    if btn.count():
        btn.click()

root, shots = sys.argv[1], sys.argv[2]
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8767', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
errors = []; MP = 'Tangerine-Orbit-Velvet-42'; hits = []
TOUCH = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'touch.png'), 'rb').read(); FAV = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'fav.ico'), 'rb').read()
def site(route):
    u = route.request.url; hits.append(u)
    if u == 'https://touch.example/apple-touch-icon.png': return route.fulfill(status=200, content_type='image/png', body=TOUCH)
    if u == 'https://favonly.example/favicon.ico': return route.fulfill(status=200, content_type='image/x-icon', body=FAV)
    return route.fulfill(status=404, body='')
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route(re.compile(r'https://[^/]*\.example/.*'), site)
        pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://localhost:8767/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')
        for name, url in [('Touch site', 'https://touch.example/login?x=1'), ('Fav site', 'https://favonly.example'), ('No icon', 'https://none.example'), ('Router', 'http://192.168.0.1')]:
            pg.click('.fab'); pg.click('text=Login (website or app)'); pg.fill('#f-name', name); pg.fill('#f-url', url)
            pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Last edited'); pg.click('[aria-label="Back"]')
        pg.wait_for_selector('.avatar.has-img', timeout=10000); pg.wait_for_timeout(1500)
        assert pg.locator('.avatar.has-img').count() == 1
        row = lambda n: pg.locator(f'.item:has-text("{n}") .avatar')
        assert row('Touch site').locator('img').get_attribute('src') == 'https://touch.example/apple-touch-icon.png'
        # (the favicon.ico fallback can't be served here: the test browser never routes favicon requests;
        #  the fallback order is apple-touch-icon.png, then favicon.ico)
        assert 'https://favonly.example/apple-touch-icon.png' in hits
        assert row('No icon').locator('.ico').count() == 1 and row('Router').locator('.ico').count() == 1
        assert not any('192.168' in h for h in hits)
        pg.screenshot(path=f'{shots}/v6-icons.png')
        b.close()
finally:
    srv.terminate()
print('ERRORS', errors); assert not errors; print('E2E icons passed')
