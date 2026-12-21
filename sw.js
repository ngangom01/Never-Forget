// Offline support + update protection.
// The app runs from this cache. A new version is downloaded in the background but only takes over
// when you tap "Install", so changed code on the host can never silently replace the app you unlock with.
// The vault itself lives in localStorage, never in this cache.
const CACHE = 'never-forget-v2.10.0-dev'; // "-dev" is replaced with the commit by the deploy workflow
const SHELL = ['./', './index.html', './app.js', './crypto.js', './vault.js', './passkey.js', './sync.js', './icons.js', './config.js', './version.js',
  './vendor/crypto-libs.js', './vendor/qr.js', './styles.css', './manifest.json', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './art/left.svg', './art/right.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Cache first for the app's own files; everything else (Google APIs) goes to the network untouched.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.cache === 'no-store') return; // update check: always ask the server
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    if (e.request.mode === 'navigate') { const idx = await c.match('./index.html'); if (idx) return idx; }
    return fetch(e.request);
  }));
});
