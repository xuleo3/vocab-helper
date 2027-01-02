// ============================================================
// Offline-First PWA Manager (v3.3 / v306)
// - Captures Android beforeinstallprompt for 1-tap Home Screen install
// - Requests navigator.storage.persist() to protect cache & IndexedDB
// - Audits & warms APP_CACHE_NAME so Android works with NO VPN & NO PC
// ============================================================

export const APP_VERSION = '5.5.1';
export const APP_BUILD = 'v551';
export const PERM_PWA_URL = 'https://xuleo3.github.io/vocab-helper/';
export const APP_CACHE_NAME = 'vocab-pro-app-v551';

export const CORE_OFFLINE_ASSETS = [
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

export const OPTIONAL_OFFLINE_ASSETS = [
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

let deferredInstallPrompt = null;
let pwaInitialized = false;
let _latestRemoteInfo = null;

export function getLatestVersionInfo() {
  return _latestRemoteInfo;
}

export async function checkForNewVersion() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`./version.json?_t=${Date.now()}`, {
      cache: 'no-store',
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res || !res.ok) return { online: false, currentVersion: APP_VERSION, currentBuild: APP_BUILD, hasUpdate: false };
    const data = await res.json();
    const remoteBuild = String((data && data.build) || '').trim();
    const remoteVersion = String((data && data.version) || remoteBuild || APP_VERSION).trim();
    const info = {
      online: true,
      currentVersion: APP_VERSION,
      currentBuild: APP_BUILD,
      remoteVersion,
      remoteBuild,
      hasUpdate: !!(remoteBuild && remoteBuild !== APP_BUILD),
      notes: String((data && data.notes) || '')
    };
    _latestRemoteInfo = info;
    return info;
  } catch (e) {
    return { online: false, currentVersion: APP_VERSION, currentBuild: APP_BUILD, hasUpdate: false };
  }
}

export async function forceUpdateToLatest(onStatus = null) {
  const report = (msg) => {
    if (onStatus) {
      try { onStatus(msg); } catch (e) {}
    }
  };
  report('正在检测网络与最新版本…');
  const check = await checkForNewVersion();
  if (!check.online) {
    throw new Error('当前未联网，已完整保留现有离线缓存，请联网后再刷新版本');
  }

  report('正在清理旧版页面缓存（保留学习进度、AI Key 与离线语音包）…');
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('vocab-pro-app-'))
          .map((k) => caches.delete(k))
      );
    } catch (e) {}
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    report('正在重置旧版离线引擎…');
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    } catch (e) {}
  }

  report('正在加载最新版本…');
  const target = `${location.pathname}?_upd=${Date.now()}${location.hash || ''}`;
  location.replace(target);
  return check;
}

export function initPwa() {
  if (pwaInitialized || typeof window === 'undefined') return;
  pwaInitialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
  });

  if (window.isSecureContext && navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => false);
  }
}

export function getEnvFlags() {
  const host = (typeof location !== 'undefined' && location.hostname) || '';
  const proto = (typeof location !== 'undefined' && location.protocol) || '';
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const isSecureContext = typeof window !== 'undefined' ? !!window.isSecureContext : false;
  const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  const isInsecureLan = proto === 'http:' && !isLocalhost;
  const isWeChat = /MicroMessenger/i.test(ua);
  const isStandalone = typeof window !== 'undefined' && (
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    navigator.standalone === true
  );
  return {
    isSecureContext,
    isInsecureLan,
    isWeChat,
    isStandalone,
    canPromptInstall: !!deferredInstallPrompt,
    origin: typeof location !== 'undefined' ? location.origin : ''
  };
}

export async function promptPwaInstall() {
  if (!deferredInstallPrompt) {
    return { supported: false, outcome: 'unavailable' };
  }
  const promptEvt = deferredInstallPrompt;
  promptEvt.prompt();
  const res = await promptEvt.userChoice.catch(() => ({ outcome: 'dismissed' }));
  if (res && res.outcome === 'accepted') {
    deferredInstallPrompt = null;
  }
  return { supported: true, outcome: (res && res.outcome) || 'dismissed' };
}

async function countCached(cache, urls, ignoreSearch) {
  let count = 0;
  for (let i = 0; i < urls.length; i++) {
    const hit = await cache.match(urls[i], ignoreSearch ? { ignoreSearch: true } : undefined);
    if (hit) count++;
  }
  return count;
}

export async function getOfflineReadiness() {
  const env = getEnvFlags();
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && env.isSecureContext;
  let swRegistered = false;
  let swControlled = false;
  let persisted = false;
  let cachedCore = 0;
  let cachedOptional = 0;

  if (swSupported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      swRegistered = !!(reg && (reg.active || reg.installing || reg.waiting));
      swControlled = !!navigator.serviceWorker.controller;
    } catch (e) {}
  }

  if (env.isSecureContext && navigator.storage && navigator.storage.persisted) {
    try {
      persisted = await navigator.storage.persisted();
    } catch (e) {}
  }

  if (env.isSecureContext && typeof caches !== 'undefined') {
    try {
      const hasCache = await caches.has(APP_CACHE_NAME);
      if (hasCache) {
        const cache = await caches.open(APP_CACHE_NAME);
        cachedCore = await countCached(cache, CORE_OFFLINE_ASSETS, false);
        cachedOptional = await countCached(cache, OPTIONAL_OFFLINE_ASSETS, true);
      }
    } catch (e) {}
  }

  const ready = swSupported && (swRegistered || swControlled) && cachedCore >= CORE_OFFLINE_ASSETS.length;
  return {
    ...env,
    swSupported,
    swRegistered,
    swControlled,
    persisted,
    cachedCore,
    totalCore: CORE_OFFLINE_ASSETS.length,
    cachedOptional,
    totalOptional: OPTIONAL_OFFLINE_ASSETS.length,
    ready
  };
}

async function cacheOneWithRetry(cache, url, ignoreSearch) {
  const hit = await cache.match(url, ignoreSearch ? { ignoreSearch: true } : undefined);
  if (hit) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(new Request(url, { cache: 'reload' }));
      if (res && res.ok) {
        await cache.put(url, res);
        return true;
      }
    } catch (e) {}
  }
  return false;
}

export async function warmOfflineCache(onProgress = null) {
  const env = getEnvFlags();
  if (!env.isSecureContext || typeof caches === 'undefined') {
    throw new Error('当前网址非安全上下文（HTTPS），浏览器禁止开启离线缓存，请打开永久 HTTPS 网址');
  }

  if (navigator.storage && navigator.storage.persist) {
    try { await navigator.storage.persist(); } catch (e) {}
  }

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      if (reg && reg.update) reg.update().catch(() => {});
    } catch (e) {}
  }

  const cache = await caches.open(APP_CACHE_NAME);
  const items = [
    ...CORE_OFFLINE_ASSETS.map((url) => ({ url, ignoreSearch: false })),
    ...OPTIONAL_OFFLINE_ASSETS.map((url) => ({ url, ignoreSearch: true }))
  ];
  const total = items.length;
  let done = 0;
  let failed = 0;

  for (let i = 0; i < items.length; i++) {
    const ok = await cacheOneWithRetry(cache, items[i].url, items[i].ignoreSearch);
    done++;
    if (!ok) failed++;
    if (onProgress) {
      try { onProgress({ done, total, failed }); } catch (e) {}
    }
  }

  const readiness = await getOfflineReadiness();
  return { done, total, failed, readiness };
}
