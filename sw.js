// ============================================================
// Service Worker (v3.3 / v306) — Bulletproof Offline-First PWA
// - Atomically caches all CORE_ASSETS with retries before replacing old cache
// - Best-effort precaches icons & scene images
// - Instant cache-first boot for navigation, built-in datasets & TTS MP3
// ============================================================
const APP_CACHE = 'vocab-pro-app-v306';
const AUDIO_CACHE = 'vocab-pro-audio-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css?v=306',
  './dist/app.bundle.js?v=306',
  './data/data.js',
  './data/wanglu_data.js',
  './data/ship_data.js',
  './data/oral_data.js',
  './data/scene_data.js'
];

const OPTIONAL_ASSETS = [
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

async function cacheWithRetry(cache, url, retries = 2) {
  let lastErr = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(new Request(url, { cache: 'reload' }));
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 0} for ${url}`);
      await cache.put(url, res);
      return true;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to cache ${url}`);
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    // Core assets MUST succeed so an incomplete SW never wipes a working offline cache
    await Promise.all(CORE_ASSETS.map((url) => cacheWithRetry(cache, url, 2)));
    // Optional icons/images are cached best-effort
    await Promise.allSettled(OPTIONAL_ASSETS.map((url) => cacheWithRetry(cache, url, 1)));
    await self.skipWaiting();
  })());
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

  // Instant Cache-First navigation boot with background network refresh
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const hit =
          (await cache.match(req, { ignoreSearch: true })) ||
          (await cache.match('./index.html', { ignoreSearch: true })) ||
          (await cache.match('./', { ignoreSearch: true }));
        const netPromise = fetch(req).then((res) => {
          if (res && res.ok) cache.put('./index.html', res.clone()).catch(() => {});
          return res;
        }).catch(() => null);

        if (hit) {
          e.waitUntil(netPromise);
          return hit;
        }
        const netRes = await netPromise;
        return netRes || new Response('Offline', { status: 503, statusText: 'Offline' });
      })
    );
    return;
  }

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

  // Cache-First with background Stale-While-Revalidate for app shell files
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
      return netRes || new Response('Offline', { status: 503, statusText: 'Offline' });
    })
  );
});
