// ============================================================
// Standalone Section: 雅思听力精听填空 v5.2 (#/listening)
// Matches CET-6 Listening Studio's beginner-friendly methodology across all 5,873 Wanglu words:
// - Stage 0 (s0): 10-word Auditory Snowball (read-aloud -> shuffled blind quiz -> recycle misses)
// - Stage 1 (s1, default): Listen & Pick Word (4 English choices, zero spelling pressure!)
// - Stage 2 (s2): Hint-Assisted Blank Spelling (first-letter/length + optional Chinese hint)
// - Diag (diag): 5-min 15-question 3-dimension diagnostic + personalized Rx + history
// + Native neural slow prosody (0.8x default) + Word->Chunk->Sentence bridge + Ear-Blind Deck
// ============================================================

import { getWord, isWangluGreen, toggleWangluGreen } from '../core/store.js';
import {
  speak, stopSpeech, preloadItems, cacheWordsNeuralAudio, countCachedNeuralTexts
} from '../core/speech.js';
import { esc } from '../core/utils.js';
import { toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const STATS_KEY = 'vocab_pro_listening_v1';
const EARBLIND_KEY = 'vocab_pro_listening_earblind_v1';
const DIAG_KEY = 'vocab_pro_listening_diag_v1';

const SPEED_OPTIONS = [
  { v: 0.7, label: '0.7x（极慢精听）' },
  { v: 0.75, label: '0.75x（慢速）' },
  { v: 0.8, label: '0.8x（基础推荐）' },
  { v: 0.9, label: '0.9x（接近真题）' },
  { v: 1.0, label: '1.0x（正常语速）' },
  { v: 1.15, label: '1.15x（考场提速）' }
];

const CHUNK_FUNC_WORDS = new Set([
  'a', 'an', 'the', 'to', 'in', 'at', 'on', 'of', 'for', 'with', 'from', 'about',
  'be', 'is', 'are', 'was', 'were', 'very', 'so', 'too', 'not', 'no', 'my', 'your',
  'his', 'her', 'our', 'their', 'this', 'that', 'take', 'make', 'give', 'get',
  'have', 'keep', 'feel', 'look', 'stay', 'become', 'more', 'most', 'up', 'out',
  'down', 'off', 'back', 'into', 'over', 'through', 'by', 'as', 'it'
]);

const lstState = {
  chapterId: 'ch3',
  unitId: 'wanglu_3_2',
  stage: 's1',              // 's0' | 's1' (default) | 's2' | 'diag'
  orderMode: 'shuffle',     // 'shuffle' (DEFAULT) | 'original'
  scope: 'all',             // 'all' | '20' | '30' | '50' | 'weak' | 'earblind'
  promptView: 'script',     // 'script' (default beginner-friendly) | 'note'
  showZhHint: true,         // Show Chinese sentence meaning before answering
  spellHint: true,          // First-letter + length hint in Stage 2
  accent: 'us',             // 'us' (default) | 'uk' | 'alt'
  rate: 0.8,                // Native neural slow default
  autoPlay: true,
  loopOne: false,
  peekTranscript: false,
  stepPhase: 1,             // 1: 盲听 | 2: 看原文跟听 | 3: 关字幕复听
  deck: [],
  deckKey: '',
  idx: 0,
  inputVal: '',
  checked: false,
  isRight: false,
  results: {},              // { [deckIdx]: { input?, picked?, ok } }
  s1OptionsMap: {},         // { [deckIdx]: [{ text, zh, ok }, ...] }
  playSeq: 0,
  playTimer: null,
  caching: false,
  cacheCtrl: null,
  cacheDone: 0,
  cacheTotal: 0,
  // Stage 0: 10-word Auditory Snowball
  sbGroup: 0,               // 0..N | 'random' | 'earblind'
  sbKey: '',
  sbPhase: 'learn',         // 'learn' | 'quiz' | 'done'
  sbItems: [],
  sbLearnIdx: 0,
  sbQueue: [],
  sbCleared: {},
  sbMissed: {},
  sbRecycled: 0,
  sbCurOpts: null,
  sbFeedback: null,
  // 5-Min Diagnostic
  diagStatus: 'idle',       // 'idle' | 'running' | 'report'
  diagRate: 0.85,
  diagItems: [],
  diagIdx: 0,
  diagAnswers: []
};

function getData() { return (typeof window !== 'undefined' && window.WANGLU_LISTENING_DATA) || null; }
function reEsc(s) { return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function shuffleArray(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

function resolveAccent(idx = 0) {
  if (lstState.accent === 'uk') return 'en-GB';
  if (lstState.accent === 'alt') return idx % 2 === 0 ? 'en-US' : 'en-GB';
  return 'en-US';
}

function accentLabel() {
  if (lstState.accent === 'uk') return '英音';
  if (lstState.accent === 'alt') return '美英交替';
  return '美音';
}

function getWordZh(wid) {
  const w = getWord(wid);
  if (!w || !Array.isArray(w.senses) || !w.senses.length) return '';
  return w.senses.map((s) => s.meaning).filter(Boolean).slice(0, 2).join('；').slice(0, 28);
}

function getWordHeadword(item) {
  const w = item && getWord(item.wid);
  return (w && w.headword) || (item && item.ans) || '';
}

// ---------- Persistent Stats, Ear-Blind Deck & Diagnostic History ----------
function loadStats() {
  try { return JSON.parse(localStorage.getItem(STATS_KEY) || '{}') || {}; } catch (e) { return {}; }
}

function saveWordResult(wid, ok) {
  if (!wid) return;
  const stats = loadStats();
  const prev = stats[wid] || { right: 0, wrong: 0, lastTs: 0 };
  stats[wid] = { right: (prev.right || 0) + (ok ? 1 : 0), wrong: (prev.wrong || 0) + (ok ? 0 : 1), lastOk: !!ok, lastTs: Date.now() };
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) {}
}

function loadEarBlind() {
  try {
    const obj = JSON.parse(localStorage.getItem(EARBLIND_KEY) || '{}');
    return obj && typeof obj === 'object' ? obj : {};
  } catch (e) { return {}; }
}
function saveEarBlind(map) { try { localStorage.setItem(EARBLIND_KEY, JSON.stringify(map || {})); } catch (e) {} }
function isEarBlind(wid) { return !!loadEarBlind()[wid]; }
function getEarBlindWids() {
  return Object.entries(loadEarBlind())
    .sort((a, b) => (b[1].misses - a[1].misses) || (b[1].lastSeen - a[1].lastSeen))
    .map(([wid]) => wid);
}
function markEarBlindMiss(wid) {
  if (!wid) return;
  const map = loadEarBlind();
  const prev = map[wid] || { misses: 0, hits: 0, addedAt: Date.now(), lastSeen: 0 };
  map[wid] = { misses: prev.misses + 1, hits: 0, addedAt: prev.addedAt, lastSeen: Date.now() };
  saveEarBlind(map);
}
function markEarBlindHit(wid) {
  if (!wid) return false;
  const map = loadEarBlind();
  if (!map[wid]) return false;
  const hits = (map[wid].hits || 0) + 1;
  if (hits >= 2) { delete map[wid]; saveEarBlind(map); return true; }
  map[wid].hits = hits; map[wid].lastSeen = Date.now();
  saveEarBlind(map); return false;
}
function toggleEarBlindManual(wid) {
  if (!wid) return false;
  const map = loadEarBlind();
  if (map[wid]) { delete map[wid]; saveEarBlind(map); return false; }
  map[wid] = { misses: 1, hits: 0, addedAt: Date.now(), lastSeen: Date.now() };
  saveEarBlind(map); return true;
}

function loadDiagHistory() {
  try {
    const arr = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function saveDiagRun(entry) {
  const hist = loadDiagHistory();
  hist.unshift(entry);
  try { localStorage.setItem(DIAG_KEY, JSON.stringify(hist.slice(0, 10))); } catch (e) {}
}

// ---------- Text & Answer Helpers ----------
function makeAnsRx(ans) {
  const target = String(ans || '').trim();
  if (!target) return null;
  const prefix = /^[a-zA-Z0-9]/.test(target) ? '\\b' : '';
  const suffix = /[a-zA-Z0-9]$/.test(target) ? '\\b' : '';
  return new RegExp(`${prefix}${reEsc(target)}${suffix}`, 'i');
}

function normalizeAns(str) {
  return String(str || '').trim().replace(/\s+/g, ' ').replace(/^[\s.,!?;:'"()\-]+|[\s.,!?;:'"()\-]+$/g, '').toLowerCase();
}

function checkAns(item, raw) {
  const userNorm = normalizeAns(raw);
  if (!userNorm) return false;
  if (userNorm === normalizeAns(item && item.ans)) return true;
  if (item && Array.isArray(item.accept)) return item.accept.some((a) => userNorm === normalizeAns(a));
  return false;
}

function formatNoteHtml(rawNote, item) {
  const hint = lstState.spellHint && item ? makeBlankHint(item.ans) : '______';
  return String(rawNote || '').split('______').map((p) => esc(p)).join(`<span class="c6-blank-slot">${esc(hint)}</span>`);
}

function makeBlankHint(ans) {
  const t = String(ans || '').trim();
  if (!t) return '______';
  if (t.includes(' ')) {
    return t.split(/\s+/).map((p) => (p.length <= 2 ? p : `${p[0]}${' _'.repeat(p.length - 1)}`)).join('  ');
  }
  return t.length <= 1 ? '_' : `${t[0]}${' _'.repeat(t.length - 1)}`;
}

function blankScript(rawScript, ans, withHint = true) {
  const text = String(rawScript || '');
  const rx = makeAnsRx(ans);
  if (!rx) return esc(text);
  const m = rx.exec(text);
  if (!m) return esc(text);
  const hint = withHint && lstState.spellHint ? makeBlankHint(m[0]) : '________';
  return `${esc(text.slice(0, m.index))}<span class="c6-blank-slot" title="${m[0].length} 字符">${esc(hint)}</span>${esc(text.slice(m.index + m[0].length))}`;
}

function highlightScript(rawScript, ans) {
  const text = String(rawScript || '');
  const rx = makeAnsRx(ans);
  if (!rx) return esc(text);
  const m = rx.exec(text);
  if (!m) return esc(text);
  return `${esc(text.slice(0, m.index))}<mark class="c6-kw">${esc(m[0])}</mark>${esc(text.slice(m.index + m[0].length))}`;
}

function extractBridgeChunk(rawScript, ans) {
  const script = String(rawScript || '').trim();
  const tokens = script.split(/\s+/).filter(Boolean);
  if (tokens.length <= 3) return script;
  const target = String(ans || '').trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z'-]/g, '');
  let ti = tokens.findIndex((t) => t.toLowerCase().replace(/[^a-z'-]/g, '') === target);
  if (ti < 0 && target.length >= 3) {
    ti = tokens.findIndex((t) => t.toLowerCase().replace(/[^a-z'-]/g, '').startsWith(target.slice(0, target.length - 1)));
  }
  if (ti < 0) return tokens.slice(0, Math.min(3, tokens.length)).join(' ');
  const clean = (w) => w.toLowerCase().replace(/[^a-z'-]/g, '');
  let l = ti; let r = ti;
  if (l > 0 && (CHUNK_FUNC_WORDS.has(clean(tokens[l - 1])) || r - l < 1)) l--;
  if (r < tokens.length - 1 && (r - l < 2 || CHUNK_FUNC_WORDS.has(clean(tokens[r + 1])))) r++;
  while (r - l + 1 > 4) { if (l < ti) l++; else r--; }
  if (r - l + 1 < 2) { if (r < tokens.length - 1) r++; else if (l > 0) l--; }
  return tokens.slice(l, r + 1).join(' ').replace(/[.,!?;:"'—-]+$/g, '');
}

// ---------- Data Pools & Distractors ----------
function getChapterUnits(chapterId) {
  const data = getData();
  if (!data) return [];
  const ch = (data.chapters || []).find((c) => c.id === chapterId);
  if (!ch || !ch.unitIds) return [];
  return ch.unitIds.map((uid) => data.units[uid]).filter(Boolean);
}

function getAllItemsMap() {
  const data = getData();
  const map = new Map();
  if (!data || !data.units) return map;
  Object.values(data.units).forEach((u) => {
    (u.items || []).forEach((it) => map.set(it.wid, { unitId: u.id, unitName: u.shortName || u.name, item: it }));
  });
  return map;
}

function getPoolItems(chapterId, unitId) {
  const units = getChapterUnits(chapterId);
  if (!units.length) return [];
  if (unitId === '__all__') {
    const out = [];
    units.forEach((u) => (u.items || []).forEach((item) => out.push({ unitId: u.id, unitName: u.shortName || u.name, item })));
    return out;
  }
  const u = units.find((x) => x.id === unitId) || units[0];
  return (u.items || []).map((item) => ({ unitId: u.id, unitName: u.shortName || u.name, item }));
}

function getGlobalFallbackPool() {
  const data = getData();
  const out = [];
  if (data && data.units) Object.values(data.units).forEach((u) => (u.items || []).forEach((it) => out.push(it)));
  return out;
}

function pickZhDistractors(targetWid, targetZh, localItems) {
  const seen = new Set([String(targetZh || '').trim()]);
  const out = [];
  const scan = (arr) => {
    for (let attempt = 0; attempt < Math.min(arr.length * 2, 120) && out.length < 3; attempt++) {
      const it = arr[Math.floor(Math.random() * arr.length)];
      if (!it || it.wid === targetWid) continue;
      const zh = getWordZh(it.wid);
      if (zh && !seen.has(zh)) { seen.add(zh); out.push(zh); }
    }
  };
  if (localItems && localItems.length >= 6) scan(localItems);
  if (out.length < 3) scan(getPoolItems(lstState.chapterId, '__all__').map((x) => x.item));
  if (out.length < 3) scan(getGlobalFallbackPool());
  return out.slice(0, 3);
}

function pickEnDistractors(targetItem, localPool) {
  const targetLow = normalizeAns(targetItem.ans);
  const seen = new Set([targetLow]);
  const out = [];
  const scan = (arr) => {
    for (let attempt = 0; attempt < Math.min(arr.length * 2, 120) && out.length < 3; attempt++) {
      const entry = arr[Math.floor(Math.random() * arr.length)];
      const it = entry && (entry.item || entry);
      if (!it || it.wid === targetItem.wid || !it.ans) continue;
      const key = normalizeAns(it.ans);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ text: it.ans, zh: getWordZh(it.wid), ok: false });
    }
  };
  if (localPool && localPool.length >= 6) scan(localPool);
  if (out.length < 3) scan(getPoolItems(lstState.chapterId, '__all__'));
  if (out.length < 3) scan(getGlobalFallbackPool());
  return out.slice(0, 3);
}

function getS1Choices(idx, entry) {
  if (!lstState.s1OptionsMap[idx]) {
    const it = entry.item;
    const dist = pickEnDistractors(it, lstState.deck);
    lstState.s1OptionsMap[idx] = shuffleArray([{ text: it.ans, zh: getWordZh(it.wid), ok: true }, ...dist]);
  }
  return lstState.s1OptionsMap[idx];
}

// ---------- Audio Playback (Native Prosody + Bridge + Loop) ----------
export function stopListeningPlayer() {
  lstState.playSeq++;
  if (lstState.playTimer) { clearTimeout(lstState.playTimer); lstState.playTimer = null; }
  stopSpeech();
}

function setBridgeBadge(text) {
  const el = document.getElementById('lstBridgeNow');
  if (el) el.textContent = text || '';
}

function scheduleNext(seq, ms, fn) {
  lstState.playTimer = setTimeout(() => {
    lstState.playTimer = null;
    if (seq !== lstState.playSeq) return;
    fn();
  }, ms);
}

function playSingleLine(text, accent, rateVal, wid, allowLoop = false) {
  if (!text) return;
  stopListeningPlayer();
  setBridgeBadge('');
  const seq = lstState.playSeq;
  speak(text, { accent, rate: rateVal, wid }).then(() => {
    if (seq !== lstState.playSeq) return;
    if (allowLoop && lstState.loopOne) scheduleNext(seq, 1200, () => playSingleLine(text, accent, rateVal, wid, true));
  });
}

function playBridgeSequence(item, accent, rateVal) {
  if (!item || !item.script) return;
  stopListeningPlayer();
  const seq = lstState.playSeq;
  const word = item.ans || getWordHeadword(item);
  const chunk = extractBridgeChunk(item.script, word);
  setBridgeBadge(`桥接播报 ① 单词：${word}`);
  speak(word, { accent, rate: rateVal, wid: item.wid }).then(() => {
    if (seq !== lstState.playSeq) return;
    scheduleNext(seq, 450, () => {
      setBridgeBadge(`桥接播报 ② 语块：${chunk}`);
      speak(chunk, { accent, rate: rateVal }).then(() => {
        if (seq !== lstState.playSeq) return;
        scheduleNext(seq, 550, () => {
          setBridgeBadge('桥接播报 ③ 完整句子');
          speak(item.script, { accent, rate: rateVal, wid: item.wid }).then(() => {
            if (seq === lstState.playSeq) setBridgeBadge('');
          });
        });
      });
    });
  });
}

function playCurrent(rateOverride = null) {
  if (lstState.stage === 's0') {
    const it = lstState.sbPhase === 'learn' ? lstState.sbItems[lstState.sbLearnIdx] : lstState.sbQueue[0];
    if (it) playSingleLine(getWordHeadword(it), resolveAccent(0), rateOverride != null ? rateOverride : lstState.rate, it.wid, false);
    return;
  }
  if (lstState.stage === 'diag') {
    const q = lstState.diagItems[lstState.diagIdx];
    if (!q) return;
    const r = rateOverride != null ? rateOverride : lstState.diagRate;
    const txt = q.part === 'A' ? getWordHeadword(q.item) : q.item.script;
    playSingleLine(txt, resolveAccent(lstState.diagIdx), r, q.item.wid, false);
    return;
  }
  const entry = lstState.deck[lstState.idx];
  if (entry && entry.item) {
    playSingleLine(entry.item.script, resolveAccent(lstState.idx), rateOverride != null ? rateOverride : lstState.rate, entry.item.wid, true);
  }
}

// ---------- Stage 0: 10-Word Auditory Snowball ----------
function initSnowball(forceGroup = null) {
  if (forceGroup !== null) lstState.sbGroup = forceGroup;
  let items = [];
  if (lstState.sbGroup === 'earblind') {
    const allMap = getAllItemsMap();
    items = getEarBlindWids().map((wid) => allMap.get(wid)?.item).filter(Boolean).slice(0, 10);
  } else {
    const pool = getPoolItems(lstState.chapterId, lstState.unitId).map((x) => x.item);
    if (lstState.sbGroup === 'random' || lstState.unitId === '__all__') {
      items = shuffleArray(pool).slice(0, 10);
    } else {
      const maxG = Math.max(0, Math.ceil(pool.length / 10) - 1);
      const g = Math.max(0, Math.min(maxG, Number(lstState.sbGroup) || 0));
      lstState.sbGroup = g;
      items = pool.slice(g * 10, g * 10 + 10);
    }
  }
  lstState.sbKey = `${lstState.chapterId}|${lstState.unitId}|${lstState.sbGroup}`;
  lstState.sbItems = items;
  lstState.sbLearnIdx = 0;
  lstState.sbPhase = 'learn';
  lstState.sbQueue = [];
  lstState.sbCleared = {};
  lstState.sbMissed = {};
  lstState.sbRecycled = 0;
  lstState.sbCurOpts = null;
  lstState.sbFeedback = null;
}

function buildSnowballOpts() {
  const head = lstState.sbQueue[0];
  if (!head) { lstState.sbCurOpts = null; return; }
  const zh = getWordZh(head.wid) || '常见词';
  const dist = pickZhDistractors(head.wid, zh, lstState.sbItems);
  lstState.sbCurOpts = shuffleArray([{ text: zh, ok: true }, ...dist.map((t) => ({ text: t, ok: false }))]);
}

function startSnowballQuiz() {
  lstState.sbPhase = 'quiz';
  lstState.sbQueue = shuffleArray(lstState.sbItems.slice());
  lstState.sbCleared = {};
  lstState.sbMissed = {};
  lstState.sbRecycled = 0;
  lstState.sbFeedback = null;
  buildSnowballOpts();
}

function answerSnowball(oi, skipped = false) {
  if (lstState.sbFeedback || !lstState.sbQueue.length) return;
  const item = lstState.sbQueue[0];
  const opts = lstState.sbCurOpts || [];
  const ok = !skipped && !!(opts[oi] && opts[oi].ok);
  let graduated = false;
  if (ok) { graduated = markEarBlindHit(item.wid); saveWordResult(item.wid, true); }
  else { markEarBlindMiss(item.wid); saveWordResult(item.wid, false); lstState.sbMissed[item.wid] = true; }
  lstState.sbFeedback = { picked: oi, ok, item, graduated, skipped };
  if (!ok) playSingleLine(getWordHeadword(item), resolveAccent(0), lstState.rate, item.wid, false);
}

function advanceSnowballFeedback() {
  const fb = lstState.sbFeedback;
  if (!fb) return;
  const item = lstState.sbQueue.shift();
  if (fb.ok) lstState.sbCleared[item.wid] = true;
  else {
    lstState.sbQueue.splice(Math.min(lstState.sbQueue.length, Math.max(1, 2)), 0, item);
    lstState.sbRecycled++;
  }
  lstState.sbFeedback = null;
  if (!lstState.sbQueue.length) { lstState.sbPhase = 'done'; lstState.sbCurOpts = null; }
  else {
    buildSnowballOpts();
    if (lstState.autoPlay) playSingleLine(getWordHeadword(lstState.sbQueue[0]), resolveAccent(0), lstState.rate, lstState.sbQueue[0].wid, false);
  }
}

// ---------- 5-Min Diagnostic Helpers ----------
function startDiagnostic() {
  const chPool = getPoolItems(lstState.chapterId, '__all__').map((x) => x.item);
  const pool = shuffleArray(chPool.length >= 15 ? chPool : getGlobalFallbackPool());
  const pick = pool.slice(0, 15);
  const partA = pick.slice(0, 5).map((item) => {
    const zh = getWordZh(item.wid) || '常见词';
    const dist = pickZhDistractors(item.wid, zh, pool);
    return { part: 'A', item, opts: shuffleArray([{ text: zh, ok: true }, ...dist.map((t) => ({ text: t, ok: false }))]) };
  });
  const partB = pick.slice(5, 10).map((item) => {
    const dist = pickEnDistractors(item, pool);
    return { part: 'B', item, opts: shuffleArray([{ text: item.ans, ok: true }, ...dist]) };
  });
  const partC = pick.slice(10, 15).map((item) => ({ part: 'C', item }));
  lstState.diagItems = [...partA, ...partB, ...partC];
  lstState.diagIdx = 0;
  lstState.diagAnswers = [];
  lstState.diagStatus = 'running';
}

function submitDiagChoice(oi, skipped = false) {
  const q = lstState.diagItems[lstState.diagIdx];
  if (!q) return;
  const ok = !skipped && !!(q.opts[oi] && q.opts[oi].ok);
  if (!ok) markEarBlindMiss(q.item.wid);
  lstState.diagAnswers.push({ part: q.part, ok, wid: q.item.wid });
  finishDiagStep();
}

function submitDiagSpell(skipped = false) {
  const q = lstState.diagItems[lstState.diagIdx];
  if (!q) return;
  const inp = document.getElementById('lstDiagSpellIn');
  const raw = skipped ? '' : (inp ? inp.value : '');
  const ok = !skipped && checkAns(q.item, raw);
  if (!ok) markEarBlindMiss(q.item.wid);
  lstState.diagAnswers.push({ part: 'C', ok, wid: q.item.wid });
  finishDiagStep();
}

function finishDiagStep() {
  stopListeningPlayer();
  if (lstState.diagIdx < lstState.diagItems.length - 1) lstState.diagIdx++;
  else {
    const scoreA = lstState.diagAnswers.filter((a) => a.part === 'A' && a.ok).length;
    const scoreB = lstState.diagAnswers.filter((a) => a.part === 'B' && a.ok).length;
    const scoreC = lstState.diagAnswers.filter((a) => a.part === 'C' && a.ok).length;
    saveDiagRun({ ts: Date.now(), rate: lstState.diagRate, scoreA, scoreB, scoreC, total: scoreA + scoreB + scoreC });
    lstState.diagStatus = 'report';
  }
}

// ---------- Standard Deck Builder ----------
function buildDeck(forceReshuffle = false) {
  const key = `${lstState.chapterId}|${lstState.unitId}|${lstState.stage}|${lstState.orderMode}|${lstState.scope}`;
  if (!forceReshuffle && lstState.deckKey === key && lstState.deck.length) return lstState.deck;

  let pool = getPoolItems(lstState.chapterId, lstState.unitId);
  const stats = loadStats();
  if (lstState.scope === 'earblind') {
    const ebSet = new Set(getEarBlindWids());
    const allMap = getAllItemsMap();
    pool = [...ebSet].map((wid) => allMap.get(wid)).filter(Boolean);
  } else if (lstState.scope === 'weak') {
    pool = pool.filter(({ item }) => {
      const s = stats[item.wid];
      return isWangluGreen(item.wid) || (s && s.wrong > 0 && s.lastOk === false);
    });
  }
  if (lstState.orderMode === 'shuffle' || lstState.scope === '20' || lstState.scope === '30' || lstState.scope === '50') {
    pool = shuffleArray(pool);
  }
  if (lstState.scope === '20' || lstState.scope === '30' || lstState.scope === '50') {
    pool = pool.slice(0, Number(lstState.scope));
  }

  lstState.deck = pool;
  lstState.deckKey = key;
  lstState.idx = 0;
  lstState.inputVal = '';
  lstState.checked = false;
  lstState.isRight = false;
  lstState.peekTranscript = false;
  lstState.stepPhase = 1;
  lstState.results = {};
  lstState.s1OptionsMap = {};
  return pool;
}

function refreshCacheStatusAsync() {
  const el = document.getElementById('lstCacheStat');
  if (!el) return;
  const scripts = lstState.deck.map((e) => e.item.script);
  if (!scripts.length) { el.textContent = '当前筛选无音频'; el.className = 'tag'; return; }
  const expectedKey = lstState.deckKey;
  const accent = lstState.accent === 'uk' ? 'en-GB' : 'en-US';
  countCachedNeuralTexts(scripts, { accent, rate: lstState.rate }).then((res) => {
    if (lstState.deckKey !== expectedKey) return;
    const node = document.getElementById('lstCacheStat');
    if (!node) return;
    if (res.cached >= res.total && res.total > 0) { node.textContent = `已全部离线缓存 ${res.cached}/${res.total} 句`; node.className = 'tag tag-green'; }
    else if (res.cached > 0) { node.textContent = `已缓存 ${res.cached}/${res.total} 句`; node.className = 'tag tag-blue'; }
    else { node.textContent = `尚未离线缓存 (0/${res.total} 句)`; node.className = 'tag'; }
  }).catch(() => {});
}

// ---------- Shared UI Blocks ----------
function renderStepsGuide(answered) {
  const p = answered ? Math.max(2, lstState.stepPhase) : lstState.stepPhase;
  const cls = (n) => (p === n ? 'active' : (p > n ? 'done' : ''));
  return `
    <div class="c6-steps-bar" aria-label="三遍精听步骤">
      <span class="c6-step ${cls(1)}">① ${lstState.rate}x 先听一遍</span>
      <span class="c6-step-arr">→</span>
      <span class="c6-step ${cls(2)}">② 看原文跟听</span>
      <span class="c6-step-arr">→</span>
      <span class="c6-step ${cls(3)}">③ 关字幕复听</span>
    </div>
  `;
}

function renderIntensiveHero() {
  return `
    <div class="ctx-audio-hero">
      <button class="btn btn-primary ctx-play-hero" type="button" id="lstPlayBtn" data-action="lst-play">
        ${uiIcon('volume', 16)} 播放${accentLabel()}原句 (R)
      </button>
      <button class="btn btn-sm btn-soft" type="button" data-action="lst-play-bridge" title="词→语块→原句三级桥接播放 (快捷键 B)">
        ${uiIcon('layers', 13)} 词→块→句 (B)
      </button>
      <button class="btn btn-sm" type="button" data-action="lst-play-slow" title="0.7x 极慢重听 (快捷键 S)">
        0.7x 慢听 (S)
      </button>
      <button class="btn btn-sm ${lstState.peekTranscript ? 'btn-primary' : ''}" type="button" data-action="lst-toggle-peek" title="看原文跟听 / 关字幕复听 (快捷键 H)">
        ${uiIcon(lstState.peekTranscript ? 'eye-off' : 'eye', 14)} ${lstState.peekTranscript ? '关字幕复听' : '看原文跟听'}
      </button>
      <button class="btn btn-sm ${lstState.loopOne ? 'btn-primary' : ''}" type="button" data-action="lst-toggle-loop">
        ${uiIcon('repeat', 13)} ${lstState.loopOne ? '循环中' : '单句循环'}
      </button>
    </div>
    <div id="lstBridgeNow" class="c6-bridge-badge" aria-live="polite"></div>
  `;
}

function renderPeekBox(item) {
  if (!lstState.peekTranscript) return '';
  const chunk = extractBridgeChunk(item.script, item.ans);
  return `
    <div class="c6-peek-box">
      <div class="ctx-script-head">
        <span class="muted small" style="font-weight:700">原文对照（跟着声音默读，听熟后点「关字幕复听」）</span>
        <button class="btn btn-xs" type="button" data-action="lst-toggle-peek">关字幕</button>
      </div>
      <div class="ctx-script-en">${highlightScript(item.script, item.ans)}</div>
      <div class="ctx-script-zh">${esc(item.zh)}</div>
      <div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>
    </div>
  `;
}

function renderWordActions(wid) {
  const green = isWangluGreen(wid);
  const inEb = isEarBlind(wid);
  return `
    <div class="btn-row" style="margin-top:12px">
      <button class="btn btn-sm ${inEb ? 'btn-primary' : 'btn-soft'}" type="button" data-action="lst-toggle-earblind" data-wid="${esc(wid)}">
        ${uiIcon('headphones', 13)} ${inEb ? '已在听觉盲区本' : '耳朵不熟 (加入盲区)'}
      </button>
      <button class="btn btn-sm ${green ? 'btn-success' : ''}" type="button" data-action="lst-green" data-wid="${esc(wid)}">
        <span class="green-dot" aria-hidden="true"></span> ${green ? '已标绿强化' : '标绿强化 (G)'}
      </button>
      <button class="btn btn-sm" type="button" data-action="word-detail" data-wid="${esc(wid)}">${uiIcon('book', 13)} 词汇详情</button>
    </div>
  `;
}

// ---------- Stage 0 View: 10-Word Snowball ----------
function renderSnowballView() {
  const ebCount = getEarBlindWids().length;
  const expectedKey = `${lstState.chapterId}|${lstState.unitId}|${lstState.sbGroup}`;
  if (lstState.sbKey !== expectedKey || (!lstState.sbItems.length && lstState.sbGroup !== 'earblind')) initSnowball(lstState.sbGroup);
  const poolLen = getPoolItems(lstState.chapterId, lstState.unitId).length;
  const totalGroups = Math.max(1, Math.ceil(poolLen / 10));
  const curG = typeof lstState.sbGroup === 'number' ? lstState.sbGroup : 0;

  const groupBar = `
    <div class="c6-sb-groups" style="align-items:center">
      ${lstState.unitId !== '__all__' ? `
        <button class="btn btn-xs" type="button" data-action="lst-sb-group" data-group="${Math.max(0, curG - 1)}" ${curG <= 0 && typeof lstState.sbGroup === 'number' ? 'disabled' : ''}>← 上10词</button>
        <span class="tag tag-blue">第 ${curG + 1}/${totalGroups} 组（${curG * 10 + 1}–${Math.min(poolLen, curG * 10 + 10)}）</span>
        <button class="btn btn-xs" type="button" data-action="lst-sb-group" data-group="${Math.min(totalGroups - 1, curG + 1)}" ${curG >= totalGroups - 1 && typeof lstState.sbGroup === 'number' ? 'disabled' : ''}>下10词 →</button>
      ` : ''}
      <button class="chip chip-sm ${lstState.sbGroup === 'random' ? 'chip-active' : ''}" type="button" data-action="lst-sb-group" data-group="random">随机10词</button>
      <button class="chip chip-sm ${lstState.sbGroup === 'earblind' ? 'chip-active' : ''}" type="button" data-action="lst-sb-group" data-group="earblind">${uiIcon('headphones', 12)} 听觉盲区专练 (${ebCount})</button>
    </div>
  `;

  if (!lstState.sbItems.length) {
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="empty-state" style="padding:32px 16px">
          <div style="font-size:15.5px;font-weight:720;color:var(--text)">${lstState.sbGroup === 'earblind' ? '听觉盲区本目前是空的' : '该组暂无单词'}</div>
          <div class="muted small">平时在滚雪球、选词、填空、诊断中听错或点「耳朵不熟」的词都会收进来。</div>
          <button class="btn btn-sm btn-primary" type="button" data-action="lst-sb-group" data-group="0" style="margin-top:8px">开始第 1 组 10 词</button>
        </div>
      </div>
    `;
  }

  if (lstState.sbPhase === 'learn') {
    const it = lstState.sbItems[lstState.sbLearnIdx] || lstState.sbItems[0];
    const w = getWord(it.wid);
    const zh = getWordZh(it.wid);
    const inEb = isEarBlind(it.wid);
    const pct = Math.round(((lstState.sbLearnIdx + 1) / lstState.sbItems.length) * 100);
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="ctx-paper-top">
          <span class="tag tag-blue">Step 1/2 熟音跟读 · ${lstState.sbLearnIdx + 1} / ${lstState.sbItems.length}</span>
          <button class="btn btn-xs btn-soft" type="button" data-action="lst-sb-start-quiz">跳过跟读，直接盲听闯关 →</button>
        </div>
        <div class="progress" style="margin:8px 0 12px"><div class="progress-bar" style="width:${pct}%"></div></div>
        <div class="c6-sb-hero">
          <div class="c6-sb-word">${esc(getWordHeadword(it))}</div>
          ${w && w.phonetic ? `<div class="c6-sb-ipa">${esc(w.phonetic)}</div>` : ''}
          <div class="c6-sb-mean">${esc(zh || it.ans)}</div>
          <div class="c6-sb-guide">听${accentLabel()}标准音，盯着重音<strong>大声跟读 2 遍</strong>，让耳朵先记住声音</div>
        </div>
        <div class="ctx-audio-hero" style="justify-content:center">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="lst-play">${uiIcon('volume', 16)} 听单词 (R)</button>
          <button class="btn btn-sm" type="button" data-action="lst-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm btn-soft" type="button" data-action="lst-play-bridge">${uiIcon('layers', 13)} 词→块→句 (B)</button>
          <button class="btn btn-sm ${inEb ? 'btn-primary' : ''}" type="button" data-action="lst-toggle-earblind" data-wid="${esc(it.wid)}">${inEb ? '已在听觉盲区' : '耳朵不熟'}</button>
        </div>
        <div id="lstBridgeNow" class="c6-bridge-badge" aria-live="polite"></div>
        <div class="btn-row" style="margin-top:14px;justify-content:space-between">
          <button class="btn btn-sm" type="button" data-action="lst-sb-learn-prev" ${lstState.sbLearnIdx <= 0 ? 'disabled' : ''}>← 上一词</button>
          <button class="btn btn-primary" type="button" data-action="lst-sb-learn-next">
            ${lstState.sbLearnIdx < lstState.sbItems.length - 1 ? '跟读熟了，下一个 →' : '开始 10 词盲听闯关 →'}
          </button>
        </div>
      </div>
    `;
  }

  if (lstState.sbPhase === 'quiz') {
    const it = lstState.sbQueue[0];
    const w = getWord(it.wid);
    const clearedCnt = Object.keys(lstState.sbCleared).length;
    const total = lstState.sbItems.length;
    const opts = lstState.sbCurOpts || [];
    const fb = lstState.sbFeedback;
    const pct = Math.round((clearedCnt / Math.max(1, total)) * 100);
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="ctx-paper-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="tag tag-green">Step 2/2 盲听通关</span>
            <span class="tag tag-blue">已攻克 ${clearedCnt} / ${total}</span>
            <span class="tag">待测 ${lstState.sbQueue.length} 词</span>
          </div>
          <button class="btn btn-xs" type="button" data-action="lst-sb-back-learn">回 Step 1 重读</button>
        </div>
        <div class="progress" style="margin:8px 0 12px"><div class="progress-bar" style="width:${pct}%"></div></div>
        <div class="ctx-audio-hero">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="lst-play">${uiIcon('volume', 16)} 盲听单词 (R)</button>
          <button class="btn btn-sm" type="button" data-action="lst-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm btn-soft" type="button" data-action="lst-sb-hint-sentence">听语境句提示</button>
          ${!fb ? `<button class="btn btn-sm" type="button" data-action="lst-sb-skip">没听出，看词重听</button>` : ''}
        </div>
        <div class="c6-options c6-options-grid" role="group" aria-label="四个中文释义">
          ${opts.map((opt, oi) => {
            let cls = 'c6-opt';
            if (fb) {
              if (opt.ok) cls += ' ok';
              else if (oi === fb.picked && !fb.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `<button class="${cls}" type="button" data-action="lst-sb-pick" data-oi="${oi}" ${fb ? 'disabled' : ''}><span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span></button>`;
          }).join('')}
        </div>
        ${fb ? `
          <div class="ctx-verdict ${fb.ok ? 'ok' : 'bad'}">
            ${fb.ok
              ? `${uiIcon('check', 16)} 盲听秒对！<strong>${esc(getWordHeadword(fb.item))}</strong>${w && w.phonetic ? ` <span class="muted small">${esc(w.phonetic)}</span>` : ''} = ${esc(getWordZh(fb.item.wid))}${fb.graduated ? ' · <span class="tag tag-green">已从听觉盲区毕业</span>' : ''}`
              : `${uiIcon('x', 16)} 没听出：<strong>${esc(getWordHeadword(fb.item))}</strong>${w && w.phonetic ? ` <span class="muted small">${esc(w.phonetic)}</span>` : ''} = ${esc(getWordZh(fb.item.wid))} · 已放回队列稍后复测，并记入「听觉盲区本」`}
          </div>
          <div class="c6-transcript-card">
            <div class="ctx-script-en">${highlightScript(fb.item.script, fb.item.ans)}</div>
            <div class="ctx-script-zh">${esc(fb.item.zh)}</div>
          </div>
          <div class="btn-row" style="margin-top:12px">
            <button class="btn btn-primary" type="button" data-action="lst-sb-fb-next">继续下一词 →</button>
            <button class="btn btn-sm" type="button" data-action="lst-play-bridge">${uiIcon('layers', 13)} 词→块→句巩固</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  const missedWids = Object.keys(lstState.sbMissed);
  const firstTryOk = lstState.sbItems.length - missedWids.length;
  return `
    <div class="ctx-paper">
      ${groupBar}
      <div class="c6-sb-hero">
        <div style="font-size:22px;font-weight:800;color:var(--green-text)">${uiIcon('award', 22)} 本组 ${lstState.sbItems.length} 词听觉通关！</div>
        <div class="muted" style="margin-top:8px">一次听对 <b>${firstTryOk} / ${lstState.sbItems.length}</b> · 滚雪球复测 <b>${lstState.sbRecycled}</b> 次</div>
      </div>
      <div class="btn-row" style="justify-content:center">
        ${typeof lstState.sbGroup === 'number' && curG < totalGroups - 1 ? `<button class="btn btn-primary" type="button" data-action="lst-sb-group" data-group="${curG + 1}">进入下 10 词 →</button>` : ''}
        <button class="btn btn-soft" type="button" data-action="lst-stage" data-stage="s1">去「① 听句选词」实战</button>
        <button class="btn" type="button" data-action="lst-sb-start-quiz">再来一轮盲听</button>
      </div>
    </div>
  `;
}

// ---------- Stage 1: Listen & Pick Word (Default) ----------
function renderStage1Card(entry, idx, total) {
  const item = entry.item;
  const saved = lstState.results[idx];
  const answered = !!saved;
  const choices = getS1Choices(idx, entry);
  const doneCount = Object.keys(lstState.results).length;
  const rightCount = Object.values(lstState.results).filter((r) => r && r.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);
  const chunk = extractBridgeChunk(item.script, item.ans);

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 1 关 · ${idx + 1} / ${total}</span>
          <span class="tag ${lstState.orderMode === 'shuffle' ? 'tag-green' : ''}">${lstState.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
          <span class="tag tag-amber">${esc(item.scene || '考场语境')}</span>
          ${lstState.unitId === '__all__' ? `<span class="tag">${esc(entry.unitName)}</span>` : ''}
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="lst-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="lst-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已答 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 先听音选出听到的空缺词（零拼写压力），听不懂随时点「词→块→句」或「看原文」'}
      </div>
      <div class="progress" style="margin:6px 0 10px"><div class="progress-bar" style="width:${pct}%"></div></div>

      ${renderStepsGuide(answered)}
      ${renderIntensiveHero()}
      ${renderPeekBox(item)}

      <div class="ctx-prompt-box">
        <div class="ctx-prompt-label">${lstState.promptView === 'note' ? '考场笔记挖空' : '原句挖空（选出听到的单词）'}</div>
        <div class="ctx-prompt-text">${lstState.promptView === 'note' ? formatNoteHtml(item.note, null) : blankScript(item.script, item.ans, false)}</div>
        ${lstState.showZhHint && !answered ? `<div class="ctx-script-zh" style="margin-top:8px">中文提示：${esc(item.zh)}</div>` : ''}
      </div>

      <div class="c6-options c6-options-grid" role="group" aria-label="四个候选英文词">
        ${choices.map((opt, oi) => {
          let cls = 'c6-opt';
          if (answered) {
            if (opt.ok) cls += ' ok';
            else if (oi === saved.picked && !saved.ok) cls += ' bad';
            else cls += ' dim';
          }
          return `
            <button class="${cls}" type="button" data-action="lst-pick-s1" data-oi="${oi}" ${answered ? 'disabled' : ''}>
              <span><strong>${['A', 'B', 'C', 'D'][oi]}.</strong> ${esc(opt.text)}${answered && opt.zh ? ` <span class="muted small">(${esc(opt.zh)})</span>` : ''}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${answered ? `
        <div class="ctx-verdict ${saved.ok ? 'ok' : 'bad'}">
          ${saved.ok
            ? `${uiIcon('check', 16)} 听词准确！<strong>${esc(item.ans)}</strong>${getWordZh(item.wid) ? `（${esc(getWordZh(item.wid))}）` : ''}`
            : `${uiIcon('x', 16)} 正确答案：<strong>${esc(item.ans)}</strong>${getWordZh(item.wid) ? `（${esc(getWordZh(item.wid))}）` : ''} · 已记入听觉盲区本`}
        </div>
        <div class="c6-transcript-card">
          <div class="ctx-script-head">
            <span class="muted small" style="font-weight:700">听力原文</span>
            <div class="btn-row tight">
              <button class="btn btn-xs btn-soft" type="button" data-action="lst-play-bridge">${uiIcon('layers', 12)} 词→块→句</button>
              <button class="btn btn-xs" type="button" data-action="lst-play-slow">0.7x 慢听</button>
            </div>
          </div>
          <div class="ctx-script-en">${highlightScript(item.script, item.ans)}</div>
          <div class="ctx-script-zh">${esc(item.zh)}</div>
          <div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>
        </div>
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 同义替换 / 考场防坑解析</div>
          <div class="ctx-para-text">${esc(item.para)}</div>
        </div>
        ${renderWordActions(item.wid)}
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" type="button" data-action="lst-next">${idx < total - 1 ? '下一题 →' : '再来一轮'}</button>
        </div>
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 播放 · <code>B</code> 词→块→句 · <code>S</code> 0.7x慢听 · <code>H</code> 看/关原文 · <code>1–4</code> 选答案</p>
    </div>
  `;
}

// ---------- Stage 2: Hint-Assisted Blank Spelling ----------
function renderStage2Card(entry, idx, total) {
  const item = entry.item;
  const saved = lstState.results[idx];
  const checked = lstState.checked || !!saved;
  const isRight = saved ? saved.ok : lstState.isRight;
  const inputVal = saved ? saved.input : lstState.inputVal;
  const doneCount = Object.keys(lstState.results).length;
  const rightCount = Object.values(lstState.results).filter((r) => r && r.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);
  const chunk = extractBridgeChunk(item.script, item.ans);

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 2 关 · ${idx + 1} / ${total}</span>
          <span class="tag ${lstState.orderMode === 'shuffle' ? 'tag-green' : ''}">${lstState.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
          <span class="tag tag-amber">${esc(item.scene || '考场语境')}</span>
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="lst-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="lst-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已答 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 已默认开启首字母与中文提示，熟悉后可取消勾选仿真考场'}
      </div>
      <div class="progress" style="margin:6px 0 10px"><div class="progress-bar" style="width:${pct}%"></div></div>

      ${renderStepsGuide(checked)}
      ${renderIntensiveHero()}
      ${renderPeekBox(item)}

      <div class="ctx-prompt-box">
        <div class="ctx-prompt-label">${lstState.promptView === 'note' ? '考场笔记挖空（同义替换提示）' : '原句挖空（精听拼写）'}</div>
        <div class="ctx-prompt-text">${lstState.promptView === 'note' ? formatNoteHtml(item.note, item) : blankScript(item.script, item.ans, true)}</div>
        ${lstState.showZhHint && !checked ? `<div class="ctx-script-zh" style="margin-top:8px">中文提示：${esc(item.zh)}</div>` : ''}
      </div>

      <div class="ctx-input-row">
        <input type="text" id="lstInput" class="input ctx-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
          placeholder="${lstState.spellHint ? `输入单词（首字母 ${esc((item.ans || '')[0] || '')}，共 ${String(item.ans || '').length} 字符）` : '输入空缺英文单词，按 Enter 核对…'}" value="${esc(inputVal)}" ${checked ? 'readonly' : ''}>
        ${!checked ? `
          <button class="btn btn-primary" type="button" data-action="lst-check">核对答案</button>
          <button class="btn" type="button" data-action="lst-reveal">看答案</button>
        ` : `
          <button class="btn btn-primary" type="button" data-action="lst-next">${idx < total - 1 ? '下一题 →' : '再来一轮'}</button>
        `}
      </div>

      ${checked ? `
        <div class="ctx-verdict ${isRight ? 'ok' : 'bad'}">
          ${isRight
            ? `${uiIcon('check', 16)} 拼写完全正确：<strong>${esc(item.ans)}</strong>`
            : `${uiIcon('x', 16)} 正确答案：<strong>${esc(item.ans)}</strong>${inputVal ? `<span class="muted small">（你的输入：${esc(inputVal)}）</span>` : '<span class="muted small">（已跳过）</span>'} · 已记入听觉盲区本`}
        </div>
        <div class="c6-transcript-card">
          <div class="ctx-script-head">
            <span class="muted small" style="font-weight:700">听力原文</span>
            <div class="btn-row tight">
              <button class="btn btn-xs btn-soft" type="button" data-action="lst-play-bridge">${uiIcon('layers', 12)} 词→块→句</button>
              <button class="btn btn-xs" type="button" data-action="lst-play-slow">0.7x 慢听</button>
            </div>
          </div>
          <div class="ctx-script-en">${highlightScript(item.script, item.ans)}</div>
          <div class="ctx-script-zh">${esc(item.zh)}</div>
          <div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>
        </div>
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 同义替换 / 考场防坑解析</div>
          <div class="ctx-para-text">${esc(item.para)}</div>
        </div>
        ${renderWordActions(item.wid)}
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>Enter</code> 核对/下一题 · <code>R</code> 播放 · <code>B</code> 词→块→句 · <code>S</code> 0.7x慢听 · <code>H</code> 看/关原文</p>
    </div>
  `;
}

// ---------- 5-Min Diagnostic View ----------
function renderDiagnosticView() {
  const hist = loadDiagHistory();
  const ebCount = getEarBlindWids().length;

  if (lstState.diagStatus === 'running') {
    const q = lstState.diagItems[lstState.diagIdx];
    const partLabel = q.part === 'A' ? 'Part A · 单音辨词' : (q.part === 'B' ? 'Part B · 语境选词' : 'Part C · 语境拼写');
    const pct = Math.round(((lstState.diagIdx + 1) / lstState.diagItems.length) * 100);
    return `
      <div class="ctx-paper">
        <div class="ctx-paper-top">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <span class="tag tag-blue">雅思诊断 ${lstState.diagIdx + 1} / 15</span>
            <span class="tag tag-amber">${partLabel}</span>
            <span class="tag">${lstState.diagRate}x</span>
          </div>
          <button class="btn btn-xs" type="button" data-action="lst-diag-reset">退出诊断</button>
        </div>
        <div class="progress" style="margin:8px 0 14px"><div class="progress-bar" style="width:${pct}%"></div></div>
        <div class="ctx-audio-hero">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="lst-play">${uiIcon('volume', 16)} 播放题目 (R)</button>
          <button class="btn btn-sm" type="button" data-action="lst-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm" type="button" data-action="lst-diag-skip">听不懂，跳过</button>
        </div>
        ${q.part === 'C' ? `
          <div class="ctx-prompt-box">
            <div class="ctx-prompt-text">${blankScript(q.item.script, q.item.ans, true)}</div>
            <div class="ctx-script-zh" style="margin-top:8px">中文提示：${esc(q.item.zh)}</div>
          </div>
          <div class="ctx-input-row">
            <input type="text" id="lstDiagSpellIn" class="input ctx-input" placeholder="输入空缺单词（首字母 ${esc((q.item.ans || '')[0] || '')}，${String(q.item.ans || '').length} 字符）" autocomplete="off" autocapitalize="off" spellcheck="false">
            <button class="btn btn-primary" type="button" data-action="lst-diag-spell">提交</button>
          </div>
        ` : `
          <div class="c6-target-banner">${q.part === 'A' ? '听单个王陆高频词，选出中文意思：' : `听语境句，选出空缺英文词（提示：${esc(q.item.zh)}）：`}</div>
          <div class="c6-options c6-options-grid" role="group" aria-label="四个选项">
            ${q.opts.map((opt, oi) => `<button class="c6-opt" type="button" data-action="lst-diag-pick" data-oi="${oi}"><span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span></button>`).join('')}
          </div>
        `}
      </div>
    `;
  }

  if (lstState.diagStatus === 'report' && hist.length) {
    const latest = hist[0];
    const meterCls = (s) => (s >= 4 ? 'ok' : (s >= 2 ? 'warn' : 'bad'));
    let rxTitle = ''; let rxBody = ''; let rxStage = 's1'; let rxLabel = '立即去练「① 听句选词」';
    if (latest.scoreA <= 2) {
      rxTitle = '当前最大卡点：王陆单音听觉词库薄弱';
      rxBody = '建议每天先用「⓪ 10词滚雪球」大声跟读 10 个词，把声音和中文连起来再听句子。';
      rxStage = 's0'; rxLabel = '立即去练「⓪ 10词滚雪球」';
    } else if (latest.scoreB <= 2) {
      rxTitle = '当前最大卡点：词进长句后不容易抓出来';
      rxBody = '建议用「① 听句选词」配合「词→块→句 (B)」，不急着拼写，先把长句里的关键词听熟。';
      rxStage = 's1'; rxLabel = '立即去练「① 听句选词」';
    } else if (latest.scoreC <= 2) {
      rxTitle = '当前最大卡点：听得出但拼写输出不稳';
      rxBody = '辨音已经不错！进入「② 提示填空」用首字母+词长提示稳步巩固拼写准确度。';
      rxStage = 's2'; rxLabel = '立即去练「② 提示填空」';
    } else {
      rxTitle = '表现很稳！可以尝试关闭中文提示与提速';
      rxBody = '三维基础都很扎实，建议把语速升到 0.9x–1.0x 并关闭中文提示进行考场模拟。';
      rxStage = 's2'; rxLabel = '去「② 提示填空」挑战';
    }
    return `
      <div class="ctx-paper">
        <div class="ctx-paper-top">
          <h3 style="margin:0;display:flex;align-items:center;gap:6px">${uiIcon('activity', 18)} 雅思听力 5 分钟诊断报告（${latest.rate}x）</h3>
          <span class="tag tag-blue">总分 ${latest.total} / 15</span>
        </div>
        <div class="c6-diag-grid">
          ${[
            { t: 'A. 单音辨词力', s: latest.scoreA, sub: '听觉词库' },
            { t: 'B. 语境抓词力', s: latest.scoreB, sub: '长句识别' },
            { t: 'C. 听写拼写力', s: latest.scoreC, sub: '准确输出' }
          ].map((d) => `
            <div class="c6-diag-dim">
              <div class="c6-diag-dim-title">${d.t}</div>
              <div class="muted small">${d.sub}</div>
              <div class="c6-diag-score">${d.s} / 5</div>
              <div class="c6-diag-meter"><div class="c6-diag-fill ${meterCls(d.s)}" style="width:${d.s * 20}%"></div></div>
            </div>
          `).join('')}
        </div>
        <div class="c6-diag-rx">
          <div style="font-weight:760;font-size:14.5px;margin-bottom:4px">${rxTitle}</div>
          <div style="font-size:13.5px;line-height:1.6">${rxBody}</div>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-action="lst-stage" data-stage="${rxStage}">${rxLabel}</button>
          ${ebCount ? `<button class="btn btn-soft" type="button" data-action="lst-open-earblind">复训听觉盲区本（${ebCount} 词）</button>` : ''}
          <button class="btn" type="button" data-action="lst-diag-start">重新测一次</button>
        </div>
        ${renderDiagHistory(hist)}
      </div>
    `;
  }

  return `
    <div class="ctx-paper">
      <h2 style="margin:0 0 6px;display:flex;align-items:center;gap:7px">${uiIcon('activity', 19)} 雅思听力 5 分钟三维诊断</h2>
      <p class="muted" style="margin:0 0 14px">基于当前章节随机抽取 15 题，一次性拆清「<strong>单音听不出</strong>」「<strong>长句抓不住</strong>」「<strong>拼写写不对</strong>」。错词自动汇入听觉盲区本。</p>
      <div class="c6-diag-grid">
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">A. 单音辨词（5题）</div><div class="muted small">听单词选中文意思。</div></div>
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">B. 语境选词（5题）</div><div class="muted small">听语境长句选出空缺英文词。</div></div>
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">C. 语境拼写（5题）</div><div class="muted small">带首字母提示完成听写拼写。</div></div>
      </div>
      <div class="ctx-studio-controls" style="margin-bottom:14px">
        <label class="muted small">测试语速
          <select class="input input-sm" id="lstDiagRateSel">
            <option value="0.8" ${lstState.diagRate === 0.8 ? 'selected' : ''}>0.8x（基础入门）</option>
            <option value="0.85" ${lstState.diagRate === 0.85 ? 'selected' : ''}>0.85x（推荐基准）</option>
            <option value="0.9" ${lstState.diagRate === 0.9 ? 'selected' : ''}>0.9x（接近真题）</option>
          </select>
        </label>
        <button class="btn btn-primary" type="button" data-action="lst-diag-start">${uiIcon('play', 14)} 开始 5 分钟诊断测试</button>
        ${ebCount ? `<button class="btn btn-sm btn-soft" type="button" data-action="lst-open-earblind">去练听觉盲区本（${ebCount} 词）</button>` : ''}
      </div>
      ${renderDiagHistory(hist)}
    </div>
  `;
}

function renderDiagHistory(hist) {
  if (!hist || !hist.length) return '';
  return `
    <div class="c6-diag-history">
      <div class="muted small" style="font-weight:700">历史诊断记录（最近 ${hist.length} 次）</div>
      ${hist.slice(0, 6).map((h) => {
        const d = new Date(h.ts);
        const dt = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return `<div class="c6-diag-hrow"><span><strong>${h.total}/15</strong> · <span class="muted">${dt} · ${h.rate}x</span></span><span>单音 ${h.scoreA}/5 · 选词 ${h.scoreB}/5 · 拼写 ${h.scoreC}/5</span></div>`;
      }).join('')}
    </div>
  `;
}

// ---------- Main Renderer ----------
export function renderListening(params = {}) {
  const data = getData();
  if (!data || !data.chapters || !data.chapters.length) {
    return `<div class="page-head"><h1>${uiIcon('headphones', 22)} 雅思听力精听填空</h1></div><div class="card empty-state">未检测到 <code>data/wanglu_context.js</code> 题库数据。</div>`;
  }

  if (params.unit && data.units[params.unit]) {
    const u = data.units[params.unit];
    if (lstState.unitId !== u.id) { lstState.chapterId = u.chapter || 'ch3'; lstState.unitId = u.id; }
  }
  if (['s0', 's1', 's2', 'diag'].includes(params.stage)) lstState.stage = params.stage;

  const chapters = data.chapters;
  const activeUnits = getChapterUnits(lstState.chapterId);
  if (lstState.unitId !== '__all__' && !activeUnits.some((u) => u.id === lstState.unitId) && activeUnits.length) {
    lstState.unitId = activeUnits[0].id;
  }

  const isDeckStage = lstState.stage === 's1' || lstState.stage === 's2';
  const deck = isDeckStage ? buildDeck(false) : [];
  const stats = loadStats();
  const ebCount = getEarBlindWids().length;
  const totalChWords = activeUnits.reduce((acc, u) => acc + (u.items || []).length, 0);
  const idx = Math.max(0, Math.min(Math.max(0, deck.length - 1), lstState.idx || 0));

  let bodyHtml = '';
  if (lstState.stage === 's0') bodyHtml = renderSnowballView();
  else if (lstState.stage === 'diag') bodyHtml = renderDiagnosticView();
  else if (!deck.length) {
    bodyHtml = `
      <div class="ctx-paper empty-state" style="padding:36px 20px">
        <div style="font-size:16px;font-weight:720;color:var(--text)">当前筛选暂无题目</div>
        <div class="muted small">${lstState.scope === 'earblind' ? '听觉盲区本目前还没有词！' : (lstState.scope === 'weak' ? '本节还没有做错或标绿的词。' : '请切换其他单元。')}</div>
        <button class="btn btn-sm btn-primary" type="button" data-action="lst-scope-all" style="margin-top:8px">切回本节全部</button>
      </div>
    `;
  } else if (lstState.stage === 's1') bodyHtml = renderStage1Card(deck[idx], idx, deck.length);
  else bodyHtml = renderStage2Card(deck[idx], idx, deck.length);

  return `
    <div id="listeningRoot">
      <div class="page-head">
        <div class="page-head-row">
          <div>
            <h1>${uiIcon('headphones', 22)} 雅思听力精听填空 <span class="tag tag-green">基础友好版</span></h1>
            <p class="muted">全量 5,873 王陆高频词 · 10词滚雪球 / 听句选词 / 提示填空 / 5分钟三维诊断 · 原生 0.8x 慢速</p>
          </div>
          <button class="c6-ear-pill" type="button" data-action="lst-open-earblind" title="点击专练雅思听觉盲区本">
            ${uiIcon('headphones', 13)} 听觉盲区本 <b>${ebCount}</b> 词
          </button>
        </div>
      </div>

      ${lstState.stage !== 'diag' ? `
        <div class="unit-bar">
          <div class="unit-bar-top">
            <div class="unit-groups" role="tablist" aria-label="章节选择">
              ${chapters.map((ch) => `
                <button class="chip ${ch.id === lstState.chapterId ? 'chip-active' : ''}" type="button"
                  ${ch.ready ? `data-action="lst-chapter" data-ch="${esc(ch.id)}"` : 'disabled style="opacity:0.55;cursor:not-allowed"'}>
                  <span>${esc(ch.title.split('·')[0].trim())}</span>
                  <span class="chip-count">${ch.ready ? `${ch.totalWords}词` : '待补'}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div class="unit-ribbon" role="tablist" aria-label="小节选择">
            <button class="chip chip-sm ${lstState.unitId === '__all__' ? 'chip-active' : ''}" type="button" data-action="lst-unit" data-unit="__all__">
              <span>全章随机混合</span><span class="chip-count">${totalChWords}</span>
            </button>
            ${activeUnits.map((u) => {
              const practiced = (u.items || []).filter((it) => !!stats[it.wid]).length;
              return `<button class="chip chip-sm ${lstState.unitId === u.id ? 'chip-active' : ''}" type="button" data-action="lst-unit" data-unit="${esc(u.id)}"><span>${esc(u.shortName || u.name)}</span><span class="chip-count">${practiced ? `${practiced}/` : ''}${(u.items || []).length}</span></button>`;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <div class="card ctx-studio">
        <div class="ctx-studio-controls" style="margin-top:0">
          <div class="c6-stage-tabs" role="tablist" aria-label="训练模式">
            <button class="seg-btn ${lstState.stage === 's0' ? 'active' : ''}" type="button" data-action="lst-stage" data-stage="s0">⓪ 10词滚雪球</button>
            <button class="seg-btn ${lstState.stage === 's1' ? 'active' : ''}" type="button" data-action="lst-stage" data-stage="s1">① 听句选词</button>
            <button class="seg-btn ${lstState.stage === 's2' ? 'active' : ''}" type="button" data-action="lst-stage" data-stage="s2">② 提示填空</button>
            <button class="seg-btn ${lstState.stage === 'diag' ? 'active' : ''}" type="button" data-action="lst-stage" data-stage="diag">${uiIcon('activity', 13)} 5分钟诊断</button>
          </div>
        </div>

        ${isDeckStage ? `
          <div class="ctx-studio-controls">
            <div class="seg seg-sm"><button class="seg-btn ${lstState.orderMode === 'shuffle' ? 'active' : ''}" type="button" data-action="lst-order" data-order="shuffle">乱序</button><button class="seg-btn ${lstState.orderMode === 'original' ? 'active' : ''}" type="button" data-action="lst-order" data-order="original">顺序</button></div>
            <button class="btn btn-xs btn-soft" type="button" data-action="lst-reshuffle">${uiIcon('refresh', 12)} 洗牌</button>
            <div class="seg seg-sm"><button class="seg-btn ${lstState.promptView === 'script' ? 'active' : ''}" type="button" data-action="lst-pview" data-pview="script">原句挖空</button><button class="seg-btn ${lstState.promptView === 'note' ? 'active' : ''}" type="button" data-action="lst-pview" data-pview="note">笔记挖空</button></div>
            <label class="muted small">范围
              <select class="input input-sm" id="lstScopeSel">
                <option value="all" ${lstState.scope === 'all' ? 'selected' : ''}>本节全部</option>
                <option value="20" ${lstState.scope === '20' ? 'selected' : ''}>随机抽 20 题</option>
                <option value="30" ${lstState.scope === '30' ? 'selected' : ''}>随机抽 30 题</option>
                <option value="50" ${lstState.scope === '50' ? 'selected' : ''}>随机抽 50 题</option>
                <option value="weak" ${lstState.scope === 'weak' ? 'selected' : ''}>仅错题与标绿</option>
                <option value="earblind" ${lstState.scope === 'earblind' ? 'selected' : ''}>仅听觉盲区 (${ebCount})</option>
              </select>
            </label>
          </div>
          <div class="ctx-studio-controls">
            <label class="muted small">口音
              <select class="input input-sm" id="lstAccentSel">
                <option value="us" ${lstState.accent === 'us' ? 'selected' : ''}>标准美音（六级/大英赛）</option>
                <option value="uk" ${lstState.accent === 'uk' ? 'selected' : ''}>标准英音（雅思）</option>
                <option value="alt" ${lstState.accent === 'alt' ? 'selected' : ''}>美英交替</option>
              </select>
            </label>
            <label class="muted small">语速
              <select class="input input-sm" id="lstRateSel">
                ${SPEED_OPTIONS.map((o) => `<option value="${o.v}" ${Math.abs(Number(lstState.rate) - o.v) < 0.01 ? 'selected' : ''}>${o.label}</option>`).join('')}
              </select>
            </label>
            <label class="check small"><input type="checkbox" id="lstZhHint" ${lstState.showZhHint ? 'checked' : ''}> 中文提示</label>
            ${lstState.stage === 's2' ? `<label class="check small"><input type="checkbox" id="lstSpellHint" ${lstState.spellHint ? 'checked' : ''}> 首字母提示</label>` : ''}
            <label class="check small"><input type="checkbox" id="lstAutoPlay" ${lstState.autoPlay ? 'checked' : ''}> 自动播</label>
          </div>
          <div class="lst-offline-bar">
            <span class="tag" id="lstCacheStat">检测本节离线音频…</span>
            <div class="btn-row tight">
              ${lstState.caching
                ? `<span class="tag tag-blue" id="lstCacheProg">缓存中 ${lstState.cacheDone}/${lstState.cacheTotal}…</span><button class="btn btn-xs btn-danger" type="button" data-action="lst-cache-cancel">取消</button>`
                : `<button class="btn btn-xs btn-soft" type="button" data-action="lst-cache-unit" ${deck.length ? '' : 'disabled'}>${uiIcon('download', 12)} 缓存当前 ${deck.length} 句音频</button>`}
              <button class="btn btn-xs" type="button" data-action="nav" data-to="settings">${uiIcon('package', 12)} 导入 .vpack</button>
            </div>
          </div>
        ` : (lstState.stage === 's0' ? `
          <div class="ctx-studio-controls">
            <label class="muted small">口音
              <select class="input input-sm" id="lstAccentSel">
                <option value="us" ${lstState.accent === 'us' ? 'selected' : ''}>标准美音</option>
                <option value="uk" ${lstState.accent === 'uk' ? 'selected' : ''}>标准英音</option>
              </select>
            </label>
            <label class="muted small">原生慢速
              <select class="input input-sm" id="lstRateSel">
                ${SPEED_OPTIONS.map((o) => `<option value="${o.v}" ${Math.abs(Number(lstState.rate) - o.v) < 0.01 ? 'selected' : ''}>${o.label}</option>`).join('')}
              </select>
            </label>
            <label class="check small"><input type="checkbox" id="lstAutoPlay" ${lstState.autoPlay ? 'checked' : ''}> 自动播</label>
          </div>
        ` : '')}
      </div>

      ${bodyHtml}
    </div>
  `;
}

// ---------- Actions & Keyboard ----------
function submitCurrent(revealOnly, rerender) {
  const entry = lstState.deck[lstState.idx];
  if (!entry) return;
  const item = entry.item;
  const inp = document.getElementById('lstInput');
  const raw = revealOnly ? '' : (inp ? inp.value : lstState.inputVal);
  if (!revealOnly && !String(raw || '').trim()) { toast('请先输入单词，或点「看答案」', 'error'); if (inp) inp.focus(); return; }
  const ok = !revealOnly && checkAns(item, raw);
  lstState.inputVal = raw; lstState.checked = true; lstState.isRight = ok; lstState.stepPhase = 2;
  lstState.results[lstState.idx] = { input: raw, ok };
  saveWordResult(item.wid, ok);
  if (ok) markEarBlindHit(item.wid); else markEarBlindMiss(item.wid);
  if (rerender) rerender();
}

function advanceIdx(delta, rerender) {
  if (!lstState.deck.length) return;
  stopListeningPlayer();
  const next = lstState.idx + delta;
  if (next < 0 || next >= lstState.deck.length) return;
  lstState.idx = next;
  const saved = lstState.results[next];
  lstState.inputVal = saved ? (saved.input || '') : '';
  lstState.checked = !!saved;
  lstState.isRight = saved ? saved.ok : false;
  lstState.peekTranscript = false;
  lstState.stepPhase = 1;
  if (rerender) rerender();
  if (lstState.autoPlay && !saved) playCurrent();
}

async function startCacheDeck(rerender) {
  if (lstState.caching || !lstState.deck.length) return;
  const ctrl = new AbortController();
  lstState.caching = true; lstState.cacheCtrl = ctrl; lstState.cacheDone = 0; lstState.cacheTotal = lstState.deck.length;
  if (rerender) rerender();
  const accent = lstState.accent === 'uk' ? 'en-GB' : 'en-US';
  const items = lstState.deck.map((e) => ({ headword: e.item.script }));
  let lastUi = 0;
  const res = await cacheWordsNeuralAudio(items, { accent, rate: lstState.rate }, (p) => {
    lstState.cacheDone = p.done; lstState.cacheTotal = p.total;
    const now = Date.now();
    if (now - lastUi >= 120 || p.done >= p.total) {
      lastUi = now; const b = document.getElementById('lstCacheProg'); if (b) b.textContent = `缓存中 ${p.done}/${p.total}…`;
    }
  }, ctrl.signal);
  lstState.caching = false; lstState.cacheCtrl = null;
  if (rerender) rerender();
  if (res.unavailable) toast('无法连接神经语音服务：请用电脑打包 .vpack 导入手机', 'error', 4200);
  else if (res.aborted) toast(`已取消缓存（新增 ${res.newlyCached} 句）`);
  else toast(`缓存完成：新增 ${res.newlyCached} 句（已有 ${res.skipped} 句）`, 'success');
}

export function afterListeningRender(rerender) {
  if (!document.getElementById('listeningRoot')) return;
  const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('change', () => fn(el)); };
  bind('lstScopeSel', (el) => { stopListeningPlayer(); lstState.scope = el.value; buildDeck(true); rerender(); });
  bind('lstAccentSel', (el) => { lstState.accent = el.value; rerender(); });
  bind('lstRateSel', (el) => { lstState.rate = Number(el.value) || 0.8; rerender(); });
  bind('lstDiagRateSel', (el) => { lstState.diagRate = Number(el.value) || 0.85; });
  bind('lstZhHint', (el) => { lstState.showZhHint = el.checked; rerender(); });
  bind('lstSpellHint', (el) => { lstState.spellHint = el.checked; rerender(); });
  bind('lstAutoPlay', (el) => { lstState.autoPlay = el.checked; });

  const inp = document.getElementById('lstInput');
  if (inp) {
    inp.addEventListener('input', () => { lstState.inputVal = inp.value; });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        if (lstState.checked || lstState.results[lstState.idx]) {
          if (lstState.idx < lstState.deck.length - 1) advanceIdx(1, rerender);
          else { buildDeck(true); rerender(); }
        } else submitCurrent(false, rerender);
      }
    });
  }
  const dInp = document.getElementById('lstDiagSpellIn');
  if (dInp) {
    dInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitDiagSpell(false); rerender(); if (lstState.diagStatus === 'running' && lstState.autoPlay) playCurrent(); }
    });
  }

  if ((lstState.stage === 's1' || lstState.stage === 's2') && lstState.deck.length) {
    const up = lstState.deck.slice(lstState.idx, lstState.idx + 3).map((e) => ({ headword: e.item.script }));
    preloadItems(up, { accent: resolveAccent(lstState.idx), rate: lstState.rate });
    refreshCacheStatusAsync();
  }
}

export function handleListeningAction(action, el, rerender) {
  if (!action || !action.startsWith('lst-')) return false;
  const cur = lstState.deck[lstState.idx];

  switch (action) {
    case 'lst-chapter':
      stopListeningPlayer(); lstState.chapterId = el.dataset.ch || 'ch3'; lstState.unitId = ''; lstState.deckKey = '';
      if (lstState.stage === 's0') initSnowball(0);
      rerender(); return true;
    case 'lst-unit':
      stopListeningPlayer(); lstState.unitId = el.dataset.unit || 'wanglu_3_2'; lstState.deckKey = '';
      if (lstState.stage === 's0') initSnowball(lstState.unitId === '__all__' ? 'random' : 0);
      rerender(); return true;
    case 'lst-stage':
      stopListeningPlayer(); lstState.stage = ['s0', 's1', 's2', 'diag'].includes(el.dataset.stage) ? el.dataset.stage : 's1'; lstState.deckKey = '';
      if (lstState.stage === 's0') initSnowball(lstState.sbGroup);
      rerender(); return true;
    case 'lst-open-earblind':
      stopListeningPlayer(); lstState.stage = 's0'; initSnowball('earblind'); rerender(); return true;
    case 'lst-order':
      stopListeningPlayer(); lstState.orderMode = el.dataset.order === 'original' ? 'original' : 'shuffle'; buildDeck(true); rerender(); return true;
    case 'lst-reshuffle':
      stopListeningPlayer(); lstState.orderMode = 'shuffle'; buildDeck(true); toast('已重新随机打乱顺序'); rerender(); return true;
    case 'lst-scope-all':
      stopListeningPlayer(); lstState.scope = 'all'; buildDeck(true); rerender(); return true;
    case 'lst-pview':
      lstState.promptView = el.dataset.pview === 'note' ? 'note' : 'script'; rerender(); return true;
    case 'lst-play': playCurrent(); return true;
    case 'lst-play-slow': playCurrent(0.7); return true;
    case 'lst-play-bridge':
      if (lstState.stage === 's0') {
        const it = lstState.sbPhase === 'learn' ? lstState.sbItems[lstState.sbLearnIdx] : lstState.sbQueue[0];
        if (it) playBridgeSequence(it, resolveAccent(0), lstState.rate);
      } else if (cur && cur.item) playBridgeSequence(cur.item, resolveAccent(lstState.idx), lstState.rate);
      return true;
    case 'lst-toggle-peek':
      if (!lstState.peekTranscript) { lstState.peekTranscript = true; lstState.stepPhase = 2; }
      else { lstState.peekTranscript = false; lstState.stepPhase = 3; }
      rerender(); return true;
    case 'lst-toggle-loop':
      lstState.loopOne = !lstState.loopOne; toast(lstState.loopOne ? '已开启单句循环' : '已关闭循环'); rerender(); return true;
    case 'lst-pick-s1':
      if (cur && cur.item && !lstState.results[lstState.idx]) {
        const oi = Number(el.dataset.oi);
        const ok = !!(getS1Choices(lstState.idx, cur)[oi] && getS1Choices(lstState.idx, cur)[oi].ok);
        lstState.results[lstState.idx] = { picked: oi, ok };
        lstState.stepPhase = 2;
        saveWordResult(cur.item.wid, ok);
        if (ok) markEarBlindHit(cur.item.wid); else markEarBlindMiss(cur.item.wid);
        rerender();
      }
      return true;
    case 'lst-check': submitCurrent(false, rerender); return true;
    case 'lst-reveal': submitCurrent(true, rerender); return true;
    case 'lst-prev': advanceIdx(-1, rerender); return true;
    case 'lst-next':
      if (lstState.idx < lstState.deck.length - 1) advanceIdx(1, rerender);
      else { buildDeck(true); toast('已开启新一轮乱序练习'); rerender(); }
      return true;
    // Stage 0 Snowball
    case 'lst-sb-group': {
      stopListeningPlayer();
      const rawG = el.dataset.group;
      initSnowball(rawG === 'random' || rawG === 'earblind' ? rawG : (Number(rawG) || 0));
      rerender();
      if (lstState.autoPlay && lstState.sbItems[0]) playSingleLine(getWordHeadword(lstState.sbItems[0]), resolveAccent(0), lstState.rate, lstState.sbItems[0].wid, false);
      return true;
    }
    case 'lst-sb-learn-prev':
      stopListeningPlayer(); if (lstState.sbLearnIdx > 0) lstState.sbLearnIdx--; rerender();
      if (lstState.autoPlay && lstState.sbItems[lstState.sbLearnIdx]) playSingleLine(getWordHeadword(lstState.sbItems[lstState.sbLearnIdx]), resolveAccent(0), lstState.rate, lstState.sbItems[lstState.sbLearnIdx].wid, false);
      return true;
    case 'lst-sb-learn-next':
      stopListeningPlayer();
      if (lstState.sbLearnIdx < lstState.sbItems.length - 1) {
        lstState.sbLearnIdx++; rerender();
        if (lstState.autoPlay && lstState.sbItems[lstState.sbLearnIdx]) playSingleLine(getWordHeadword(lstState.sbItems[lstState.sbLearnIdx]), resolveAccent(0), lstState.rate, lstState.sbItems[lstState.sbLearnIdx].wid, false);
      } else {
        startSnowballQuiz(); rerender();
        if (lstState.autoPlay && lstState.sbQueue[0]) playSingleLine(getWordHeadword(lstState.sbQueue[0]), resolveAccent(0), lstState.rate, lstState.sbQueue[0].wid, false);
      }
      return true;
    case 'lst-sb-start-quiz':
      stopListeningPlayer(); startSnowballQuiz(); rerender();
      if (lstState.autoPlay && lstState.sbQueue[0]) playSingleLine(getWordHeadword(lstState.sbQueue[0]), resolveAccent(0), lstState.rate, lstState.sbQueue[0].wid, false);
      return true;
    case 'lst-sb-back-learn':
      stopListeningPlayer(); lstState.sbPhase = 'learn'; lstState.sbLearnIdx = 0; lstState.sbFeedback = null; rerender(); return true;
    case 'lst-sb-hint-sentence':
      if (lstState.sbQueue[0]) playSingleLine(lstState.sbQueue[0].script, resolveAccent(0), lstState.rate, lstState.sbQueue[0].wid, false);
      return true;
    case 'lst-sb-pick': answerSnowball(Number(el.dataset.oi), false); rerender(); return true;
    case 'lst-sb-skip': answerSnowball(-1, true); rerender(); return true;
    case 'lst-sb-fb-next': advanceSnowballFeedback(); rerender(); return true;
    // Diagnostic
    case 'lst-diag-start': stopListeningPlayer(); startDiagnostic(); rerender(); if (lstState.autoPlay) playCurrent(); return true;
    case 'lst-diag-reset': stopListeningPlayer(); lstState.diagStatus = 'idle'; rerender(); return true;
    case 'lst-diag-pick': submitDiagChoice(Number(el.dataset.oi), false); rerender(); if (lstState.diagStatus === 'running' && lstState.autoPlay) playCurrent(); return true;
    case 'lst-diag-spell': submitDiagSpell(false); rerender(); if (lstState.diagStatus === 'running' && lstState.autoPlay) playCurrent(); return true;
    case 'lst-diag-skip':
      if (lstState.diagItems[lstState.diagIdx]?.part === 'C') submitDiagSpell(true);
      else submitDiagChoice(-1, true);
      rerender(); if (lstState.diagStatus === 'running' && lstState.autoPlay) playCurrent(); return true;
    // Word markers & cache
    case 'lst-toggle-earblind':
      if (el.dataset.wid) { toast(toggleEarBlindManual(el.dataset.wid) ? '已加入听觉盲区本' : '已移出听觉盲区本'); rerender(); }
      return true;
    case 'lst-green':
      if (el.dataset.wid) { toast(toggleWangluGreen(el.dataset.wid) ? '已标绿强化（与王陆词库互通）' : '已取消绿色标记'); rerender(); }
      return true;
    case 'lst-cache-unit': startCacheDeck(rerender); return true;
    case 'lst-cache-cancel':
      if (lstState.cacheCtrl) { try { lstState.cacheCtrl.abort(); } catch (e) {} }
      lstState.caching = false; rerender(); return true;
    default: return false;
  }
}

export function handleListeningKey(e, rerender) {
  if (!document.getElementById('listeningRoot')) return false;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;

  if (e.key === 'r' || e.key === 'R') { e.preventDefault(); playCurrent(); return true; }
  if (e.key === 's' || e.key === 'S') { e.preventDefault(); playCurrent(0.7); return true; }
  if (e.key === 'b' || e.key === 'B') {
    e.preventDefault();
    if (lstState.stage === 's0') {
      const it = lstState.sbPhase === 'learn' ? lstState.sbItems[lstState.sbLearnIdx] : lstState.sbQueue[0];
      if (it) playBridgeSequence(it, resolveAccent(0), lstState.rate);
    } else if (lstState.deck[lstState.idx]) {
      playBridgeSequence(lstState.deck[lstState.idx].item, resolveAccent(lstState.idx), lstState.rate);
    }
    return true;
  }
  if (e.key === 'h' || e.key === 'H') {
    e.preventDefault();
    if (!lstState.peekTranscript) { lstState.peekTranscript = true; lstState.stepPhase = 2; }
    else { lstState.peekTranscript = false; lstState.stepPhase = 3; }
    rerender(); return true;
  }
  if (lstState.stage === 's1' && ['1', '2', '3', '4'].includes(e.key) && lstState.deck[lstState.idx] && !lstState.results[lstState.idx]) {
    e.preventDefault();
    const oi = Number(e.key) - 1;
    const cur = lstState.deck[lstState.idx];
    const ok = !!(getS1Choices(lstState.idx, cur)[oi] && getS1Choices(lstState.idx, cur)[oi].ok);
    lstState.results[lstState.idx] = { picked: oi, ok };
    lstState.stepPhase = 2;
    saveWordResult(cur.item.wid, ok);
    if (ok) markEarBlindHit(cur.item.wid); else markEarBlindMiss(cur.item.wid);
    rerender(); return true;
  }
  if (e.key === 'g' || e.key === 'G') {
    const cur = lstState.deck[lstState.idx];
    if (cur) { e.preventDefault(); toast(toggleWangluGreen(cur.item.wid) ? '已标绿强化' : '已取消绿色标记'); if (rerender) rerender(); return true; }
  }
  if (e.key === 'ArrowLeft') { e.preventDefault(); advanceIdx(-1, rerender); return true; }
  if (e.key === 'ArrowRight') { e.preventDefault(); advanceIdx(1, rerender); return true; }
  return false;
}
