// ============================================================
// Service Worker (v3.1 / v302) — True Offline-First PWA
// - Precaches ALL core assets, 5 datasets, 18 scene images & 3 icons
// - App shell: Cache-First + background Stale-While-Revalidate (<100ms boot!)
// - Built-in data / scene_imgs / icons / TTS MP3: pure Cache-First
// - /api/sync, /api/health, /api/tts/prefetch: always network
// ============================================================
const APP_CACHE = 'vocab-pro-app-v304';
const AUDIO_CACHE = 'vocab-pro-audio-v1';

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css?v=304',
  './dist/app.bundle.js?v=304',
  './data/data.js',
  './data/wanglu_data.js',
  './data/ship_data.js',
  './data/oral_data.js',
  './data/scene_data.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './scene_imgs/animals.png',
  './scene_imgs/body.jpg',
  './scene_imgs/clothing.jpg',
  './scene_imgs/food.jpg',
  './scene_imgs/fruitveg.jpg',
  './scene_imgs/health.png',
  './scene_imgs/home.jpg',
  './scene_imgs/jobs.jpg',
  './scene_imgs/kitchen.jpg',
  './scene_imgs/money.jpg',
  './scene_imgs/outdoors.jpg',
  './scene_imgs/places.jpg',
  './scene_imgs/school.jpg',
  './scene_imgs/sports.jpg',
  './scene_imgs/study.jpg',
  './scene_imgs/traffic.jpg',
  './scene_imgs/travel.jpg',
  './scene_imgs/weather.jpg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => Promise.all(
        APP_ASSETS.map((url) => cache.add(url).catch(() => null))
      ))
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

  // Never cache live control/sync endpoints
  if (
    url.pathname.includes('/api/sync') ||
    url.pathname.includes('/api/health') ||
    url.pathname.includes('/api/tts/prefetch')
  ) {
    return;
  }

  // Cache-First for neural TTS audio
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

  if (url.origin !== self.location.origin) return;

  // Pure Cache-First for heavy immutable assets (built-in datasets, photos, icons)
  if (
    url.pathname.includes('/data/') ||
    url.pathname.includes('/scene_imgs/') ||
    url.pathname.includes('/icons/')
  ) {
    e.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
    );
    return;
  }

  // Cache-First with background Stale-While-Revalidate for app shell (instant offline boot!)
  e.respondWith(
    caches.open(APP_CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const netPromise = fetch(req).then((res) => {
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      }).catch(() => null);

      if (hit) {
        e.waitUntil(netPromise);
        return hit;
      }
      const netRes = await netPromise;
      if (netRes) return netRes;
      if (req.mode === 'navigate') {
        const fallback = await cache.match('./index.html', { ignoreSearch: true });
        if (fallback) return fallback;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    })
  );
});
