// Token helper: origin lock, input checks, secret never returned, error mapping.
import assert from 'node:assert/strict';
import worker from '../worker/token-broker.js';

const env = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sek-123', ALLOWED_ORIGIN: 'https://vault.example' };
const calls = [];
let googleReply = { status: 200, body: { access_token: 'at', expires_in: 3599, refresh_token: 'rt' } };
globalThis.fetch = async (url, opts) => {
  calls.push({ url, body: Object.fromEntries(new URLSearchParams(opts.body)) });
  return new Response(JSON.stringify(googleReply.body), { status: googleReply.status });
};
const call = (path, body, { origin = env.ALLOWED_ORIGIN, method = 'POST' } = {}) => worker.fetch(new Request(`https://token.example${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
}), env);

// wrong or missing origin → refused, Google never called
assert.equal((await call('/refresh', { refresh_token: 'x' }, { origin: 'https://evil.example' })).status, 403);
assert.equal((await call('/refresh', { refresh_token: 'x' }, { origin: null })).status, 403);
assert.equal(calls.length, 0);
// preflight
const pre = await call('/token', null, { method: 'OPTIONS' });
assert.equal(pre.status, 204); assert.equal(pre.headers.get('Access-Control-Allow-Origin'), env.ALLOWED_ORIGIN);
// code exchange: redirect must be the app, secret added server-side, never echoed
assert.equal((await call('/token', { code: 'c', code_verifier: 'v', redirect_uri: 'https://evil.example/' })).status, 400);
let r = await call('/token', { code: 'c', code_verifier: 'v', redirect_uri: 'https://vault.example/' });
let j = await r.json();
assert.equal(r.status, 200); assert.deepEqual(j, { access_token: 'at', expires_in: 3599, refresh_token: 'rt' });
assert.equal(calls.at(-1).body.client_secret, 'sek-123'); assert.equal(calls.at(-1).body.grant_type, 'authorization_code');
assert.ok(!JSON.stringify(j).includes('sek-123'));
assert.equal(r.headers.get('Cache-Control'), 'no-store');
// refresh
googleReply = { status: 200, body: { access_token: 'at2', expires_in: 3599 } };
j = await (await call('/refresh', { refresh_token: 'rt' })).json();
assert.deepEqual(j, { access_token: 'at2', expires_in: 3599 });
// revoked sign-in → 401 invalid_grant; other Google trouble → 502 (app keeps its sign-in)
googleReply = { status: 400, body: { error: 'invalid_grant' } };
r = await call('/refresh', { refresh_token: 'rt' }); assert.equal(r.status, 401); assert.equal((await r.json()).error, 'invalid_grant');
googleReply = { status: 401, body: { error: 'invalid_client' } };
assert.equal((await call('/refresh', { refresh_token: 'rt' })).status, 502);
// bad input, unknown path, wrong method
assert.equal((await call('/refresh', {})).status, 400);
assert.equal((await call('/refresh', { refresh_token: 'x'.repeat(5000) })).status, 400);
assert.equal((await call('/nope', {})).status, 404);
assert.equal((await call('/refresh', null, { method: 'GET' })).status, 405);
// revoke
googleReply = { status: 200, body: {} };
assert.equal((await call('/revoke', { token: 'rt' })).status, 200);
assert.ok(calls.at(-1).url.endsWith('/revoke'));
console.log('All worker tests passed');
