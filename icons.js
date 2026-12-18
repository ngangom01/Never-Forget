// Website icons, fetched once and then remembered on this device.
//
// For every website origin the app remembers one of:
//   { d: 'data:image/png;base64,…' }  the icon itself (when the site allows it to be copied, via CORS)
//   { u: 'https://…/favicon.ico' }    which address works (site doesn't allow copying; the browser cache serves it)
//   { n: <time> }                     no icon found; asked again only after 30 days
// The list is stored encrypted with a key derived from the vault key, so the websites you use are
// never readable on the device. It is per device (not synced) and only available while unlocked.
import { hkdf } from './vault.js';
import { b64, randomBytes } from './crypto.js';

const STORE = 'nf.icons';
const RETRY_MS = 30 * 86400000;
const SIZE = 48; // stored icon size in pixels (shown at up to 28 CSS px on 3x screens)

let map = new Map();
let key = null;
let saveTimer = null;
const inflight = new Map(); // origin -> Promise, so 20 items on one site make one request
const keep = new Set(); // images being loaded are kept referenced until they finish

export async function open(vk) {
  map = new Map();
  key = await crypto.subtle.importKey('raw', await hkdf(vk, 'nf-icons-aes256gcm'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    const { iv, ct } = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(iv) }, key, b64.from(ct));
    map = new Map(Object.entries(JSON.parse(new TextDecoder().decode(pt))));
  } catch { map = new Map(); } // another vault's icons, or damaged: start fresh
}

export function close() {
  clearTimeout(saveTimer);
  map = new Map();
  key = null;
}

export const erase = () => localStorage.removeItem(STORE);

async function save() {
  if (!key) return;
  const write = async (obj) => {
    const iv = randomBytes(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    localStorage.setItem(STORE, JSON.stringify({ iv: b64.to(iv), ct: b64.to(new Uint8Array(ct)) }));
  };
  const obj = Object.fromEntries(map);
  try {
    await write(obj);
  } catch {
    // storage full: keep only which address works, drop the stored pictures
    for (const [k, v] of Object.entries(obj)) if (v.d) obj[k] = { n: 0 };
    try { await write(obj); } catch { /* give up quietly; icons still load from the network */ }
  }
}
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 1500); };

// What is already known for this origin, without any network request.
export function cached(origin) {
  const r = map.get(origin);
  if (!r) return null;
  if (r.n !== undefined) return Date.now() - r.n < RETRY_MS ? { none: true } : null;
  return r;
}

function loadImage(url, cors) {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    keep.add(img);
    const done = (ok) => { keep.delete(img); resolve(ok && img.naturalWidth >= 16 ? img : null); };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
  });
}

function toDataUrl(img) {
  try {
    const c = document.createElement('canvas');
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    return c.toDataURL('image/png');
  } catch { return null; } // tainted canvas: the site did not allow copying
}

// Finds an icon for the origin (at most once per origin at a time) and remembers the result.
export function resolve(origin) {
  if (inflight.has(origin)) return inflight.get(origin);
  const p = (async () => {
    const known = map.get(origin)?.u;
    const candidates = known ? [known] : [`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`];
    for (const url of candidates) {
      const copyable = await loadImage(url, true);
      const d = copyable && toDataUrl(copyable);
      if (d) { map.set(origin, { d }); saveSoon(); return { d }; }
      const plain = await loadImage(url, false);
      if (plain) { map.set(origin, { u: url }); saveSoon(); return { u: url }; }
    }
    if (navigator.onLine) { map.set(origin, { n: Date.now() }); saveSoon(); } // offline: try again next time
    return { none: true };
  })();
  inflight.set(origin, p);
  p.finally(() => inflight.delete(origin));
  return p;
}
