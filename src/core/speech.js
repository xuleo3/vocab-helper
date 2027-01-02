// ============================================================
// Studio-Grade Multi-Engine Speech Hub
// Solves all v68 voice quality & reliability issues:
//  Tier 1: Microsoft Neural TTS (Local server.py edge-tts -> 0ms disk cache + Cloud /api/tts)
//  Tier 2: Dictionary Real Human Audio (Youdao US/UK direct in China, ~200ms)
//  Tier 3: Smart-Ranked Browser Neural/Natural TTS (blocks robotic David/Zira/eSpeak)
//  + Persistent IndexedDB MP3 Cache & LRU Blob URL Pool (zero memory leak!)
//  + Pitch-preserving playbackRate (0.6x–1.5x)
//  + Speech text normalization for abbreviations & parentheticals
// ============================================================

import { getState } from './store.js';
import { clamp } from './utils.js';

export const NEURAL_VOICES = [
  { id: 'en-US-AvaNeural', label: 'Ava · 标准美音女声（旗舰推荐）', accent: 'en-US', gender: '女' },
  { id: 'en-US-AndrewNeural', label: 'Andrew · 标准美音男声（清晰沉稳）', accent: 'en-US', gender: '男' },
  { id: 'en-US-AriaNeural', label: 'Aria · 标准美音女声（播音清晰）', accent: 'en-US', gender: '女' },
  { id: 'en-US-EmmaNeural', label: 'Emma · 自然美音女声（口语亲切）', accent: 'en-US', gender: '女' },
  { id: 'en-US-JennyNeural', label: 'Jenny · 美音女声（柔和对话）', accent: 'en-US', gender: '女' },
  { id: 'en-US-BrianNeural', label: 'Brian · 美音男声（新闻质感）', accent: 'en-US', gender: '男' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia · 标准英音女声（伦敦音）', accent: 'en-GB', gender: '女' },
  { id: 'en-GB-RyanNeural', label: 'Ryan · 标准英音男声（醇厚清晰）', accent: 'en-GB', gender: '男' },
  { id: 'en-GB-HollieNeural', label: 'Hollie · 英音女声（明亮自然）', accent: 'en-GB', gender: '女' },
  { id: 'en-GB-OliverNeural', label: 'Oliver · 英音男声（温和标准）', accent: 'en-GB', gender: '男' }
];

const DEFAULT_CLOUD_ORIGIN = 'https://vocab-helper-blond.vercel.app';
const IDB_NAME = 'vocab_pro_audio_v1';
const IDB_STORE = 'clips';
const CACHED_VOICES_KEY = 'vocab_pro_cached_voices_v1';
const MAX_MEM_LRU = 80;
// 44-byte silent WAV data URI used once to unlock mobile Audio playback inside first user gesture
const SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

// Runtime state
let localTtsAvailable = false;
let localCacheStats = { files: 0, bytes: 0 };
let clientCacheCount = 0;
let lanUrls = [];
let cloudTtsFailed = false;
let cloudTtsChecked = false;
let activeEngineLabel = '检测中…';
let sharedAudio = null;
let audioUnlocked = false;

function getSharedAudio() {
  if (typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
    try {
      sharedAudio.playsInline = true;
      sharedAudio.setAttribute('playsinline', '');
      sharedAudio.setAttribute('webkit-playsinline', '');
    } catch (e) {}
  }
  return sharedAudio;
}

function unlockMobileAudio() {
  if (audioUnlocked) return;
  const a = getSharedAudio();
  if (!a) return;
  audioUnlocked = true;
  try {
    if (!a.src || a.paused) {
      a.muted = true;
      a.src = SILENT_WAV_URI;
      const p = a.play();
      if (p && p.then) {
        p.then(() => {
          try { a.pause(); a.muted = false; } catch (e) {}
        }).catch(() => {
          audioUnlocked = false;
          try { a.muted = false; } catch (e) {}
        });
      } else {
        a.muted = false;
      }
    }
  } catch (e) {
    audioUnlocked = false;
  }
}

if (typeof document !== 'undefined') {
  const onFirstGesture = () => {
    unlockMobileAudio();
    if (audioUnlocked) {
      document.removeEventListener('pointerdown', onFirstGesture, true);
      document.removeEventListener('touchstart', onFirstGesture, true);
      document.removeEventListener('click', onFirstGesture, true);
    }
  };
  document.addEventListener('pointerdown', onFirstGesture, true);
  document.addEventListener('touchstart', onFirstGesture, true);
  document.addEventListener('click', onFirstGesture, true);
}

function getCachedVoiceIds() {
  try {
    const raw = localStorage.getItem(CACHED_VOICES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : [];
  } catch (e) {
    return [];
  }
}

function rememberCachedVoice(voiceId) {
  if (!voiceId) return;
  try {
    const cur = getCachedVoiceIds();
    if (!cur.includes(voiceId)) {
      cur.unshift(voiceId);
      localStorage.setItem(CACHED_VOICES_KEY, JSON.stringify(cur.slice(0, 16)));
    }
  } catch (e) {}
}

function clearCachedVoiceIds() {
  try { localStorage.removeItem(CACHED_VOICES_KEY); } catch (e) {}
}

function readBlobAsArrayBuffer(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('读取文件片段失败'));
    reader.readAsArrayBuffer(blob);
  });
}

function getCloudTtsApi() {
  const custom = (getState().settings && getState().settings.cloudOrigin) || '';
  const base = (custom.trim() || DEFAULT_CLOUD_ORIGIN).replace(/\/+$/, '');
  return `${base}/api/tts`;
}

export function resetCloudProbe() {
  cloudTtsFailed = false;
  cloudTtsChecked = false;
  notifyStatus();
}
let genSeq = 0;
let activeAudio = null;
let activeAbort = null;
let browserVoices = [];
const memLru = new Map(); // cacheKey -> { url, size }
const statusListeners = new Set();
const speakingListeners = new Set();

// ---------- IndexedDB Persistent Audio Cache ----------
let dbPromise = null;
function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.blob : null);
      req.onerror = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}

async function idbPut(key, blob) {
  const db = await openDb();
  if (!db || !blob) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ key, blob, ts: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (e) { resolve(); }
  });
}

export async function clearClientAudioCache() {
  for (const entry of memLru.values()) {
    try { URL.revokeObjectURL(entry.url); } catch (e) {}
  }
  memLru.clear();
  const db = await openDb();
  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) { resolve(); }
    });
  }
  clearCachedVoiceIds();
  clientCacheCount = 0;
  if (localTtsAvailable) {
    try { await fetch('/api/tts/clear-cache', { method: 'POST' }); } catch (e) {}
    await probeCapabilities();
  } else {
    notifyStatus();
  }
}

export async function refreshClientAudioStatus() {
  clientCacheCount = await getClientAudioCacheCount();
  notifyStatus();
  return clientCacheCount;
}

export async function getClientAudioCacheCount() {
  const db = await openDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    } catch (e) { resolve(0); }
  });
}

const NATIVE_RATE_PRESETS = [
  { mult: 0.7, param: '-30%' },
  { mult: 0.75, param: '-25%' },
  { mult: 0.8, param: '-20%' },
  { mult: 0.85, param: '-15%' },
  { mult: 0.9, param: '-10%' },
  { mult: 1.0, param: '+0%' },
  { mult: 1.1, param: '+10%' },
  { mult: 1.15, param: '+15%' },
  { mult: 1.2, param: '+20%' },
  { mult: 1.25, param: '+25%' }
];

function resolveNativeRate(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || (r >= 0.97 && r <= 1.03)) return { mult: 1.0, param: '+0%' };
  let best = NATIVE_RATE_PRESETS[5];
  let bestDiff = Infinity;
  for (const p of NATIVE_RATE_PRESETS) {
    const d = Math.abs(p.mult - r);
    if (d < bestDiff) { bestDiff = d; best = p; }
  }
  return best;
}

function neuralCacheKey(voiceId, text, rateParam = '+0%') {
  return rateParam && rateParam !== '+0%'
    ? `neural::${voiceId}::${rateParam}::${text}`
    : `neural::${voiceId}::${text}`;
}

export async function countCachedNeuralTexts(texts = [], opts = {}) {
  const seen = new Set();
  const keys = [];
  let resolvedVoice = 'en-US-AvaNeural';
  for (const raw of texts) {
    const rawStr = typeof raw === 'object' && raw ? (raw.text || raw.headword || raw.en || '') : raw;
    const text = normalizeSpeechText(rawStr);
    if (!text) continue;
    const itemOpts = typeof raw === 'object' && raw && raw.voiceId ? Object.assign({}, opts, { voiceId: raw.voiceId }) : opts;
    const { voiceId } = resolveVoiceAndAccent(itemOpts);
    const { param: rateParam } = resolveNativeRate(
      (typeof raw === 'object' && raw && raw.rate != null) ? raw.rate : opts.rate
    );
    resolvedVoice = voiceId;
    const key = neuralCacheKey(voiceId, text, rateParam);
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push({ key, text, voiceId, rateParam });
  }
  if (!keys.length) return { cached: 0, total: 0, voiceId: resolvedVoice };
  let cached = 0;
  const fallbackVoices = getCachedVoiceIds();
  for (const item of keys) {
    if (memLru.has(item.key)) { cached++; continue; }
    const b = await idbGet(item.key);
    if (b) { cached++; continue; }
    // Fall back to +0% clip if present (keeps offline .vpack readiness accurate)
    let hit = false;
    if (item.rateParam !== '+0%') {
      const baseKey = neuralCacheKey(item.voiceId, item.text, '+0%');
      if (memLru.has(baseKey) || await idbGet(baseKey)) hit = true;
    }
    if (!hit) {
      for (const fv of fallbackVoices) {
        if (fv === item.voiceId) continue;
        const fk = neuralCacheKey(fv, item.text, '+0%');
        if (memLru.has(fk) || await idbGet(fk)) { hit = true; break; }
      }
    }
    if (hit) cached++;
  }
  return { cached, total: keys.length, voiceId: resolvedVoice };
}

function putMemLru(key, blob) {
  if (memLru.has(key)) {
    const existing = memLru.get(key);
    memLru.delete(key);
    memLru.set(key, existing);
    return existing.url;
  }
  while (memLru.size >= MAX_MEM_LRU) {
    const oldestKey = memLru.keys().next().value;
    const oldest = memLru.get(oldestKey);
    memLru.delete(oldestKey);
    if (oldest) { try { URL.revokeObjectURL(oldest.url); } catch (e) {} }
  }
  const url = URL.createObjectURL(blob);
  memLru.set(key, { url, size: blob.size || 0 });
  return url;
}

// ---------- Text Normalization for Crystal-Clear Speech ----------
const SHIPPING_ABBR_SPEAK = {
  'B/L': 'B L',
  'L/C': 'L C',
  'T/T': 'T T',
  'D/O': 'D O',
  'S/O': 'S O',
  'C/O': 'C O',
  'A/C': 'A C',
  'N/A': 'N A'
};

export function normalizeSpeechText(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  if (SHIPPING_ABBR_SPEAK[text.toUpperCase()]) return SHIPPING_ABBR_SPEAK[text.toUpperCase()];
  // "RA(research assistant)" -> "R A, research assistant"
  text = text.replace(/^([A-Z]{2,4})\(([^)]+)\)$/i, '$1, $2');
  // Replace slashes between short words nicely ("too small / too big" -> "too small, or too big")
  text = text.replace(/\s*\/\s*/g, ', ');
  // Clean ellipses
  text = text.replace(/\.{3,}|…+/g, ', ');
  return text.replace(/\s+/g, ' ').trim();
}

function isSingleWord(text) {
  return /^[a-zA-Z][a-zA-Z'\-]{0,36}$/.test(text);
}

// ---------- Voice Selection & Capability Detection ----------
function refreshBrowserVoices() {
  if (typeof speechSynthesis === 'undefined') { browserVoices = []; return; }
  try { browserVoices = speechSynthesis.getVoices() || []; } catch (e) { browserVoices = []; }
}

if (typeof speechSynthesis !== 'undefined') {
  refreshBrowserVoices();
  try { speechSynthesis.onvoiceschanged = refreshBrowserVoices; } catch (e) {}
}

function scoreBrowserVoice(v, targetAccent) {
  const name = (v.name || '').toLowerCase();
  const lang = (v.lang || '').replace('_', '-').toLowerCase();
  const target = (targetAccent || 'en-US').toLowerCase();

  let score = 0;
  if (lang === target) score += 60;
  else if (lang.startsWith(target.slice(0, 2))) score += 25;
  else return -1000;

  // Prefer genuine Neural / Natural / Online / Google / Apple high-quality voices
  if (name.includes('natural')) score += 130;
  if (name.includes('neural')) score += 120;
  if (name.includes('online')) score += 100;
  if (name.includes('ava') || name.includes('aria') || name.includes('andrew') || name.includes('emma') || name.includes('sonia') || name.includes('ryan')) score += 45;
  if (name.includes('google us english') || name.includes('google uk english')) score += 95;
  if (name.includes('samantha') || name.includes('daniel') || name.includes('karen') || name.includes('serena') || name.includes('alex')) score += 80;

  // Strongly penalize ancient robotic SAPI5 / eSpeak voices!
  if (name.includes('david') || name.includes('zira') || name.includes('mark') || name.includes('hazel') || name.includes('george') || name.includes('susan')) score -= 85;
  if (name.includes('espeak') || name.includes('compact') || name.includes('chinese') || name.includes('xiao')) score -= 120;

  return score;
}

export function pickBestBrowserVoice(targetAccent = 'en-US') {
  if (!browserVoices.length) refreshBrowserVoices();
  let best = null;
  let bestScore = -999;
  for (const v of browserVoices) {
    const sc = scoreBrowserVoice(v, targetAccent);
    if (sc > bestScore) {
      bestScore = sc;
      best = v;
    }
  }
  return best;
}

export function resolveVoiceAndAccent(opts = {}) {
  const settings = getState().settings || {};
  let accent = opts.accent || settings.accent || 'en-US';
  if (accent === 'auto-exam') {
    accent = (opts.examType === 'ielts' || opts.bookId === 'wanglu') ? 'en-GB' : 'en-US';
  }
  if (accent !== 'en-GB' && accent !== 'en-US') accent = 'en-US';

  let voiceId = opts.voiceId;
  if (!voiceId) {
    if (accent === 'en-GB') {
      voiceId = settings.ukVoiceId || 'en-GB-SoniaNeural';
    } else {
      const configured = settings.voiceId || 'en-US-AvaNeural';
      voiceId = configured.startsWith('en-US') ? configured : 'en-US-AvaNeural';
    }
  }
  return { accent, voiceId };
}

function notifyStatus() {
  const info = getVoiceStatus();
  statusListeners.forEach((fn) => { try { fn(info); } catch (e) {} });
}

function notifySpeaking(wid, active) {
  speakingListeners.forEach((fn) => { try { fn(wid, active); } catch (e) {} });
}

export function onVoiceStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

export function onSpeakingChange(fn) {
  speakingListeners.add(fn);
  return () => speakingListeners.delete(fn);
}

export function getVoiceStatus() {
  const settings = getState().settings || {};
  const eng = settings.voiceEngine || 'auto';
  const offlineReady = localTtsAvailable || clientCacheCount > 0;
  let label = activeEngineLabel;
  if (eng === 'browser') label = '浏览器优选语音';
  else if (eng === 'dict') label = '词典原声 + 神经语音';
  else if (localTtsAvailable) label = '微软神经语音 · 本地高清';
  else if (clientCacheCount > 0) label = `离线神经语音 · ${clientCacheCount} 词`;
  else if (!cloudTtsFailed) label = '神经语音 + 词典原声';
  else label = '词典真人原声';
  return {
    localTtsAvailable,
    localCacheStats,
    clientCacheCount,
    offlineReady,
    lanUrls: lanUrls.slice(),
    cloudTtsAvailable: !cloudTtsFailed,
    engine: eng,
    label
  };
}

export async function probeCapabilities() {
  if (typeof location === 'undefined' || location.protocol === 'file:') {
    localTtsAvailable = false;
    activeEngineLabel = '词典原声';
    notifyStatus();
    return getVoiceStatus();
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch('/api/health', { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    if (res.ok) {
      const j = await res.json();
      localTtsAvailable = !!(j && j.ok && j.tts);
      localCacheStats = { files: j.cacheFiles || 0, bytes: j.cacheBytes || 0 };
      lanUrls = Array.isArray(j.lanUrls) ? j.lanUrls : [];
      activeEngineLabel = localTtsAvailable ? '微软神经语音 · 本地高清' : '词典原声';
    }
  } catch (e) {
    localTtsAvailable = false;
    lanUrls = [];
    activeEngineLabel = '神经语音 + 词典原声';
  }
  notifyStatus();
  getClientAudioCacheCount().then((cnt) => {
    clientCacheCount = cnt;
    notifyStatus();
  }).catch(() => {});

  // Fast background reachability check for cloud /api/tts when not running local server
  // so mainland China users without VPN fall back to Youdao (0.27s) with zero freeze!
  if (!localTtsAvailable && !cloudTtsChecked) {
    cloudTtsChecked = true;
    fetchWithTimeout(`${getCloudTtsApi()}?text=ok&voice=en-US-AvaNeural`, 1800, null)
      .then(() => {
        cloudTtsFailed = false;
        notifyStatus();
      })
      .catch(() => {
        cloudTtsFailed = true;
        notifyStatus();
      });
  }
  return getVoiceStatus();
}

// ---------- Audio Fetch & Playback Core ----------
async function fetchWithTimeout(url, ms, signal) {
  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob || blob.size < 256) throw new Error('Empty audio blob');
    return blob;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

async function findCachedFallbackVoice(text, primaryVoiceId) {
  const accentPrefix = String(primaryVoiceId || 'en-US').slice(0, 5);
  const candidates = [];
  const add = (v) => {
    if (v && v !== primaryVoiceId && !candidates.includes(v)) candidates.push(v);
  };
  const stored = getCachedVoiceIds();
  stored.filter((v) => v.startsWith(accentPrefix)).forEach(add);
  stored.forEach(add);
  add('en-US-AvaNeural');
  add('en-US-AndrewNeural');
  add('en-GB-SoniaNeural');
  add('en-GB-RyanNeural');

  for (const v of candidates) {
    const k = `neural::${v}::${text}`;
    if (memLru.has(k)) return { url: memLru.get(k).url, source: 'cache-fallback' };
    const b = await idbGet(k);
    if (b) {
      rememberCachedVoice(v);
      return { url: putMemLru(k, b), source: 'idb-fallback' };
    }
  }
  return null;
}

async function getNeuralBlob(text, voiceId, signal, rateParam = '+0%') {
  const key = neuralCacheKey(voiceId, text, rateParam);
  if (memLru.has(key)) return { url: memLru.get(key).url, source: 'cache', nativeRated: true };

  const cachedBlob = await idbGet(key);
  if (cachedBlob) {
    return { url: putMemLru(key, cachedBlob), source: 'idb', nativeRated: true };
  }

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const tryBaseFallback = async () => {
    if (rateParam !== '+0%') {
      const baseKey = neuralCacheKey(voiceId, text, '+0%');
      if (memLru.has(baseKey)) return { url: memLru.get(baseKey).url, source: 'cache-base', nativeRated: false };
      const baseBlob = await idbGet(baseKey);
      if (baseBlob) return { url: putMemLru(baseKey, baseBlob), source: 'idb-base', nativeRated: false };
    }
    const fb = await findCachedFallbackVoice(text, voiceId);
    return fb ? { url: fb.url, source: fb.source, nativeRated: false } : null;
  };

  if (!localTtsAvailable && (isOffline || cloudTtsFailed)) {
    const fb = await tryBaseFallback();
    if (fb) return fb;
  }

  const rateQs = rateParam && rateParam !== '+0%' ? `&rate=${encodeURIComponent(rateParam)}` : '';

  // Try local server.py /api/tts first
  if (localTtsAvailable) {
    try {
      const url = `/api/tts?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voiceId)}${rateQs}`;
      const blob = await fetchWithTimeout(url, 8000, signal);
      idbPut(key, blob);
      rememberCachedVoice(voiceId);
      return { url: putMemLru(key, blob), source: 'local-neural', nativeRated: true };
    } catch (e) {
      if (e.name === 'AbortError' && signal && signal.aborted) throw e;
    }
  }

  // Try Cloud /api/tts if not on localhost or local failed
  if (!cloudTtsFailed && !isOffline) {
    try {
      const url = `${getCloudTtsApi()}?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voiceId)}${rateQs}`;
      const blob = await fetchWithTimeout(url, 3500, signal);
      idbPut(key, blob);
      rememberCachedVoice(voiceId);
      return { url: putMemLru(key, blob), source: 'cloud-neural', nativeRated: true };
    } catch (e) {
      if (e.name === 'AbortError' && signal && signal.aborted) throw e;
      cloudTtsFailed = true;
      notifyStatus();
    }
  }

  return await tryBaseFallback();
}

function youdaoUrl(text, accent) {
  const type = accent === 'en-GB' ? 1 : 2;
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=${type}`;
}

function playAudioUrl(url, rate, mySeq) {
  return new Promise((resolve, reject) => {
    if (mySeq !== genSeq) { resolve(false); return; }
    const a = getSharedAudio() || new Audio();
    activeAudio = a;
    try {
      a.onended = null;
      a.onerror = null;
      a.pause();
      a.muted = false;
      a.src = url;
      a.preload = 'auto';
    } catch (e) {}
    try {
      a.preservesPitch = true;
      a.mozPreservesPitch = true;
      a.webkitPreservesPitch = true;
    } catch (e) {}
    try { a.playbackRate = clamp(rate, 0.5, 2.0); } catch (e) {}

    let settled = false;
    const finish = (ok, err) => {
      if (settled) return;
      settled = true;
      a.onended = null;
      a.onerror = null;
      if (activeAudio === a) activeAudio = null;
      if (ok) resolve(true);
      else reject(err || new Error('Audio playback error'));
    };

    a.onended = () => finish(true);
    a.onerror = () => finish(false, new Error('Audio load/decode failed'));

    const p = a.play();
    if (p && p.catch) {
      p.catch((err) => finish(false, err));
    }
  });
}

function playBrowserTts(text, accent, rate, mySeq) {
  return new Promise((resolve, reject) => {
    if (mySeq !== genSeq) { resolve(false); return; }
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') {
      reject(new Error('Web Speech API unavailable'));
      return;
    }
    try { speechSynthesis.cancel(); } catch (e) {}

    const u = new SpeechSynthesisUtterance(text);
    u.lang = accent;
    u.rate = clamp(rate, 0.5, 2.0);
    const v = pickBestBrowserVoice(accent);
    if (v) u.voice = v;

    let settled = false;
    let started = false;
    let resumeTimer = null;
    const cleanup = () => { if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = null; } };
    const finish = (ok, err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) resolve(true);
      else reject(err || new Error('Browser TTS failed'));
    };

    u.onstart = () => { started = true; };
    u.onend = () => finish(true);
    u.onerror = () => finish(false, new Error('Browser TTS error'));

    try {
      speechSynthesis.speak(u);
      try { speechSynthesis.resume(); } catch (e) {}
    } catch (e) {
      finish(false, e);
      return;
    }

    // Chrome/Edge long-utterance keepalive
    resumeTimer = setInterval(() => {
      if (mySeq !== genSeq || settled) { cleanup(); return; }
      try { speechSynthesis.resume(); } catch (e) {}
    }, 1000);

    // Timeout if TTS silently refuses to start
    setTimeout(() => {
      if (!settled && !started && mySeq === genSeq) {
        try { speechSynthesis.cancel(); } catch (e) {}
        finish(false, new Error('Browser TTS start timeout'));
      }
    }, 2200);
  });
}

export function stopSpeech() {
  genSeq++;
  if (activeAbort) {
    try { activeAbort.abort(); } catch (e) {}
    activeAbort = null;
  }
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch (e) {}
    activeAudio = null;
  }
  try {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  } catch (e) {}
  notifySpeaking(null, false);
}

/**
 * Primary speech entry point.
 * Returns a Promise<boolean> that resolves when playback finishes (or is superseded).
 */
export async function speak(rawText, opts = {}) {
  const text = normalizeSpeechText(rawText);
  if (!text) return false;

  stopSpeech();
  const mySeq = genSeq;
  const ctrl = new AbortController();
  activeAbort = ctrl;

  const settings = getState().settings || {};
  const engine = opts.engine || settings.voiceEngine || 'auto';
  const rate = opts.rate != null ? opts.rate : (settings.ttsRate || 0.95);
  const { accent, voiceId } = resolveVoiceAndAccent(opts);
  const wid = opts.wid || null;

  notifySpeaking(wid, true);

  const { mult: nativeMult, param: rateParam } = resolveNativeRate(rate);

  const tryNeural = async () => {
    const clip = await getNeuralBlob(text, voiceId, ctrl.signal, rateParam);
    if (!clip || mySeq !== genSeq) return false;
    const audioRate = clip.nativeRated
      ? (Math.abs(rate - nativeMult) < 0.015 ? 1.0 : clamp(rate / nativeMult, 0.85, 1.15))
      : rate;
    await playAudioUrl(clip.url, audioRate, mySeq);
    return true;
  };

  const tryYoudao = async () => {
    if (mySeq !== genSeq) return false;
    try {
      await playAudioUrl(youdaoUrl(text, accent), rate, mySeq);
      return true;
    } catch (e) {
      // Try alternate accent on Youdao before giving up
      const alt = accent === 'en-GB' ? 'en-US' : 'en-GB';
      await playAudioUrl(youdaoUrl(text, alt), rate, mySeq);
      return true;
    }
  };

  const tryBrowser = async () => {
    if (mySeq !== genSeq) return false;
    await playBrowserTts(text, accent, rate, mySeq);
    return true;
  };

  let played = false;
  const pipeline = [];
  if (engine === 'browser') {
    pipeline.push(tryBrowser, tryYoudao);
  } else if (engine === 'dict') {
    if (isSingleWord(text)) pipeline.push(tryYoudao, tryNeural, tryBrowser);
    else pipeline.push(tryNeural, tryYoudao, tryBrowser);
  } else {
    // 'auto' & 'neural': Studio Microsoft Neural TTS first -> Youdao human audio -> Smart Browser Natural TTS
    pipeline.push(tryNeural, tryYoudao, tryBrowser);
  }

  for (const step of pipeline) {
    if (mySeq !== genSeq) break;
    try {
      const ok = await step();
      if (ok) { played = true; break; }
    } catch (e) {
      if (mySeq !== genSeq) break;
    }
  }

  if (mySeq === genSeq) {
    notifySpeaking(wid, false);
    if (typeof opts.onend === 'function') {
      try { opts.onend(played); } catch (e) {}
    }
  }
  return played;
}

export function speakWord(word, opts = {}) {
  if (!word) return Promise.resolve(false);
  const text = word.headword || word.en || '';
  return speak(text, Object.assign({
    wid: word.id || null,
    examType: word.examType,
    bookId: word.bookId
  }, opts));
}

/**
 * Prefetch upcoming words/sentences so continuous listening & flashcards have 0ms delay!
 */
export function preloadItems(items = [], opts = {}) {
  if (!items || !items.length) return;
  const settings = getState().settings || {};
  if ((settings.voiceEngine || 'auto') === 'browser') return;

  const prepared = [];
  for (const raw of items.slice(0, 6)) {
    const text = normalizeSpeechText(typeof raw === 'string' ? raw : (raw.text || raw.headword || raw.en || ''));
    if (!text) continue;
    const { voiceId } = resolveVoiceAndAccent(
      typeof raw === 'object' && raw
        ? Object.assign({}, opts, { examType: raw.examType, bookId: raw.bookId, voiceId: raw.voiceId || opts.voiceId })
        : opts
    );
    const { param: rateParam } = resolveNativeRate(
      (typeof raw === 'object' && raw && raw.rate != null) ? raw.rate : opts.rate
    );
    prepared.push({ text, voice: voiceId, rate: rateParam });
  }
  if (!prepared.length) return;

  // 1. Kick off server-side parallel pre-synthesis when local edge-tts is running
  if (localTtsAvailable) {
    fetch('/api/tts/prefetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: prepared })
    }).catch(() => {});

    // Also pull the next 2 directly into client IndexedDB/LRU cache
    prepared.slice(0, 2).forEach((it) => {
      const key = neuralCacheKey(it.voice, it.text, it.rate);
      if (!memLru.has(key)) {
        getNeuralBlob(it.text, it.voice, null, it.rate).catch(() => {});
      }
    });
  }
}

/**
 * Batch pre-cache a unit's Microsoft Neural TTS audio into IndexedDB
 * so the user gets 100% Neural TTS offline / without VPN!
 */
export async function cacheWordsNeuralAudio(words = [], opts = {}, onProgress = null, signal = null) {
  const tasks = [];
  const seenKeys = new Set();

  for (const w of words) {
    const raw = typeof w === 'string' ? w : (w && (w.text || w.headword || w.en));
    const text = normalizeSpeechText(raw);
    if (!text) continue;
    const { voiceId } = resolveVoiceAndAccent(
      typeof w === 'object' && w
        ? Object.assign({}, opts, { examType: w.examType, bookId: w.bookId, voiceId: w.voiceId || opts.voiceId })
        : opts
    );
    const { param: rateParam } = resolveNativeRate(
      (typeof w === 'object' && w && w.rate != null) ? w.rate : opts.rate
    );
    const key = neuralCacheKey(voiceId, text, rateParam);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    tasks.push({ key, text, voiceId, rateParam });
  }

  const total = tasks.length;
  let done = 0;
  let newlyCached = 0;
  let skipped = 0;
  let failed = 0;

  if (!total) return { total: 0, newlyCached: 0, skipped: 0, failed: 0, aborted: false, unavailable: false };
  if (!localTtsAvailable && cloudTtsFailed) {
    return { total, newlyCached: 0, skipped: 0, failed: total, aborted: false, unavailable: true };
  }

  const emit = () => {
    if (onProgress) {
      try { onProgress({ done, total, newlyCached, skipped, failed }); } catch (e) {}
    }
  };
  emit();

  let cursor = 0;
  const worker = async () => {
    while (cursor < tasks.length) {
      if (signal && signal.aborted) return;
      const item = tasks[cursor++];
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        if (signal && signal.aborted) return;
        try {
          const existing = await idbGet(item.key);
          if (existing) {
            skipped++;
            ok = true;
          } else {
            const base = localTtsAvailable ? '/api/tts' : getCloudTtsApi();
            const rateQs = item.rateParam && item.rateParam !== '+0%' ? `&rate=${encodeURIComponent(item.rateParam)}` : '';
            const url = `${base}?text=${encodeURIComponent(item.text)}&voice=${encodeURIComponent(item.voiceId)}${rateQs}`;
            const blob = await fetchWithTimeout(url, localTtsAvailable ? 15000 : 7000, signal);
            await idbPut(item.key, blob);
            newlyCached++;
            ok = true;
          }
        } catch (e) {
          if (e && e.name === 'AbortError' && signal && signal.aborted) return;
          if (attempt === 1) failed++;
        }
      }
      done++;
      emit();
    }
  };

  const concurrency = Math.min(localTtsAvailable ? 6 : 3, tasks.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return {
    total,
    newlyCached,
    skipped,
    failed,
    aborted: !!(signal && signal.aborted),
    unavailable: false
  };
}

/**
 * Stream-import an offline Neural Voice Pack (.vpack) into IndexedDB.
 * Binary format: "VPK1" (4B) + headerLen uint32LE (4B) + UTF-8 JSON header + concatenated MP3 blobs.
 */
export async function importVoicePackFile(file, onProgress = null) {
  if (!file) throw new Error('未选择文件');
  const db = await openDb();
  if (!db) throw new Error('当前浏览器不支持 IndexedDB 离线语音存储');

  if (file.size < 16) throw new Error('离线语音包文件损坏或为空');
  const prefixBuf = await readBlobAsArrayBuffer(file.slice(0, 8));
  const prefixBytes = new Uint8Array(prefixBuf);
  const magic = String.fromCharCode(prefixBytes[0], prefixBytes[1], prefixBytes[2], prefixBytes[3]);
  if (magic !== 'VPK1') throw new Error('不是有效的 .vpack 离线语音包文件');

  const headerLen = new DataView(prefixBuf).getUint32(4, true);
  if (headerLen <= 0 || headerLen > 20 * 1024 * 1024 || 8 + headerLen > file.size) {
    throw new Error('语音包文件头格式异常');
  }

  const headerBuf = await readBlobAsArrayBuffer(file.slice(8, 8 + headerLen));
  const headerText = new TextDecoder('utf-8').decode(headerBuf);
  const header = JSON.parse(headerText);
  const voice = String(header.voice || 'en-US-AvaNeural');
  const book = String(header.book || '');
  const entries = Array.isArray(header.entries) ? header.entries : [];
  const total = entries.length;
  if (!total) throw new Error('语音包中没有可导入的音频');

  let offset = 8 + headerLen;
  let imported = 0;
  const BATCH = 100;

  for (let i = 0; i < total; i += BATCH) {
    const chunkEntries = entries.slice(i, i + BATCH);
    let batchBytes = 0;
    for (let j = 0; j < chunkEntries.length; j++) {
      batchBytes += Number(chunkEntries[j][1]) || 0;
    }
    if (offset + batchBytes > file.size) {
      throw new Error('语音包数据不完整，请重新传输后再导入');
    }

    const sliceBuf = await readBlobAsArrayBuffer(file.slice(offset, offset + batchBytes));
    offset += batchBytes;

    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      let innerPos = 0;
      const now = Date.now();
      for (let j = 0; j < chunkEntries.length; j++) {
        const text = String(chunkEntries[j][0] || '');
        const len = Number(chunkEntries[j][1]) || 0;
        const sub = sliceBuf.slice(innerPos, innerPos + len);
        innerPos += len;
        if (text && len > 0) {
          const blob = new Blob([sub], { type: 'audio/mpeg' });
          store.put({ key: `neural::${voice}::${text}`, blob, ts: now });
          imported++;
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('写入手机离线存储失败'));
    });

    if (onProgress) {
      try { onProgress({ done: Math.min(i + chunkEntries.length, total), total, imported }); } catch (e) {}
    }
  }

  rememberCachedVoice(voice);
  clientCacheCount = await getClientAudioCacheCount();
  notifyStatus();
  return { voice, book, total, imported };
}
