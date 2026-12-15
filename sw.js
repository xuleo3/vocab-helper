// ============================================================
// Service Worker (v3.0)
// - App shell: Network-first with cache fallback
// - Built-in data & scene_imgs & /api/tts audio: Cache-first for 0ms replay
// ============================================================
const APP_CACHE = 'vocab-pro-app-v301';
const AUDIO_CACHE = 'vocab-pro-audio-v1';

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './data/data.js',
  './data/wanglu_data.js',
  './data/ship_data.js',
  './data/oral_data.js',
  './data/scene_data.js',
  './src/main.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(APP_CACHE)
      .then((c) => c.addAll(APP_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== APP_CACHE && k !== AUDIO_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never cache health/sync APIs
  if (url.pathname.includes('/api/sync') || url.pathname.includes('/api/health')) return;

  // Cache-first for neural TTS MP3 audio
  if (url.pathname.includes('/api/tts')) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
    );
    return;
  }

  // Cache-first for immutable static images
  if (url.pathname.includes('/scene_imgs/') || url.pathname.includes('/icons/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) caches.open(APP_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
        return res;
      }))
    );
    return;
  }

  // Network-first for HTML / JS / CSS
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok && url.origin === self.location.origin) {
        caches.open(APP_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
