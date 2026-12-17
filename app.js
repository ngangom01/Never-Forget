import * as C from './crypto.js';

const STORE = 'vaultkeep.vault';
const STORE_PREV = 'vaultkeep.vault.prev';
const THROTTLE = 'vaultkeep.throttle';
const MIN_MASTER = 12;

const DEFAULT_SETTINGS = {
  autoLockMin: 5,
  lockOnHide: false,
  clipClearSec: 30,
  gen: { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  lastBackupAt: 0,
};

const S = {
  key: null, kdf: null, data: null,
  view: 'list', selectedId: null, editing: null,
  query: '', filter: 'all', reveal: false,
  lastActivity: Date.now(), hiddenAt: 0,
  timers: { clip: null, totp: null, toast: null },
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

// ---------- storage ----------
function loadBlob() {
  try { const s = localStorage.getItem(STORE); return s ? JSON.parse(s) : null; } catch { return null; }
}
function storeBlob(blob) {
  const cur = localStorage.getItem(STORE);
  if (cur) localStorage.setItem(STORE_PREV, cur); // keep last good copy
  localStorage.setItem(STORE, JSON.stringify(blob));
}
async function save() {
  const blob = await C.encryptVault(S.key, S.kdf, S.data);
  storeBlob(blob);
}
function normalizeData(d) {
  const data = d && typeof d === 'object' ? d : {};
  data.version = 1;
  data.entries = Array.isArray(data.entries) ? data.entries : [];
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  data.settings.gen = { ...DEFAULT_SETTINGS.gen, ...(data.settings.gen || {}) };
  return data;
}
const live = () => S.data.entries.filter((e) => !e.deleted);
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
function avatar(e) {
  const label = (e.name || '?').trim()[0]?.toUpperCase() || '?';
  let hsh = 0; for (const ch of e.name || '') hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const el = h('div', { class: 'avatar' }, e.type === 'note' ? '✎' : label);
  el.style.setProperty('--h', String(hsh % 360)); // CSSOM is allowed under our strict CSP, style attributes are not
  return el;
}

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
  S.key = null; S.kdf = null; S.data = null;
  S.view = 'list'; S.selectedId = null; S.editing = null; S.query = ''; S.reveal = false;
  render();
  if (reason) toast(reason);
}
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) =>
  window.addEventListener(ev, () => { S.lastActivity = Date.now(); }, { passive: true }));
setInterval(() => {
  if (S.key && Date.now() - S.lastActivity > S.data.settings.autoLockMin * 60000) lock('Locked after inactivity');
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (!S.key) return;
  if (document.hidden) {
    S.hiddenAt = Date.now();
    if (S.data.settings.lockOnHide) lock();
  } else if (S.hiddenAt && Date.now() - S.hiddenAt > S.data.settings.autoLockMin * 60000) {
    lock('Locked after inactivity');
  }
});

function go(view, extra = {}) {
  Object.assign(S, { view, reveal: false }, extra);
  render();
  window.scrollTo(0, 0);
}

// ---------- screens ----------
function render() {
  clearInterval(S.timers.totp);
  app.replaceChildren();
  const blob = loadBlob();
  if (!S.key) { app.append(blob ? lockScreen(blob) : setupScreen()); return; }
  const views = { list: listView, detail: detailView, edit: editView, generator: generatorView, health: healthView, settings: settingsView };
  app.append((views[S.view] || listView)());
}

function brand() {
  return h('div', { class: 'brand' }, h('div', { class: 'logo' }, icon('shield')), h('h1', {}, 'Vaultkeep'));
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
    if (!ack.checked) return (err.textContent = 'Please confirm you understand the password cannot be recovered.');
    btn.disabled = true; btn.textContent = 'Creating…';
    const data = normalizeData({ entries: [] });
    const v = await C.createVault(pw.value, data);
    pw.value = ''; pw2.value = '';
    storeBlob(v.blob);
    Object.assign(S, { key: v.key, kdf: v.kdf, data, lastActivity: Date.now() });
    navigator.storage?.persist?.().catch(() => {});
    go('list');
    toast('Vault created');
  };

  setTimeout(() => pw.focus(), 0);
  return h('main', { class: 'auth' }, brand(),
    h('p', { class: 'muted center' }, 'Your passwords are encrypted on this device with your master password. Nothing is ever sent to a server.'),
    h('form', { class: 'card stack', onSubmit },
      h('h2', {}, 'Create your vault'),
      pw, meterSlot, pw2,
      h('label', { class: 'check' }, ack, h('span', {}, 'I understand that if I forget my master password, my vault cannot be recovered by anyone.')),
      err, btn),
    h('button', { class: 'btn ghost block', type: 'button', onClick: restoreFromBackup }, 'Restore from an encrypted backup'));
}

function lockScreen(blob) {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Master password', id: 'unlock' });
  const err = h('p', { class: 'error', 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Unlock');

  const onSubmit = async (e) => {
    e.preventDefault();
    const t = throttleState();
    if (t.until > Date.now()) return (err.textContent = `Too many attempts. Try again in ${Math.ceil((t.until - Date.now()) / 1000)}s.`);
    if (!pw.value) return;
    btn.disabled = true; btn.textContent = 'Unlocking…'; err.textContent = '';
    try {
      const r = await C.unlockVault(pw.value, blob);
      pw.value = '';
      resetFails();
      Object.assign(S, { key: r.key, kdf: r.kdf, data: normalizeData(r.data), lastActivity: Date.now() });
      go('list');
    } catch {
      const t2 = recordFail();
      err.textContent = t2.until > Date.now() ? `Wrong password. Locked for ${Math.ceil((t2.until - Date.now()) / 1000)}s.` : 'Wrong master password.';
      btn.disabled = false; btn.textContent = 'Unlock';
      pw.select();
    }
  };

  const erase = async () => {
    const r = await modal({
      title: 'Erase vault from this device?',
      text: 'This permanently deletes the encrypted vault stored in this browser. Only do this if you have a backup or want to start over. Type ERASE to confirm.',
      fields: [{ name: 'c', placeholder: 'ERASE' }], ok: 'Erase', danger: true,
    });
    if (r?.c === 'ERASE') { localStorage.removeItem(STORE); localStorage.removeItem(STORE_PREV); resetFails(); render(); toast('Vault erased'); }
  };

  setTimeout(() => pw.focus(), 0);
  return h('main', { class: 'auth' }, brand(),
    h('form', { class: 'card stack', onSubmit },
      h('h2', {}, 'Unlock your vault'), pw, err, btn),
    h('div', { class: 'row center wrap' },
      h('button', { class: 'btn ghost', type: 'button', onClick: restoreFromBackup }, 'Restore backup'),
      h('button', { class: 'btn ghost danger-text', type: 'button', onClick: erase }, 'Erase vault')));
}

async function restoreFromBackup() {
  const f = await pickFile('.vault,.json,application/json');
  if (!f) return;
  let blob;
  try { blob = JSON.parse(f.text); } catch { return toast('That file is not a Vaultkeep backup', 'bad'); }
  if (!C.isVaultBlob(blob)) return toast('That file is not a Vaultkeep backup', 'bad');
  const r = await modal({ title: 'Restore backup', text: `Enter the master password that was used for "${f.name}". It will replace any vault on this device.`, fields: [{ name: 'pw', type: 'password', placeholder: 'Backup master password' }], ok: 'Restore', danger: !!loadBlob() });
  if (!r) return;
  try {
    const u = await C.unlockVault(r.pw, blob);
    storeBlob(blob);
    Object.assign(S, { key: u.key, kdf: u.kdf, data: normalizeData(u.data), lastActivity: Date.now() });
    go('list');
    toast('Backup restored');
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
  return { weak, reused, old, total: logins.length };
}

function listView() {
  const entries = live();
  const folders = [...new Set(entries.map((e) => e.folder).filter(Boolean))].sort();
  const listEl = h('div', { class: 'list' });
  const chipsEl = h('div', { class: 'chips' });

  const filters = [['all', 'All'], ['fav', 'Favorites'], ['login', 'Logins'], ['note', 'Notes'], ...folders.map((f) => [`f:${f}`, f])];
  const drawChips = () => chipsEl.replaceChildren(...filters.map(([k, label]) =>
    h('button', { class: `chip ${S.filter === k ? 'on' : ''}`, type: 'button', onClick: () => { S.filter = k; drawChips(); drawList(); } }, label)));

  const drawList = () => {
    const q = S.query.trim().toLowerCase();
    let items = entries.filter((e) => {
      if (S.filter === 'fav' && !e.favorite) return false;
      if (S.filter === 'login' && e.type === 'note') return false;
      if (S.filter === 'note' && e.type !== 'note') return false;
      if (S.filter.startsWith('f:') && e.folder !== S.filter.slice(2)) return false;
      if (!q) return true;
      return [e.name, e.username, e.url, e.folder, e.notes].some((v) => (v || '').toLowerCase().includes(q));
    });
    items.sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (!entries.length) {
      listEl.replaceChildren(h('div', { class: 'empty' },
        h('p', {}, 'Your vault is empty.'),
        h('div', { class: 'row center wrap' },
          h('button', { class: 'btn primary', type: 'button', onClick: () => newEntry('login') }, 'Add a login'),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => go('settings') }, 'Import from LastPass'))));
      return;
    }
    if (!items.length) { listEl.replaceChildren(h('p', { class: 'muted center pad' }, 'No matches.')); return; }
    listEl.replaceChildren(...items.map((e) => h('div', { class: 'item' },
      h('button', { class: 'item-main', type: 'button', onClick: () => go('detail', { selectedId: e.id }) },
        avatar(e),
        h('div', { class: 'item-text' },
          h('strong', {}, e.name, e.favorite && h('span', { class: 'star', 'aria-label': 'favorite' }, ' ★')),
          h('small', {}, e.type === 'note' ? 'Secure note' : e.username || hostOf(e.url) || ''))),
      e.type !== 'note' && e.password && iconBtn('copy', `Copy password for ${e.name}`, () => copy(e.password, 'Password')))));
  };

  const search = h('input', {
    class: 'input search', type: 'search', placeholder: `Search ${entries.length} items`, value: S.query,
    'aria-label': 'Search vault', autocomplete: 'off', spellcheck: 'false',
  });
  search.addEventListener('input', () => { S.query = search.value; drawList(); });

  const hc = healthCounts();
  const st = S.data.settings;
  const needBackup = entries.length > 0 && Date.now() - (st.lastBackupAt || 0) > 30 * 86400000;
  drawChips(); drawList();

  return h('div', { class: 'screen' },
    topbar('Vaultkeep', { actions: [
      iconBtn('dice', 'Password generator', () => go('generator')),
      iconBtn('gear', 'Settings', () => go('settings')),
      iconBtn('lock', 'Lock now', () => lock()),
    ] }),
    h('div', { class: 'content' },
      search, chipsEl,
      needBackup && h('button', { class: 'banner warn', type: 'button', onClick: () => go('settings') },
        st.lastBackupAt ? 'Your last backup is over 30 days old. Tap to export a fresh one.' : 'Your vault only lives on this device. Tap to export an encrypted backup.'),
      (hc.weak.length || hc.reused.length) ? h('button', { class: 'banner', type: 'button', onClick: () => go('health') },
        `Security check: ${hc.weak.length} weak, ${hc.reused.length} reused passwords`) : null,
      listEl),
    h('button', { class: 'fab', type: 'button', 'aria-label': 'Add item', onClick: () => addMenu() }, icon('plus')));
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
    const ok = await modal({ title: `Delete "${e.name}"?`, text: 'This removes it from your vault.', ok: 'Delete', danger: true });
    if (!ok) return;
    const now = Date.now();
    const idx = S.data.entries.findIndex((x) => x.id === e.id);
    S.data.entries[idx] = { id: e.id, deleted: true, updatedAt: now }; // tombstone so deletion syncs via backups
    await save();
    go('list');
    toast('Deleted');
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
        h('p', { class: 'meta' }, `Last edited ${fmtDate(e.updatedAt)}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary grow', type: 'button', onClick: () => go('edit', { editing: { ...e } }) }, 'Edit'),
        h('button', { class: 'btn ghost danger-text', type: 'button', onClick: del }, 'Delete'))));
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
      !isNote && label('Authenticator key (optional)', input('totp', { placeholder: 'Base32 secret or otpauth:// link', class: 'input mono' })),
      label('Folder', h('div', {}, input('folder', { list: 'folders', placeholder: 'e.g. Work' }), h('datalist', { id: 'folders' }, folders.map((f) => h('option', { value: f }))))),
      label(isNote ? 'Note' : 'Notes', input('notes', { multiline: true, rows: isNote ? 8 : 3 })),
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
  const score = hc.total ? Math.round(100 * (1 - new Set([...hc.weak, ...hc.reused]).size / hc.total)) : 100;
  return h('div', { class: 'screen' },
    topbar('Security check', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('div', { class: 'card score' }, h('div', { class: 'big' }, `${score}%`), h('p', { class: 'muted' }, `of your ${hc.total} passwords are unique and strong`)),
      section('Weak passwords', 'Easy to guess. Replace them using the generator.', hc.weak),
      section('Reused passwords', 'If one site leaks, every account sharing that password is at risk.', hc.reused),
      section('Not changed in a year', 'Consider rotating important ones (email, bank).', hc.old)));
}

function settingsView() {
  const st = S.data.settings;
  const persist = async () => { await save(); toast('Settings saved'); };
  const select = (key, options) => {
    const el = h('select', { class: 'input' }, options.map(([v, l]) => h('option', { value: v, selected: st[key] === v }, l)));
    el.addEventListener('change', () => { st[key] = +el.value; persist(); });
    return el;
  };
  const lockHide = h('input', { type: 'checkbox', checked: st.lockOnHide });
  lockHide.addEventListener('change', () => { st.lockOnHide = lockHide.checked; persist(); });

  const exportBackup = async () => {
    await save();
    download(`vaultkeep-backup-${today()}.vault`, JSON.stringify(loadBlob()), 'application/json');
    st.lastBackupAt = Date.now();
    await save();
    toast('Encrypted backup downloaded');
  };

  const mergeBackup = async () => {
    const f = await pickFile('.vault,.json,application/json');
    if (!f) return;
    let blob; try { blob = JSON.parse(f.text); } catch { return toast('Not a Vaultkeep backup', 'bad'); }
    if (!C.isVaultBlob(blob)) return toast('Not a Vaultkeep backup', 'bad');
    const r = await modal({ title: 'Merge backup', text: 'Enter the master password used by that backup. Newer changes win; nothing is lost.', fields: [{ name: 'pw', type: 'password', placeholder: 'Backup master password' }], ok: 'Merge' });
    if (!r) return;
    try {
      const u = await C.unlockVault(r.pw, blob);
      const m = C.mergeEntries(S.data.entries, normalizeData(u.data).entries);
      S.data.entries = m.entries;
      await save();
      toast(`Merged: ${m.added} added, ${m.updated} updated`);
      render();
    } catch { toast('Wrong password for that backup', 'bad'); }
  };

  const importCsv = async () => {
    const f = await pickFile('.csv,text/csv');
    if (!f) return;
    const incoming = C.entriesFromCsv(f.text);
    if (!incoming.length) return toast('No entries found in that CSV', 'bad');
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
      text: 'The file will contain every password in plain text. Anyone who gets it can read them. Re-enter your master password to continue.',
      fields: [{ name: 'pw', type: 'password', placeholder: 'Master password' }], ok: 'Export', danger: true,
    });
    if (!r) return;
    try { await C.unlockVault(r.pw, loadBlob()); } catch { return toast('Wrong master password', 'bad'); }
    download(`vaultkeep-export-${today()}.csv`, C.entriesToCsv(live()), 'text/csv');
  };

  const changeMaster = async () => {
    const r = await modal({
      title: 'Change master password',
      fields: [
        { name: 'cur', type: 'password', label: 'Current master password' },
        { name: 'n1', type: 'password', label: `New master password (min ${MIN_MASTER} characters)` },
        { name: 'n2', type: 'password', label: 'Repeat new master password' },
      ], ok: 'Change',
    });
    if (!r) return;
    try { await C.unlockVault(r.cur, loadBlob()); } catch { return toast('Current password is wrong', 'bad'); }
    if (r.n1.length < MIN_MASTER || C.strength(r.n1).score < 2) return toast('New password is too short or weak', 'bad');
    if (r.n1 !== r.n2) return toast('New passwords do not match', 'bad');
    const v = await C.createVault(r.n1, S.data);
    storeBlob(v.blob);
    S.key = v.key; S.kdf = v.kdf;
    await modal({ title: 'Master password changed', text: 'Older backups still open with your old password. Export a new backup now so your copies match.', ok: 'OK', cancel: null });
  };

  const eraseAll = async () => {
    const r = await modal({ title: 'Erase vault from this device?', text: 'Type ERASE to permanently delete the vault in this browser. Backups you exported are not affected.', fields: [{ name: 'c', placeholder: 'ERASE' }], ok: 'Erase', danger: true });
    if (r?.c !== 'ERASE') return;
    localStorage.removeItem(STORE); localStorage.removeItem(STORE_PREV);
    lock('Vault erased');
  };

  const n = live().length;
  return h('div', { class: 'screen' },
    topbar('Settings', { backTo: 'list' }),
    h('div', { class: 'content stack' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Security'),
        h('label', { class: 'field' }, h('span', {}, 'Auto-lock after inactivity'), select('autoLockMin', [[1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']])),
        h('label', { class: 'field' }, h('span', {}, 'Clear clipboard after copying'), select('clipClearSec', [[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [0, 'Never']])),
        h('label', { class: 'check' }, lockHide, h('span', {}, 'Lock immediately when I switch apps')),
        h('button', { class: 'btn ghost block', type: 'button', onClick: changeMaster }, 'Change master password'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: () => go('health') }, 'Run security check')),
      h('div', { class: 'card stack' }, h('h2', {}, 'Backup & sync between devices'),
        h('p', { class: 'muted small' }, `Last backup: ${fmtDate(st.lastBackupAt)}. Backups stay encrypted with your master password, so it is safe to keep them in Google Drive, iCloud or OneDrive. To sync, export here and use "Merge" on your other device.`),
        h('button', { class: 'btn primary block', type: 'button', onClick: exportBackup }, 'Export encrypted backup'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: mergeBackup }, 'Merge from a backup file')),
      h('div', { class: 'card stack' }, h('h2', {}, 'Import & export'),
        h('p', { class: 'muted small' }, 'Import a CSV from LastPass (Advanced Options → Export), Bitwarden, Chrome, Edge or Firefox.'),
        h('button', { class: 'btn ghost block', type: 'button', onClick: importCsv }, 'Import CSV'),
        h('button', { class: 'btn ghost block danger-text', type: 'button', onClick: exportCsv }, 'Export unencrypted CSV')),
      h('div', { class: 'card stack' }, h('h2', {}, 'About'),
        h('p', { class: 'muted small' }, `${n} items · AES-256-GCM · PBKDF2-SHA256 with ${S.kdf.iterations.toLocaleString()} iterations · stored only on this device`),
        h('button', { class: 'btn ghost block danger-text', type: 'button', onClick: eraseAll }, 'Erase vault from this device'))));
}

// ---------- boot ----------
render();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
