"""Browser test: privacy screen, breached-password check (mock Have I Been Pwned), version in Settings.

Usage: python tests/e2e_security.py <app folder> <output folder for screenshots>
"""
import sys, os, subprocess, time, re, hashlib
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
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8769', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, asked = [], []
MP = 'Tangerine-Orbit-Velvet-42'
LEAKED = {'password123': 2254650, 'Summer2019!': 1234}
SAFE = 'Zq9!kLm2#vX8-unique-and-long'


def hibp(route):
    req = route.request
    if req.method == 'OPTIONS':
        return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': 'add-padding'})
    prefix = req.url.rsplit('/', 1)[1]
    asked.append((prefix, req.headers.get('add-padding')))
    lines = [f'{"0" * 35}:0', f'{"F" * 35}:0']  # padding entries
    for pw, n in LEAKED.items():
        hh = hashlib.sha1(pw.encode()).hexdigest().upper()
        if hh.startswith(prefix):
            lines.append(f'{hh[5:]}:{n}')
    return route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='text/plain', body='\r\n'.join(lines))


try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route(re.compile(r'https://api\.pwnedpasswords\.com/.*'), hibp)
        ctx.route(re.compile(r'https://(?!localhost)(?!api\.pwnedpasswords).*'), lambda r: r.abort())
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://localhost:8769/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')
        for name, pw in [('Old forum', 'password123'), ('Shop', 'Summer2019!'), ('Bank', SAFE), ('Bank copy', SAFE)]:
            pg.click('.fab'); pg.click('text=Login (website or app)'); pg.fill('#f-name', name); pg.fill('#f-password', pw)
            pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Last edited'); pg.click('[aria-label="Back"]')

        # privacy screen covers the vault when the app goes to the background
        pg.evaluate("window.dispatchEvent(new Event('pagehide'))")
        assert pg.locator('.privacy-screen').count() == 1
        pg.screenshot(path=f'{shots}/privacy-screen.png')
        pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        assert pg.locator('.privacy-screen').count() == 0

        # breach check
        pg.click('text=Security check:'); pg.wait_for_selector('text=Not checked yet.')
        pg.click('text=Check for breached passwords')
        pg.wait_for_selector('.toast:has-text("2 passwords found in known breaches")')
        assert pg.locator('text=Seen 2,254,650 times in breaches').count() == 1
        assert pg.locator('text=Seen 1,234 times in breaches').count() == 1
        sent = {a[0] for a in asked}
        assert all(len(x) == 5 for x in sent), sent  # only 5-character prefixes leave the device
        assert all(a[1] == 'true' for a in asked), asked  # padding requested
        assert len(sent) == 3, sent  # one request per distinct password hash prefix (the two SAFE entries share one)
        pg.screenshot(path=f'{shots}/breach-check.png', full_page=True)
        pg.click('[aria-label="Back"]')
        pg.wait_for_selector('text=Security check: 2 breached')

        # changing a breached password clears its result
        pg.fill('input[type=search]', 'Old forum'); pg.click('.item-main >> nth=0'); pg.click('button:text-is("Edit")')
        pg.fill('#f-password', 'A-brand-new-Unique-pass-77'); pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Last edited')
        pg.click('[aria-label="Back"]'); pg.fill('input[type=search]', '')
        pg.wait_for_selector('text=Security check: 1 breached')

        # version in Settings
        open_settings(pg)
        about = pg.inner_text('.card:has(h2:text-is("About"))')
        assert re.search(r'Version \d+\.\d+\.\d+ · (build [0-9a-f]{7}|unofficial build)', about), about
        b.close()
finally:
    srv.terminate()

print('ERRORS', errors)
assert not errors
print('E2E security passed')
