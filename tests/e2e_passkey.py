"""Browser test: passkey naming, no duplicate passkeys, automatic Face ID prompt when the app opens,
and the setting that turns it off. Uses Chrome's virtual authenticator as the passkey.

Usage: python tests/e2e_passkey.py <app folder> <output folder>
"""
import sys, os, subprocess, time
from playwright.sync_api import sync_playwright


def open_settings(page):
    page.click('[aria-label="Settings"]')
    btn = page.locator('.settings-tools button:text-is("Expand all")')
    if btn.count():
        btn.click()


root, shots = sys.argv[1], sys.argv[2]
os.makedirs(shots, exist_ok=True)
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8773', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors = []
MP = 'Tangerine-Orbit-Velvet-42'
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        cdp = ctx.new_cdp_session(pg)
        cdp.send('WebAuthn.enable')
        auth = cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
            'protocol': 'ctap2', 'ctap2Version': 'ctap2_1', 'transport': 'internal', 'hasResidentKey': True,
            'hasUserVerification': True, 'isUserVerified': True, 'hasPrf': True, 'automaticPresenceSimulation': True}})['authenticatorId']
        pg.goto('http://localhost:8773/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')

        # add a passkey: short name in the password app, device remembered
        open_settings(pg); pg.click('text=Add a passkey on this device')
        pg.wait_for_selector('.toast:text-is("Passkey added")')
        creds = cdp.send('WebAuthn.getCredentials', {'authenticatorId': auth})['credentials']
        assert len(creds) == 1
        assert creds[0]['userName'].startswith('Never Forget · '), creds[0]['userName']
        assert pg.evaluate("localStorage.getItem('nf.pk.device')")

        # adding again on the same password app is refused (no duplicates)
        pg.click('text=Add a passkey on this device')
        pg.wait_for_selector('.toast:has-text("already has a Never Forget passkey")')
        assert len(cdp.send('WebAuthn.getCredentials', {'authenticatorId': auth})['credentials']) == 1
        assert pg.locator('.item small:has-text("Added")').count() == 1

        # opening the app asks for the passkey by itself and unlocks, with exactly one passkey request
        sign = lambda: cdp.send('WebAuthn.getCredentials', {'authenticatorId': auth})['credentials'][0]['signCount']
        before = sign()
        pg.reload()
        pg.wait_for_selector('.segmented', timeout=10000); pg.wait_for_timeout(2000)
        assert sign() - before == 1, f'passkey asked {sign() - before} times'

        # a brief "away" moment (like iOS showing the Face ID sheet) does not trigger a second prompt,
        # while a real return to the app (longer than 1.5 s away) does
        hide = "Object.defineProperty(document, 'hidden', {value: %s, configurable: true}); Object.defineProperty(document, 'visibilityState', {value: '%s', configurable: true}); document.dispatchEvent(new Event('visibilitychange'))"
        pg.click('[aria-label="Lock now"]'); pg.wait_for_selector('#unlock')
        before = sign()
        pg.evaluate(hide % ('true', 'hidden')); pg.wait_for_timeout(300); pg.evaluate(hide % ('false', 'visible')); pg.wait_for_timeout(1500)
        assert sign() == before and pg.locator('#unlock').count() == 1, 'blip must not prompt'
        pg.evaluate(hide % ('true', 'hidden')); pg.wait_for_timeout(1700); pg.evaluate(hide % ('false', 'visible'))
        pg.wait_for_selector('.segmented', timeout=10000); pg.wait_for_timeout(1500)
        assert sign() - before == 1, f'real return: passkey asked {sign() - before} times'

        # locking by hand does not pop the prompt straight back up
        pg.click('[aria-label="Lock now"]'); pg.wait_for_selector('#unlock'); pg.wait_for_timeout(1500)
        assert pg.locator('#unlock').count() == 1
        assert pg.locator('text=Use another passkey').count() == 0  # only one passkey: nothing to choose
        pg.click('text=Unlock with passkey'); pg.wait_for_selector('.segmented')

        # the automatic prompt can be switched off per device
        open_settings(pg); pg.uncheck('text=Ask for Face ID / fingerprint automatically when the app opens')
        pg.reload(); pg.wait_for_selector('#unlock'); pg.wait_for_timeout(1500)
        assert pg.locator('#unlock').count() == 1, 'stays locked when switched off'
        pg.screenshot(path=f'{shots}/lock-no-auto.png')
        b.close()
finally:
    srv.terminate()

print('ERRORS', errors)
assert not errors
print('E2E passkey passed')
