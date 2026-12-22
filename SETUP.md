# Setup (once, about 20 minutes)

## 1. Turn on hosting
GitHub repo → **Settings → Pages** → Source: **GitHub Actions**. Every push to `main` then runs all tests and publishes
the app only if they pass, stamped with its commit (see Settings → About in the app).
The app appears at `https://vault.ngangom.org.uk/` after a minute (see *Own address* below).

Protect the GitHub account with a **passkey or 2FA**: whoever controls the repo controls the app code.
Then repo **Settings → Rules → Rulesets → New branch ruleset**: name *Protect main*, enforcement *Active*, target *Default branch*,
tick **Restrict deletions** and **Block force pushes** → Create.

## 2. Google Drive sync (Google Cloud Console)
1. Go to <https://console.cloud.google.com> and create a project called **Never Forget**.
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **Google Auth Platform → Branding**: app name *Never Forget*, your email for support and developer contact.
4. **Audience**: *External*. Add yourself as a test user, then **Publish app** (In production).
   The only scope used (`drive.appdata`) is non-sensitive, so Google needs no review, and publishing stops sign-ins from expiring every 7 days.
5. **Data access → Add or remove scopes** → tick `https://www.googleapis.com/auth/drive.appdata` → Save.
6. **Clients → Create client → Web application**
   - Authorized JavaScript origins: `https://vault.ngangom.org.uk`
   - Authorized redirect URIs: `https://vault.ngangom.org.uk/`
   (While devices move over, keep `https://ngangom01.github.io` and `https://ngangom01.github.io/Never-Forget/` too, then delete them.)
7. Copy the **Client ID** into `config.js` (`GOOGLE_CLIENT_ID = '…apps.googleusercontent.com'`). It is public and safe to commit.
   Keep the **Client secret** private: it goes only into the Home Assistant add-on (step 5).

## Own address (vault.ngangom.org.uk)
The vault has its own origin, so no other site or project can read its storage or use its passkeys
(all `ngangom01.github.io/...` projects share one origin). Order matters: DNS first, then GitHub.
1. **GitHub → your profile Settings → Pages → Add a verified domain** → `ngangom.org.uk`. Add the TXT record it shows in
   Cloudflare (DNS → Records), then **Verify**. This stops anyone else's GitHub repo from claiming your subdomains.
2. **Cloudflare → ngangom.org.uk → DNS → Records → Add record**: type `CNAME`, name `vault`, target `ngangom01.github.io`,
   proxy status **DNS only** (grey cloud). Then **DNS → Settings → DNSSEC → Enable**. Optional: CAA record, name `vault`,
   tag *Only allow specific hostnames*, value `letsencrypt.org`.
3. **Never-Forget repo → Settings → Pages → Custom domain**: `vault.ngangom.org.uk` → Save. Wait for the DNS check, then tick
   **Enforce HTTPS** (the certificate can take up to an hour). The old address now forwards here.
4. **Google Cloud → Clients → Never Forget**: add the new origin and redirect URI (step 2.6). **Branding**: home page
   `https://vault.ngangom.org.uk/`, privacy policy `https://vault.ngangom.org.uk/privacy.html`, authorized domain `ngangom.org.uk`
   (Google may ask you to verify it in Search Console: add the TXT record it gives in Cloudflare).
5. On each device: the old app shows a banner with the steps. Passkeys belong to an address, so add Face ID again at the new address
   and remove the ones marked *Old address*. If two-factor unlock is on, turn it off at the old address first (or use the recovery key).
6. Pi add-on: nothing to do; it keeps working. Only when you get a new connection code, set `app_url` to `https://vault.ngangom.org.uk/`.

## Staying signed in to Google (token helper)
Without help, a web app only gets 1-hour Google sign-ins. The small Cloudflare Worker in `worker/` keeps the
sign-in lasting; follow `worker/README.md`. The app works without it, but then renews by a quick redirect.

## 3. First device (e.g. iPhone)
1. Open the app in Safari → Share → **Add to Home Screen**, then open it from the home screen.
2. Create the vault with a strong master password (4–5 random words plus a number).
3. **Store the recovery key** offline (print it or write it down).
4. Settings → **Add a passkey on this device** (Face ID).
5. Settings → **Turn on Google Drive sync** → sign in with Google.
6. Settings → **Import CSV**: in Excel use *File → Save As → CSV UTF-8* (comma or semicolon both work).
   Columns are matched by their header names: `url, name, grouping, fav, owner, username, password, totp, extra`; any other column is ignored.
   The `owner` column fills the two people (e.g. Alex / Sam); "Shared" or empty means shared. Delete the CSV afterwards.

## Sharing the vault with your partner (both see everything)
Use one Google account just for the vault (e.g. a new Gmail address), not your personal one:
- Both of you sign in to **Google Drive sync** with that account; the Raspberry Pi add-on uses it too.
- Your personal Gmail and Drive stay private; that account only ever holds the encrypted vault file.
- Each person adds their own passkey on their own phone (Settings → Add a passkey), so both can unlock with Face ID.
- Moving an existing vault there: Settings → Turn off sync on this device → Turn on Google Drive sync → sign in with the vault account.

## 4. Every other device
Open the app → **I already have a vault: get it from Google Drive** → sign in → unlock with master password (or the Apple passkey on iPad/Mac).
- **Pixel or Chrome on the PC:** Settings → **Add a passkey on this device** and save it to *Google Password Manager*. It then works on both.
- Install the app: Pixel (Chrome ⋮ → *Install app*), Mac/PC (install icon in the address bar), iPad (Share → *Add to Home Screen*).

## Optional: two-factor unlock (2FA)
Settings → **Two-factor unlock** → *Set up 2FA on this device* on an Apple device (iPhone) **and** on your Pixel or Chrome on the PC,
then tap *Turn on two-factor unlock*. Unlocking then needs your master password and a passkey together.
If you turn it on before setting up the second ecosystem, unlock that device once with the recovery key and set it up there.

## Adding 2FA codes for your websites
When a website shows a 2FA QR code: open or create its login → **Scan QR** (camera), or take a screenshot and use *Choose screenshot*.
The 6-digit code then appears on the item, and the **2FA codes** filter lists them all.

## 5. Raspberry Pi backups (Home Assistant)
1. Home Assistant → **Settings → Add-ons → Add-on Store → ⋮ → Repositories** → add
   `https://github.com/ngangom01/Never-Forget` → close.
2. Install **Never Forget Backup** (first build takes a few minutes on the Pi).
3. **Configuration** tab: paste `client_id` and `client_secret` from step 2.
4. In the app: Settings → **Get a connection code for the Pi** → sign in → copy the code.
5. Paste it into `auth_code` in the add-on configuration within 10 minutes. Choose **backup_every** (6 hours by default, or 24 hours), **Save**, then **Start**.
6. The **Log** tab should show *Connected to Google Drive* and *Saved new backup*.

Backups land in `/share/never-forget/` (reachable via the Samba share add-on): `latest.json` plus timestamped versions, 30 days kept.
To restore one: copy it to a device and use **Restore backup** in the app.

## If something goes wrong
- **Sync paused: tap to reconnect Google**: sign in again; your local changes are kept and sync afterwards.
- **Lost a phone**: Settings → Passkeys → remove that device's passkey (if it was the only Apple device) and sign the phone out of Google.
- **Forgot the master password**: on the lock screen choose **Use recovery key**, then Settings → Change master password.
