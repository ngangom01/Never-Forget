# Token helper (Cloudflare Worker)

Keeps Never Forget signed in to Google Drive for good, instead of 1-hour sign-ins.
It holds the Google client secret, swaps the one-time sign-in code for a lasting refresh token
and renews access tokens. It stores and logs nothing. The refresh token stays in the app,
encrypted with the vault key, so it is useless without your vault.

## Set up (about 10 minutes, Cloudflare dashboard)
1. **Workers & Pages → Create → Create Worker** (Start with Hello World). Name: `never-forget-token` → Deploy.
2. **Edit code**: replace everything with the contents of `token-broker.js` → **Deploy**.
3. **Settings → Variables and Secrets → Add**:
   - `GOOGLE_CLIENT_ID` (Text): the client ID from `config.js`
   - `ALLOWED_ORIGIN` (Text): `https://vault.ngangom.org.uk`
   - `GOOGLE_CLIENT_SECRET` (**Secret**): Google Cloud → Clients → Never Forget → client secret
4. **Settings → Domains & Routes → Add → Custom domain**: `token.ngangom.org.uk`.
5. Optional: **Settings → Domains & Routes → workers.dev → Disable**, so only the custom domain answers.
6. Check: opening `https://token.ngangom.org.uk/refresh` in a browser should show `{"error":"origin_not_allowed"}`.

Then set `TOKEN_BROKER = 'https://token.ngangom.org.uk'` in `config.js`. Each device signs in to Google
once more (the new sign-in shows Google's consent screen) and stays signed in from then on.

The free Workers plan is plenty: each device makes about one request an hour while the app is open.
