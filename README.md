# Vaultkeep — personal password manager (MVP)

A LastPass-style password manager that runs as an installable web app (PWA) on iPhone, Android, Mac, Windows and Linux.
Everything is encrypted on your device. There is no server, no account and no tracking.

## Features
- Master-password-protected vault, AES-256-GCM encryption, PBKDF2-SHA256 (600,000 iterations)
- Logins (name, website, username, password, folder, notes, favorite) and secure notes
- Built-in authenticator codes (TOTP): paste a 2FA key or `otpauth://` link
- Password generator (length 8–64, character sets, avoid look-alikes), strength meter
- Search, filters (favorites, logins, notes, folders)
- One-tap copy; clipboard auto-clears (default 30 s)
- Auto-lock after inactivity (default 5 min), optional lock when switching apps
- Security check: weak, reused and old passwords
- Import CSV from LastPass, Bitwarden, Chrome/Edge, Firefox
- Encrypted backup export, restore, and **merge** (how you sync between devices)
- Works fully offline after first load

## Deploy (5 minutes, free) — GitHub Pages
1. Create a new GitHub repository, e.g. `vaultkeep` (public is fine: the repo holds only code, never your data).
2. Upload every file in this folder (keep the `icons/` folder). The `tests/` folder is optional.
3. Repository → Settings → Pages → Source: *Deploy from a branch*, Branch `main`, folder `/ (root)` → Save.
4. Open `https://<your-user>.github.io/vaultkeep/` after a minute.

HTTPS is required for offline mode and the clipboard; GitHub Pages provides it.

## Install on each device
- **iPhone/iPad (Safari):** Share → *Add to Home Screen*
- **Android (Chrome):** menu ⋮ → *Install app*
- **Mac/Windows/Linux (Chrome or Edge):** install icon in the address bar

## Moving from LastPass
1. LastPass → Advanced Options → *Export* → save the CSV.
2. Vaultkeep → Settings → *Import CSV*.
3. **Delete the CSV** from Downloads and empty the trash. It is unencrypted.

## Syncing between devices
Each device keeps its own encrypted copy. To sync:
1. Device A: Settings → *Export encrypted backup* → save it to Google Drive / iCloud / OneDrive.
2. Device B: Settings → *Merge from a backup file* → pick it → enter the master password.

Merging keeps the newest version of each item, and deletions carry over. For a brand-new device, use
*Restore from an encrypted backup* on the start screen instead.

## Security model
| What | How |
|---|---|
| Key derivation | PBKDF2-HMAC-SHA256, 600,000 iterations, random 128-bit salt (OWASP recommendation) |
| Encryption | AES-256-GCM, fresh random 96-bit IV for every save; tampering is detected |
| Parameter binding | KDF settings are authenticated with the ciphertext, so they can't be downgraded silently |
| Key handling | Key is a non-extractable WebCrypto key held only in memory while unlocked; cleared on lock |
| Storage | Only the encrypted blob is stored (browser localStorage); the previous version is kept as a fallback |
| Network | Strict Content-Security-Policy: the app can't load or send anything to any other site |
| Rendering | Vault content is inserted as text only (no HTML injection); only http/https links open |
| Unlock throttling | Increasing delays after 3 wrong master passwords |
| Dependencies | None. ~1,000 lines of readable code you can audit |

**Not protected against:** malware or a malicious browser extension on an unlocked device, someone who knows your
master password, or a forgotten master password (it cannot be recovered — by design).

**Your master password is the whole game.** Use 4–5 random words plus a number, e.g. `Lantern-Quiet-Harbor-Orbit-27`.

## Run tests
```
node tests/crypto.test.mjs
```

## Roadmap ideas (v2)
- Automatic sync via a tiny self-hosted endpoint (e.g. Raspberry Pi over Tailscale) or Google Drive app folder
- Browser extension for autofill
- Argon2id key derivation
- Unlock with Face ID / fingerprint (WebAuthn PRF)
- Password history per item, attachments, sharing with family
