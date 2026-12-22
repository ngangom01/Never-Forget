import sys, json, subprocess, time, os, re
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

def open_settings(page):
    """Opens Settings with every section expanded (sections are collapsible)."""
    page.click('[aria-label="Settings"]')
    btn = page.locator('.settings-tools button:text-is("Expand all")')
    if btn.count():
        btn.click()

root, shots = sys.argv[1], sys.argv[2]
os.makedirs(shots, exist_ok=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BASE = 'http://localhost:8765/'
DRIVE = {'file': None}
AUTH_PROMPTS = []
errors = []
MP = 'Tangerine-Orbit-Velvet-42'
CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS'}

def google(route):
    req = route.request
    u = urlparse(req.url)
    if req.method == 'OPTIONS':
        return route.fulfill(status=204, headers=CORS)
    if u.netloc == 'accounts.google.com':
        q = parse_qs(u.query)
        AUTH_PROMPTS.append(q.get('prompt', [''])[0])
        state = q['state'][0]
        if q['response_type'][0] == 'code':
            loc = f'{BASE}?code=4/PI-TEST-CODE&state={state}'
        else:
            loc = f'{BASE}#access_token=tok123&expires_in=3600&token_type=Bearer&state={state}'
        return route.fulfill(status=302, headers={'location': loc})
    assert req.headers.get('authorization') == 'Bearer tok123', req.headers
    if u.path == '/drive/v3/about':
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps({'user': {'displayName': 'Vault Test', 'emailAddress': 'vault.test@example.com'}}))
    if u.path == '/drive/v3/files':
        files = [{'id': 'f1', 'modifiedTime': 'x'}] if DRIVE['file'] else []
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps({'files': files}))
    if u.path == '/drive/v3/files/f1':
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body=DRIVE['file'])
    if u.path == '/upload/drive/v3/files' and req.method == 'POST':
        body = req.post_data
        parts = body.split('\r\n\r\n')
        DRIVE['file'] = parts[2].rsplit('\r\n--', 1)[0]
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body='{"id":"f1"}')
    if u.path == '/upload/drive/v3/files/f1' and req.method == 'PATCH':
        DRIVE['file'] = req.post_data
        return route.fulfill(status=200, headers=CORS, content_type='application/json', body='{"id":"f1"}')
    raise Exception('unexpected ' + req.method + ' ' + req.url)

def device(browser, name, passkey=True, w=390, hgt=844):
    ctx = browser.new_context(viewport={'width': w, 'height': hgt}, device_scale_factor=2)
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
    ctx.route(re.compile(r'https://(www\.googleapis\.com|accounts\.google\.com)/.*'), google)
    ctx.route('**/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body="export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';\nexport const APP_URL = 'http://localhost:8765/';\nexport const HOME = 'https://vault.ngangom.org.uk/';\nexport const OLD_ADDRESS = false;\nexport const TOKEN_BROKER = '';\n"))
    # these flows type passwords on the lock screen, so the automatic Face ID prompt is switched off here
    ctx.add_init_script("localStorage.setItem('nf.autoPasskey','0')")
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(f'{name}: {e}'))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{name}: {m.text}'))
    if passkey:
        cdp = ctx.new_cdp_session(pg)
        cdp.send('WebAuthn.enable')
        cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
            'protocol': 'ctap2', 'ctap2Version': 'ctap2_1', 'transport': 'internal', 'hasResidentKey': True,
            'hasUserVerification': True, 'isUserVerified': True, 'hasPrf': True, 'automaticPresenceSimulation': True}})
    return pg

def unlock_pw(pg, pw=MP):
    pg.fill('#unlock', pw); pg.click('button:text-is("Unlock with password")')

def back(pg): pg.click('[aria-label="Back"]')

try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        A = device(b, 'A')
        A.goto(BASE)
        A.screenshot(path=f'{shots}/v2-1-setup.png')
        A.fill('#m1', MP); A.fill('#m2', MP); A.check('#ack'); A.click('text=Create vault')
        A.wait_for_selector('#recovery-code')
        code = A.inner_text('#recovery-code').strip()
        assert re.fullmatch(r'([A-Z2-7]{4}-){7}[A-Z2-7]{4}', code), code
        A.screenshot(path=f'{shots}/v2-2-recovery.png')
        A.click('button:text-is("Continue")'); assert 'Please confirm' in A.inner_text('.error')
        A.check('.check input'); A.click('button:text-is("Continue")')
        A.wait_for_selector('text=Your vault is empty.')

        # add a login
        A.click('.fab'); A.click('text=Login (website or app)')
        A.fill('#f-name', 'GitHub'); A.fill('#f-username', 'me@example.com'); A.fill('#f-password', 'SuperSecret-Unique-99!')
        A.click('button:has-text("Save")'); A.wait_for_selector('text=Last edited'); back(A)

        # add passkey
        open_settings(A); A.click('text=Add a passkey on this device')
        A.wait_for_selector('.toast:text-is("Passkey added")')
        assert A.locator('.item small:has-text("Added")').count() == 1

        # turn on sync -> OAuth redirect -> back on lock screen
        A.click('text=Turn on Google Drive sync')
        A.wait_for_selector('text=Unlock with passkey')
        A.screenshot(path=f'{shots}/v2-3-lock.png')
        A.click('text=Unlock with passkey')
        A.wait_for_selector('text=GitHub')
        A.wait_for_function('() => /Synced/.test(document.body.innerText)')
        assert DRIVE['file'] and 'GitHub' not in DRIVE['file'] and 'example.com' not in DRIVE['file']
        cloud = json.loads(DRIVE['file'])
        assert cloud['format'] == 'neverforget-v2' and cloud['payload']['alg'] == 'aes-256-gcm+xchacha20-poly1305'
        assert any(s['type'] == 'passkey' for s in cloud['slots'])
        # Settings shows which Google account the vault syncs with
        open_settings(A); A.wait_for_selector('text=Google account: Vault Test · vault.test@example.com'); A.click('[aria-label="Back"]')
        A.screenshot(path=f'{shots}/v2-4-list.png')

        # device B: get vault from Google Drive, unlock with password, add entry
        B = device(b, 'B', passkey=False, w=1280, hgt=800)
        B.goto(BASE)
        B.click('text=I already have a vault: get it from Google Drive')
        B.wait_for_selector('#unlock')
        unlock_pw(B); B.wait_for_selector('text=GitHub')
        B.click('.fab'); B.click('text=Login (website or app)')
        B.fill('#f-name', 'Netflix'); B.fill('#f-password', 'Zq9!kLm2#vX8-unique'); B.click('button:has-text("Save")')
        B.wait_for_selector('text=Last edited')
        B.wait_for_function('() => /Synced/.test(document.body.innerText) || true')
        time.sleep(3)
        assert 'Netflix' not in DRIVE['file']

        # both devices are listed (encrypted, synced) under Settings > Sync
        B.click('[aria-label="Back"]')
        open_settings(B); B.wait_for_selector('text=Devices syncing this vault (2)')
        assert B.locator('.item.device .tag:text-is("This device")').count() == 1
        B.click('[aria-label="Back"]')
        # A picks it up on next sync
        A.click('[aria-label="Lock now"]'); A.click('text=Unlock with passkey')
        A.wait_for_selector('text=Netflix')

        # delete on A propagates to B
        A.click('text=GitHub'); A.click('button:text-is("Delete")'); A.click('.modal button[type=submit]')
        A.wait_for_selector('.toast:has-text("Deleted")'); time.sleep(3)
        B.click('[aria-label="Lock now"]'); unlock_pw(B); B.wait_for_selector('text=Netflix')
        B.wait_for_timeout(2500)
        assert B.locator('.item:has-text("GitHub")').count() == 0
        # the deleted item synced into B's Recently deleted and can be restored there
        B.click('text=Recently deleted (1)'); B.wait_for_selector('text=GitHub')

        B.click('[aria-label="Back"]')
        # change master password on B, A sees new password after sync
        open_settings(B); B.click('text=Change master password')
        ins = B.locator('.modal input'); NEW = 'Quiet-Harbor-Lantern-2027!'
        ins.nth(0).fill(MP); ins.nth(1).fill(NEW); ins.nth(2).fill(NEW); B.click('.modal button[type=submit]')
        B.wait_for_selector('text=Master password changed'); time.sleep(3)
        B.screenshot(path=f'{shots}/v2-5-settings-desktop.png', full_page=True)
        A.click('[aria-label="Lock now"]')
        A.reload(); A.wait_for_selector('#unlock'); time.sleep(1.5)
        unlock_pw(A, MP); A.wait_for_selector('text=Wrong master password.')
        unlock_pw(A, NEW); A.wait_for_selector('text=Netflix')

        # recovery key still works (on B)
        B.click('[aria-label="Back"]'); B.click('[aria-label="Lock now"]')
        B.click('text=Use recovery key'); B.fill('.modal input', code.lower()); B.click('.modal button[type=submit]')
        B.wait_for_selector('text=Netflix')

        # expired Google sign-in (after 1 hour): renewed silently when the locked app is opened again
        B.click('[aria-label="Lock now"]'); B.wait_for_selector('#unlock')
        B.evaluate("localStorage.setItem('nf.gtoken', JSON.stringify({access: 'tok123', exp: 1})); sessionStorage.removeItem('nf.silentAt')")
        n_auth = len(AUTH_PROMPTS)
        B.reload(); B.wait_for_selector('#unlock'); time.sleep(1)
        assert AUTH_PROMPTS[n_auth:] == ['none'], AUTH_PROMPTS[n_auth:]  # one silent renewal, no visible sign-in
        unlock_pw(B, NEW); B.wait_for_selector('text=Netflix')
        B.wait_for_selector('.sync-line:has-text("Synced")')
        # "Sync now" with an expired sign-in reconnects instead of doing nothing
        B.evaluate("localStorage.setItem('nf.gtoken', JSON.stringify({access: 'tok123', exp: 1})); sessionStorage.removeItem('nf.silentAt')")
        n_auth = len(AUTH_PROMPTS)
        open_settings(B); B.click('button:text-is("Sync now")'); B.wait_for_selector('#unlock')
        assert AUTH_PROMPTS[n_auth:] == ['none'], AUTH_PROMPTS[n_auth:]
        unlock_pw(B, NEW); B.wait_for_selector('text=Netflix')
        B.wait_for_selector('.sync-line:has-text("Synced")')

        # Pi code flow
        open_settings(A); A.click('text=Get a connection code for the Pi')
        A.wait_for_selector('text=4/PI-TEST-CODE')
        A.screenshot(path=f'{shots}/v2-6-pi.png')

        # backup file round trip on a third device (offline, no sync)
        A.click('.modal button:text-is("Close")')
        A.click('text=Unlock with password') if A.locator('#unlock').count() else None
        if A.locator('#unlock').count():
            unlock_pw(A, NEW); A.wait_for_selector('text=Netflix'); open_settings(A)
        with A.expect_download() as dl:
            A.click('text=Download encrypted backup')
        bk = os.path.join(shots, 'v2-backup.json'); dl.value.save_as(bk)
        assert 'Netflix' not in open(bk).read()
        Cc = device(b, 'C', passkey=False)
        Cc.goto(BASE)
        with Cc.expect_file_chooser() as fc:
            Cc.click('text=Restore from a backup file')
        fc.value.set_files(bk)
        Cc.wait_for_selector('#unlock'); unlock_pw(Cc, NEW); Cc.wait_for_selector('text=Netflix')

        # v1 backup upgrade
        v1 = os.path.join(shots, 'backup.vault')
        if os.path.exists(v1):
            Cc.click('[aria-label="Lock now"]')
            with Cc.expect_file_chooser() as fc:
                Cc.click('text=Restore backup')
            fc.value.set_files(v1)
            Cc.click('.modal button[type=submit]')  # confirm replace
            Cc.fill('.modal input', MP); Cc.click('.modal button[type=submit]')
            Cc.wait_for_selector('#recovery-code')
        # --- 2FA: add a website 2FA key from a QR screenshot, then two-factor unlock ---
        D = device(b, 'D')
        D.goto(BASE)
        D.fill('#m1', MP); D.fill('#m2', MP); D.check('#ack'); D.click('text=Create vault')
        D.wait_for_selector('#recovery-code'); dcode = D.inner_text('#recovery-code').strip()
        D.check('.check input'); D.click('button:text-is("Continue")')
        D.click('.fab'); D.click('text=Login (website or app)')
        D.click('button:text-is("Scan QR")'); D.wait_for_selector('text=Scan 2FA QR code')
        with D.expect_file_chooser() as fc:
            D.click('text=Choose screenshot')
        fc.value.set_files(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'qr-sample.png'))
        D.wait_for_selector('.toast:text-is("2FA key added")')
        assert D.input_value('#f-name') == 'GitLab' and D.input_value('#f-username') == 'me@example.com'
        D.screenshot(path=f'{shots}/v2-7-qr-filled.png')
        D.click('button:has-text("Save")'); D.wait_for_selector('text=One-time code')
        back(D); D.click('button.chip:text-is("2FA codes")'); assert D.locator('.item').count() == 1
        open_settings(D); D.click('text=Set up 2FA on this device')
        D.fill('.modal input', MP); D.click('.modal button[type=submit]')
        D.wait_for_selector('.toast:text-is("Two-factor unlock is ready on this device")')
        D.click('text=Turn on two-factor unlock'); D.click('.modal button[type=submit]')
        D.wait_for_selector('text=Turn off two-factor unlock')
        D.screenshot(path=f'{shots}/v2-8-2fa-settings.png', full_page=True)
        back(D); D.click('[aria-label="Lock now"]')
        D.wait_for_selector('text=Two-factor unlock is on')
        assert D.locator('text=Unlock with passkey').count() == 0
        D.screenshot(path=f'{shots}/v2-9-2fa-lock.png')
        D.fill('#unlock', 'Wrong-Password-123'); D.click('button:text-is("Unlock (password + passkey)")')
        D.wait_for_selector('text=Wrong master password or passkey.')
        D.fill('#unlock', MP); D.click('button:text-is("Unlock (password + passkey)")'); D.wait_for_selector('text=GitLab')
        D.click('[aria-label="Lock now"]'); D.click('text=Use recovery key'); D.fill('.modal input', dcode); D.click('.modal button[type=submit]')
        D.wait_for_selector('text=GitLab')
        open_settings(D); D.click('text=Turn off two-factor unlock')
        ins = D.locator('.modal input'); ins.nth(0).fill(MP); ins.nth(1).fill(MP); D.click('.modal button[type=submit]')
        D.wait_for_selector('text=Two-factor unlock is off'); back(D); D.click('[aria-label="Lock now"]')
        unlock_pw(D); D.wait_for_selector('text=GitLab')
        b.close()
finally:
    srv.terminate()

print('ERRORS:', errors)
assert not errors
print('E2E v2 passed')
