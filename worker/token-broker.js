// Never Forget token helper (Cloudflare Worker).
//
// A web app can't keep a lasting Google sign-in by itself: Google only gives a refresh token to a
// client that holds the client secret. This Worker holds that secret, swaps the one-time sign-in
// code for tokens, and renews access tokens. It stores nothing and logs nothing; the refresh token
// is kept by the app, encrypted with the vault key. It only answers the vault's own web address.
//
// Settings (Worker → Settings → Variables and Secrets):
//   GOOGLE_CLIENT_ID      plain text, the app's OAuth client ID
//   GOOGLE_CLIENT_SECRET  secret, from Google Cloud → Clients → Never Forget
//   ALLOWED_ORIGIN        plain text, https://vault.ngangom.org.uk
const GOOGLE = 'https://oauth2.googleapis.com';
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const allowed = !!origin && origin === env.ALLOWED_ORIGIN;
    const cors = allowed ? {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
    } : {};
    const reply = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors },
    });
    if (!allowed) return reply(403, { error: 'origin_not_allowed' });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return reply(500, { error: 'not_configured' });

    let input;
    try { input = await req.json(); } catch { return reply(400, { error: 'bad_request' }); }
    if (!input || typeof input !== 'object') return reply(400, { error: 'bad_request' });

    const path = new URL(req.url).pathname;
    let grant;
    if (path === '/token') {
      if (!text(input.code, 2048) || !text(input.code_verifier, 128) || input.redirect_uri !== `${env.ALLOWED_ORIGIN}/`) {
        return reply(400, { error: 'bad_request' });
      }
      grant = { grant_type: 'authorization_code', code: input.code, code_verifier: input.code_verifier, redirect_uri: input.redirect_uri };
    } else if (path === '/refresh') {
      if (!text(input.refresh_token, 2048)) return reply(400, { error: 'bad_request' });
      grant = { grant_type: 'refresh_token', refresh_token: input.refresh_token };
    } else if (path === '/revoke') {
      if (!text(input.token, 2048)) return reply(400, { error: 'bad_request' });
      await fetch(`${GOOGLE}/revoke`, { method: 'POST', headers: FORM, body: new URLSearchParams({ token: input.token }) }).catch(() => {});
      return reply(200, { ok: true });
    } else {
      return reply(404, { error: 'not_found' });
    }

    let res, g;
    try {
      res = await fetch(`${GOOGLE}/token`, {
        method: 'POST', headers: FORM,
        body: new URLSearchParams({ ...grant, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }),
      });
      g = await res.json().catch(() => ({}));
    } catch {
      return reply(502, { error: 'google_unreachable' });
    }
    // invalid_grant = the sign-in was revoked or expired: the app must ask for a new one.
    // Anything else (misconfiguration, Google trouble) must not make the app forget its sign-in.
    if (!res.ok) return reply(g.error === 'invalid_grant' ? 401 : 502, { error: g.error === 'invalid_grant' ? 'invalid_grant' : 'google_error' });
    return reply(200, {
      access_token: g.access_token, expires_in: g.expires_in,
      ...(g.refresh_token ? { refresh_token: g.refresh_token } : {}),
    });
  },
};
