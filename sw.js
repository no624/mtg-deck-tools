/* MTG Deck Tools offline helper.
   - The app's own files: fresh copy when online, saved copy when offline.
   - Card pictures from Scryfall: kept after the first view, so they load instantly.
   - Everything else (AI requests, Scryfall searches) goes straight to the internet. */
const APP = 'mtg-app-v1', IMG = 'mtg-cards-v1', FONTS = 'mtg-fonts-v1';
const SHELL = ['./', './index.html', './shared.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-180.png', './icons/icon-32.png'];
const MAX_IMG = 1500;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => ![APP, IMG, FONTS].includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const c = await caches.open(APP);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    return (await c.match(req, {ignoreSearch: true})) ||
           (req.mode === 'navigate' && await c.match('./index.html')) || Response.error();
  }
}
async function cacheFirst(req, name, max) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    c.put(req, res.clone());
    if (max) c.keys().then(k => { if (k.length > max) k.slice(0, k.length - max).forEach(r => c.delete(r)); });
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) return e.respondWith(networkFirst(req));
  if (url.hostname === 'cards.scryfall.io') return e.respondWith(cacheFirst(req, IMG, MAX_IMG));
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com')
    return e.respondWith(cacheFirst(req, FONTS, 40));
});
