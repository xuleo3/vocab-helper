// ============================================================
// Service Worker (v3.3 / v306) — Bulletproof Offline-First PWA
// - Atomically caches all CORE_ASSETS with retries before replacing old cache
// - Best-effort precaches icons & scene images
// - Instant cache-first boot for navigation, built-in datasets & TTS MP3
// ============================================================
const APP_CACHE = 'vocab-pro-app-v551';
const AUDIO_CACHE = 'vocab-pro-audio-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest?v=413',
  './css/app.css?v=551',
  './dist/app.bundle.js?v=551',
  './data/data.js',
  './data/wanglu_data.js',
  './data/ship_data.js',
  './data/oral_data.js',
  './data/scene_data.js',
  './data/vocab_enrich.js?v=400',
  './data/cet6_clusters.js?v=400',
  './data/wanglu_context.js?v=424',
  './data/cet6_listening_data.js?v=520',
  './data/cet6_wt_data.js?v=540'
];

const OPTIONAL_ASSETS = [
  './icons/icon-180.png?v=413',
  './icons/icon-192.png?v=413',
  './icons/icon-512.png?v=413',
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

  // Never cache live control/sync/version endpoints
  if (
    url.pathname.includes('/api/sync') ||
    url.pathname.includes('/api/health') ||
    url.pathname.includes('/api/ai-grade') ||
    url.pathname.includes('/api/tts/prefetch') ||
    url.pathname.endsWith('/version.json')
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

  // Network-First (2.5s timeout, bypassing HTTP cache) for navigation so updates roll out automatically on mobile!
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(APP_CACHE);
      const netFetch = fetch(new Request(req.url, { cache: 'no-cache' })).then((res) => {
        if (res && res.ok) cache.put('./index.html', res.clone()).catch(() => {});
        return res;
      });
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('nav-timeout')), 2500));
      try {
        return await Promise.race([netFetch, timeout]);
      } catch (err) {
        const hit =
          (await cache.match(req, { ignoreSearch: true })) ||
          (await cache.match('./index.html', { ignoreSearch: true })) ||
          (await cache.match('./', { ignoreSearch: true }));
        if (hit) return hit;
        try { return await netFetch; } catch (e2) {
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      }
    })());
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

  // Exact-URL Cache-First for versioned app shell (?v=415) so version bumps NEVER serve stale CSS/JS!
  e.respondWith(
    caches.open(APP_CACHE).then(async (cache) => {
      const exactHit = await cache.match(req);
      if (exactHit) return exactHit;
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok) cache.put(req, netRes.clone()).catch(() => {});
        return netRes;
      } catch (err) {
        const fallbackHit = await cache.match(req, { ignoreSearch: true });
        return fallbackHit || new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })
  );
});
