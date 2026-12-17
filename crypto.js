// Vaultkeep crypto core — zero dependencies, uses only the browser's WebCrypto API.
// Model: master password -> PBKDF2-SHA256 (600k iterations, random 16-byte salt) -> AES-256-GCM key.
// The whole vault is one JSON document encrypted with AES-256-GCM (fresh random 96-bit IV per save).
// The KDF parameters are bound to the ciphertext as additional authenticated data,
// so tampering with them makes decryption fail.

const enc = new TextEncoder();
const dec = new TextDecoder();

export const FORMAT = 'vaultkeep-v1';
export const KDF_ITERATIONS = 600000; // OWASP 2023+ recommendation for PBKDF2-HMAC-SHA256
const MIN_ITERATIONS = 100000;
const MAX_ITERATIONS = 10000000;

export const b64 = {
  to(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  },
  from(str) {
    const s = atob(str);
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  },
};

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function randomId() {
  return Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
}

function aad(kdf) {
  return enc.encode(`${FORMAT}|${kdf.name}|${kdf.iterations}|${kdf.salt}`);
}

export async function deriveKey(password, kdf) {
  if (kdf.name !== 'PBKDF2-SHA256') throw new Error('Unsupported key derivation');
  if (!(kdf.iterations >= MIN_ITERATIONS && kdf.iterations <= MAX_ITERATIONS)) {
    throw new Error('Unsafe key derivation parameters');
  }
  const base = await crypto.subtle.importKey(
    'raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64.from(kdf.salt), iterations: kdf.iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable: the raw key can never be read out of WebCrypto
    ['encrypt', 'decrypt']
  );
}

export function newKdf(iterations = KDF_ITERATIONS) {
  return { name: 'PBKDF2-SHA256', iterations, salt: b64.to(randomBytes(16)) };
}

export async function encryptVault(key, kdf, data) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(kdf) },
    key,
    enc.encode(JSON.stringify(data))
  );
  return { format: FORMAT, kdf, iv: b64.to(iv), ct: b64.to(new Uint8Array(ct)), savedAt: Date.now() };
}

export async function decryptVault(key, blob) {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64.from(blob.iv), additionalData: aad(blob.kdf) },
      key,
      b64.from(blob.ct)
    );
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new Error('Wrong master password or damaged vault');
  }
}

export function isVaultBlob(o) {
  return !!o && o.format === FORMAT && o.kdf && typeof o.iv === 'string' && typeof o.ct === 'string';
}

export async function createVault(password, data, iterations) {
  const kdf = newKdf(iterations);
  const key = await deriveKey(password, kdf);
  const blob = await encryptVault(key, kdf, data);
  return { key, kdf, blob };
}

export async function unlockVault(password, blob) {
  if (!isVaultBlob(blob)) throw new Error('Not a Vaultkeep vault');
  const key = await deriveKey(password, blob.kdf);
  const data = await decryptVault(key, blob);
  return { key, kdf: blob.kdf, data };
}

// ---------- Password generator (unbiased, CSPRNG) ----------

export function randInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/~',
};
const AMBIGUOUS = /[Il1O0o|`'"]/g;

export function generatePassword(opts = {}) {
  const o = { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false, ...opts };
  const length = Math.max(4, Math.min(128, o.length | 0));
  let sets = Object.keys(SETS).filter((k) => o[k]).map((k) => SETS[k]);
  if (o.avoidAmbiguous) sets = sets.map((s) => s.replace(AMBIGUOUS, ''));
  sets = sets.filter(Boolean);
  if (!sets.length) sets = [SETS.lower];
  const all = sets.join('');
  const out = sets.map((s) => s[randInt(s.length)]); // at least one from each chosen set
  while (out.length < length) out.push(all[randInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.slice(0, length).join('');
}

// ---------- Strength estimate ----------

const COMMON = new Set(['password', '123456', '12345678', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou',
  'monkey', 'dragon', 'football', 'baseball', 'abc123', 'passw0rd', 'master', 'sunshine', 'princess', '111111',
  '123123', 'qwertz', 'hallo', 'passwort', 'schatz']);

export function strength(pw) {
  if (!pw) return { score: 0, bits: 0, label: 'Empty' };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(pool || 1);
  const lower = pw.toLowerCase();
  if (COMMON.has(lower) || [...COMMON].some((c) => c.length >= 6 && lower.includes(c))) bits = Math.min(bits, 10);
  if (/(.)\1{2,}/.test(pw)) bits *= 0.8;
  if (/^(?:0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf)/i.test(pw)) bits *= 0.7;
  const score = bits < 28 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score, bits: Math.round(bits), label: ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'][score] };
}

// ---------- TOTP (RFC 6238) ----------

export function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const s = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error('Invalid authenticator key');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function parseTotp(input) {
  const raw = (input || '').trim();
  if (!raw) return null;
  if (raw.toLowerCase().startsWith('otpauth://')) {
    const u = new URL(raw);
    const p = u.searchParams;
    return {
      secret: p.get('secret') || '',
      digits: parseInt(p.get('digits') || '6', 10),
      period: parseInt(p.get('period') || '30', 10),
      algorithm: (p.get('algorithm') || 'SHA1').toUpperCase(),
    };
  }
  return { secret: raw, digits: 6, period: 30, algorithm: 'SHA1' };
}

export async function totp(input, time = Date.now()) {
  const cfg = parseTotp(input);
  if (!cfg) return null;
  const hash = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }[cfg.algorithm] || 'SHA-1';
  const key = await crypto.subtle.importKey('raw', base32Decode(cfg.secret), { name: 'HMAC', hash }, false, ['sign']);
  let counter = Math.floor(time / 1000 / cfg.period);
  const msg = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) { msg[i] = counter & 0xff; counter = Math.floor(counter / 256); }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  const code = String(bin % 10 ** cfg.digits).padStart(cfg.digits, '0');
  const remaining = cfg.period - (Math.floor(time / 1000) % cfg.period);
  return { code, remaining, period: cfg.period };
}

// ---------- CSV import/export ----------

// Detects the separator from the header line: German Excel saves CSV with ';', others with ',' or tabs.
function detectDelimiter(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  let best = ',', max = -1;
  for (const d of [',', ';', '\t']) {
    let n = 0, q = false;
    for (const ch of first) { if (ch === '"') q = !q; else if (ch === d && !q) n++; }
    if (n > max) { max = n; best = d; }
  }
  return best;
}

export function parseCsv(text, delim = detectDelimiter(text)) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

// Maps LastPass, Bitwarden, Chrome/Edge, Firefox and generic CSV exports to Vaultkeep entries.
export function entriesFromCsv(text) {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const c = {
    name: col('name', 'title'),
    url: col('url', 'login_uri', 'website', 'origin'),
    user: col('username', 'login_username', 'user', 'email', 'login'),
    pass: col('password', 'login_password'),
    totp: col('totp', 'login_totp', 'otpauth'),
    notes: col('extra', 'notes', 'note', 'comments'),
    folder: col('grouping', 'folder', 'group', 'category'),
    fav: col('fav', 'favorite'),
    type: col('type'),
    owner: col('owner', 'person', 'belongs to'),
  };
  const get = (r, i) => (i >= 0 && r[i] != null ? r[i] : '').trim();
  const now = Date.now();
  return rows.slice(1).map((r) => {
    const url = get(r, c.url);
    const isNote = url === 'http://sn' || get(r, c.type).toLowerCase() === 'note';
    let name = get(r, c.name);
    if (!name && url) { try { name = new URL(url).hostname.replace(/^www\./, ''); } catch { name = url; } }
    return {
      id: randomId(),
      type: isNote ? 'note' : 'login',
      name: name || 'Untitled',
      url: isNote ? '' : url,
      username: get(r, c.user),
      password: get(r, c.pass),
      totp: get(r, c.totp),
      notes: get(r, c.notes),
      folder: get(r, c.folder).replace(/\\/g, '/'),
      favorite: ['1', 'true', 'yes'].includes(get(r, c.fav).toLowerCase()),
      ownerName: get(r, c.owner),
      createdAt: now,
      updatedAt: now,
    };
  });
}

export function entriesToCsv(entries, ownerName = () => '') {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['url', 'username', 'password', 'totp', 'extra', 'name', 'grouping', 'fav', 'owner'];
  const lines = entries.map((e) => [e.type === 'note' ? 'http://sn' : e.url, e.username, e.password, e.totp,
    e.notes, e.name, e.folder, e.favorite ? 1 : 0, ownerName(e.owner)].map(esc).join(','));
  return [head.join(','), ...lines].join('\r\n');
}

// ---------- Merge (manual cross-device sync) ----------
// Each entry carries updatedAt; deletions are kept as tombstones so they also sync.
export function mergeEntries(local, incoming) {
  const map = new Map(local.map((e) => [e.id, e]));
  let added = 0, updated = 0;
  for (const e of incoming) {
    const cur = map.get(e.id);
    if (!cur) { map.set(e.id, e); if (!e.deleted) added++; }
    else if ((e.updatedAt || 0) > (cur.updatedAt || 0)) { map.set(e.id, e); updated++; }
  }
  return { entries: [...map.values()], added, updated };
}
