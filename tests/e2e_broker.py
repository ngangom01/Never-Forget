"""Lasting Google sign-in through the token helper (worker/token-broker.js), with Google, Drive and the
helper mocked: one sign-in, then silent renewals with no redirects; sealed refresh token; revocation;
turning sync off; restoring on a new device."""
import sys, json, subprocess, time, os, re, base64, hashlib
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

root, shots = sys.argv[1], sys.argv[2]
os.makedirs(shots, exist_ok=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8767', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BASE = 'http://localhost:8767/'
HELPER = 'https://token.ngangom.org.uk'
MP = 'Tangerine-Orbit-Velvet-42'
DRIVE = {'file': None}
AUTH = []          # every visit to Google's sign-in page
HELPER_CALLS = []  # (path, body)
STATE = {'challenge': None, 'n': 0, 'revoked': False, 'valid': set()}
errors = []
CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS'}

def b64url(b): return base64.urlsafe_b64encode(b).rstrip(b'=').decode()

def new_access():
    STATE['n'] += 1
    t = f'at-{STATE["n"]}'
    STATE['valid'] = {t}  # only the newest access token works, like a real expiry
    return t

def google(route):
    req = route.request; u = urlparse(req.url)
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers=CORS)
    if u.netloc == 'accounts.google.com':
        q = parse_qs(u.query); AUTH.append(q)
        assert q['response_type'][0] == 'code' and q['access_type'][0] == 'offline' and q['code_challenge_method'][0] == 'S256', q
        STATE['challenge'] = q['code_challenge'][0]
        return route.fulfill(status=302, headers={'location': f'{BASE}?code=4/CODE-{len(AUTH)}&state={q["state"][0]}'})
    auth = req.headers.get('authorization', '')
    if auth.removeprefix('Bearer ') not in STATE['valid']:
        return route.fulfill(status=401, headers=CORS, body='{}')
    if u.path == '/drive/v3/about':
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps({'user': {'displayName': 'Vault', 'emailAddress': 'vault@example.com'}}))
    if u.path == '/drive/v3/files':
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps({'files': [{'id': 'f1', 'modifiedTime': 'x'}] if DRIVE['file'] else []}))
    if u.path == '/drive/v3/files/f1':
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=DRIVE['file'])
    if u.path == '/upload/drive/v3/files' and req.method == 'POST':
        DRIVE['file'] = req.post_data.split('\r\n\r\n')[2].rsplit('\r\n--', 1)[0]
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body='{"id":"f1"}')
    if u.path == '/upload/drive/v3/files/f1' and req.method == 'PATCH':
        DRIVE['file'] = req.post_data
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body='{"id":"f1"}')
    raise Exception('unexpected ' + req.method + ' ' + req.url)

def helper(route):
    req = route.request; u = urlparse(req.url)
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers=CORS)
    body = json.loads(req.post_data or '{}'); HELPER_CALLS.append((u.path, body))
    j = lambda status, obj: route.fulfill(status=status, headers=CORS, content_type='application/json', body=json.dumps(obj))
    if u.path == '/token':
        assert b64url(hashlib.sha256(body['code_verifier'].encode()).digest()) == STATE['challenge'], 'PKCE mismatch'
        assert body['redirect_uri'] == BASE
        STATE['revoked'] = False
        return j(200, {'access_token': new_access(), 'expires_in': 3599, 'refresh_token': 'rt-SECRET-1'})
    if u.path == '/refresh':
        assert body['refresh_token'] == 'rt-SECRET-1', body
        if STATE['revoked']: return j(401, {'error': 'invalid_grant'})
        return j(200, {'access_token': new_access(), 'expires_in': 3599})
    if u.path == '/revoke':
        STATE['revoked'] = True
        return j(200, {'ok': True})
    return j(404, {'error': 'not_found'})

CONFIG = ("export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';\n"
          f"export const APP_URL = '{BASE}';\nexport const HOME = '{BASE}';\nexport const OLD_ADDRESS = false;\n"
          f"export const TOKEN_BROKER = '{HELPER}';\n")

def device(browser, name):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844})
    ctx.route(re.compile(r'https://(www\.googleapis\.com|accounts\.google\.com)/.*'), google)
    ctx.route(re.compile(r'https://token\.ngangom\.org\.uk/.*'), helper)
    ctx.route('**/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=CONFIG))
    ctx.add_init_script("localStorage.setItem('nf.autoPasskey','0')")
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(f'{name}: {e}'))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{name}: {m.text}'))
    return pg

def open_settings(pg):
    pg.click('[aria-label="Settings"]')
    btn = pg.locator('.settings-tools button:text-is("Expand all")')
    if btn.count(): btn.click()

def unlock(pg):
    pg.fill('#unlock', MP); pg.click('button:text-is("Unlock with password")')

def expire_access(pg):
    pg.evaluate("localStorage.setItem('nf.gtoken', JSON.stringify({access: 'old', exp: Date.now() - 1000}))")

def calls(path): return [c for c in HELPER_CALLS if c[0] == path]

try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        A = device(b, 'A')
        A.goto(BASE)
        A.fill('#m1', MP); A.fill('#m2', MP); A.check('#ack'); A.click('text=Create vault')
        A.wait_for_selector('#recovery-code'); A.check('.check input'); A.click('button:text-is("Continue")')
        A.wait_for_selector('text=Your vault is empty.')
        A.click('.fab'); A.click('text=Login (website or app)')
        A.fill('#f-name', 'GitHub'); A.fill('#f-username', 'me@example.com'); A.fill('#f-password', 'SuperSecret-Unique-99!')
        A.click('button:has-text("Save")'); A.wait_for_selector('text=Last edited'); A.click('[aria-label="Back"]')

        # 1. one sign-in: code flow with PKCE, swapped by the helper; synced after unlock
        open_settings(A); A.click('text=Turn on Google Drive sync')
        A.wait_for_selector('#unlock'); unlock(A); A.wait_for_selector('text=GitHub')
        A.wait_for_function("() => true"); A.wait_for_timeout(1500)
        assert len(AUTH) == 1 and len(calls('/token')) == 1, (AUTH, HELPER_CALLS)
        assert DRIVE['file'] and 'GitHub' not in DRIVE['file']
        sealed = A.evaluate("localStorage.getItem('nf.grefresh')")
        assert sealed and 'rt-SECRET' not in sealed, sealed          # stored, but encrypted
        assert A.evaluate("sessionStorage.getItem('nf.grefresh.p')") is None
        assert 'rt-SECRET' not in A.evaluate("JSON.stringify(localStorage)")

        # 2. access token ran out: "Sync now" renews silently, no trip to Google
        expire_access(A)
        open_settings(A); A.click('button:text-is("Sync now")')
        A.wait_for_selector('.toast:text-is("Synced")')
        assert len(AUTH) == 1 and len(calls('/refresh')) == 1, HELPER_CALLS

        # 3. hours later, app opened again (reload, token expired): no redirect, syncs after unlock
        expire_access(A)
        A.reload(); A.wait_for_selector('#unlock'); A.wait_for_timeout(800)
        assert len(AUTH) == 1, 'lock screen must not redirect to Google'
        assert A.url.startswith(BASE)
        unlock(A); A.wait_for_selector('text=GitHub'); A.wait_for_timeout(1500)
        assert len(calls('/refresh')) == 2 and len(AUTH) == 1, HELPER_CALLS
        A.screenshot(path=f'{shots}/broker-1-synced.png')

        # 4. Google ended the sign-in (password reset, access removed): forgotten, asks to reconnect
        STATE['revoked'] = True
        expire_access(A)
        open_settings(A); A.click('button:text-is("Sync now")')
        A.wait_for_timeout(800)
        assert A.evaluate("localStorage.getItem('nf.grefresh')") is None
        A.wait_for_url(re.compile(r'.*'), timeout=5000)
        A.wait_for_selector('#unlock')  # manual "Sync now" reconnects: a new sign-in, back on the lock screen
        assert len(AUTH) == 2 and len(calls('/token')) == 2
        unlock(A); A.wait_for_selector('text=GitHub'); A.wait_for_timeout(1500)
        assert A.evaluate("localStorage.getItem('nf.grefresh')")

        # 5. turning sync off ends the lasting sign-in at Google and removes it here
        open_settings(A); A.click('text=Turn off sync on this device'); A.click('.modal button:text-is("Turn off")')
        A.wait_for_selector('text=Turn on Google Drive sync')
        assert len(calls('/revoke')) == 1 and calls('/revoke')[0][1]['token'] == 'rt-SECRET-1'
        assert A.evaluate("localStorage.getItem('nf.grefresh')") is None and A.evaluate("localStorage.getItem('nf.gtoken')") is None

        # 6. new device: get the vault from Google Drive with one sign-in; lasting sign-in sealed after unlock
        B = device(b, 'B')
        B.goto(BASE); B.click('text=I already have a vault: get it from Google Drive')
        B.wait_for_selector('#unlock')
        assert B.evaluate("sessionStorage.getItem('nf.grefresh.p')") == 'rt-SECRET-1'  # waits for unlock
        unlock(B); B.wait_for_selector('text=GitHub'); B.wait_for_timeout(1500)
        assert B.evaluate("sessionStorage.getItem('nf.grefresh.p')") is None
        assert B.evaluate("localStorage.getItem('nf.grefresh')")
        B.screenshot(path=f'{shots}/broker-2-restored.png')
        b.close()
    assert not errors, errors
    print('E2E broker passed')
finally:
    srv.kill()
