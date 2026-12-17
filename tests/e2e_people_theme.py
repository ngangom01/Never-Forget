"""Browser test: CSV import (German Excel format), people switch, grouped list, secure notes,
multi-select delete with Undo and Recently deleted, theme switch. Uses made-up data from fixture.py.

Usage: python tests/e2e_people_theme.py <app folder> <output folder for screenshots>
"""
import sys, os, subprocess, time, re
from playwright.sync_api import sync_playwright

def open_settings(page):
    """Opens Settings with every section expanded (sections are collapsible)."""
    page.click('[aria-label="Settings"]')
    btn = page.locator('.settings-tools button:text-is("Expand all")')
    if btn.count():
        btn.click()

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fixture  # noqa: E402

root, shots = sys.argv[1], sys.argv[2]
os.makedirs(shots, exist_ok=True)
csv_path = os.path.join(shots, 'fixture-import.csv')
EXP = fixture.write(csv_path)
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors = []
MP = 'Tangerine-Orbit-Velvet-42'
N = EXP['total']


def placeholder(pg):
    return pg.get_attribute('input[type=search]', 'placeholder')


try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, color_scheme='light')
        ctx.route(re.compile(r'https://(?!localhost).*'), lambda r: r.abort())  # no network: icons fall back to the key
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('http://localhost:8766/')
        pg.fill('#m1', MP); pg.fill('#m2', MP); pg.check('#ack'); pg.click('text=Create vault')
        pg.check('.check input'); pg.click('button:text-is("Continue")')

        # import: owner names fill the two people slots
        open_settings(pg)
        with pg.expect_file_chooser() as fc:
            pg.click('text=Import CSV')
        fc.value.set_files(csv_path)
        pg.wait_for_selector(f'text=Imported {N} items'); pg.click('text=Got it')
        assert pg.locator('.field input').nth(0).input_value() == 'Alex'
        assert pg.locator('.field input').nth(1).input_value() == 'Sam'
        pg.click('[aria-label="Back"]')

        seg = pg.locator('.segmented button')
        assert seg.all_inner_texts() == ['All', 'Alex', 'Sam', 'Shared'], seg.all_inner_texts()
        # large vault: groups start collapsed, secure notes pinned first, "Other" last
        assert pg.locator('.item').count() == 0
        heads = pg.locator('.group-head .group-name').all_inner_texts()
        assert heads[0] == 'Secure notes' and heads[-1] == 'Other', heads
        pg.screenshot(path=f'{shots}/people-collapsed.png')
        banking = pg.locator('.group-head:has(.group-name:text-is("Banking"))')
        banking.click(); assert pg.locator('.item').count() == EXP['groups']['Banking']
        banking.click(); assert pg.locator('.item').count() == 0
        pg.click('.chip-note'); assert pg.locator('.item').count() == EXP['notes']
        pg.click('.chip:text-is("All")')
        pg.click('text=Expand all')
        seg.nth(2).click(); assert pg.locator('.item').count() == EXP['owner2']
        seg.nth(3).click(); assert pg.locator('.item').count() == EXP['shared']
        seg.nth(0).click(); assert pg.locator('.item').count() == N
        pg.screenshot(path=f'{shots}/people-list.png')

        # multi-select: long press, tap another, select a whole group, delete, Undo
        crypto = lambda i: pg.locator('.group:has(.group-name:text-is("Crypto")) .item-main').nth(i)
        first = crypto(0); first.scroll_into_view_if_needed(); box = first.bounding_box()
        pg.mouse.move(box['x'] + 60, box['y'] + 20); pg.mouse.down(); pg.wait_for_timeout(700); pg.mouse.up()
        pg.wait_for_selector('.sel-bar:not([hidden])'); assert '1 selected' in pg.inner_text('.sel-bar')
        crypto(1).click(); assert '2 selected' in pg.inner_text('.sel-bar')
        sel = 2 + EXP['groups']['Car']
        pg.click('.group-head:has(.group-name:text-is("Car"))'); assert f'{sel} selected' in pg.inner_text('.sel-bar')
        pg.screenshot(path=f'{shots}/people-select.png')
        pg.click('.sel-bar button:text-is("Delete")'); pg.wait_for_selector(f'text=Delete {sel} items?'); pg.click('.modal button[type=submit]')
        pg.wait_for_selector(f'.toast:has-text("Deleted {sel} items")')
        assert placeholder(pg) == f'Search {N - sel} items'
        pg.click('.toast-action'); pg.wait_for_selector('.toast:text-is("Restored")')
        assert placeholder(pg) == f'Search {N} items'

        # delete again, then restore one and empty the bin
        pg.click('text=Select'); pg.click('.group-head:has(.group-name:text-is("Car"))'); crypto(0).click(); crypto(1).click()
        pg.click('.sel-bar button:text-is("Delete")'); pg.click('.modal button[type=submit]')
        pg.wait_for_selector(f'.toast:has-text("Deleted {sel} items")')
        pg.click(f'text=Recently deleted ({sel})'); pg.wait_for_selector('text=30 days left')
        pg.locator('.item button:text-is("Restore")').nth(0).click(); pg.wait_for_selector('.toast:has-text("Restored")')
        assert pg.locator('.item').count() == sel - 1
        pg.click('button:text-is("Empty")'); pg.click('.modal button[type=submit]'); pg.wait_for_selector('text=Nothing here.')
        pg.click('[aria-label="Back"]')
        assert placeholder(pg) == f'Search {N - sel + 1} items'
        assert pg.locator('text=Recently deleted (').count() == 0
        pg.click('text=Select'); pg.wait_for_selector('.sel-bar:not([hidden])'); pg.click('.sel-bar button:text-is("Cancel")')
        assert pg.locator('.sel-bar:not([hidden])').count() == 0

        # theme switch persists across reloads
        pg.click('[aria-label="Switch light or dark theme"]')
        assert pg.evaluate('document.documentElement.dataset.theme') == 'dark'
        pg.screenshot(path=f'{shots}/people-dark.png')
        pg.click('[aria-label="Lock now"]'); pg.wait_for_selector('#unlock')
        pg.screenshot(path=f'{shots}/lock-dark.png')
        pg.reload(); pg.wait_for_selector('#unlock')
        assert pg.evaluate('document.documentElement.dataset.theme') == 'dark'
        pg.fill('#unlock', MP); pg.click('button:text-is("Unlock with password")'); pg.wait_for_selector('.segmented')

        # owner shown on the item and editable
        pg.fill('input[type=search]', 'Email site 1'); pg.click('.item-main >> nth=0')
        assert 'Alex' in pg.inner_text('.meta') or 'Sam' in pg.inner_text('.meta') or 'Shared' in pg.inner_text('.meta')
        pg.click('button:text-is("Edit")'); pg.select_option('#f-owner', 'u2'); pg.click('button:has-text("Save")')
        pg.wait_for_selector('text=Sam ·')
        b.close()
finally:
    srv.terminate()

print('ERRORS', errors)
assert not errors
print('E2E people/theme passed')
