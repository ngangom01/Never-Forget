import * as C from './crypto.js';
import * as V from './vault.js';
import * as P from './passkey.js';
import * as Sync from './sync.js';
import * as Icons from './icons.js';
import { VERSION, COMMIT, BUILT, REPO } from './version.js';
import { HOME, OLD_ADDRESS } from './config.js';

const STORE = 'nf.vault';
const STORE_PREV = 'nf.vault.prev';
const THROTTLE = 'nf.throttle';
const PENDING = 'nf.pending';
const SYNC_ON = 'nf.syncOn';
const LAST_SYNC = 'nf.lastSync';
const SYNC_ACCOUNT = 'nf.syncAccount'; // the Google account this device syncs with (shown in Settings)
const MIN_MASTER = 12;

const DEFAULT_SETTINGS = {
  autoLockMin: 5,
  lockOnHide: false,
  clipClearSec: 30,
  gen: { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  lastBackupAt: 0,
  people: [{ id: 'u1', name: 'User 1' }, { id: 'u2', name: 'User 2' }],
  siteIcons: true,
};

const S = {
  vk: null, file: null, data: null,
  view: 'list', selectedId: null, editing: null,
  query: '', filter: 'all', owner: 'all', reveal: false,
  lastActivity: Date.now(), hiddenAt: 0,
  sync: { status: 'idle', error: '' }, recoveryCode: null,
  timers: { clip: null, totp: null, toast: null, sync: null, syncLoop: null },
};

const app = document.getElementById('app');

// ---------- tiny DOM helper (never uses innerHTML, so vault data can't inject markup) ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const ICONS = {
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 18l-6-6 6-6',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  dice: 'M4 4h16v16H4zM9 9h.01M15 15h.01M15 9h.01M9 15h.01',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  star: 'M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5-6.5 4.5 2-7.5L2 9h7z',
  link: 'M14 3h7v7M10 14L21 3M21 14v7H3V3h7',
  key: 'M15 7a4 4 0 1 1-3.9 4.9L3 20v-3l1-1h2v-2h2l1.1-1.1A4 4 0 0 1 15 7zM16 9h.01',
  note: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  sync: 'M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2M21 4v5h-5M3 20v-5h5',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
const iconBtn = (name, label, onClick, cls = '') =>
  h('button', { class: `icon-btn ${cls}`, 'aria-label': label, title: label, type: 'button', onClick }, icon(name));

// ---------- storage (only the encrypted vault file is ever stored) ----------
function loadFile() {
  try { const s = localStorage.getItem(STORE); return s ? JSON.parse(s) : null; } catch { return null; }
}
function storeFile(file) {
  const cur = localStorage.getItem(STORE);
  if (cur) localStorage.setItem(STORE_PREV, cur); // keep last good copy
  localStorage.setItem(STORE, JSON.stringify(file));
}
const syncOn = () => Sync.configured() && localStorage.getItem(SYNC_ON) === '1';
const isPending = () => localStorage.getItem(PENDING) === '1';

async function persist() {
  S.file = { ...S.file, payload: await V.seal(S.vk, S.data), updatedAt: Date.now() };
  storeFile(S.file);
}
async function save() {
  await persist();
  localStorage.setItem(PENDING, '1');
  scheduleSync();
}
function normalizeData(d) {
  const data = d && typeof d === 'object' ? d : {};
  data.version = 2;
  data.entries = Array.isArray(data.entries) ? data.entries : [];
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  data.settings.gen = { ...DEFAULT_SETTINGS.gen, ...(data.settings.gen || {}) };
  data.devices = data.devices && typeof data.devices === 'object' ? data.devices : {};
  if (!Array.isArray(data.settings.people) || data.settings.people.length !== 2) data.settings.people = structuredClone(DEFAULT_SETTINGS.people);
  return data;
}
async function onUnlocked(file, r) {
  Object.assign(S, { vk: r.vk, file, data: normalizeData(r.data), lastActivity: Date.now() });
  purgeExpired();
  await Icons.open(r.vk).catch(() => {});
  await Sync.unlock(r.vk).catch(() => {});
  resetFails();
  go('list');
  syncNow();
}

// ---------- sync ----------
function scheduleSync() {
  clearTimeout(S.timers.sync);
  S.timers.sync = setTimeout(syncNow, 1500);
}
function setSync(status, error = '') {
  S.sync = { status, error };
  document.querySelectorAll('[data-sync-status]').forEach((el) => el.replaceChildren(syncStatusText()));
}
function syncAccountText() {
  try {
    const a = JSON.parse(localStorage.getItem(SYNC_ACCOUNT));
    return a?.email ? `Google account: ${a.name && a.name !== a.email ? `${a.name} · ` : ''}${a.email}` : 'Google account: checking…';
  } catch { return 'Google account: checking…'; }
}

function syncStatusText() {
  if (!syncOn()) return '';
  const last = parseInt(localStorage.getItem(LAST_SYNC) || '0', 10);
  switch (S.sync.status) {
    case 'syncing': return 'Syncing…';
    case 'ok': return `Synced ${last ? new Date(last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`;
    case 'auth': return 'Sync paused: tap to reconnect Google';
    case 'offline': return 'Offline: changes are saved on this device and will sync later';
    case 'conflict': return 'Google Drive holds a different vault. Open Settings.';
    default: return isPending() ? 'Changes waiting to sync' : '';
  }
}

// ---------- devices that sync this vault ----------
// Each device keeps a random id; its name, app version and last sync are stored inside the encrypted
// vault, so every device can list the others. A removed device reappears if it syncs again.
const DEVICE_ID = 'nf.deviceId';
function deviceId() {
  let id = localStorage.getItem(DEVICE_ID);
  if (!id) { id = C.randomId().slice(0, 16); localStorage.setItem(DEVICE_ID, id); }
  return id;
}
function defaultDeviceName() {
  const ua = navigator.userAgent;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const browser = installed ? 'Home Screen app' : /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${P.deviceName()} · ${browser}`;
}
function mergeDevices(a = {}, b = {}) {
  const out = { ...a };
  for (const [id, d] of Object.entries(b)) {
    const cur = out[id];
    if (!cur || (d.at || 0) > (cur.at || 0)) out[id] = d;
  }
  return out;
}
function touchThisDevice() {
  const id = deviceId();
  const cur = S.data.devices[id];
  S.data.devices[id] = { name: cur && !cur.removed && cur.name ? cur.name : defaultDeviceName(), version: VERSION, lastSync: Date.now(), at: Date.now() };
}
function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const hrs = Math.round(m / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const d = Math.round(hrs / 24);
  return d < 30 ? `${d} day${d === 1 ? '' : 's'} ago` : fmtDate(ts);
}

// Google's sign-in for web apps lasts 1 hour. It is renewed with a quick redirect to Google that needs no
// input while you are still signed in there ("silent"). That redirect reloads the page, so it runs while the
// vault is locked: when the app opens or you come back to it. Only if Google asks for input is a visible
// sign-in needed (tap "Reconnect Google").
const SILENT_AT = 'nf.silentAt';
const SILENT_FAILED = /interaction_required|login_required|consent_required|account_selection_required/;
function canSilentRenew() {
  // With the token helper, renewal needs no redirect at all; a new sign-in is only needed if Google ended it.
  return !Sync.brokered() && syncOn() && navigator.onLine && Date.now() - parseInt(sessionStorage.getItem(SILENT_AT) || '0', 10) > 5 * 60000;
}
const syncAccountEmail = () => { try { return JSON.parse(localStorage.getItem(SYNC_ACCOUNT))?.email || ''; } catch { return ''; } };
function renewGoogle({ interactive = false } = {}) {
  if (!interactive && canSilentRenew() && !SILENT_FAILED.test(S.sync.error || '')) {
    sessionStorage.setItem(SILENT_AT, String(Date.now()));
    Sync.startAuth('sync', { silent: true, hint: syncAccountEmail() });
  } else {
    Sync.startAuth('sync');
  }
}

async function syncNow({ manual = false } = {}) {
  if (!syncOn() || !S.vk) return;
  if (!Sync.token() && !Sync.hasLasting()) {
    setSync('auth', S.sync.error);
    if (manual) renewGoogle(); // "Sync now" / tapping the status line reconnects instead of doing nothing
    return;
  }
  if (!navigator.onLine) return setSync('offline');
  setSync('syncing');
  try {
    const remote = await Sync.pull();
    if (remote) {
      if (!V.isVaultFile(remote.file) || remote.file.vaultId !== S.file.vaultId) return setSync('conflict');
      let rdata;
      try { rdata = await V.open(S.vk, remote.file.payload); } catch { return setSync('conflict'); }
      const nd = normalizeData(rdata);
      const m = C.mergeEntries(S.data.entries, nd.entries);
      S.data.entries = m.entries;
      S.data.devices = mergeDevices(S.data.devices, nd.devices);
      S.file = { ...S.file, slots: V.mergeSlots(S.file.slots, remote.file.slots) };
      if (m.added || m.updated) toast(`Synced: ${m.added} new, ${m.updated} updated`);
    }
    touchThisDevice();
    await persist();
    await Sync.push(S.file, remote?.id);
    localStorage.removeItem(PENDING);
    localStorage.setItem(LAST_SYNC, String(Date.now()));
    if (!localStorage.getItem(SYNC_ACCOUNT)) {
      Sync.account().then((a) => { if (a.email) { localStorage.setItem(SYNC_ACCOUNT, JSON.stringify(a)); document.querySelectorAll('[data-sync-account]').forEach((el) => el.replaceChildren(syncAccountText())); } }).catch(() => {});
    }
    setSync('ok');
    if (manual) toast('Synced');
    if (['list', 'detail'].includes(S.view) && !document.querySelector('.modal-back') && !document.activeElement?.matches('input,textarea')) render();
  } catch (e) {
    setSync(e instanceof Sync.AuthError ? 'auth' : 'offline', String(e.message || e));
    if (manual && e instanceof Sync.AuthError) renewGoogle(); // Google ended the sign-in: "Sync now" signs in again
  }
}
window.addEventListener('online', () => syncNow());

// Before unlocking: fetch the newest encrypted file so a new passkey or password change from another device works here.
async function refreshBeforeUnlock() {
  if (!syncOn() || !Sync.token() || !navigator.onLine || isPending()) return false;
  try {
    const local = loadFile();
    const remote = await Sync.pull();
    if (remote && V.isVaultFile(remote.file) && local && remote.file.vaultId === local.vaultId
      && (remote.file.updatedAt || 0) > (local.updatedAt || 0)) {
      storeFile(remote.file);
      return true;
    }
  } catch { /* stay offline-capable */ }
  return false;
}

const live = () => S.data.entries.filter((e) => !e.deleted);

// ---------- recently deleted (bin) ----------
// Deleting keeps the item, encrypted, for 30 days so it can be restored on any device; after that only a
// small marker remains so the deletion still syncs.
const TRASH_DAYS = 30;
const trashed = () => S.data.entries.filter((e) => e.deleted && e.deletedAt && e.name !== undefined);
function moveToTrash(ids) {
  const now = Date.now();
  const set = new Set(ids);
  S.data.entries = S.data.entries.map((e) => (set.has(e.id) && !e.deleted ? { ...e, deleted: true, deletedAt: now, updatedAt: now } : e));
}
function restoreFromTrash(ids) {
  const now = Date.now();
  const set = new Set(ids);
  S.data.entries = S.data.entries.map((e) => {
    if (!set.has(e.id) || !e.deleted) return e;
    const { deleted, deletedAt, ...rest } = e;
    return { ...rest, updatedAt: now };
  });
}
function purgeFromTrash(ids) {
  const now = Date.now();
  const set = ids ? new Set(ids) : null;
  S.data.entries = S.data.entries.map((e) => (e.deleted && (!set || set.has(e.id)) ? { id: e.id, deleted: true, updatedAt: set ? now : e.updatedAt } : e));
}
function purgeExpired() {
  const cutoff = Date.now() - TRASH_DAYS * 86400000;
  S.data.entries = S.data.entries.map((e) => (e.deleted && e.deletedAt && e.deletedAt < cutoff ? { id: e.id, deleted: true, updatedAt: e.updatedAt } : e));
}
async function deleteWithUndo(ids, label) {
  moveToTrash(ids);
  await save();
  render();
  toastAction(label, 'Undo', async () => { restoreFromTrash(ids); await save(); render(); toast('Restored'); });
}
const byId = (id) => S.data.entries.find((e) => e.id === id && !e.deleted);

// ---------- throttle failed unlocks ----------
function throttleState() {
  try { return JSON.parse(localStorage.getItem(THROTTLE)) || { fails: 0, until: 0 }; } catch { return { fails: 0, until: 0 }; }
}
function recordFail() {
  const t = throttleState();
  t.fails++;
  if (t.fails >= 3) t.until = Date.now() + Math.min(5000 * 2 ** (t.fails - 3), 5 * 60000);
  localStorage.setItem(THROTTLE, JSON.stringify(t));
  return t;
}
const resetFails = () => localStorage.removeItem(THROTTLE);

// ---------- feedback ----------
function toast(msg, kind = '') {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(S.timers.toast);
  S.timers.toast = setTimeout(() => t.remove(), 2800);
}

function toastAction(msg, actionLabel, onAction) {
  document.querySelector('.toast')?.remove();
  const btn = h('button', { class: 'toast-action', type: 'button' }, actionLabel);
  const t = h('div', { class: 'toast with-action', role: 'status' }, h('span', {}, msg), btn);
  btn.addEventListener('click', () => { clearTimeout(S.timers.toast); t.remove(); onAction(); });
  document.body.append(t);
  clearTimeout(S.timers.toast);
  S.timers.toast = setTimeout(() => t.remove(), 8000);
}

async function copy(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { class: 'sr-only' }); ta.value = text;
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  const sec = S.data?.settings.clipClearSec || 0;
  toast(sec ? `${label} copied · clears in ${sec}s` : `${label} copied`);
  clearTimeout(S.timers.clip);
  if (sec) S.timers.clip = setTimeout(clearClipboard, sec * 1000);
}
function clearClipboard() {
  clearTimeout(S.timers.clip);
  S.timers.clip = null;
  navigator.clipboard?.writeText('').catch(() => {});
}

function modal({ title, text, fields = [], ok = 'OK', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => h('input', {
      class: 'input', type: f.type || 'text', placeholder: f.placeholder || '', autocomplete: 'off',
      'aria-label': f.label || f.placeholder, spellcheck: 'false',
    }));
    const close = (val) => { inputs.forEach((i) => { i.value = ''; }); back.remove(); resolve(val); };
    const submit = (e) => {
      e?.preventDefault();
      close(fields.length ? Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value])) : true);
    };
    const back = h('div', { class: 'modal-back', onClick: (e) => { if (e.target === back) close(null); } },
      h('form', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onSubmit: submit },
        h('h2', {}, title),
        text && h('p', { class: 'muted' }, text),
        fields.map((f, i) => h('label', { class: 'field' }, h('span', {}, f.label || ''), inputs[i])),
        h('div', { class: 'row end' },
          cancel && h('button', { type: 'button', class: 'btn ghost', onClick: () => close(null) }, cancel),
          h('button', { type: 'submit', class: `btn ${danger ? 'danger' : 'primary'}` }, ok))));
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    document.body.append(back);
    (inputs[0] || back.querySelector('.btn.primary, .btn.danger')).focus();
  });
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept, class: 'sr-only' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; inp.remove();
      resolve(f ? { name: f.name, text: await f.text() } : null);
    });
    document.body.append(inp); inp.click();
  });
}

const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
function safeHref(url) {
  if (!url) return null;
  const u = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
  try { const p = new URL(u); return ['http:', 'https:'].includes(p.protocol) ? p.href : null; } catch { return null; }
}
// Item icon: the website's own icon when enabled and available, otherwise a key (or note) symbol.
function avatar(e) {
  let hsh = 0; for (const ch of e.name || '') hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const isNote = e.type === 'note';
  const el = h('div', { class: `avatar ${isNote ? 'note' : ''}` }, icon(isNote ? 'note' : 'key'));
  el.style.setProperty('--h', String(hsh % 360)); // CSSOM is allowed under our strict CSP, style attributes are not
  const href = !isNote && S.data?.settings.siteIcons ? safeHref(e.url) : null;
  if (!href || !href.startsWith('https://') || /^https:\/\/[^/]*\.(local|lan|home)\b|^https:\/\/(\d+\.){3}\d+/.test(href)) return el;
  const origin = new URL(href).origin;
  const show = (src) => {
    const img = h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('load', () => { el.classList.add('has-img'); el.replaceChildren(img); });
    img.src = src;
    el._img = img; // keep it referenced while it loads
  };
  const known = Icons.cached(origin);
  if (known?.d) { show(known.d); return el; } // stored on this device: no request at all
  if (known?.none) return el; // no icon found recently: no request
  iconObserver().observe(el);
  // Known address of a non-copyable icon: load just that (the browser's cache usually answers), no guessing.
  if (known?.u) { el._loadIcon = () => show(known.u); return el; }
  // Unknown site or a changed address: look it up once the row is on screen, then remember the result.
  el._loadIcon = async () => {
    const r = await Icons.resolve(origin);
    if (r.d) show(r.d); else if (r.u) show(r.u);
  };
  return el;
}

let iconIO = null;
function iconObserver() {
  if (!iconIO) {
    iconIO = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        iconIO.unobserve(en.target);
        en.target._loadIcon?.(); en.target._loadIcon = null;
      }
    }, { rootMargin: '200px' });
  }
  return iconIO;
}

// ---------- people (whose account is it?) ----------
const people = () => S.data.settings.people;
const personName = (id) => (id ? people().find((p) => p.id === id)?.name || 'Shared' : 'Shared');
function ownerFromImport(e, counts) {
  const ps = people();
  const byName = (n) => ps.find((p) => p.name.toLowerCase() === n.toLowerCase());
  let owner = '';
  const raw = (e.ownerName || '').trim();
  const parts = (e.folder || '').split('/');
  const last = parts.length > 1 ? parts[parts.length - 1].trim() : '';
  if (last && (byName(last) || counts?.has(last.toLowerCase()))) { e.folder = parts.slice(0, -1).join('/'); if (!raw) e.ownerName = last; }
  const name = (e.ownerName || '').trim();
  if (name && !/^(shared|both|family|all)$/i.test(name)) owner = byName(name)?.id || '';
  delete e.ownerName;
  e.owner = owner;
  return e;
}

// ---------- theme ----------
const THEME = 'nf.theme';
function currentTheme() {
  const t = localStorage.getItem(THEME) || 'system';
  return t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t;
}
function applyTheme() {
  const t = localStorage.getItem(THEME) || 'system';
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', currentTheme() === 'light' ? '#f5f6f8' : '#0f1115');
}
function toggleTheme() {
  localStorage.setItem(THEME, currentTheme() === 'light' ? 'dark' : 'light');
  applyTheme();
  render();
}
const themeBtn = () => iconBtn(currentTheme() === 'light' ? 'moon' : 'sun', 'Switch light or dark theme', toggleTheme);
applyTheme();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { applyTheme(); });

function strengthMeter(pw) {
  const s = C.strength(pw);
  return h('div', { class: `meter s${s.score}` },
    h('div', { class: 'bar' }, h('span', {})),
    h('small', {}, pw ? `${s.label} · ~${s.bits} bits` : ''));
}

// ---------- lock / activity ----------
function lock(reason) {
  if (S.timers.clip) clearClipboard();
  clearInterval(S.timers.totp);
  Icons.close();
  Sync.lock();
  S.vk?.fill(0);
  S.sel = null; document.body.classList.remove('selecting');
  S.vk = null; S.file = null; S.data = null; S.recoveryCode = null;
  S.view = 'list'; S.selectedId = null; S.editing = null; S.query = ''; S.reveal = false;
  render();
  if (reason) toast(reason);
}
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) =>
  window.addEventListener(ev, () => { S.lastActivity = Date.now(); }, { passive: true }));
setInterval(() => {
  if (S.vk && S.data && Date.now() - S.lastActivity > S.data.settings.autoLockMin * 60000) lock('Locked after inactivity');
}, 5000);
setInterval(() => { if (S.vk && syncOn()) syncNow(); }, 5 * 60000);
// ---------- privacy screen ----------
// iOS and Android take a screenshot for the app switcher when you leave the app; cover the vault first.
// On touch devices the cover also goes up when the app loses focus (start of the app-switcher gesture).
const touchDevice = matchMedia('(pointer: coarse)').matches;
function showPrivacy() {
  if (!S.vk || document.querySelector('.privacy-screen')) return;
  document.body.append(h('div', { class: 'privacy-screen', 'aria-hidden': 'true' }, h('div', { class: 'logo' }, icon('shield'))));
}
function hidePrivacy() { if (!document.hidden) document.querySelector('.privacy-screen')?.remove(); }
window.addEventListener('pagehide', showPrivacy);
if (touchDevice) { window.addEventListener('blur', showPrivacy); window.addEventListener('focus', hidePrivacy); }
document.addEventListener('visibilitychange', () => { if (document.hidden) showPrivacy(); else hidePrivacy(); });

document.addEventListener('visibilitychange', () => {
  if (!S.vk) return;
  if (document.hidden) {
    S.hiddenAt = Date.now();
    if (S.data.settings.lockOnHide) lock();
  } else if (S.hiddenAt && Date.now() - S.hiddenAt > S.data.settings.autoLockMin * 60000) {
    lock('Locked after inactivity');
  } else if (syncOn()) syncNow();
});

function go(view, extra = {}) {
  if (view !== 'list') { S.sel = null; document.body.classList.remove('selecting'); }
  Object.assign(S, { view, reveal: false }, extra);
  render();
  window.scrollTo(0, 0);
}

// ---------- screens ----------
function render() {
  clearInterval(S.timers.totp);
  app.replaceChildren();
  const file = loadFile();
  if (!S.vk) { app.append(file ? lockScreen(file) : setupScreen()); return; }
  const views = {
    list: listView, detail: detailView, edit: editView, generator: generatorView, health: healthView,
    settings: settingsView, recovery: recoveryView, trash: trashView,
  };
  app.append((views[S.view] || listView)());
  // sticky group headers sit just below the top bar, whose height depends on the device's safe area
  updatePanelsBtn();
  const bar = app.querySelector('.topbar');
  if (bar) document.documentElement.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
}

function brand() {
  return h('div', { class: 'brand' }, h('div', { class: 'logo' }, icon('shield')), h('h1', {}, 'Never Forget'));
}

function setupScreen() {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Master password', id: 'm1' });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Repeat master password', id: 'm2' });
  const ack = h('input', { type: 'checkbox', id: 'ack' });
  const meterSlot = h('div', {}, strengthMeter(''));
  const err = h('p', { class: 'error', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Create vault');
  pw.addEventListener('input', () => meterSlot.replaceChildren(strengthMeter(pw.value)));

  const onSubmit = async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (pw.value.length < MIN_MASTER) return (err.textContent = `Use at least ${MIN_MASTER} characters. A few random words works well.`);
    if (C.strength(pw.value).score < 2) return (err.textContent = 'That password is too easy to guess. Make it longer or less predictable.');
    if (pw.value !== pw2.value) return (err.textContent = 'The two passwords do not match.');
    if (!ack.checked) return (err.textContent = 'Please confirm you understand the password cannot be recovered without your recovery key.');
    btn.disabled = true; btn.textContent = 'Creating…';
    const data = normalizeData({ entries: [] });
    const v = await V.createVault(pw.value, data);
    pw.value = ''; pw2.value = '';
    storeFile(v.file);
    Object.assign(S, { vk: v.vk, file: v.file, data, lastActivity: Date.now(), recoveryCode: v.recoveryCode });
    await Icons.open(v.vk).catch(() => {});
    await Sync.unlock(v.vk).catch(() => {});
    navigator.storage?.persist?.().catch(() => {});
    go('recovery');
  };

  setTimeout(() => pw.focus(), 0);
  return h('main', { class: 'auth' },
    h('div', { class: 'auth-corner' }, themeBtn()), brand(),
    h('p', { class: 'muted center' }, 'Your passwords are encrypted twice on this device before they go anywhere. Only you can open them.'),
    Sync.configured() && h('button', { class: 'btn primary block', type: 'button', onClick: () => Sync.startAuth('restore') },
      'I already have a vault: get it from Google Drive'),
    h('form', { class: 'card stack', onSubmit },
      h('h2', {}, 'Create a new vault'),
      pw, meterSlot, pw2,
      h('label', { class: 'check' }, ack, h('span', {}, 'I understand that only my master password, a passkey or my recovery key can open this vault.')),
      err, btn),
    h('button', { class: 'btn ghost block', type: 'button', onClick: restoreFromBackup }, 'Restore from a backup file'));
}

function recoveryView() {
  const code = S.recoveryCode;
  const ack = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'error' });
  const done = () => {
    if (!ack.checked) { err.textContent = 'Please confirm you have stored the recovery key.'; return; }
    S.recoveryCode = null;
    go('list');
  };
  return h('main', { class: 'auth' }, brand(),
    h('div', { class: 'card stack' },
      h('h2', {}, 'Your recovery key'),
      h('p', { class: 'muted small' }, 'If you ever forget your master password and lose your passkeys, this key is the only way back in. Print it or write it down and keep it somewhere safe, offline. It is shown only once.'),
      h('div', { class: 'gen-out mono center', id: 'recovery-code' }, code),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost grow', type: 'button', onClick: () => copy(code, 'Recovery key') }, 'Copy'),
        h('button', { class: 'btn ghost grow', type: 'button', onClick: () => window.print() }, 'Print')),
      h('label', { class: 'check' }, ack, h('span', {}, 'I have stored my recovery key safely.')),
      err,
      h('button', { class: 'btn primary block', type: 'button', onClick: done }, 'Continue')));
}

// Passkeys to offer: only this device's own passkey when it is known (one-tap sheet, no chooser),
// otherwise all of them. `all` forces the full list ("Use another passkey").
// Passkeys only work at the address they were made for; offer only those.
const hereSlots = (slots) => slots.filter((s) => V.slotRp(s) === location.hostname);
function passkeysToOffer(slots, all = false) {
  slots = hereSlots(slots);
  const mine = P.devicePasskey();
  const own = !all && mine && slots.find((s) => s.params.credId === mine);
  return own ? [own] : slots;
}
let autoPrompted = false; // Face ID is offered automatically once per app open / return to the app
const AUTO_PK = 'nf.autoPasskey'; // per device; on unless switched off in Settings
const autoPasskeyOn = () => localStorage.getItem(AUTO_PK) !== '0';
// The Face ID / passkey sheet itself makes iOS report the page as hidden for a moment. Those moments must not
// count as "coming back to the app", or the prompt would be shown a second time.
let pkBusy = false, pkEndedAt = 0, hiddenSince = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenSince = Date.now(); return; }
  const realReturn = !pkBusy && Date.now() - pkEndedAt > 2500 && Date.now() - hiddenSince > 1500;
  if (!realReturn) return;
  autoPrompted = false;
  if (!S.vk && document.querySelector('#unlock') && !document.querySelector('.modal-back')) render(); // offer Face ID again
});

// Shown at the old GitHub address while devices move to the vault's own address.
async function movingInfo() {
  const host = HOME.replace(/^https:\/\/|\/$/g, '');
  const tf = V.requiresTwoFactor(S.file);
  const ok = await modal({
    title: `Moving to ${host}`,
    text: `The vault now has its own web address, separate from other projects. Your items come along through Google Drive sync.\n\n`
      + `1. Make sure this device shows "Synced".\n`
      + (tf ? `2. Two-factor unlock is on, and its passkeys only work at this old address. Turn it off in Settings first (you can turn it on again at the new address), or keep your recovery key ready.\n` : `2. Keep your master password (or recovery key) ready: passkeys belong to an address, so Face ID is set up again there.\n`)
      + `3. Open ${host}, add it to the Home Screen, turn on sync with the same Google account and unlock.\n`
      + `4. There: Settings → Passkeys → add a passkey, and remove the ones marked "Old address".\n`
      + `5. Then delete this old app from the Home Screen.`,
    ok: `Open ${host}`,
  });
  if (ok) window.open(HOME, '_blank', 'noopener');
}

function lockScreen(file) {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Master password', id: 'unlock' });
  const err = h('p', { class: 'error', 'aria-live': 'polite' });
  const twoFactor = V.requiresTwoFactor(file);
  const pwLabel = twoFactor ? 'Unlock (password + passkey)' : 'Unlock with password';
  const canPasskey = hereSlots(V.passkeySlots(file)).length > 0 && P.passkeysAvailable();
  const btn = h('button', { class: `btn ${canPasskey ? 'ghost' : 'primary'} block`, type: 'submit' }, pwLabel);
  // 2FA set up only at another address (e.g. before the move): its passkeys can't be used here.
  const twoFactorElsewhere = twoFactor && !hereSlots(V.twoFactorSlots(file)).length;

  const onSubmit = async (e) => {
    e.preventDefault();
    const t = throttleState();
    if (t.until > Date.now()) return (err.textContent = `Too many attempts. Try again in ${Math.ceil((t.until - Date.now()) / 1000)}s.`);
    if (!pw.value) return;
    btn.disabled = true; btn.textContent = 'Unlocking…'; err.textContent = '';
    try {
      let r;
      if (twoFactor) {
        btn.textContent = 'Now confirm with your passkey…';
        let pk;
        try { pk = await P.evaluatePasskeys(passkeysToOffer(V.twoFactorSlots(file))); P.rememberDevicePasskey(pk.credId); } catch (e2) {
          err.textContent = e2.name === 'NotAllowedError' ? 'Passkey cancelled. Two-factor unlock needs both your password and your passkey.' : 'The passkey step failed. Use a device with your passkey, or your recovery key.';
          btn.disabled = false; btn.textContent = pwLabel;
          return;
        }
        r = await V.unlockWithTwoFactor(file, pw.value, pk.credId, pk.prf);
      } else r = await V.unlockWithPassword(file, pw.value);
      pw.value = '';
      onUnlocked(file, r);
    } catch {
      const t2 = recordFail();
      err.textContent = t2.until > Date.now() ? `Wrong password. Locked for ${Math.ceil((t2.until - Date.now()) / 1000)}s.` : twoFactor ? 'Wrong master password or passkey.' : 'Wrong master password.';
      btn.disabled = false; btn.textContent = pwLabel;
      pw.select();
    }
  };

  const slots = V.passkeySlots(file);
  const targeted = passkeysToOffer(slots).length === 1 && slots.length > 1;
  const passkeyUnlock = async ({ all = false, auto = false } = {}) => {
    if (pkBusy) return; // one passkey request at a time
    pkBusy = true;
    err.textContent = '';
    try {
      const { credId, prf, userHandle } = await P.evaluatePasskeys(passkeysToOffer(slots, all));
      const r = await V.unlockWithPasskey(file, credId, prf);
      P.rememberDevicePasskey(credId);
      const slot = slots.find((s) => s.params.credId === credId);
      if (slot && /^Never Forget \(/.test(slot.params.label || '')) P.tidyPasskeyName(userHandle, slot.params.label, credId);
      onUnlocked(file, r);
    } catch (e) {
      if (auto) return; // the automatic prompt was declined or not allowed yet: the buttons remain
      err.textContent = e.name === 'NotAllowedError' ? (targeted && !all ? 'Passkey cancelled. Try again, or use another passkey.' : 'Passkey cancelled.')
        : e.message === 'PRF_UNSUPPORTED' ? 'This browser can\'t unlock with passkeys yet. Use your master password.'
          : e.message === 'UNKNOWN_PASSKEY' ? 'That passkey was removed from this vault.' : 'Passkey unlock failed. Use your master password.';
    } finally {
      pkBusy = false;
      pkEndedAt = Date.now();
    }
  };
  // Like the portfolio dashboard: Face ID appears by itself when the app opens or comes back locked.
  if (!autoPrompted && document.visibilityState === 'visible' && !Sync.token() && canSilentRenew()) {
    // Coming back after the 1-hour Google sign-in ran out: renew it first (silently), then Face ID.
    autoPrompted = true;
    setTimeout(() => { if (!S.vk && document.querySelector('#unlock')) renewGoogle(); }, 150);
  } else if (canPasskey && !twoFactor && autoPasskeyOn() && !autoPrompted && document.visibilityState === 'visible') {
    autoPrompted = true;
    setTimeout(() => { if (!S.vk && document.querySelector('#unlock')) passkeyUnlock({ auto: true }); }, 350);
  }

  const recover = async () => {
    const r = await modal({ title: 'Unlock with recovery key', text: 'Enter the 32-character key you saved when you created the vault. You can then set a new master password in Settings.', fields: [{ name: 'code', placeholder: 'XXXX-XXXX-XXXX-…' }], ok: 'Unlock' });
    if (!r) return;
    try { onUnlocked(file, await V.unlockWithRecovery(file, r.code)); toast('Unlocked. Set a new master password in Settings.'); } catch { toast('That recovery key does not match', 'bad'); }
  };

  const erase = async () => {
    const r = await modal({
      title: 'Erase vault from this device?',
      text: 'This deletes the encrypted vault stored in this browser. Copies in Google Drive and backups are not touched. Type ERASE to confirm.',
      fields: [{ name: 'c', placeholder: 'ERASE' }], ok: 'Erase', danger: true,
    });
    if (r?.c === 'ERASE') {
      [STORE, STORE_PREV, PENDING, SYNC_ON, LAST_SYNC, SYNC_ACCOUNT].forEach((k) => localStorage.removeItem(k)); Icons.erase();
      Sync.clearToken(); resetFails(); render(); toast('Vault erased from this device');
    }
  };

  if (!canPasskey) setTimeout(() => pw.focus(), 0);
  if (twoFactor) btn.classList.replace('ghost', 'primary');
  return h('main', { class: 'auth lock' },
    h('div', { class: 'auth-corner' }, themeBtn()),
    h('div', { class: 'auth-top' }, brand()),
    canPasskey && h('button', { class: 'btn primary block big', type: 'button', onClick: () => passkeyUnlock() }, icon('key'), ' Unlock with passkey'),
    canPasskey && targeted && h('button', { class: 'link-btn center-link', type: 'button', onClick: () => passkeyUnlock({ all: true }) }, 'Use another passkey'),
    h('form', { class: 'card stack', onSubmit },
      twoFactorElsewhere ? h('p', { class: 'banner warn small' }, `Two-factor unlock was set up at ${V.slotRp(V.twoFactorSlots(file)[0])}, and those passkeys don't work at this address. Unlock with your recovery key below, then set up 2FA again in Settings.`)
        : twoFactor && h('p', { class: 'muted small' }, 'Two-factor unlock is on: enter your master password, then confirm with your passkey (Face ID or fingerprint).'),
      pw, err, btn),
    h('div', { class: 'row center wrap' },
      h('button', { class: 'btn ghost', type: 'button', onClick: recover }, 'Use recovery key'),
      h('button', { class: 'btn ghost', type: 'button', onClick: restoreFromBackup }, 'Restore backup'),
      h('button', { class: 'btn ghost danger-text', type: 'button', onClick: erase }, 'Erase')),
    syncOn() && h('p', { class: 'muted small center', 'data-sync-status': '' }, syncStatusText()));
}

// Accepts a Never Forget v2 file, or a v1 (Vaultkeep MVP) backup which is upgraded.
async function readBackupFile() {
  const f = await pickFile('.json,.vault,.nf,application/json');
  if (!f) return null;
  try {
    const obj = JSON.parse(f.text);
    if (V.isVaultFile(obj) || C.isVaultBlob(obj)) return { name: f.name, obj };
  } catch { /* fall through */ }
  toast('That file is not a Never Forget backup', 'bad');
  return null;
}

async function restoreFromBackup() {
  const b = await readBackupFile();
  if (!b) return;
  if (loadFile()) {
    const ok = await modal({ title: 'Replace the vault on this device?', text: 'The vault currently stored in this browser will be replaced by the backup.', ok: 'Replace', danger: true });
    if (!ok) return;
  }
  if (V.isVaultFile(b.obj)) {
    storeFile(b.obj);
    localStorage.removeItem(PENDING);
    lock('Backup restored. Unlock it with its master password, passkey or recovery key.');
    return;
  }
  const r = await modal({ title: 'Upgrade older backup', text: 'Enter the master password of this backup. It will be upgraded to the new double-encrypted format.', fields: [{ name: 'pw', type: 'password', placeholder: 'Master password' }], ok: 'Restore' });
  if (!r) return;
  try {
    const old = await C.unlockVault(r.pw, b.obj);
    const data = normalizeData(old.data);
    const v = await V.createVault(r.pw, data);
    storeFile(v.file);
    Object.assign(S, { vk: v.vk, file: v.file, data, lastActivity: Date.now(), recoveryCode: v.recoveryCode });
    await Icons.open(v.vk).catch(() => {});
    await Sync.unlock(v.vk).catch(() => {});
    go('recovery');
  } catch { toast('Wrong password for that backup', 'bad'); }
}

function topbar(title, { backTo, actions = [] } = {}) {
  return h('header', { class: 'topbar' },
    backTo ? iconBtn('back', 'Back', () => go(backTo)) : h('div', { class: 'logo sm' }, icon('shield')),
    h('h1', {}, title),
    h('div', { class: 'row' }, ...actions));
}

function healthCounts() {
  const logins = live().filter((e) => e.type !== 'note' && e.password);
  const weak = logins.filter((e) => C.strength(e.password).score <= 1);
  const counts = new Map();
  logins.forEach((e) => counts.set(e.password, (counts.get(e.password) || 0) + 1));
  const reused = logins.filter((e) => counts.get(e.password) > 1);
  const old = logins.filter((e) => Date.now() - (e.passwordChangedAt || e.updatedAt || 0) > 365 * 86400000);
  const bh = S.data.settings.breach?.hits || {};
  // a result only counts while the password is still the one that was checked
  const breached = logins.filter((e) => bh[e.id] && bh[e.id].at === (e.passwordChangedAt || e.createdAt || 0));
  return { weak, reused, old, breached, total: logins.length };
}

// ---------- breached-password check (Have I Been Pwned, k-anonymity) ----------
// Only the first 5 characters of each password's SHA-1 hash leave the device; the service answers with
// every known hash starting with them (padded with decoys), and the match is done here.
const HIBP = 'https://api.pwnedpasswords.com/range/';
async function sha1Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
async function checkBreaches(onProgress) {
  const logins = live().filter((e) => e.type !== 'note' && e.password);
  const byHash = new Map();
  for (const e of logins) {
    const hh = await sha1Hex(e.password);
    if (!byHash.has(hh)) byHash.set(hh, []);
    byHash.get(hh).push(e);
  }
  const byPrefix = new Map();
  for (const hh of byHash.keys()) {
    const p = hh.slice(0, 5);
    if (!byPrefix.has(p)) byPrefix.set(p, []);
    byPrefix.get(p).push(hh);
  }
  const prefixes = [...byPrefix.keys()];
  const hits = {};
  let done = 0, failed = 0;
  let pad = true; // padding hides how many hashes matched; dropped only if the browser can't send it
  const get = async (p) => {
    if (pad) {
      try { return await fetch(HIBP + p, { headers: { 'Add-Padding': 'true' }, cache: 'no-store', referrerPolicy: 'no-referrer' }); } catch { pad = false; }
    }
    return fetch(HIBP + p, { cache: 'no-store', referrerPolicy: 'no-referrer' });
  };
  const worker = async () => {
    while (prefixes.length) {
      const p = prefixes.pop();
      try {
        const res = await get(p);
        if (!res.ok) throw new Error(String(res.status));
        const found = new Map();
        for (const line of (await res.text()).split('\n')) {
          const [suffix, n] = line.trim().split(':');
          if (suffix && +n > 0) found.set(p + suffix.toUpperCase(), +n);
        }
        for (const hh of byPrefix.get(p)) {
          const n = found.get(hh);
          if (n) for (const e of byHash.get(hh)) hits[e.id] = { count: n, at: e.passwordChangedAt || e.createdAt || 0 };
        }
      } catch { failed++; }
      done++;
      onProgress?.(done, done + prefixes.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (failed && failed === done) throw new Error('offline');
  S.data.settings.breach = { checkedAt: Date.now(), hits, incomplete: failed > 0 };
  await save();
  return { found: Object.keys(hits).length, failed };
}

// Long press (or right-click) on an element. Returns a function that tells a click handler to ignore
// the click that ends a long press.
function longPress(el, onLong) {
  let t = null, x = 0, y = 0, fired = false;
  const cancel = () => clearTimeout(t);
  el.addEventListener('pointerdown', (ev) => {
    fired = false; x = ev.clientX; y = ev.clientY; cancel();
    t = setTimeout(() => { fired = true; navigator.vibrate?.(15); onLong(); }, 450);
  });
  el.addEventListener('pointermove', (ev) => { if (Math.abs(ev.clientX - x) + Math.abs(ev.clientY - y) > 10) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => el.addEventListener(n, cancel));
  el.addEventListener('contextmenu', (ev) => { ev.preventDefault(); if (!fired) { fired = true; onLong(); } });
  return () => { const f = fired; fired = false; return f; };
}

const NOTES_KEY = '__notes';
const NO_GROUP = 'No group';
let persistTimer = null;
const persistSoon = () => { clearTimeout(persistTimer); persistTimer = setTimeout(() => { if (S.vk) persist().catch(() => {}); }, 800); };

function listView() {
  const entries = live();
  const st = S.data.settings;
  st.expanded = st.expanded && typeof st.expanded === 'object' ? st.expanded : {};
  const listEl = h('div', { class: 'list grouped' });
  const chipsEl = h('div', { class: 'chips' });
  const selBar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Selection' });
  const fab = h('button', { class: 'fab', type: 'button', 'aria-label': 'Add item', onClick: () => (S.filter === 'note' ? newEntry('note') : addMenu()) }, icon('plus'));
  let visible = [];
  // Small vaults start with groups open, large ones collapsed; your choice per group is remembered.
  const isOpen = (key) => (key in st.expanded ? !!st.expanded[key] : entries.length <= 30);
  if (S.sel && !(S.sel instanceof Set)) S.sel = null;

  const noteCount = entries.filter((e) => e.type === 'note').length;
  const filters = [['all', 'All'], ['note', `Secure notes${noteCount ? ` (${noteCount})` : ''}`], ['fav', 'Favorites'], ['totp', '2FA codes']];
  if (!filters.some(([k]) => k === S.filter)) S.filter = 'all';
  const drawChips = () => chipsEl.replaceChildren(...filters.map(([k, label]) =>
    h('button', { class: `chip ${S.filter === k ? 'on' : ''} ${k === 'note' ? 'chip-note' : ''}`, type: 'button', onClick: () => { S.filter = k; drawChips(); drawList(); } },
      k === 'note' && icon('note'), label)));

  const ownerEl = h('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Whose items' });
  const owners = [['all', 'All'], ...people().map((p) => [p.id, p.name]), ['shared', 'Shared']];
  const drawOwners = () => ownerEl.replaceChildren(...owners.map(([k, label]) =>
    h('button', { class: S.owner === k ? 'on' : '', type: 'button', role: 'tab', 'aria-selected': String(S.owner === k),
      onClick: () => { S.owner = k; drawOwners(); drawList(); } }, label)));

  // ---- selection mode ----
  const startSelect = (id) => { S.sel = new Set(id ? [id] : []); drawList(); drawSel(); };
  const endSelect = () => { S.sel = null; drawList(); drawSel(); };
  const toggle = (id) => { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); drawList(); drawSel(); };
  const deleteSelected = async () => {
    const n = S.sel.size;
    if (!n) return;
    const names = entries.filter((e) => S.sel.has(e.id)).slice(0, 5).map((e) => `• ${e.name}`).join('\n');
    const ok = await modal({ title: `Delete ${n} item${n === 1 ? '' : 's'}?`, text: `${names}${n > 5 ? `\n…and ${n - 5} more` : ''}\n\nThey move to Recently deleted for ${TRASH_DAYS} days, so you can still restore them.`, ok: 'Delete', danger: true });
    if (!ok) return;
    const ids = [...S.sel];
    S.sel = null;
    document.body.classList.remove('selecting');
    await deleteWithUndo(ids, `Deleted ${n} item${n === 1 ? '' : 's'}`);
  };
  const drawSel = () => {
    document.body.classList.toggle('selecting', !!S.sel);
    fab.hidden = !!S.sel;
    if (!S.sel) { selBar.replaceChildren(); selBar.hidden = true; return; }
    selBar.hidden = false;
    const allOn = visible.length > 0 && visible.every((e) => S.sel.has(e.id));
    selBar.replaceChildren(
      h('button', { class: 'btn ghost', type: 'button', onClick: endSelect }, 'Cancel'),
      h('span', { class: 'sel-count' }, `${S.sel.size} selected`),
      h('button', { class: 'btn ghost', type: 'button', onClick: () => { visible.forEach((e) => (allOn ? S.sel.delete(e.id) : S.sel.add(e.id))); drawList(); drawSel(); } }, allOn ? 'None' : 'All'),
      h('button', { class: 'btn danger', type: 'button', disabled: !S.sel.size, onClick: deleteSelected }, 'Delete'));
  };

  const row = (e) => {
    const selected = S.sel?.has(e.id);
    const main = h('button', { class: 'item-main', type: 'button', 'aria-pressed': S.sel ? String(!!selected) : null },
      S.sel ? h('span', { class: `check-dot ${selected ? 'on' : ''}`, 'aria-hidden': 'true' }) : null,
      avatar(e),
      h('div', { class: 'item-text' },
        h('strong', {}, e.name, e.favorite && h('span', { class: 'star', 'aria-label': 'favorite' }, ' ★')),
        h('small', {}, S.owner === 'all' && e.owner !== 'u1' && h('span', { class: 'tag owner' }, personName(e.owner)), e.totp && h('span', { class: 'tag' }, '2FA'),
          e.type === 'note' ? (e.notes || '').split('\n')[0].slice(0, 60) || 'Secure note' : e.username || hostOf(e.url) || '')));
    const wasLong = longPress(main, () => (S.sel ? toggle(e.id) : startSelect(e.id)));
    main.addEventListener('click', () => {
      if (wasLong()) return;
      if (S.sel) toggle(e.id); else go('detail', { selectedId: e.id });
    });
    return h('div', { class: `item ${selected ? 'selected' : ''}` }, main,
      !S.sel && e.type !== 'note' && e.password && iconBtn('copy', `Copy password for ${e.name}`, () => copy(e.password, 'Password')));
  };

  const section = (key, title, items, { pinned = false, searching = false } = {}) => {
    const open = searching || isOpen(key);
    const groupSel = S.sel && items.every((e) => S.sel.has(e.id));
    const head = h('button', { class: `group-head ${pinned ? 'pinned' : ''}`, type: 'button', 'aria-expanded': String(open),
      onClick: () => {
        if (S.sel) { items.forEach((e) => (groupSel ? S.sel.delete(e.id) : S.sel.add(e.id))); drawList(); drawSel(); return; }
        if (searching) return;
        st.expanded[key] = !open;
        persistSoon(); drawList();
      } },
      S.sel ? h('span', { class: `check-dot ${groupSel ? 'on' : ''}`, 'aria-hidden': 'true' }) : h('span', { class: `chev ${open ? 'open' : ''}`, 'aria-hidden': 'true' }),
      pinned && icon('note'),
      h('span', { class: 'group-name' }, title),
      h('span', { class: 'group-count' }, String(items.length)));
    return h('section', { class: 'group' }, head, open && items.map(row));
  };

  const drawList = () => {
    const q = S.query.trim().toLowerCase();
    let items = entries.filter((e) => {
      if (S.owner === 'shared' && e.owner) return false;
      if (S.owner !== 'all' && S.owner !== 'shared' && e.owner !== S.owner) return false;
      if (S.filter === 'fav' && !e.favorite) return false;
      if (S.filter === 'note' && e.type !== 'note') return false;
      if (S.filter === 'totp' && !e.totp) return false;
      if (!q) return true;
      return [e.name, e.username, e.url, e.folder, e.notes].some((v) => (v || '').toLowerCase().includes(q));
    });
    items.sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    visible = items;
    if (!entries.length) {
      listEl.replaceChildren(h('div', { class: 'empty' },
        h('p', {}, 'Your vault is empty.'),
        h('div', { class: 'row center wrap' },
          h('button', { class: 'btn primary', type: 'button', onClick: () => newEntry('login') }, 'Add a login'),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => go('settings') }, 'Import from LastPass'))));
      return;
    }
    if (!items.length) {
      listEl.replaceChildren(h('div', { class: 'empty' }, h('p', {}, S.filter === 'note' && !q ? 'No secure notes yet.' : 'No matches.'),
        S.filter === 'note' && !q && h('button', { class: 'btn primary', type: 'button', onClick: () => newEntry('note') }, 'Add a secure note')));
      return;
    }
    const searching = !!q;
    // Secure notes view: one flat list, no grouping needed.
    if (S.filter === 'note') { listEl.replaceChildren(...items.map(row)); return; }
    const notes = items.filter((e) => e.type === 'note');
    const groups = new Map();
    for (const e of items) {
      if (e.type === 'note') continue;
      const g = e.folder || NO_GROUP;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(e);
    }
    const last = (g) => (g === NO_GROUP ? 2 : /^other$/i.test(g) ? 1 : 0); // "Other" and "No group" go to the end
    const names = [...groups.keys()].sort((a, b) => last(a) - last(b) || a.localeCompare(b, undefined, { sensitivity: 'base' }));
    const allKeys = [...(notes.length ? [NOTES_KEY] : []), ...names];
    const anyOpen = allKeys.some((k) => isOpen(k));
    const tools = !searching && allKeys.length > 1 && h('div', { class: 'group-tools' },
      h('button', { class: 'link-btn', type: 'button', onClick: () => {
        allKeys.forEach((k) => { st.expanded[k] = !anyOpen; });
        persistSoon(); drawList();
      } }, anyOpen ? 'Collapse all' : 'Expand all'),
      !S.sel && h('button', { class: 'link-btn', type: 'button', onClick: () => startSelect() }, 'Select'));
    listEl.replaceChildren(
      tools || '',
      notes.length ? section(NOTES_KEY, 'Secure notes', notes, { pinned: true, searching }) : '',
      ...names.map((g) => section(g, g.replace(/\//g, ' › '), groups.get(g), { searching })));
  };

  const search = h('input', {
    class: 'input search', type: 'search', placeholder: `Search ${entries.length} items`, value: S.query,
    'aria-label': 'Search vault', autocomplete: 'off', spellcheck: 'false',
  });
  search.addEventListener('input', () => { S.query = search.value; drawList(); drawSel(); });

  const hc = healthCounts();
  const pkCount = hereSlots(V.passkeySlots(S.file)).length;
  drawOwners(); drawChips(); drawList(); drawSel();

  return h('div', { class: 'screen' },
    topbar('Never Forget', { actions: [
      themeBtn(),
      iconBtn('dice', 'Password generator', () => go('generator')),
      iconBtn('gear', 'Settings', () => go('settings')),
      iconBtn('lock', 'Lock now', () => lock()),
    ] }),
    h('div', { class: 'content' },
      ownerEl, search, chipsEl,
      syncOn() && h('button', { class: 'sync-line', type: 'button', 'data-sync-status': '', onClick: () => (S.sync.status === 'auth' ? renewGoogle() : go('settings')) }, syncStatusText()),
      OLD_ADDRESS && h('button', { class: 'banner warn', type: 'button', onClick: movingInfo }, `Never Forget has a new, safer address: ${HOME.replace(/^https:\/\/|\/$/g, '')}. Tap for the steps.`),
      !pkCount && P.passkeysAvailable() && entries.length > 0 && h('button', { class: 'banner', type: 'button', onClick: () => go('settings') }, 'Unlock faster with Face ID or fingerprint: add a passkey.'),
      Sync.configured() && !syncOn() && entries.length > 0 && h('button', { class: 'banner warn', type: 'button', onClick: () => go('settings') }, 'This vault only lives on this device. Turn on sync to keep it on all your devices.'),
      !Sync.configured() && entries.length > 0 && Date.now() - (st.lastBackupAt || 0) > 30 * 86400000 && h('button', { class: 'banner warn', type: 'button', onClick: () => go('settings') }, 'Download an encrypted backup of your vault.'),
      (hc.weak.length || hc.reused.length || hc.breached.length) ? h('button', { class: `banner ${hc.breached.length ? 'warn' : ''}`, type: 'button', onClick: () => go('health') },
        `Security check: ${hc.breached.length ? `${hc.breached.length} breached, ` : ''}${hc.weak.length} weak, ${hc.reused.length} reused passwords`) : null,
      listEl,
      trashed().length > 0 && h('button', { class: 'link-btn trash-link', type: 'button', onClick: () => go('trash') }, `Recently deleted (${trashed().length})`)),
    fab, selBar);
}

async function addMenu() {
  const back = h('div', { class: 'modal-back', onClick: (e) => { if (e.target === back) back.remove(); } },
    h('div', { class: 'modal', role: 'dialog' },
      h('h2', {}, 'Add to vault'),
      h('button', { class: 'btn primary block', type: 'button', onClick: () => { back.remove(); newEntry('login'); } }, 'Login (website or app)'),
      h('button', { class: 'btn ghost block', type: 'button', onClick: () => { back.remove(); newEntry('note'); } }, 'Secure note')));
  document.body.append(back);
}

function newEntry(type) {
  go('edit', {
    editing: {
      id: C.randomId(), type, name: '', url: '', username: '',
      password: type === 'login' ? C.generatePassword(S.data.settings.gen) : '',
      totp: '', notes: '', folder: '', favorite: false, isNew: true,
      owner: S.owner === 'all' ? 'u1' : S.owner === 'shared' ? '' : S.owner,
    },
  });
}

function fieldRow(label, value, { secret = false, mono = false, copyLabel, extra, copyValue } = {}) {
  const shown = secret && !S.reveal ? '•'.repeat(Math.min(16, Math.max(8, value.length))) : value;
  return h('div', { class: 'frow' },
    h('div', { class: 'flabel' }, label),
    h('div', { class: 'fval-row' },
      h('div', { class: `fval ${mono || secret ? 'mono' : ''}` }, shown),
      secret && iconBtn('eye', S.reveal ? 'Hide' : 'Reveal', () => { S.reveal = !S.reveal; render(); }),
      extra,
      iconBtn('copy', `Copy ${copyLabel || label}`, () => copy(copyValue ?? value, copyLabel || label))));
}

function detailView() {
  const e = byId(S.selectedId);
  if (!e) { S.view = 'list'; return listView(); }
  const href = safeHref(e.url);
  const totpSlot = h('div', {});

  if (e.totp) {
    const tick = async () => {
      try {
        const r = await C.totp(e.totp);
        totpSlot.replaceChildren(fieldRow('One-time code', `${r.code.slice(0, r.code.length / 2)} ${r.code.slice(r.code.length / 2)}`, {
          mono: true, copyLabel: 'Code', copyValue: r.code,
          extra: h('span', { class: `ring ${r.remaining <= 5 ? 'low' : ''}`, title: `${r.remaining}s left` }, String(r.remaining)),
        }));
      } catch { totpSlot.replaceChildren(h('p', { class: 'error' }, 'Authenticator key is invalid.')); }
    };
    tick();
    S.timers.totp = setInterval(tick, 1000);
  }

  const del = async () => {
    const ok = await modal({ title: `Delete "${e.name}"?`, text: `It moves to Recently deleted for ${TRASH_DAYS} days, so you can still restore it.`, ok: 'Delete', danger: true });
    if (!ok) return;
    S.view = 'list';
    await deleteWithUndo([e.id], `Deleted "${e.name}"`);
  };
  const toggleFav = async () => { e.favorite = !e.favorite; e.updatedAt = Date.now(); await save(); render(); };

  return h('div', { class: 'screen' },
    topbar(e.name, { backTo: 'list', actions: [
      h('button', { class: `icon-btn ${e.favorite ? 'fav' : ''}`, type: 'button', 'aria-label': e.favorite ? 'Unfavorite' : 'Favorite', onClick: toggleFav }, icon('star')),
      iconBtn('lock', 'Lock now', () => lock()),
    ] }),
    h('div', { class: 'content' },
      h('div', { class: 'card detail' },
        h('div', { class: 'detail-head' }, avatar(e), h('div', {}, h('h2', {}, e.name), e.folder && h('small', { class: 'muted' }, e.folder))),
        e.type !== 'note' && e.username && fieldRow('Username', e.username),
        e.type !== 'note' && e.password && fieldRow('Password', e.password, { secret: true }),
        totpSlot,
        e.type !== 'note' && e.url && fieldRow('Website', e.url, {
          extra: href && h('a', { class: 'icon-btn', href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Open website', title: 'Open website' }, icon('link')),
        }),
        e.notes && h('div', { class: 'frow' }, h('div', { class: 'flabel' }, e.type === 'note' ? 'Note' : 'Notes'),
          h('div', { class: 'fval-row' }, h('pre', { class: 'fval notes' }, e.notes), iconBtn('copy', 'Copy notes', () => copy(e.notes, 'Notes')))),
        h('p', { class: 'meta' }, `${personName(e.owner)} · last edited ${fmtDate(e.updatedAt)}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary grow', type: 'button', onClick: () => go('edit', { editing: { ...e } }) }, 'Edit'),
        h('button', { class: 'btn ghost danger-text', type: 'button', onClick: del }, 'Delete'))));
}

// A text area that grows with its content (up to 60% of the screen), so long notes stay readable.
function autoGrow(ta) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, Math.round(innerHeight * 0.6))}px`; };
  ta.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return ta;
}

function editView() {
  const e = S.editing;
  const isNote = e.type === 'note';
  const input = (name, props = {}) => {
    const el = h(props.multiline ? 'textarea' : 'input', {
      class: 'input', id: `f-${name}`, value: e[name] || '', autocomplete: 'off', spellcheck: 'false',
      autocapitalize: 'off', ...props, multiline: null,
    });
    el.addEventListener('input', () => { e[name] = el.value; });
    return el;
  };
  const label = (text, el, extra) => h('label', { class: 'field' }, h('span', {}, text), extra ? h('div', { class: 'with-btns' }, el, extra) : el);

  const pw = input('password', { type: S.reveal ? 'text' : 'password', class: 'input mono' });
  const meterSlot = h('div', {}, strengthMeter(e.password));
  pw.addEventListener('input', () => meterSlot.replaceChildren(strengthMeter(pw.value)));
  const regen = () => { e.password = C.generatePassword(S.data.settings.gen); pw.value = e.password; meterSlot.replaceChildren(strengthMeter(e.password)); };
  const err = h('p', { class: 'error', 'aria-live': 'polite' });
  const fav = h('input', { type: 'checkbox', checked: e.favorite });
  fav.addEventListener('change', () => { e.favorite = fav.checked; });
  const folders = [...new Set(live().map((x) => x.folder).filter(Boolean))].sort();
  const ownerSel = h('select', { class: 'input', id: 'f-owner' },
    [...people().map((p) => [p.id, p.name]), ['', 'Shared']].map(([v, l]) => h('option', { value: v, selected: (e.owner || '') === v }, l)));
  ownerSel.addEventListener('change', () => { e.owner = ownerSel.value; });

  const onSubmit = async (ev) => {
    ev.preventDefault();
    e.name = (e.name || '').trim() || hostOf(safeHref(e.url) || '') || '';
    if (!e.name) { err.textContent = 'Give it a name.'; return; }
    if (e.totp) { try { await C.totp(e.totp); } catch { err.textContent = 'The authenticator key is not valid (expects a base32 key or otpauth:// link).'; return; } }
    const now = Date.now();
    const { isNew, ...clean } = e;
    clean.folder = (clean.folder || '').trim();
    clean.updatedAt = now;
    if (isNew) {
      clean.createdAt = now; clean.passwordChangedAt = now;
      S.data.entries.push(clean);
    } else {
      const idx = S.data.entries.findIndex((x) => x.id === clean.id);
      if (S.data.entries[idx].password !== clean.password) clean.passwordChangedAt = now;
      S.data.entries[idx] = clean;
    }
    await save();
    go('detail', { selectedId: clean.id, editing: null });
    toast('Saved');
  };

  setTimeout(() => document.getElementById('f-name')?.focus(), 0);
  return h('div', { class: 'screen' },
    topbar(e.isNew ? (isNote ? 'New note' : 'New login') : 'Edit', { backTo: e.isNew ? 'list' : 'detail' }),
    h('form', { class: 'content stack', onSubmit },
      label('Name', input('name', { placeholder: isNote ? 'e.g. Wi-Fi at home' : 'e.g. GitHub' })),
      !isNote && label('Website', input('url', { placeholder: 'https://', inputmode: 'url' })),
      !isNote && label('Username or email', input('username')),
      !isNote && h('div', {}, label('Password', pw, h('div', { class: 'row' },
        iconBtn('eye', 'Show or hide', () => { S.reveal = !S.reveal; pw.type = S.reveal ? 'text' : 'password'; }),
        iconBtn('dice', 'Generate new password', regen))), meterSlot),
      !isNote && label('2FA authenticator key (optional)', input('totp', { placeholder: 'Scan the QR code, or paste the key', class: 'input mono' }),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onClick: () => scanQr((text) => {
          e.totp = text;
          document.getElementById('f-totp').value = text;
          const lab = otpLabel(text);
          if (lab.issuer && !e.name) { e.name = lab.issuer; document.getElementById('f-name').value = lab.issuer; }
          if (lab.account && !e.username) { e.username = lab.account; document.getElementById('f-username').value = lab.account; }
          toast('2FA key added');
        }) }, 'Scan QR'))),
      label('Folder', h('div', {}, input('folder', { list: 'folders', placeholder: 'e.g. Work' }), h('datalist', { id: 'folders' }, folders.map((f) => h('option', { value: f }))))),
      label(isNote ? 'Note' : 'Notes', autoGrow(input('notes', { multiline: true, rows: isNote ? 12 : 6, class: 'input notes-input' }))),
      label('Belongs to', ownerSel),
      h('label', { class: 'check' }, fav, h('span', {}, 'Favorite')),
      err,
      h('div', { class: 'row' },
        h('button', { class: 'btn primary grow', type: 'submit' }, 'Save'),
        h('button', { class: 'btn ghost', type: 'button', onClick: () => go(e.isNew ? 'list' : 'detail', { editing: null }) }, 'Cancel'))));
}

function generatorView() {
  const g = S.data.settings.gen;
  const out = h('div', { class: 'gen-out mono', 'aria-live': 'polite' });
  const meterSlot = h('div', {});
  let current = '';
  const regen = () => { current = C.generatePassword(g); out.textContent = current; meterSlot.replaceChildren(strengthMeter(current)); };
  const persist = () => save().catch(() => {});

  const len = h('input', { type: 'range', min: 8, max: 64, value: g.length, class: 'range', 'aria-label': 'Length' });
  const lenLabel = h('strong', {}, String(g.length));
  len.addEventListener('input', () => { g.length = +len.value; lenLabel.textContent = len.value; regen(); });
  len.addEventListener('change', persist);
  const opt = (k, text) => {
    const cb = h('input', { type: 'checkbox', checked: g[k] });
    cb.addEventListener('change', () => {
      g[k] = cb.checked;
      if (!['lower', 'upper', 'digits', 'symbols'].some((x) => g[x])) { g.lower = true; render(); return; }
      regen(); persist();
    });
    return h('label', { class: 'check' }, cb, h('span', {}, text));
  };
  regen();
  return h('div', { class: 'screen' },
    topbar('Generator', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('div', { class: 'card stack' }, out, meterSlot,
        h('div', { class: 'row' },
          h('button', { class: 'btn primary grow', type: 'button', onClick: () => copy(current, 'Password') }, 'Copy'),
          h('button', { class: 'btn ghost', type: 'button', onClick: regen }, 'New'))),
      h('div', { class: 'card stack' },
        h('div', { class: 'row between' }, h('span', {}, 'Length'), lenLabel), len,
        opt('upper', 'Uppercase A–Z'), opt('lower', 'Lowercase a–z'), opt('digits', 'Numbers 0–9'),
        opt('symbols', 'Symbols !@#$'), opt('avoidAmbiguous', 'Avoid look-alikes (l, 1, O, 0)')),
      h('p', { class: 'muted small' }, 'These settings are also used when you generate a password while adding a login.')));
}

function healthView() {
  const hc = healthCounts();
  const section = (title, desc, items) => h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, title), h('span', { class: `pill ${items.length ? 'bad' : 'good'}` }, String(items.length))),
    h('p', { class: 'muted small' }, desc),
    items.length ? h('div', { class: 'list' }, items.map((e) => h('button', { class: 'item-main', type: 'button', onClick: () => go('detail', { selectedId: e.id }) },
      avatar(e), h('div', { class: 'item-text' }, h('strong', {}, e.name), h('small', {}, e.username || hostOf(e.url)))))) : h('p', { class: 'good-text' }, 'All clear.'));
  const score = hc.total ? Math.round(100 * (1 - new Set([...hc.weak, ...hc.reused, ...hc.breached]).size / hc.total)) : 100;
  const br = S.data.settings.breach;
  const status = h('p', { class: 'muted small', 'aria-live': 'polite' },
    br?.checkedAt ? `Last checked ${fmtDate(br.checkedAt)}${br.incomplete ? ' (some checks failed, run again)' : ''}.` : 'Not checked yet.');
  const runBtn = h('button', { class: 'btn primary block', type: 'button' }, br?.checkedAt ? 'Check again' : 'Check for breached passwords');
  runBtn.addEventListener('click', async () => {
    if (!navigator.onLine) return toast('You are offline', 'bad');
    runBtn.disabled = true;
    try {
      const r = await checkBreaches((d, t) => { status.textContent = `Checking… ${d} of ${t}`; });
      toast(r.found ? `${r.found} password${r.found === 1 ? '' : 's'} found in known breaches` : 'No breached passwords found');
      render();
    } catch { toast('Could not reach the breach database', 'bad'); runBtn.disabled = false; status.textContent = 'Check failed. Try again later.'; }
  });
  const breachedSorted = [...hc.breached].sort((a, b) => (br.hits[b.id]?.count || 0) - (br.hits[a.id]?.count || 0));
  return h('div', { class: 'screen' },
    topbar('Security check', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('div', { class: 'card score' }, h('div', { class: 'big' }, `${score}%`), h('p', { class: 'muted' }, `of your ${hc.total} passwords are unique, strong and not breached`)),
      h('div', { class: 'card stack' },
        h('div', { class: 'row between' }, h('h2', {}, 'Breached passwords'), br?.checkedAt && h('span', { class: `pill ${hc.breached.length ? 'bad' : 'good'}` }, String(hc.breached.length))),
        h('p', { class: 'muted small' }, 'Compares your passwords with Have I Been Pwned\'s list of passwords leaked in data breaches. Your passwords never leave this device: only the first 5 characters of a one-way scramble (hash) of each are sent.'),
        status,
        breachedSorted.length > 0 && h('div', { class: 'list' }, breachedSorted.map((e) => h('button', { class: 'item-main', type: 'button', onClick: () => go('detail', { selectedId: e.id }) },
          avatar(e), h('div', { class: 'item-text' }, h('strong', {}, e.name),
            h('small', {}, `Seen ${br.hits[e.id].count.toLocaleString()} times in breaches · change it`))))),
        runBtn),
      section('Weak passwords', 'Easy to guess. Replace them using the generator.', hc.weak),
      section('Reused passwords', 'If one site leaks, every account sharing that password is at risk.', hc.reused),
      section('Not changed in a year', 'Consider rotating important ones (email, bank).', hc.old)));
}

// ---------- 2FA QR scanning (camera or screenshot) ----------
let jsQRFn = null;
async function loadQr() {
  if (!jsQRFn) jsQRFn = (await import('./vendor/qr.js')).jsQR;
  return jsQRFn;
}
function pickImage() {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept: 'image/*', class: 'sr-only' });
    inp.addEventListener('change', () => { const f = inp.files[0]; inp.remove(); resolve(f || null); });
    document.body.append(inp); inp.click();
  });
}
function otpLabel(uri) {
  try {
    const u = new URL(uri);
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    const [a, b] = label.includes(':') ? label.split(/:(.*)/) : ['', label];
    return { issuer: (u.searchParams.get('issuer') || a || '').trim(), account: (b || '').trim() };
  } catch { return {}; }
}
async function scanQr(onResult) {
  const jsQR = await loadQr();
  const video = h('video', { playsinline: true, muted: true, autoplay: true, class: 'qr-video' });
  video.muted = true;
  const status = h('p', { class: 'muted small' }, 'Point the camera at the QR code the website shows when you turn on 2FA.');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stream = null, timer = null, done = false;
  const close = () => { done = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); back.remove(); };
  const decode = (w, hh) => jsQR(ctx.getImageData(0, 0, w, hh).data, w, hh, { inversionAttempts: 'attemptBoth' })?.data;
  const accept = (text) => {
    if (!/^otpauth:\/\/totp\//i.test(text || '')) { status.textContent = 'That QR code is not a 2FA authenticator code.'; return; }
    close(); onResult(text);
  };
  const fromImage = async () => {
    const f = await pickImage();
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const text = decode(canvas.width, canvas.height);
      if (text) accept(text); else status.textContent = 'No QR code found in that image. Crop closer to the code and try again.';
    } catch { status.textContent = 'Could not read that image.'; }
  };
  const back = h('div', { class: 'modal-back', onClick: (ev) => { if (ev.target === back) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('h2', {}, 'Scan 2FA QR code'), video, status,
      h('div', { class: 'row end wrap' },
        h('button', { class: 'btn ghost', type: 'button', onClick: fromImage }, 'Choose screenshot'),
        h('button', { class: 'btn ghost', type: 'button', onClick: close }, 'Cancel'))));
  document.body.append(back);
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
    video.srcObject = stream;
    await video.play();
    timer = setInterval(() => {
      if (!video.videoWidth) return;
      const w = Math.min(720, video.videoWidth);
      const hh = Math.round(video.videoHeight * (w / video.videoWidth));
      canvas.width = w; canvas.height = hh;
      ctx.drawImage(video, 0, 0, w, hh);
      const text = decode(w, hh);
      if (text) accept(text);
    }, 250);
  } catch {
    video.remove();
    status.textContent = 'Camera not available. Take a screenshot of the QR code and choose it instead.';
  }
}

function passkeyError(e) {
  if (e.name === 'InvalidStateError') return toast('This password app already has a Never Forget passkey. Use that one; nothing was added.');
  if (e.name === 'NotAllowedError') return toast('Passkey step cancelled');
  if (e.message === 'PRF_UNSUPPORTED') {
    return modal({ title: 'Passkey unlock not supported here', text: 'This device or browser can\'t derive encryption keys from passkeys. It works on iPhone/iPad with iOS 18.4+, Mac with macOS 15.4+ (Safari or Chrome), Android with Google Password Manager, and Chrome on Windows with Google Password Manager. If a passkey was just created, you can delete it in your password app.', ok: 'OK', cancel: null });
  }
  return toast(`Passkey step failed: ${e.message || e.name}`, 'bad');
}

// Confirms it's really you before sensitive actions, in whichever unlock mode the vault is in.
async function verifyIdentity(password) {
  if (V.hasPasswordSlot(S.file)) { await V.unlockWithPassword(S.file, password); return; }
  const pk = await P.evaluatePasskeys(passkeysToOffer(V.twoFactorSlots(S.file)));
  await V.unlockWithTwoFactor(S.file, password, pk.credId, pk.prf);
}

function trashView() {
  const items = trashed().sort((a, b) => b.deletedAt - a.deletedAt);
  const daysLeft = (e) => Math.max(0, Math.ceil((e.deletedAt + TRASH_DAYS * 86400000 - Date.now()) / 86400000));
  const restore = async (ids, msg) => { restoreFromTrash(ids); await save(); toast(msg); render(); };
  const purge = async (ids) => {
    const n = ids ? ids.length : items.length;
    const ok = await modal({ title: ids ? 'Delete permanently?' : `Empty Recently deleted (${n})?`, text: 'This cannot be undone on any device. Only an older backup file or a Raspberry Pi version would still contain it.', ok: 'Delete permanently', danger: true });
    if (!ok) return;
    purgeFromTrash(ids || items.map((e) => e.id));
    await save();
    toast('Deleted permanently');
    render();
  };
  return h('div', { class: 'screen' },
    topbar('Recently deleted', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('p', { class: 'muted small' }, `Deleted items stay here for ${TRASH_DAYS} days on all your devices, then they are removed for good.`),
      items.length ? [
        h('div', { class: 'row' },
          h('button', { class: 'btn primary grow', type: 'button', onClick: () => restore(items.map((e) => e.id), `Restored ${items.length} items`) }, 'Restore all'),
          h('button', { class: 'btn ghost danger-text', type: 'button', onClick: () => purge(null) }, 'Empty')),
        h('div', { class: 'list' }, items.map((e) => h('div', { class: 'item' },
          h('div', { class: 'item-main static' }, avatar(e),
            h('div', { class: 'item-text' }, h('strong', {}, e.name || 'Untitled'),
              h('small', {}, `${personName(e.owner)} · ${e.folder || 'No group'} · ${daysLeft(e)} days left`))),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => restore([e.id], `Restored "${e.name}"`) }, 'Restore'),
          iconBtn('plus', 'Delete permanently', () => purge([e.id]), 'rot45')))),
      ] : h('p', { class: 'muted center pad' }, 'Nothing here.')));
}

// Collapsible settings section. Which sections are open is remembered on this device (titles only).
const PANELS_KEY = 'nf.settingsOpen';
function panelState() { try { return new Set(JSON.parse(localStorage.getItem(PANELS_KEY)) || []); } catch { return new Set(); } }
function panel(title, ...kids) {
  const d = h('details', { class: 'card panel', open: panelState().has(title) },
    h('summary', {}, h('h2', {}, title), h('span', { class: 'chev', 'aria-hidden': 'true' })),
    h('div', { class: 'stack panel-body' }, ...kids));
  d.addEventListener('toggle', () => {
    const st = panelState();
    if (d.open) st.add(title); else st.delete(title);
    localStorage.setItem(PANELS_KEY, JSON.stringify([...st]));
    updatePanelsBtn();
  });
  return d;
}
function updatePanelsBtn() {
  const btn = document.querySelector('.settings-tools .link-btn');
  if (btn) btn.textContent = [...document.querySelectorAll('details.panel')].every((x) => x.open) ? 'Collapse all' : 'Expand all';
}

function devicesList() {
  const me = deviceId();
  const list = Object.entries(S.data.devices || {}).filter(([, d]) => !d.removed)
    .sort(([a, x], [b, y]) => (b === me) - (a === me) || (y.lastSync || 0) - (x.lastSync || 0));
  if (!list.length) return h('p', { class: 'muted small' }, 'Devices appear here after their first sync.');
  const rename = async () => {
    const r = await modal({ title: 'Name this device', fields: [{ name: 'n', label: 'Name shown on all your devices', placeholder: defaultDeviceName() }], ok: 'Save' });
    if (!r || !r.n.trim()) return;
    S.data.devices[me] = { ...S.data.devices[me], name: r.n.trim().slice(0, 40), at: Date.now() };
    await save(); render();
  };
  const remove = async (id, d) => {
    const ok = await modal({ title: `Remove "${d.name}" from the list?`, text: 'This only tidies the list. To stop a lost device from opening the vault, remove its passkey under Passkeys and sign it out of the Google account; if it syncs again, it reappears here.', ok: 'Remove' });
    if (!ok) return;
    S.data.devices[id] = { removed: true, at: Date.now() };
    await save(); render();
  };
  return h('div', { class: 'devices' },
    h('div', { class: 'devices-head' }, h('strong', {}, `Devices syncing this vault (${list.length})`)),
    h('div', { class: 'list' }, list.map(([id, d]) => {
      const stale = Date.now() - (d.lastSync || 0) > 30 * 86400000;
      return h('div', { class: `item device ${stale ? 'stale' : ''}` },
        h('div', { class: 'item-main static' },
          h('div', { class: 'item-text' },
            h('strong', {}, d.name, id === me && h('span', { class: 'tag owner' }, 'This device')),
            h('small', {}, `Last synced ${ago(d.lastSync || 0)}${d.version ? ` · v${d.version}` : ''}${stale ? ' · inactive' : ''}`))),
        id === me
          ? h('button', { class: 'btn ghost', type: 'button', onClick: rename }, 'Rename')
          : h('button', { class: 'btn ghost', type: 'button', onClick: () => remove(id, d) }, 'Remove'));
    })),
    h('p', { class: 'muted small' }, 'The Raspberry Pi backup isn\'t listed: it only copies the encrypted file and can\'t open the vault.'));
}

function settingsView() {
  const st = S.data.settings;
  const persistSettings = async () => { await save(); toast('Settings saved'); };
  const select = (key, options) => {
    const el = h('select', { class: 'input' }, options.map(([v, l]) => h('option', { value: v, selected: st[key] === v }, l)));
    el.addEventListener('change', () => { st[key] = +el.value; persistSettings(); });
    return el;
  };
  const lockHide = h('input', { type: 'checkbox', checked: st.lockOnHide });
  const autoPkCb = h('input', { type: 'checkbox', checked: autoPasskeyOn() });
  autoPkCb.addEventListener('change', () => { localStorage.setItem(AUTO_PK, autoPkCb.checked ? '1' : '0'); toast('Saved on this device'); });
  lockHide.addEventListener('change', () => { st.lockOnHide = lockHide.checked; persistSettings(); });

  // --- passkeys ---
  const pks = V.passkeySlots(S.file);
  const tfs = V.twoFactorSlots(S.file);
  const tfOn = V.requiresTwoFactor(S.file);
  const addPasskey = async () => {
    if (tfOn) return setupTwoFactor();
    if (!P.passkeysAvailable()) return toast('Passkeys are not available in this browser', 'bad');
    try {
      const existing = [...V.passkeySlots(S.file), ...V.twoFactorSlots(S.file)].map((x) => x.params.credId);
      const r = await P.registerPasskey({ existingCredIds: existing });
      S.file = V.upsertSlot(S.file, await V.makePasskeySlot(S.vk, r));
      await save();
      toast('Passkey added');
      render();
    } catch (e) { passkeyError(e); }
  };

  // --- two-factor unlock ---
  const setupTwoFactor = async () => {
    if (!P.passkeysAvailable()) return toast('Passkeys are not available in this browser', 'bad');
    const needRepeat = !V.hasPasswordSlot(S.file);
    const r = await modal({
      title: 'Set up two-factor unlock on this device',
      text: 'Enter your master password, then create a passkey with Face ID or your fingerprint. From then on this device can unlock only with both.',
      fields: [{ name: 'pw', type: 'password', label: 'Master password' }, ...(needRepeat ? [{ name: 'pw2', type: 'password', label: 'Repeat master password' }] : [])],
      ok: 'Continue',
    });
    if (!r) return;
    if (needRepeat ? r.pw !== r.pw2 || r.pw.length < MIN_MASTER : false) return toast('Passwords do not match', 'bad');
    if (!needRepeat) { try { await V.unlockWithPassword(S.file, r.pw); } catch { return toast('Wrong master password', 'bad'); } }
    try {
      const existing = [...V.passkeySlots(S.file), ...V.twoFactorSlots(S.file)].map((x) => x.params.credId);
      const reg = await P.registerPasskey({ purpose: '2FA', existingCredIds: existing });
      S.file = V.upsertSlot(S.file, await V.makeTwoFactorSlot(S.vk, r.pw, { ...reg, label: `2FA · ${reg.label}` }));
      await save();
      toast('Two-factor unlock is ready on this device');
      render();
    } catch (e) { passkeyError(e); }
  };
  const turnOnTwoFactor = async () => {
    const ok = await modal({
      title: 'Turn on two-factor unlock?',
      text: `Unlocking will need your master password AND one of these passkeys:\n${tfs.map((t) => `• ${t.params.label}`).join('\n')}\n\nPassword-only and passkey-only unlock are removed on all your devices after the next sync. If you also use devices from the other ecosystem (Apple vs Google), set up 2FA on one of them first. Your recovery key keeps working as the emergency way in.`,
      ok: 'Turn on', danger: true,
    });
    if (!ok) return;
    S.file = V.removeSlot(S.file, 'password');
    for (const pk of V.passkeySlots(S.file)) S.file = V.removeSlot(S.file, pk.id);
    await save();
    toast('Two-factor unlock is on');
    render();
  };
  const turnOffTwoFactor = async () => {
    const r = await modal({
      title: 'Turn off two-factor unlock',
      text: 'Choose the master password to use on its own from now on (it can be your current one).',
      fields: [{ name: 'n1', type: 'password', label: 'Master password' }, { name: 'n2', type: 'password', label: 'Repeat master password' }],
      ok: 'Turn off',
    });
    if (!r) return;
    if (r.n1.length < MIN_MASTER || C.strength(r.n1).score < 2) return toast('Password is too short or weak', 'bad');
    if (r.n1 !== r.n2) return toast('Passwords do not match', 'bad');
    S.file = V.upsertSlot(S.file, await V.makePasswordSlot(S.vk, r.n1));
    for (const t of V.twoFactorSlots(S.file)) S.file = V.removeSlot(S.file, t.id);
    await save();
    toast('Two-factor unlock is off. Add a passkey again for Face ID unlock.');
    render();
  };
  const removeTwoFactor = async (t) => {
    if (tfOn && tfs.length === 1) return toast('This is your only 2FA passkey. Turn off two-factor unlock instead.', 'bad');
    const ok = await modal({ title: 'Remove this 2FA passkey?', text: `"${t.params.label}" will no longer unlock the vault.`, ok: 'Remove', danger: true });
    if (!ok) return;
    S.file = V.removeSlot(S.file, t.id);
    await save();
    render();
  };
  const removePasskey = async (s) => {
    const ok = await modal({ title: 'Remove this passkey?', text: `"${s.params.label}" will no longer unlock the vault. You can also delete it from your password app afterwards.`, ok: 'Remove', danger: true });
    if (!ok) return;
    S.file = V.removeSlot(S.file, s.id);
    if (P.devicePasskey() === s.params.credId) P.forgetDevicePasskey();
    await save();
    render();
  };

  // --- recovery & master password ---
  const newRecovery = async () => {
    const ok = await modal({ title: 'Create a new recovery key?', text: 'Your old recovery key will stop working on all devices after the next sync.', ok: 'Create new key' });
    if (!ok) return;
    const code = V.newRecoveryCode();
    S.file = V.upsertSlot(S.file, await V.makeRecoverySlot(S.vk, code));
    await save();
    go('recovery', { recoveryCode: code });
  };
  const changeMaster = async () => {
    if (tfOn) return toast('Turn off two-factor unlock first, then change your master password.', 'bad');
    const r = await modal({
      title: 'Change master password',
      fields: [
        { name: 'cur', type: 'password', label: 'Current master password (leave empty if you unlocked with your recovery key)' },
        { name: 'n1', type: 'password', label: `New master password (min ${MIN_MASTER} characters)` },
        { name: 'n2', type: 'password', label: 'Repeat new master password' },
      ], ok: 'Change',
    });
    if (!r) return;
    if (r.cur) { try { await V.unlockWithPassword(S.file, r.cur); } catch { return toast('Current password is wrong', 'bad'); } }
    else {
      const rc = await modal({ title: 'Confirm with recovery key', fields: [{ name: 'code', placeholder: 'Recovery key' }], ok: 'Confirm' });
      try { await V.unlockWithRecovery(S.file, rc?.code || ''); } catch { return toast('Recovery key is wrong', 'bad'); }
    }
    if (r.n1.length < MIN_MASTER || C.strength(r.n1).score < 2) return toast('New password is too short or weak', 'bad');
    if (r.n1 !== r.n2) return toast('New passwords do not match', 'bad');
    S.file = V.upsertSlot(S.file, await V.makePasswordSlot(S.vk, r.n1));
    await save();
    toast('Master password changed on all devices after sync');
  };

  // --- sync ---
  const enableSync = () => { localStorage.setItem(SYNC_ON, '1'); localStorage.setItem(PENDING, '1'); if (Sync.token()) { syncNow(); render(); } else Sync.startAuth('sync'); };
  const disableSync = async () => {
    const ok = await modal({ title: 'Turn off sync on this device?', text: 'Your vault stays on this device. The copy in Google Drive is not deleted. To move to another Google account, turn sync on again and pick that account.', ok: 'Turn off' });
    if (!ok) return;
    localStorage.removeItem(SYNC_ON); localStorage.removeItem(SYNC_ACCOUNT); await Sync.forget(); setSync('idle'); render();
  };
  const resolveConflict = async () => {
    const r = await modal({ title: 'Different vault in Google Drive', text: 'Type REPLACE to overwrite the Google Drive vault with the one on this device. Make sure the other vault has nothing you need (you can restore it on another device first).', fields: [{ name: 'c', placeholder: 'REPLACE' }], ok: 'Replace cloud vault', danger: true });
    if (r?.c !== 'REPLACE') return;
    try { const remote = await Sync.pull(); await Sync.push(S.file, remote?.id); localStorage.removeItem(PENDING); setSync('ok'); toast('Cloud vault replaced'); render(); } catch (e) { toast(`Failed: ${e.message}`, 'bad'); }
  };

  // --- backups ---
  const exportBackup = async () => {
    st.lastBackupAt = Date.now();
    await save();
    download(`never-forget-backup-${today()}.json`, JSON.stringify(S.file), 'application/json');
    toast('Encrypted backup downloaded');
  };
  const mergeBackup = async () => {
    const b = await readBackupFile();
    if (!b) return;
    let incoming;
    try {
      if (V.isVaultFile(b.obj) && b.obj.vaultId === S.file.vaultId) {
        incoming = await V.open(S.vk, b.obj.payload);
      } else {
        const r = await modal({ title: 'Merge backup', text: 'Enter the master password used by that backup.', fields: [{ name: 'pw', type: 'password', placeholder: 'Backup master password' }], ok: 'Merge' });
        if (!r) return;
        incoming = V.isVaultFile(b.obj) ? (await V.unlockWithPassword(b.obj, r.pw)).data : (await C.unlockVault(r.pw, b.obj)).data;
      }
    } catch { return toast('Wrong password for that backup', 'bad'); }
    const m = C.mergeEntries(S.data.entries, normalizeData(incoming).entries);
    S.data.entries = m.entries;
    await save();
    toast(`Merged: ${m.added} added, ${m.updated} updated`);
    render();
  };
  const importCsv = async () => {
    const f = await pickFile('.csv,text/csv');
    if (!f) return;
    const incoming = C.entriesFromCsv(f.text);
    if (!incoming.length) return toast('No entries found in that CSV', 'bad');
    // Names in an "owner" column fill the two people slots if they still have their default names.
    const ps = people();
    const known = new Set(ps.map((p) => p.name.toLowerCase()));
    const tally = new Map();
    for (const e of incoming) {
      const n = (e.ownerName || '').trim();
      if (n && !/^(shared|both|family|all)$/i.test(n) && !known.has(n.toLowerCase())) tally.set(n, (tally.get(n) || 0) + 1);
    }
    const free = ps.filter((p) => /^User \d$/.test(p.name));
    [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, free.length).forEach(([n], i) => { free[i].name = n; });
    const lower = new Set(people().map((p) => p.name.toLowerCase()));
    incoming.forEach((e) => ownerFromImport(e, lower));
    const sig = (e) => `${e.name}\u0000${e.username}\u0000${e.password}\u0000${e.url}`;
    const have = new Set(live().map(sig));
    const fresh = incoming.filter((e) => !have.has(sig(e)));
    S.data.entries.push(...fresh);
    await save();
    await modal({
      title: `Imported ${fresh.length} items`,
      text: `${incoming.length - fresh.length} duplicates were skipped. Important: the CSV file you imported is NOT encrypted. Delete it from your Downloads folder and empty the trash.`,
      ok: 'Got it', cancel: null,
    });
    render();
  };
  const exportCsv = async () => {
    const r = await modal({
      title: 'Export unencrypted CSV?',
      text: 'The file will contain every password in plain text. Re-enter your master password to continue.',
      fields: [{ name: 'pw', type: 'password', placeholder: 'Master password' }], ok: 'Export', danger: true,
    });
    if (!r) return;
    try { await verifyIdentity(r.pw); } catch { return toast('Wrong master password or passkey', 'bad'); }
    download(`never-forget-export-${today()}.csv`, C.entriesToCsv(live(), (id) => personName(id)), 'text/csv');
  };
  const eraseAll = async () => {
    const r = await modal({ title: 'Erase vault from this device?', text: 'Type ERASE to delete the vault in this browser. Google Drive and backup copies are not affected.', fields: [{ name: 'c', placeholder: 'ERASE' }], ok: 'Erase', danger: true });
    if (r?.c !== 'ERASE') return;
    [STORE, STORE_PREV, PENDING, SYNC_ON, LAST_SYNC, SYNC_ACCOUNT].forEach((k) => localStorage.removeItem(k)); Icons.erase();
    Sync.clearToken();
    lock('Vault erased from this device');
  };

  const nameInput = (p) => {
    const el = h('input', { class: 'input', value: p.name, maxlength: 24, autocomplete: 'off' });
    el.addEventListener('change', async () => { p.name = el.value.trim() || p.name; await save(); toast('Saved'); });
    return el;
  };
  const themeSel = h('select', { class: 'input' }, [['system', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']]
    .map(([v, l]) => h('option', { value: v, selected: (localStorage.getItem(THEME) || 'system') === v }, l)));
  themeSel.addEventListener('change', () => { localStorage.setItem(THEME, themeSel.value); applyTheme(); });
  const iconsCb = h('input', { type: 'checkbox', checked: st.siteIcons });
  iconsCb.addEventListener('change', async () => { st.siteIcons = iconsCb.checked; await save(); });

  const n = live().length;
  const pw = S.file.slots.find((s) => (s.type === 'password' || s.type === 'twofactor') && !s.removed);
  return h('div', { class: 'screen' },
    topbar('Settings', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('div', { class: 'settings-tools' }, h('button', { class: 'link-btn', type: 'button', onClick: () => {
        const all = [...document.querySelectorAll('details.panel')];
        const open = !all.every((d) => d.open);
        all.forEach((d) => { d.open = open; });
      } }, 'Expand all')),
      panel('People',
        h('p', { class: 'muted small' }, 'Each item can belong to one of you or be shared. Use the switch at the top of the list to see only one person\'s items.'),
        people().map((p, i) => h('label', { class: 'field' }, h('span', {}, `Person ${i + 1}`), nameInput(p)))),
      panel('Appearance',
        h('label', { class: 'field' }, h('span', {}, 'Theme'), themeSel),
        h('label', { class: 'check' }, iconsCb, h('span', {}, 'Show website icons. Icons load directly from each website, so those sites can see that this device opened the app. Items without an icon show a key.'))),
      panel('Passkeys',
        h('p', { class: 'muted small' }, 'Unlock with Face ID, Touch ID or your fingerprint. Add one passkey from an Apple device (syncs to your iPhone, iPad and Mac) and one from Chrome or your Pixel (syncs through Google to your Pixel and PC).'),
        pks.length ? h('div', { class: 'list' }, pks.map((s) => h('div', { class: 'item' },
          h('div', { class: 'item-main static' }, h('div', { class: 'avatar key' }, icon('key')),
            h('div', { class: 'item-text' }, h('strong', {}, s.params.label), h('small', {}, V.slotRp(s) === location.hostname ? `Added ${fmtDate(s.params.created)}` : `Old address (${V.slotRp(s)}): doesn't work here, safe to remove`))),
          h('button', { class: 'btn ghost danger-text', type: 'button', onClick: () => removePasskey(s) }, 'Remove')))) : h('p', { class: 'small' }, 'No passkeys yet.'),
        !tfOn && h('button', { class: 'btn primary block', type: 'button', onClick: addPasskey }, 'Add a passkey on this device'),
        tfOn && h('p', { class: 'small' }, 'Two-factor unlock is on, so passkeys are used together with your password (below).')),
      panel('Two-factor unlock (2FA)',
        h('p', { class: 'muted small' }, tfOn
          ? 'On. Unlocking needs your master password and one of these passkeys. Someone who learns your password still can\'t open the vault without your device.'
          : 'Optional extra protection: require your master password AND a passkey to unlock. Set it up on an Apple device and on your Pixel or PC, then turn it on.'),
        tfs.length > 0 && h('div', { class: 'list' }, tfs.map((t) => h('div', { class: 'item' },
          h('div', { class: 'item-main static' }, h('div', { class: 'avatar key' }, icon('shield')),
            h('div', { class: 'item-text' }, h('strong', {}, t.params.label), h('small', {}, `Added ${fmtDate(t.params.created)}`))),
          h('button', { class: 'btn ghost danger-text', type: 'button', onClick: () => removeTwoFactor(t) }, 'Remove')))),
        h('button', { class: 'btn ghost block', type: 'button', onClick: setupTwoFactor }, tfs.length ? 'Set up 2FA on this device too' : 'Set up 2FA on this device'),
        !tfOn && hereSlots(tfs).length > 0 && h('button', { class: 'btn primary block', type: 'button', onClick: turnOnTwoFactor }, 'Turn on two-factor unlock'),
        tfOn && h('button', { class: 'btn ghost block', type: 'button', onClick: turnOffTwoFactor }, 'Turn off two-factor unlock')),
      panel('Sync across devices',
        !Sync.configured() ? h('p', { class: 'muted small' }, 'Sync is not set up yet: add your Google Client ID to config.js (see SETUP.md).')
          : syncOn() ? [
            h('p', { class: 'small', 'data-sync-account': '' }, syncAccountText()),
            devicesList(),
            h('p', { class: 'small', 'data-sync-status': '' }, syncStatusText() || 'On'),
            h('p', { class: 'muted small' }, 'Sync runs by itself: when you unlock, a moment after every change, every 5 minutes while the app is open, and when you come back online. "Sync now" is only needed to force it. Your double-encrypted vault sits in a hidden app folder in this Google account\'s Drive; Google can\'t read it.'),
            S.sync.status === 'auth' && h('button', { class: 'btn primary block', type: 'button', onClick: () => renewGoogle({ interactive: SILENT_FAILED.test(S.sync.error || '') }) }, 'Reconnect Google'),
            S.sync.status === 'conflict' && h('button', { class: 'btn ghost block danger-text', type: 'button', onClick: resolveConflict }, 'Replace the vault in Google Drive'),
            h('button', { class: 'btn ghost block', type: 'button', onClick: () => syncNow({ manual: true }) }, 'Sync now'),
            h('button', { class: 'btn ghost block', type: 'button', onClick: disableSync }, 'Turn off sync on this device'),
          ] : [
            h('p', { class: 'muted small' }, 'Keep this vault up to date on your iPhone, iPad, Pixel, Mac and PC automatically. It is double-encrypted before upload.'),
            h('button', { class: 'btn primary block', type: 'button', onClick: enableSync }, 'Turn on Google Drive sync'),
          ]),
      panel('Raspberry Pi backup',
        h('p', { class: 'muted small' }, 'The Never Forget Backup add-on in Home Assistant copies the encrypted vault from Google Drive every hour and keeps 30 days of versions. Every device also keeps its own encrypted copy, so nothing is lost when the Pi is off.'),
        Sync.configured() && h('button', { class: 'btn ghost block', type: 'button', onClick: () => Sync.startAuth('pi') }, 'Get a connection code for the Pi')),
      panel('Security',
        h('label', { class: 'field' }, h('span', {}, 'Auto-lock after inactivity'), select('autoLockMin', [[1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']])),
        h('label', { class: 'field' }, h('span', {}, 'Clear clipboard after copying'), select('clipClearSec', [[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [0, 'Never']])),
        h('label', { class: 'check' }, lockHide, h('span', {}, 'Lock immediately when I switch apps')),
        h('label', { class: 'check' }, autoPkCb, h('span', {}, 'Ask for Face ID / fingerprint automatically when the app opens')),
        h('button', { class: 'btn ghost block', type: 'button', onClick: changeMaster }, 'Change master password'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: newRecovery }, 'Create a new recovery key'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: () => go('health') }, 'Run security check')),
      panel('Backups, import & export',
        h('p', { class: 'muted small' }, `Last manual backup: ${fmtDate(st.lastBackupAt)}. Backup files stay double-encrypted.`),
        h('button', { class: 'btn ghost block', type: 'button', onClick: () => go('trash') }, `Recently deleted (${trashed().length})`),
        h('button', { class: 'btn ghost block', type: 'button', onClick: exportBackup }, 'Download encrypted backup'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: mergeBackup }, 'Merge from a backup file'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: importCsv }, 'Import CSV (LastPass, Bitwarden, Chrome, Firefox)'),
        h('button', { class: 'btn ghost block danger-text', type: 'button', onClick: exportCsv }, 'Export unencrypted CSV')),
      panel('About',
        h('p', { class: 'small' }, 'Version ', h('strong', {}, VERSION), ' · ',
          COMMIT && COMMIT !== 'dev'
            ? h('a', { href: `${REPO}/commit/${COMMIT}`, target: '_blank', rel: 'noopener noreferrer' }, `build ${COMMIT}`)
            : 'unofficial build',
          BUILT ? ` · ${BUILT}` : ''),
        h('p', { class: 'muted small' }, `${n} items · AES-256-GCM inside XChaCha20-Poly1305 · Argon2id (${Math.round((pw?.params.m || 0) / 1024)} MiB) · ${tfOn ? 'two-factor unlock on' : `${pks.length} passkey${pks.length === 1 ? '' : 's'}`}`),
        h('button', { class: 'btn ghost block danger-text', type: 'button', onClick: eraseAll }, 'Erase vault from this device'))));
}

// ---------- updates: new code only installs when you tap ----------
const versionLabel = (v, c, built) => `${v}${c && c !== 'dev' ? ` · build ${c}` : ' · unofficial build'}${built ? ` · ${built}` : ''}`;
// Reads the version of the update waiting to be installed, straight from the server.
async function fetchServerVersion() {
  try {
    const txt = await (await fetch('./version.js', { cache: 'no-store' })).text();
    const get = (k) => (txt.match(new RegExp(`${k} = '([^']*)'`)) || [])[1] || '';
    return { v: get('VERSION'), c: get('COMMIT'), b: get('BUILT') };
  } catch { return null; }
}
async function showUpdateBanner(reg) {
  if (document.querySelector('.update-bar')) return;
  const info = await fetchServerVersion();
  if (document.querySelector('.update-bar')) return;
  const bar = h('div', { class: 'update-bar', role: 'status' },
    h('div', { class: 'update-text' },
      h('strong', {}, 'Update available'),
      h('small', {}, info?.v ? `New: ${versionLabel(info.v, info.c, info.b)}` : 'A new version of Never Forget is ready.'),
      h('small', { class: 'muted' }, `You have: ${versionLabel(VERSION, COMMIT, BUILT)}`)),
    h('button', { class: 'btn primary', type: 'button', onClick: () => reg.waiting?.postMessage('SKIP_WAITING') }, 'Install'));
  document.body.append(bar);
}
async function setupServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
    const check = () => { if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg); };
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', check));
    check();
    reg.update().catch(() => {});
  } catch { /* offline mode unavailable */ }
}

// ---------- boot ----------
async function boot() {
  const ret = Sync.handleRedirect();
  if (ret?.purpose === 'pi' && ret.code) {
    render();
    const code = ret.code;
    await modal({
      title: 'Raspberry Pi connection code',
      text: `In Home Assistant open Settings → Apps → Never Forget Backup → Configuration. Within 10 minutes, paste this into "auth_code", check that "app_url" is ${Sync.redirectUri()}, then save and restart the app:\n\n${code}`,
      ok: 'Copy code', cancel: 'Close',
    }).then((ok) => ok && copy(code, 'Code'));
    return;
  }
  // Code flow with the token helper: swap the one-time code for the lasting sign-in.
  if (ret?.ok && ret.code && ['sync', 'restore'].includes(ret.purpose)) {
    try { await Sync.exchange(ret.code); } catch (e) { ret.ok = false; ret.error = String(e.message || e); }
  }
  if (ret?.purpose === 'restore') {
    if (ret.ok) {
      localStorage.setItem(SYNC_ON, '1'); localStorage.removeItem(SYNC_ACCOUNT);
      try {
        const remote = await Sync.pull();
        if (remote && V.isVaultFile(remote.file)) { storeFile(remote.file); toast('Vault downloaded from Google Drive'); }
        else toast('No vault found in your Google Drive yet', 'bad');
      } catch { toast('Could not reach Google Drive', 'bad'); }
    } else toast('Google sign-in was cancelled', 'bad');
  } else if (ret?.purpose === 'sync') {
    if (ret.ok) { localStorage.setItem(SYNC_ON, '1'); localStorage.removeItem(SYNC_ACCOUNT); }
    else S.sync = { status: 'auth', error: ret.error };
  } else if (!ret && loadFile() && !Sync.token() && canSilentRenew()) {
    renewGoogle(); // silent: returns here within a second if you're still signed in to Google
    return;
  }
  render();
  if (await refreshBeforeUnlock()) render();
}

boot();
setupServiceWorker();
