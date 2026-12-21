# Never Forget Backup

Copies your encrypted Never Forget vault from its Google Drive app folder to this Home Assistant device
and keeps timestamped versions in `/share/never-forget/`.

The vault is double-encrypted on your phones and computers before it reaches Google, so this add-on and the
Pi only ever store ciphertext. It cannot read your passwords.

## Options
| Option | Meaning |
|---|---|
| `client_id` / `client_secret` | From your Google Cloud "Web application" client (see SETUP.md in the repo) |
| `auth_code` | One-time connection code from the app: Settings → Raspberry Pi backup → Get a connection code. Valid 10 minutes. |
| `app_url` | Your app address: `https://vault.ngangom.org.uk/`. Must be the address you got the connection code from (the app shows it) and a redirect URI registered in Google |
| `backup_every` | How often to check for changes: 1, 6 (default), 12 or 24 hours. A new copy is only saved when the vault changed. |
| `keep_days` | How long versions are kept (default 30; the newest 10 are always kept) |
| `notify_on_failure` | Show a Home Assistant notification if backups keep failing or Google access expires |
