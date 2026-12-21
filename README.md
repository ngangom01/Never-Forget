# Never Forget

A personal, LastPass-style password manager that runs on iPhone, iPad, Pixel, Mac and Windows as an installable web app.

- **Passkey unlock** with Face ID, Touch ID or fingerprint (WebAuthn PRF)
- **Double encryption**: AES-256-GCM inside XChaCha20-Poly1305, with independent keys
- **Auto sync** through a hidden app folder in your Google Drive (Google only ever sees encrypted data)
- **Raspberry Pi backups**: a Home Assistant add-on keeps 30 days of encrypted versions
- **Works offline**: every device keeps its own encrypted copy, and changes sync when back online
- **2FA**: optional two-factor unlock (master password + passkey together), plus built-in authenticator codes for your websites, added by scanning the QR code with the camera or from a screenshot
- Password generator, security check, LastPass/Bitwarden/Chrome CSV import

App: **https://vault.ngangom.org.uk/** (its own origin) · First-time setup: **[SETUP.md](SETUP.md)**

## How your data is protected

```
master password ──Argon2id (64 MiB)──┐
Apple passkey  ──PRF──HKDF───────────┤  each unwraps the same
Google passkey ──PRF──HKDF───────────┤  random 256-bit Vault Key
password + passkey (2FA mode) ──────┤
recovery key   ──HKDF────────────────┘
                                         │
                       HKDF ┌────────────┴────────────┐ HKDF
                            ▼                         ▼
              AES-256-GCM (inner layer)   XChaCha20-Poly1305 (outer layer)
                            └── your vault, encrypted twice ──┘
                                         │
                 this device ◄──► Google Drive app folder ──► Raspberry Pi (versions)
```

| Protection | Detail |
|---|---|
| Key derivation | Argon2id, 64 MiB memory, 3 passes, random salt (memory-hard, so GPU cracking is slow) |
| Passkeys | WebAuthn PRF: the passkey itself produces the secret after biometric check; nothing secret is stored outside it |
| Encryption | Two independent layers with separate keys; a break in one cipher alone reveals nothing |
| Tamper detection | Both layers and every key slot are authenticated; changed files fail to open |
| Network | Strict Content-Security-Policy: only the app's own files run, and the only allowed connection is the Google Drive API |
| Code updates | New versions install only when you tap **Install**; the banner and Settings show the version and the commit it was built from |
| Privacy screen | The vault is covered when the app goes to the background, so it never appears in the app switcher |
| Breach check | Security check compares passwords with Have I Been Pwned using k-anonymity: only 5 characters of each SHA-1 hash are sent, with padding |
| Tests | Every push runs unit and browser tests (GitHub Actions); the site is deployed only if they pass |
| Two-factor unlock | Optional. The key needs Argon2id(password) **and** the passkey's PRF secret combined; either alone is useless |
| Third-party code | Bundled in `vendor/`: audited crypto ([@noble/ciphers](https://github.com/paulmillr/noble-ciphers) 1.3.0, [hash-wasm](https://github.com/Daninet/hash-wasm) 4.13.0) and the [jsQR](https://github.com/cozmo/jsQR) 1.4.0 QR decoder. Nothing loads from other sites |
| Rendering | Vault content is always shown as text; only http/https links open |

**Not protected against:** malware on an unlocked device, someone who has your master password, or losing your master
password **and** passkeys **and** recovery key together.

## Unlocking on each device

| Device | Passkey stored in | Requirement |
|---|---|---|
| iPhone, iPad, Mac (Safari) | Apple Passwords / iCloud Keychain | iOS / iPadOS 18.4+, macOS 15.4+ |
| Pixel | Google Password Manager | Chrome |
| Windows PC | Google Password Manager | Chrome (choose "Google Password Manager" when saving the passkey, not Windows Hello) |

Add one passkey from an Apple device and one from your Pixel or Chrome. The master password always works too.

## Project layout

| Path | What |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `vault.js` | Vault format v2: key slots, double encryption |
| `passkey.js` | Passkey (WebAuthn PRF) registration and unlock |
| `sync.js` | Google Drive sync (OAuth redirect, no Google scripts) |
| `crypto.js` | Generator, strength meter, TOTP, CSV import/export, merge |
| `config.js` | Your Google Client ID (public, not secret) |
| `never_forget_backup/` | Home Assistant add-on for Raspberry Pi backups |
| `tests/` | Unit tests (`node tests/*.test.mjs`) and browser tests (`python tests/e2e_*.py . out`), all with made-up data |
| `.github/workflows/ci.yml` | Runs the tests on every push and deploys the app to GitHub Pages after they pass |
| `version.js` | App version; the deploy stamps in the commit and date |
