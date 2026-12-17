"""Never Forget Backup — Home Assistant add-on.

Every N minutes: download the (already double-encrypted) vault from the Never Forget app folder in
Google Drive and save a new timestamped copy in /share/never-forget when it changed.
The Pi never sees your passwords: it only stores the encrypted file. Standard library only.
"""
import hashlib, json, os, sys, time, urllib.parse, urllib.request, urllib.error
from datetime import datetime, timedelta

OPTIONS = '/data/options.json'
TOKEN = '/data/token.json'
OUT = '/share/never-forget'
FILE_NAME = 'never-forget-vault.json'
KEEP_MIN = 10


def log(msg):
    print(f'[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}', flush=True)


def http(url, data=None, headers=None, method=None):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def token_request(opts, **fields):
    body = urllib.parse.urlencode({'client_id': opts['client_id'], 'client_secret': opts['client_secret'], **fields}).encode()
    return json.loads(http('https://oauth2.googleapis.com/token', body, {'Content-Type': 'application/x-www-form-urlencoded'}))


def refresh_token(opts):
    if os.path.exists(TOKEN):
        with open(TOKEN) as f:
            saved = json.load(f)
        new_code = (opts.get('auth_code') or '').strip()
        if saved.get('client_id') == opts['client_id'] and (not new_code or new_code == saved.get('auth_code')):
            return saved['refresh_token']
    code = (opts.get('auth_code') or '').strip()
    if not code:
        return None
    try:
        t = token_request(opts, code=code, grant_type='authorization_code', redirect_uri=opts['app_url'])
    except urllib.error.HTTPError as e:
        log(f'Could not use the connection code ({e.code}): {e.read().decode(errors="ignore")[:200]}')
        log('Codes expire after 10 minutes and work once. In the app: Settings > Raspberry Pi backup > Get a connection code.')
        return None
    if 'refresh_token' not in t:
        log('Google did not return a refresh token. Get a new connection code from the app and try again.')
        return None
    with open(TOKEN, 'w') as f:
        json.dump({'refresh_token': t['refresh_token'], 'client_id': opts['client_id'], 'auth_code': code}, f)
    os.chmod(TOKEN, 0o600)
    log('Connected to Google Drive.')
    return t['refresh_token']


def backup_once(opts, refresh):
    access = token_request(opts, refresh_token=refresh, grant_type='refresh_token')['access_token']
    auth = {'Authorization': f'Bearer {access}'}
    q = urllib.parse.quote(f"name='{FILE_NAME}' and trashed=false")
    files = json.loads(http(f'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q={q}&fields=files(id,modifiedTime)&orderBy=modifiedTime%20desc', headers=auth)).get('files', [])
    if not files:
        log('No vault in Google Drive yet (turn on sync in the app).')
        return
    data = http(f"https://www.googleapis.com/drive/v3/files/{files[0]['id']}?alt=media", headers=auth)
    obj = json.loads(data)
    if obj.get('format') != 'neverforget-v2':
        log('Downloaded file is not a Never Forget vault; skipping.')
        return
    os.makedirs(OUT, exist_ok=True)
    digest = hashlib.sha256(data).hexdigest()
    latest = os.path.join(OUT, 'latest.json')
    if os.path.exists(latest) and hashlib.sha256(open(latest, 'rb').read()).hexdigest() == digest:
        log('No changes since last backup.')
    else:
        name = f'vault-{datetime.now():%Y%m%d-%H%M%S}.json'
        for path in (os.path.join(OUT, name), latest):
            tmp = path + '.tmp'
            with open(tmp, 'wb') as f:
                f.write(data)
            os.replace(tmp, path)
        log(f'Saved new backup {name} ({len(data)} bytes).')
    prune(opts['keep_days'])


def prune(keep_days):
    snaps = sorted(f for f in os.listdir(OUT) if f.startswith('vault-') and f.endswith('.json'))
    cutoff = datetime.now() - timedelta(days=keep_days)
    for f in snaps[:-KEEP_MIN]:
        try:
            if datetime.strptime(f[6:21], '%Y%m%d-%H%M%S') < cutoff:
                os.remove(os.path.join(OUT, f))
                log(f'Removed old backup {f}')
        except ValueError:
            pass


def main():
    with open(OPTIONS) as f:
        opts = json.load(f)
    if not opts.get('client_id') or not opts.get('client_secret'):
        log('Set client_id and client_secret in the add-on Configuration tab, then restart.')
        sys.exit(1)
    log(f"Never Forget Backup started: every {opts['interval_minutes']} min, keeping {opts['keep_days']} days in {OUT}")
    while True:
        refresh = refresh_token(opts)
        if not refresh:
            log('Waiting for a connection code (auth_code) in the Configuration tab.')
            time.sleep(300)
            continue
        try:
            backup_once(opts, refresh)
        except urllib.error.HTTPError as e:
            if e.code in (400, 401):
                log('Google access was revoked or expired. Get a new connection code from the app.')
                if os.path.exists(TOKEN):
                    os.remove(TOKEN)
            else:
                log(f'Google Drive error {e.code}; will retry.')
        except Exception as e:  # network down etc.
            log(f'Backup failed ({e}); will retry.')
        time.sleep(opts['interval_minutes'] * 60)


if __name__ == '__main__':
    main()
