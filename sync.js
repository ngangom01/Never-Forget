// Google Drive sync using the hidden "appDataFolder" (scope drive.appdata):
// the app can only see its own file, and the file never appears in your normal Drive.
// No Google script is loaded; OAuth is a plain redirect, so the strict CSP stays intact.
import { GOOGLE_CLIENT_ID, APP_URL } from './config.js';
import { randomId } from './crypto.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FILE_NAME = 'never-forget-vault.json';
const TOKEN_KEY = 'nf.gtoken';
const STATE_KEY = 'nf.oauth';

export const configured = () => !!GOOGLE_CLIENT_ID;
export const redirectUri = () => APP_URL;

export function token() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    return t && t.exp > Date.now() + 60000 ? t.access : null;
  } catch { return null; }
}
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// purpose: 'sync' | 'restore' | 'pi'. silent=true tries without showing Google UI.
export function startAuth(purpose = 'sync', { silent = false } = {}) {
  const state = `${purpose}.${randomId()}`;
  localStorage.setItem(STATE_KEY, state);
  const p = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), scope: SCOPE, state, include_granted_scopes: 'true',
  });
  if (purpose === 'pi') {
    p.set('response_type', 'code'); p.set('access_type', 'offline'); p.set('prompt', 'consent select_account');
  } else {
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

async function api(url, opts = {}) {
  const t = token();
  if (!t) throw new AuthError('no token');
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${t}` } });
  if (res.status === 401 || res.status === 403) { clearToken(); throw new AuthError(`auth ${res.status}`); }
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
