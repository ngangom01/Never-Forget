// Google Drive sync using the hidden "appDataFolder" (scope drive.appdata):
// the app can only see its own file, and the file never appears in your normal Drive.
// No Google script is loaded; OAuth is a plain redirect, so the strict CSP stays intact.
//
// Staying signed in: with the token helper (TOKEN_BROKER) the app signs in once with the code flow + PKCE
// and gets a lasting refresh token. That token is stored encrypted with a key derived from the vault key,
// so it can only be used while the vault is unlocked, and new 1-hour access tokens are fetched silently.
// Without the helper, the app gets 1-hour tokens and renews them by a quick redirect to Google.
import { GOOGLE_CLIENT_ID, APP_URL, TOKEN_BROKER } from './config.js';
import { randomId, b64 } from './crypto.js';
import { hkdf } from './vault.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FILE_NAME = 'never-forget-vault.json';
const TOKEN_KEY = 'nf.gtoken';
const STATE_KEY = 'nf.oauth';
const VERIFIER_KEY = 'nf.pkce';
const REFRESH_KEY = 'nf.grefresh';        // localStorage: refresh token, encrypted with the vault-derived key
const REFRESH_PENDING = 'nf.grefresh.p';  // sessionStorage: just received, waiting for the vault to be unlocked
const SEAL_INFO = 'nf-google-refresh-aes256gcm';

export const brokered = () => !!TOKEN_BROKER;
let sealKey = null;

export const configured = () => !!GOOGLE_CLIENT_ID;
export const redirectUri = () => APP_URL;

export function token() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    return t && t.exp > Date.now() + 60000 ? t.access : null;
  } catch { return null; }
}
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

const b64url = (bytes) => b64.to(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// purpose: 'sync' | 'restore' | 'pi'. silent=true tries without showing Google UI.
// hint: the vault's Google account, so a silent renewal works when several accounts are signed in.
export async function startAuth(purpose = 'sync', { silent = false, hint = '' } = {}) {
  const state = `${purpose}.${randomId()}`;
  localStorage.setItem(STATE_KEY, state);
  const p = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), scope: SCOPE, state });
  if (hint) p.set('login_hint', hint);
  if (purpose === 'pi') {
    p.set('response_type', 'code'); p.set('access_type', 'offline'); p.set('prompt', 'consent select_account');
  } else if (brokered()) {
    // Code flow + PKCE. "consent" makes Google issue the lasting refresh token every time you sign in.
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    p.set('response_type', 'code'); p.set('access_type', 'offline'); p.set('prompt', 'consent select_account');
    p.set('code_challenge', challenge); p.set('code_challenge_method', 'S256');
  } else {
    p.set('include_granted_scopes', 'true');
    p.set('response_type', 'token');
    // Interactive sign-in always shows Google's account picker, so you can switch to another account.
    p.set('prompt', silent ? 'none' : 'select_account');
  }
  location.assign(`${AUTH}?${p}`);
}

// Call once at startup. Returns { purpose, ok, code?, error? } when returning from Google, else null.
export function handleRedirect() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const src = hash.has('state') ? hash : query.has('state') ? query : null;
  if (!src) return null;
  const expected = localStorage.getItem(STATE_KEY);
  localStorage.removeItem(STATE_KEY);
  history.replaceState(null, '', location.pathname);
  const state = src.get('state');
  if (!expected || state !== expected) return { purpose: 'unknown', ok: false, error: 'state_mismatch' };
  const purpose = state.split('.')[0];
  if (src.get('error')) return { purpose, ok: false, error: src.get('error') };
  if (src.get('access_token')) {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({
      access: src.get('access_token'), exp: Date.now() + (parseInt(src.get('expires_in') || '3600', 10) * 1000),
    }));
    return { purpose, ok: true };
  }
  if (src.get('code')) return { purpose, ok: true, code: src.get('code') };
  return { purpose, ok: false, error: 'no_token' };
}

export class AuthError extends Error {}

const saveAccess = (access, expiresIn) => localStorage.setItem(TOKEN_KEY, JSON.stringify({
  access, exp: Date.now() + (parseInt(expiresIn || '3600', 10) * 1000),
}));

async function broker(path, body) {
  let res;
  try {
    res = await fetch(`${TOKEN_BROKER}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  } catch { throw new Error('token helper unreachable'); }
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 && j.error === 'invalid_grant') throw new AuthError('invalid_grant');
  if (!res.ok) throw new Error(`token helper ${res.status}`);
  return j;
}

// Swap the one-time code from Google's redirect for tokens (code flow with the helper).
export async function exchange(code) {
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  if (!verifier) throw new AuthError('no_verifier');
  const t = await broker('/token', { code, code_verifier: verifier, redirect_uri: redirectUri() });
  if (!t.access_token) throw new AuthError('no_token');
  saveAccess(t.access_token, t.expires_in);
  if (t.refresh_token) {
    localStorage.removeItem(REFRESH_KEY);
    if (sealKey) await sealRefresh(t.refresh_token);
    else sessionStorage.setItem(REFRESH_PENDING, t.refresh_token);
  }
}

async function sealRefresh(rt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, new TextEncoder().encode(rt)));
  localStorage.setItem(REFRESH_KEY, JSON.stringify({ iv: b64.to(iv), ct: b64.to(ct) }));
  sessionStorage.removeItem(REFRESH_PENDING);
}

async function refreshToken() {
  const pending = sessionStorage.getItem(REFRESH_PENDING);
  if (pending) return pending;
  const raw = localStorage.getItem(REFRESH_KEY);
  if (!raw || !sealKey) return null;
  try {
    const { iv, ct } = JSON.parse(raw);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(iv) }, sealKey, b64.from(ct)));
  } catch { localStorage.removeItem(REFRESH_KEY); return null; } // another vault's sign-in, or damaged
}

// Called when the vault is unlocked / locked: the lasting sign-in can only be used in between.
export async function unlock(vk) {
  sealKey = await crypto.subtle.importKey('raw', await hkdf(vk, SEAL_INFO), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const pending = sessionStorage.getItem(REFRESH_PENDING);
  if (pending) await sealRefresh(pending);
}
export function lock() { sealKey = null; }

// A lasting sign-in exists on this device (it may still need the vault to be unlocked to use).
export const hasLasting = () => brokered() && !!(localStorage.getItem(REFRESH_KEY) || sessionStorage.getItem(REFRESH_PENDING));

// A valid access token, renewed silently through the helper when possible; null when a sign-in is needed.
let renewing = null;
export async function ensureToken() {
  const t = token();
  if (t || !brokered()) return t;
  renewing ||= (async () => {
    const rt = await refreshToken();
    if (!rt) return null;
    try {
      const r = await broker('/refresh', { refresh_token: rt });
      saveAccess(r.access_token, r.expires_in);
      if (r.refresh_token) await sealRefresh(r.refresh_token);
      return r.access_token;
    } catch (e) {
      if (e instanceof AuthError) { localStorage.removeItem(REFRESH_KEY); sessionStorage.removeItem(REFRESH_PENDING); }
      throw e;
    }
  })().finally(() => { renewing = null; });
  return renewing;
}

// Turning sync off: end the lasting sign-in at Google too (best effort) and remove it from this device.
export async function forget() {
  const rt = await refreshToken().catch(() => null);
  localStorage.removeItem(REFRESH_KEY); sessionStorage.removeItem(REFRESH_PENDING); clearToken();
  if (rt && brokered()) await broker('/revoke', { token: rt }).catch(() => {});
}

async function api(url, opts = {}, retry = true) {
  const t = await ensureToken();
  if (!t) throw new AuthError('no token');
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${t}` } });
  if (res.status === 401) {
    clearToken();
    if (retry && hasLasting()) return api(url, opts, false); // access token ended early: renew once and retry
    throw new AuthError('auth 401');
  }
  if (res.status === 403) throw new AuthError('auth 403');
  if (!res.ok) throw new Error(`Drive error ${res.status}`);
  return res;
}

async function findFile() {
  const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
  const r = await api(`${API}/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`);
  return (await r.json()).files?.[0] || null;
}

// Returns { id, file } or null when the cloud has no vault yet.
export async function pull() {
  const meta = await findFile();
  if (!meta) return null;
  const r = await api(`${API}/files/${meta.id}?alt=media`);
  return { id: meta.id, file: await r.json() };
}

// Which Google account the vault syncs with (name + email). Allowed by the same drive.appdata scope.
export async function account() {
  const r = await api(`${API}/about?fields=user(displayName,emailAddress)`);
  const u = (await r.json()).user || {};
  return { email: u.emailAddress || '', name: u.displayName || '' };
}

export async function push(file, id) {
  const body = JSON.stringify(file);
  if (id) {
    await api(`${UPLOAD}/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    return id;
  }
  const boundary = `nf${randomId()}`;
  const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] })}\r\n`
    + `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const r = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart,
  });
  return (await r.json()).id;
}
