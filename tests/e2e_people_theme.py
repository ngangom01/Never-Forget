import sys, os, subprocess, time, re
from playwright.sync_api import sync_playwright
root, shots = sys.argv[1], sys.argv[2]
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
errors = []; MP = 'Tangerine-Orbit-Velvet-42'
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, color_scheme='light')
        ctx.route(re.compile(r'https://(?!localhost).*'), lambda r: r.abort())  # offline icons -> key fallback
        pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://localhost:8766/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')
        pg.click('[aria-label="Settings"]')
        with pg.expect_file_chooser() as fc: pg.click('text=Import CSV')
        fc.value.set_files(os.path.join(shots, 'import-de.csv'))
        pg.wait_for_selector('text=Imported 316 items'); pg.click('text=Got it')
        assert pg.locator('.field input').nth(0).input_value() == 'Shakti' and pg.locator('.field input').nth(1).input_value() == 'Roshni'
        pg.click('[aria-label="Back"]')
        seg = pg.locator('.segmented button'); assert seg.all_inner_texts() == ['All', 'Shakti', 'Roshni', 'Shared'], seg.all_inner_texts()
        seg.nth(2).click(); n_r = pg.locator('.item').count(); assert n_r == 35, n_r
        assert pg.locator('.chip:text-is("Banking")').count() == 1 and pg.locator('.chip:has-text("Roshni")').count() == 0
        pg.screenshot(path=f'{shots}/v3-roshni-light.png')
        seg.nth(3).click(); assert pg.locator('.item').count() == 17
        seg.nth(0).click(); assert pg.locator('.item').count() == 316
        pg.fill('input[type=search]', 'poloniex.com'); pg.click('.item-main >> nth=0')
        assert pg.locator('.avatar .ico').count() >= 1  # key fallback when icon can't load
        pg.click('[aria-label="Back"]'); pg.fill('input[type=search]', '')
        pg.click('[aria-label="Switch light or dark theme"]')
        assert pg.evaluate('document.documentElement.dataset.theme') == 'dark'
        pg.screenshot(path=f'{shots}/v3-list-dark.png')
        pg.click('[aria-label="Lock now"]'); pg.wait_for_selector('#unlock')
        pg.screenshot(path=f'{shots}/v3-lock-dark.png')
        pg.reload(); pg.wait_for_selector('#unlock'); assert pg.evaluate('document.documentElement.dataset.theme') == 'dark'
        pg.fill('#unlock', MP); pg.click('button:text-is("Unlock with password")'); pg.wait_for_selector('.segmented')
        pg.fill('input[type=search]', 'yahoomail'); pg.click('.item-main >> nth=0')
        assert 'Shakti' in pg.inner_text('.meta')
        pg.click('button:text-is("Edit")'); assert pg.input_value('#f-owner') == 'u1'
        pg.select_option('#f-owner', 'u2'); pg.click('button:has-text("Save")'); pg.wait_for_selector('text=Roshni ·')
        b.close()
finally:
    srv.terminate()
print('ERRORS', errors); assert not errors; print('E2E v3 passed')
