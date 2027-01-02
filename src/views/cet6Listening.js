// ============================================================
// Standalone Section: 六级听力精听特训 v5.1 (#/cet6-listening)
// Complete beginner-friendly listening suite:
// - Stage 0 (s0): 10-word Auditory Snowball (read-aloud -> shuffled blind quiz -> recycle misses)
// - Stage 1 (s1): 800 ultra-short 6-14 word sentences -> pick Chinese meaning
// - Stage 2 (s2): 400 short dual-voice M/W dialogues (Andrew + Ava, ZH/EN opts, annotation brush)
// - Stage 3 (s3): 800 short-sentence blank spelling (first-letter/length hint)
// - Diag (diag): 5-min 15-question 3-dimension diagnostic test + personalized Rx + history
// + Ear-Blind Deck (听觉盲区本) + Word->Chunk->Sentence Bridge Playback + Native Neural Rate
// ============================================================

import { getState, getWord, toggleFrequent, toggleImportant } from '../core/store.js';
import {
  speak, stopSpeech, preloadItems, cacheWordsNeuralAudio, countCachedNeuralTexts
} from '../core/speech.js';
import { esc } from '../core/utils.js';
import { toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const STATS_KEY = 'vocab_pro_cet6_listen_v2';
const EARBLIND_KEY = 'vocab_pro_cet6_earblind_v1';
const DIAG_KEY = 'vocab_pro_cet6_diag_v1';

const MALE_VOICE = 'en-US-AndrewNeural';
const FEMALE_VOICE = 'en-US-AvaNeural';
const SPEED_OPTIONS = [
  { v: 0.7, label: '0.7x（极慢精听）' },
  { v: 0.75, label: '0.75x（慢速）' },
  { v: 0.8, label: '0.8x（基础推荐）' },
  { v: 0.9, label: '0.9x（接近真题）' },
  { v: 1.0, label: '1.0x（正常美音）' }
];

const CHUNK_FUNC_WORDS = new Set([
  'a', 'an', 'the', 'to', 'in', 'at', 'on', 'of', 'for', 'with', 'from', 'about',
  'be', 'is', 'are', 'was', 'were', 'very', 'so', 'too', 'not', 'no', 'my', 'your',
  'his', 'her', 'our', 'their', 'this', 'that', 'take', 'make', 'give', 'get',
  'have', 'keep', 'feel', 'look', 'stay', 'become', 'more', 'most', 'up', 'out',
  'down', 'off', 'back', 'into', 'over', 'through', 'by', 'as', 'it'
]);

const c6State = {
  unitId: 'c6l_1',          // 'c6l_1'..'c6l_8' | '__all__'
  stage: 's1',              // 's0' | 's1' | 's2' | 's3' | 'diag'
  orderMode: 'shuffle',     // 'shuffle' | 'original'
  scope: 'all',             // 'all' | '10' | '20' | 'wrong' | 'earblind'
  optLang: 'zh',            // Stage 2: 'zh' | 'en'
  hideQuestion: false,
  revealQuestion: false,
  spellHint: true,
  rate: 0.8,
  autoPlay: true,
  loopOne: false,
  peekTranscript: false,
  stepPhase: 1,             // 1: 盲听 | 2: 看原文跟听 | 3: 关字幕复听
  deck: [],
  deckKey: '',
  idx: 0,
  choiceMap: {},
  s1OptionsMap: {},
  playSeq: 0,
  playTimer: null,
  caching: false,
  cacheCtrl: null,
  cacheDone: 0,
  cacheTotal: 0,
  drawTool: 'off',
  drawColor: 'red',
  strokes: [],
  _ro: null,
  // Stage 0: 10-word Auditory Snowball
  sbGroup: 0,               // 0..9 | 'random' | 'earblind'
  sbKey: '',
  sbPhase: 'learn',         // 'learn' | 'quiz' | 'done'
  sbItems: [],
  sbLearnIdx: 0,
  sbQueue: [],
  sbCleared: {},
  sbMissed: {},
  sbRecycled: 0,
  sbCurOpts: null,
  sbFeedback: null,         // { picked, ok, item, graduated?, skipped? }
  // 5-min 3-dimension Diagnostic Test
  diagStatus: 'idle',       // 'idle' | 'running' | 'report'
  diagRate: 0.85,
  diagItems: [],
  diagIdx: 0,
  diagAnswers: []
};

const DRAW_INKS = {
  red: { stroke: '#ef4444', darkStroke: '#f87171', width: 2.6, label: '红笔' },
  blue: { stroke: '#2563eb', darkStroke: '#60a5fa', width: 2.6, label: '蓝笔' },
  yellow: { stroke: 'rgba(250, 204, 21, 0.45)', darkStroke: 'rgba(250, 204, 21, 0.42)', width: 13, label: '荧光笔' }
};

function isDarkTheme() {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
}
function getInkSpec(colorKey = c6State.drawColor) { return DRAW_INKS[colorKey] || DRAW_INKS.red; }
function getTrainData() { return (typeof window !== 'undefined' && window.CET6_LISTEN_TRAIN) || null; }
function getFreq(wid) { return ((typeof window !== 'undefined' && window.CET6_LISTEN_FREQ) || {})[wid] || 0; }
function speakerVoice(speaker) { return speaker === 'M' ? MALE_VOICE : FEMALE_VOICE; }
function reEsc(s) { return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function shuffleArray(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

// ---------- Persistent Stats, Ear-Blind Deck & Diagnostic History ----------
function loadStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATS_KEY) || '{}');
    return { s1: parsed.s1 || {}, s2: parsed.s2 || {}, s3: parsed.s3 || {} };
  } catch (e) { return { s1: {}, s2: {}, s3: {} }; }
}

function saveResult(stage, key, ok) {
  if (!key) return;
  const st = loadStats();
  if (!st[stage]) st[stage] = {};
  st[stage][key] = { ok: !!ok, ts: Date.now() };
  try { localStorage.setItem(STATS_KEY, JSON.stringify(st)); } catch (e) {}
}

function loadEarBlind() {
  try {
    const raw = localStorage.getItem(EARBLIND_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch (e) { return {}; }
}

function saveEarBlind(map) {
  try { localStorage.setItem(EARBLIND_KEY, JSON.stringify(map || {})); } catch (e) {}
}

function getEarBlindWids() {
  const map = loadEarBlind();
  return Object.entries(map)
    .sort((a, b) => (b[1].misses - a[1].misses) || (b[1].lastSeen - a[1].lastSeen))
    .map(([wid]) => wid);
}

function isEarBlind(wid) {
  return !!loadEarBlind()[wid];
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
  if (hits >= 2) {
    delete map[wid];
    saveEarBlind(map);
    return true; // graduated!
  }
  map[wid].hits = hits;
  map[wid].lastSeen = Date.now();
  saveEarBlind(map);
  return false;
}

function toggleEarBlindManual(wid) {
  if (!wid) return false;
  const map = loadEarBlind();
  if (map[wid]) {
    delete map[wid];
    saveEarBlind(map);
    return false;
  }
  map[wid] = { misses: 1, hits: 0, addedAt: Date.now(), lastSeen: Date.now() };
  saveEarBlind(map);
  return true;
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

function getAllStage1Items() {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units)) return [];
  const out = [];
  data.units.forEach((u) => (u.stage1 || []).forEach((it) => out.push(it)));
  return out;
}

function getAllStage2Items() {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units)) return [];
  const out = [];
  data.units.forEach((u) => (u.stage2 || []).forEach((it) => out.push(it)));
  return out;
}

// ---------- Linguistic Bridge Chunk Extractor ----------
function extractBridgeChunk(rawScript, form, headword) {
  const script = String(rawScript || '').trim();
  const tokens = script.split(/\s+/).filter(Boolean);
  if (tokens.length <= 3) return script;
  const target = String(form || headword || '').toLowerCase().replace(/[^a-z'-]/g, '');
  let ti = tokens.findIndex((t) => t.toLowerCase().replace(/[^a-z'-]/g, '') === target);
  if (ti < 0 && headword) {
    const hw = headword.toLowerCase();
    ti = tokens.findIndex((t) => t.toLowerCase().replace(/[^a-z'-]/g, '').startsWith(hw.slice(0, Math.max(3, hw.length - 1))));
  }
  if (ti < 0) return tokens.slice(0, Math.min(3, tokens.length)).join(' ');

  let l = ti;
  let r = ti;
  const clean = (w) => w.toLowerCase().replace(/[^a-z'-]/g, '');
  // Expand left if adjacent word is a common collocation/function word
  if (l > 0 && (CHUNK_FUNC_WORDS.has(clean(tokens[l - 1])) || r - l < 1)) l--;
  if (l > 0 && CHUNK_FUNC_WORDS.has(clean(tokens[l])) && CHUNK_FUNC_WORDS.has(clean(tokens[l - 1]))) l--;
  // Expand right to form a natural 2–4 word phrase chunk
  if (r < tokens.length - 1 && (r - l < 2 || CHUNK_FUNC_WORDS.has(clean(tokens[r + 1])))) r++;
  while (r - l + 1 > 4) {
    if (l < ti) l++; else r--;
  }
  if (r - l + 1 < 2) {
    if (r < tokens.length - 1) r++; else if (l > 0) l--;
  }
  // Ensure chunk is strictly shorter than full script
  if (l === 0 && r === tokens.length - 1 && tokens.length > 3) {
    if (ti > 0) l = Math.max(0, ti - 1);
    if (r - l + 1 >= tokens.length) r = Math.min(tokens.length - 1, l + 2);
  }
  return tokens.slice(l, r + 1).join(' ').replace(/[.,!?;:"'—-]+$/g, '');
}

// ---------- Text Highlight Helpers ----------
function highlightForm(rawScript, form, headword) {
  const text = String(rawScript || '');
  const target = String(form || headword || '').trim();
  if (!target) return esc(text);
  const rx = new RegExp(`\\b${reEsc(target)}\\b`, 'gi');
  let out = ''; let last = 0; let m;
  while ((m = rx.exec(text)) !== null) {
    if (m.index > last) out += esc(text.slice(last, m.index));
    out += `<mark class="c6-kw">${esc(m[0])}</mark>`;
    last = rx.lastIndex;
  }
  if (last === 0) return esc(text);
  if (last < text.length) out += esc(text.slice(last));
  return out;
}

function blankScript(rawScript, form, headword) {
  const text = String(rawScript || '');
  const target = String(form || headword || '').trim();
  if (!target) return esc(text);
  const rx = new RegExp(`\\b${reEsc(target)}\\b`, 'gi');
  let out = ''; let last = 0; let m;
  while ((m = rx.exec(text)) !== null) {
    if (m.index > last) out += esc(text.slice(last, m.index));
    const len = m[0].length;
    const hint = c6State.spellHint ? `${m[0][0]}${' _'.repeat(Math.max(1, len - 1))}` : '________';
    out += `<span class="c6-blank-slot" title="${len} 个字母">${esc(hint)}</span>`;
    last = rx.lastIndex;
  }
  if (last === 0) return esc(text);
  if (last < text.length) out += esc(text.slice(last));
  return out;
}

function renderAnnotatedTurn(segRaw, keywords = [], signals = []) {
  const seg = String(segRaw || '');
  if (!seg) return '';
  const patterns = [];
  (keywords || []).forEach((k) => { const t = String(k || '').trim(); if (t.length >= 2) patterns.push({ term: t, cls: 'c6-kw', prio: 2 }); });
  (signals || []).forEach((s) => { const t = String(s || '').trim(); if (t.length >= 2) patterns.push({ term: t, cls: 'c6-sig', prio: 1 }); });
  if (!patterns.length) return esc(seg);
  const ranges = [];
  patterns.forEach(({ term, cls, prio }) => {
    const rx = new RegExp(`\\b${reEsc(term)}\\b`, 'gi');
    let m; while ((m = rx.exec(seg)) !== null) ranges.push({ start: m.index, end: m.index + m[0].length, cls, prio });
  });
  ranges.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || b.prio - a.prio);
  const merged = []; let cursor = 0;
  for (const r of ranges) { if (r.start >= cursor) { merged.push(r); cursor = r.end; } }
  if (!merged.length) return esc(seg);
  let out = ''; let last = 0;
  for (const r of merged) {
    if (r.start > last) out += esc(seg.slice(last, r.start));
    const chunk = esc(seg.slice(r.start, r.end));
    out += r.cls === 'c6-kw' ? `<mark class="c6-kw">${chunk}</mark>` : `<span class="c6-sig">${chunk}</span>`;
    last = r.end;
  }
  if (last < seg.length) out += esc(seg.slice(last));
  return out;
}

// ---------- Audio Playback (Native Prosody + Dual-Voice + Bridge) ----------
export function stopCet6ListeningPlayer() {
  c6State.playSeq++;
  if (c6State.playTimer) { clearTimeout(c6State.playTimer); c6State.playTimer = null; }
  if (c6State._ro) { try { c6State._ro.disconnect(); } catch (e) {} c6State._ro = null; }
  c6State.strokes = [];
  c6State.drawTool = 'off';
  stopSpeech();
}

function stopAudioOnly() {
  c6State.playSeq++;
  if (c6State.playTimer) { clearTimeout(c6State.playTimer); c6State.playTimer = null; }
  stopSpeech();
}

function setBridgeBadge(text) {
  const el = document.getElementById('c6BridgeNow');
  if (el) el.textContent = text || '';
}

function scheduleNext(seq, ms, fn) {
  c6State.playTimer = setTimeout(() => {
    c6State.playTimer = null;
    if (seq !== c6State.playSeq) return;
    fn();
  }, ms);
}

function playSingleLine(text, voiceId, rateVal, allowLoop = false) {
  if (!text) return;
  stopAudioOnly();
  setBridgeBadge('');
  const seq = c6State.playSeq;
  speak(text, { accent: 'en-US', voiceId: voiceId || FEMALE_VOICE, rate: rateVal }).then(() => {
    if (seq !== c6State.playSeq) return;
    if (allowLoop && c6State.loopOne) scheduleNext(seq, 1200, () => playSingleLine(text, voiceId, rateVal, true));
  });
}

function playBridgeSequence(item, rateVal = c6State.rate) {
  if (!item || !item.script) return;
  stopAudioOnly();
  const seq = c6State.playSeq;
  const word = item.form || item.headword;
  const chunk = extractBridgeChunk(item.script, item.form, item.headword);
  setBridgeBadge(`桥接播报 ① 单词：${word}`);
  speak(word, { accent: 'en-US', voiceId: FEMALE_VOICE, rate: rateVal }).then(() => {
    if (seq !== c6State.playSeq) return;
    scheduleNext(seq, 450, () => {
      setBridgeBadge(`桥接播报 ② 语块：${chunk}`);
      speak(chunk, { accent: 'en-US', voiceId: FEMALE_VOICE, rate: rateVal }).then(() => {
        if (seq !== c6State.playSeq) return;
        scheduleNext(seq, 550, () => {
          setBridgeBadge('桥接播报 ③ 完整短句');
          speak(item.script, { accent: 'en-US', voiceId: FEMALE_VOICE, rate: rateVal }).then(() => {
            if (seq === c6State.playSeq) setBridgeBadge('');
          });
        });
      });
    });
  });
}

function playDialogueWithKeywords(item, rateVal = c6State.rate) {
  if (!item || !Array.isArray(item.turns)) return;
  const kws = (item.keywords || []).filter(Boolean).slice(0, 2);
  if (!kws.length) { playDialogueSequence(item, rateVal, true, false); return; }
  stopAudioOnly();
  const seq = c6State.playSeq;
  setBridgeBadge(`先听核心词：${kws.join(' · ')}`);
  const playNextKw = (i) => {
    if (seq !== c6State.playSeq) return;
    if (i >= kws.length) {
      setBridgeBadge('正在播男女对话…');
      scheduleNext(seq, 400, () => playDialogueSequence(item, rateVal, true, false));
      return;
    }
    speak(kws[i], { accent: 'en-US', voiceId: FEMALE_VOICE, rate: rateVal }).then(() => {
      if (seq !== c6State.playSeq) return;
      scheduleNext(seq, 350, () => playNextKw(i + 1));
    });
  };
  playNextKw(0);
}

function playDialogueSequence(item, rateVal, includeQuestion = true, allowLoop = true) {
  if (!item || !Array.isArray(item.turns) || !item.turns.length) return;
  stopAudioOnly();
  const seq = c6State.playSeq;
  const t0 = item.turns[0];
  const t1 = item.turns[1];

  const afterAll = () => {
    if (seq !== c6State.playSeq) return;
    setBridgeBadge('');
    if (allowLoop && c6State.loopOne) scheduleNext(seq, 1200, () => playDialogueSequence(item, rateVal, includeQuestion, true));
  };

  const playQuestion = () => {
    if (seq !== c6State.playSeq) return;
    if (!includeQuestion || !item.questionEn) { afterAll(); return; }
    c6State.revealQuestion = true;
    const qBox = document.getElementById('c6QuestionText');
    if (qBox) {
      qBox.textContent = c6State.optLang === 'zh'
        ? `问题：${item.questionZh}（${item.questionEn}）`
        : `Question: ${item.questionEn}`;
      qBox.classList.remove('c6-q-hidden');
    }
    const qVoice = (t1 && t1.speaker === 'M') ? FEMALE_VOICE : MALE_VOICE;
    speak(`Question. ${item.questionEn}`, { accent: 'en-US', voiceId: qVoice, rate: rateVal }).then(afterAll);
  };

  speak(t0.text, { accent: 'en-US', voiceId: speakerVoice(t0.speaker), rate: rateVal }).then(() => {
    if (seq !== c6State.playSeq) return;
    if (!t1) { playQuestion(); return; }
    scheduleNext(seq, 450, () => {
      speak(t1.text, { accent: 'en-US', voiceId: speakerVoice(t1.speaker), rate: rateVal }).then(() => {
        if (seq !== c6State.playSeq) return;
        if (includeQuestion && item.questionEn) scheduleNext(seq, 600, playQuestion);
        else afterAll();
      });
    });
  });
}

function playCurrent(rateOverride = null) {
  if (c6State.stage === 's0') {
    const it = c6State.sbPhase === 'learn' ? c6State.sbItems[c6State.sbLearnIdx] : c6State.sbQueue[0];
    if (it) playSingleLine(it.headword, FEMALE_VOICE, rateOverride != null ? rateOverride : c6State.rate, false);
    return;
  }
  if (c6State.stage === 'diag') {
    const dq = c6State.diagItems[c6State.diagIdx];
    if (!dq) return;
    const r = rateOverride != null ? rateOverride : c6State.diagRate;
    if (dq.part === 'A') playSingleLine(dq.item.headword, FEMALE_VOICE, r, false);
    else if (dq.part === 'B') playSingleLine(dq.item.script, FEMALE_VOICE, r, false);
    else playDialogueSequence(dq.item, r, true, false);
    return;
  }
  const cur = c6State.deck[c6State.idx];
  if (!cur || !cur.item) return;
  const r = rateOverride != null ? rateOverride : c6State.rate;
  if (c6State.stage === 's2') playDialogueSequence(cur.item, r, true, true);
  else playSingleLine(cur.item.script, FEMALE_VOICE, r, true);
}

// ---------- Drawing Scratchpad Helpers ----------
function clearDrawing(resetTool = true) {
  c6State.strokes = [];
  if (resetTool) c6State.drawTool = 'off';
  redrawCanvas();
  syncDrawButtons();
}

function strokeOnCtx(ctx, st) {
  if (!st || !st.points || !st.points.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (st.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = st.width || 20;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    const spec = st.colorKey ? getInkSpec(st.colorKey) : null;
    ctx.strokeStyle = spec ? (isDarkTheme() ? spec.darkStroke : spec.stroke) : (st.color || '#ef4444');
    ctx.lineWidth = st.width || 2.6;
  }
  const pts = st.points;
  ctx.beginPath();
  if (pts.length === 1) { ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[0][0] + 0.01, pts[0][1] + 0.01); }
  else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) * 0.5, (pts[i][1] + pts[i + 1][1]) * 0.5);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }
  ctx.stroke();
  ctx.restore();
}

function sizeCanvasToStage(canvas) {
  const stage = document.getElementById('c6DrawStage');
  if (!canvas || !stage) return null;
  const rect = stage.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function redrawCanvas() {
  const canvas = document.getElementById('c6DrawCanvas');
  if (!canvas) return;
  const sized = sizeCanvasToStage(canvas);
  if (!sized) return;
  sized.ctx.clearRect(0, 0, sized.w, sized.h);
  for (let i = 0; i < c6State.strokes.length; i++) strokeOnCtx(sized.ctx, c6State.strokes[i]);
}

function syncDrawButtons() {
  const has = c6State.strokes.length > 0;
  const undoBtn = document.getElementById('c6UndoBtn'); if (undoBtn) undoBtn.disabled = !has;
  const clearBtn = document.getElementById('c6ClearBtn'); if (clearBtn) clearBtn.disabled = !has;
  const triggerClear = document.getElementById('c6TriggerClearBtn');
  if (triggerClear) triggerClear.hidden = !has || c6State.drawTool !== 'off';
}

function bindDrawCanvas() {
  if (c6State._ro) { try { c6State._ro.disconnect(); } catch (e) {} c6State._ro = null; }
  const stage = document.getElementById('c6DrawStage');
  const canvas = document.getElementById('c6DrawCanvas');
  if (!stage || !canvas) return;
  redrawCanvas();
  syncDrawButtons();
  let activeStroke = null; let activePointerId = null;
  const getPt = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10];
  };
  canvas.onpointerdown = (e) => {
    if (c6State.drawTool === 'off') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    const spec = getInkSpec();
    activeStroke = c6State.drawTool === 'eraser'
      ? { tool: 'eraser', color: 'rgba(0,0,0,1)', width: 20, points: [getPt(e)] }
      : { tool: 'pen', colorKey: c6State.drawColor, color: isDarkTheme() ? spec.darkStroke : spec.stroke, width: spec.width, points: [getPt(e)] };
    const sized = sizeCanvasToStage(canvas);
    if (sized) strokeOnCtx(sized.ctx, activeStroke);
  };
  canvas.onpointermove = (e) => {
    if (!activeStroke || e.pointerId !== activePointerId) return;
    e.preventDefault();
    const pt = getPt(e);
    const prev = activeStroke.points[activeStroke.points.length - 1];
    if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 1.2) return;
    activeStroke.points.push(pt);
    redrawCanvas();
    const sized = sizeCanvasToStage(canvas);
    if (sized) strokeOnCtx(sized.ctx, activeStroke);
  };
  const finishStroke = (e) => {
    if (!activeStroke || (e && e.pointerId !== activePointerId)) return;
    try { canvas.releasePointerCapture(activePointerId); } catch (err) {}
    c6State.strokes.push(activeStroke);
    activeStroke = null; activePointerId = null;
    redrawCanvas(); syncDrawButtons();
  };
  canvas.onpointerup = finishStroke;
  canvas.onpointercancel = finishStroke;
  if (typeof ResizeObserver !== 'undefined') {
    c6State._ro = new ResizeObserver(() => { if (document.getElementById('c6DrawCanvas')) redrawCanvas(); });
    c6State._ro.observe(stage);
  }
}

function renderDrawTrigger() {
  const isDrawing = c6State.drawTool !== 'off';
  const hasStrokes = c6State.strokes.length > 0;
  return `
    <button class="btn btn-xs ${isDrawing ? 'btn-primary' : 'btn-soft'} c6-draw-trigger" type="button" data-action="c6-draw-toggle" title="临时划线笔 (P)">
      ${uiIcon('edit', 12)} ${isDrawing ? '退出划线' : '划线笔'}
    </button>
    <button class="btn btn-xs c6-clear-inline" id="c6TriggerClearBtn" type="button" data-action="c6-draw-clear" ${hasStrokes && !isDrawing ? '' : 'hidden'}>
      ${uiIcon('eraser', 12)} 一键擦除
    </button>
  `;
}

function renderDrawBar() {
  if (c6State.drawTool === 'off') return '';
  const has = c6State.strokes.length > 0;
  return `
    <div class="c6-draw-bar" role="toolbar" aria-label="临时划线工具栏">
      <div class="c6-draw-group">
        <button class="btn btn-xs ${c6State.drawTool === 'pen' ? 'btn-primary' : ''}" type="button" data-action="c6-draw-pen">${uiIcon('edit', 12)} 画笔</button>
        <button class="btn btn-xs ${c6State.drawTool === 'eraser' ? 'btn-primary' : ''}" type="button" data-action="c6-draw-eraser">${uiIcon('eraser', 12)} 橡皮</button>
        <span class="c6-draw-colors" aria-label="画笔颜色">
          ${Object.entries(DRAW_INKS).map(([k, spec]) => `
            <button type="button" class="c6-color-dot c6-dot-${k} ${c6State.drawTool === 'pen' && c6State.drawColor === k ? 'active' : ''}" data-action="c6-draw-color" data-color="${k}" title="${spec.label}" aria-label="${spec.label}"></button>
          `).join('')}
        </span>
      </div>
      <div class="c6-draw-group">
        <span class="c6-draw-hint">可直接划线做记号，点「完成」选答案</span>
        <button class="btn btn-xs" id="c6UndoBtn" type="button" data-action="c6-draw-undo" ${has ? '' : 'disabled'}>撤销</button>
        <button class="btn btn-xs" id="c6ClearBtn" type="button" data-action="c6-draw-clear" ${has ? '' : 'disabled'}>${uiIcon('trash', 12)} 一键擦除</button>
        <button class="btn btn-xs btn-primary" type="button" data-action="c6-draw-off">${uiIcon('check', 12)} 完成 / 选答案</button>
      </div>
    </div>
  `;
}

// ---------- Stage 0: 10-Word Auditory Snowball Helpers ----------
function initSnowball(forceGroup = null, customItems = null) {
  if (forceGroup !== null) c6State.sbGroup = forceGroup;
  const data = getTrainData();
  if (!data || !Array.isArray(data.units)) return;

  let items = [];
  if (Array.isArray(customItems) && customItems.length) {
    items = customItems.slice(0, 10);
  } else if (c6State.sbGroup === 'earblind') {
    const ebWids = getEarBlindWids();
    const byWid = new Map(getAllStage1Items().map((it) => [it.wid, it]));
    items = ebWids.map((id) => byWid.get(id)).filter(Boolean).slice(0, 10);
  } else {
    const unitPool = c6State.unitId === '__all__'
      ? getAllStage1Items()
      : ((data.units.find((u) => u.id === c6State.unitId) || {}).stage1 || []);
    if (c6State.sbGroup === 'random' || c6State.unitId === '__all__') {
      items = shuffleArray(unitPool).slice(0, 10);
    } else {
      const g = Math.max(0, Math.min(9, Number(c6State.sbGroup) || 0));
      items = unitPool.slice(g * 10, g * 10 + 10);
    }
  }

  c6State.sbKey = `${c6State.unitId}|${c6State.sbGroup}`;
  c6State.sbItems = items;
  c6State.sbLearnIdx = 0;
  c6State.sbPhase = 'learn';
  c6State.sbQueue = [];
  c6State.sbCleared = {};
  c6State.sbMissed = {};
  c6State.sbRecycled = 0;
  c6State.sbCurOpts = null;
  c6State.sbFeedback = null;
}

function startSnowballQuiz() {
  c6State.sbPhase = 'quiz';
  c6State.sbQueue = shuffleArray(c6State.sbItems.slice());
  c6State.sbCleared = {};
  c6State.sbMissed = {};
  c6State.sbRecycled = 0;
  c6State.sbFeedback = null;
  buildSnowballOpts();
}

function buildSnowballOpts() {
  const head = c6State.sbQueue[0];
  if (!head) { c6State.sbCurOpts = null; return; }
  c6State.sbCurOpts = shuffleArray([
    { text: head.meaningZh, ok: true },
    ...(head.distractorsZh || []).slice(0, 3).map((t) => ({ text: t, ok: false }))
  ]);
}

function answerSnowball(oi, skipped = false) {
  if (c6State.sbFeedback || !c6State.sbQueue.length) return;
  const item = c6State.sbQueue[0];
  const opts = c6State.sbCurOpts || [];
  const ok = !skipped && !!(opts[oi] && opts[oi].ok);
  let graduated = false;
  if (ok) {
    graduated = markEarBlindHit(item.wid);
    saveResult('s1', item.wid, true);
  } else {
    markEarBlindMiss(item.wid);
    saveResult('s1', item.wid, false);
    c6State.sbMissed[item.wid] = true;
  }
  c6State.sbFeedback = { picked: oi, ok, item, graduated, skipped };
  if (!ok) playSingleLine(item.headword, FEMALE_VOICE, c6State.rate, false);
}

function advanceSnowballFeedback() {
  const fb = c6State.sbFeedback;
  if (!fb) return;
  const item = c6State.sbQueue.shift();
  if (fb.ok) {
    c6State.sbCleared[item.wid] = true;
  } else {
    // Recycle 2-3 positions later so learner hears & conquers it again!
    const insertAt = Math.min(c6State.sbQueue.length, Math.max(1, 2));
    c6State.sbQueue.splice(insertAt, 0, item);
    c6State.sbRecycled++;
  }
  c6State.sbFeedback = null;
  if (!c6State.sbQueue.length) {
    c6State.sbPhase = 'done';
    c6State.sbCurOpts = null;
  } else {
    buildSnowballOpts();
    if (c6State.autoPlay) playSingleLine(c6State.sbQueue[0].headword, FEMALE_VOICE, c6State.rate, false);
  }
}

// ---------- 5-Min Diagnostic Test Helpers ----------
function startDiagnostic() {
  const s1All = shuffleArray(getAllStage1Items());
  const s2All = shuffleArray(getAllStage2Items());
  const partA = s1All.slice(0, 5).map((item) => ({
    part: 'A',
    item,
    opts: shuffleArray([{ text: item.meaningZh, ok: true }, ...(item.distractorsZh || []).slice(0, 3).map((t) => ({ text: t, ok: false }))])
  }));
  const partB = s1All.slice(5, 10).map((item) => ({
    part: 'B',
    item,
    opts: shuffleArray([{ text: item.meaningZh, ok: true }, ...(item.distractorsZh || []).slice(0, 3).map((t) => ({ text: t, ok: false }))])
  }));
  const partC = s2All.slice(0, 5).map((item) => ({
    part: 'C',
    item,
    opts: (item.optionsZh || []).map((t, oi) => ({ text: t.replace(/^[A-D]\.\s*/, ''), ok: oi === item.answer }))
  }));
  c6State.diagItems = [...partA, ...partB, ...partC];
  c6State.diagIdx = 0;
  c6State.diagAnswers = [];
  c6State.diagStatus = 'running';
}

function submitDiagAnswer(oi, skipped = false) {
  const q = c6State.diagItems[c6State.diagIdx];
  if (!q) return;
  const ok = !skipped && !!(q.opts[oi] && q.opts[oi].ok);
  const wids = q.part === 'C' ? (q.item.targetWids || []) : [q.item.wid];
  if (!ok) wids.forEach((wid) => markEarBlindMiss(wid));
  c6State.diagAnswers.push({ part: q.part, ok, wids, picked: skipped ? -1 : oi });
  stopAudioOnly();
  if (c6State.diagIdx < c6State.diagItems.length - 1) {
    c6State.diagIdx++;
  } else {
    const scoreA = c6State.diagAnswers.filter((a) => a.part === 'A' && a.ok).length;
    const scoreB = c6State.diagAnswers.filter((a) => a.part === 'B' && a.ok).length;
    const scoreC = c6State.diagAnswers.filter((a) => a.part === 'C' && a.ok).length;
    const missedWids = [];
    c6State.diagAnswers.filter((a) => !a.ok).forEach((a) => a.wids.forEach((w) => { if (!missedWids.includes(w)) missedWids.push(w); }));
    saveDiagRun({
      ts: Date.now(),
      rate: c6State.diagRate,
      scoreA, scoreB, scoreC,
      total: scoreA + scoreB + scoreC,
      missedWids
    });
    c6State.diagStatus = 'report';
  }
}

// ---------- Standard Deck Helpers ----------
function getPool() {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units)) return [];
  const srcUnits = c6State.unitId === '__all__' ? data.units : data.units.filter((u) => u.id === c6State.unitId);
  const out = [];
  srcUnits.forEach((u) => {
    const arr = c6State.stage === 's2' ? (u.stage2 || []) : (u.stage1 || []);
    arr.forEach((item) => out.push({ unitId: u.id, unitShort: u.shortTitle || u.title, item }));
  });
  return out;
}

function buildDeck(forceReshuffle = false) {
  const key = `${c6State.unitId}|${c6State.stage}|${c6State.orderMode}|${c6State.scope}`;
  if (!forceReshuffle && c6State.deckKey === key && c6State.deck.length) return c6State.deck;

  let pool = getPool();
  const st = loadStats();
  if (c6State.scope === 'earblind') {
    const ebSet = new Set(getEarBlindWids());
    pool = c6State.stage === 's2'
      ? pool.filter(({ item }) => (item.targetWids || []).some((w) => ebSet.has(w)))
      : getAllStage1Items().filter((it) => ebSet.has(it.wid)).map((item) => ({ unitId: '__eb__', unitShort: '听觉盲区', item }));
  } else if (c6State.scope === 'wrong') {
    pool = pool.filter(({ item }) => {
      const k = c6State.stage === 's2' ? item.id : item.wid;
      const rec = st[c6State.stage] && st[c6State.stage][k];
      return rec && rec.ok === false;
    });
  }
  if (c6State.orderMode === 'shuffle' || c6State.scope === '10' || c6State.scope === '20') pool = shuffleArray(pool);
  if (c6State.scope === '10' || c6State.scope === '20') pool = pool.slice(0, Number(c6State.scope));

  c6State.deck = pool;
  c6State.deckKey = key;
  c6State.idx = 0;
  c6State.revealQuestion = false;
  c6State.peekTranscript = false;
  c6State.stepPhase = 1;
  c6State.choiceMap = {};
  c6State.s1OptionsMap = {};
  c6State.strokes = [];
  c6State.drawTool = 'off';
  return pool;
}

function getS1Options(idx, item) {
  if (!c6State.s1OptionsMap[idx]) {
    c6State.s1OptionsMap[idx] = shuffleArray([
      { text: item.meaningZh, ok: true },
      ...(item.distractorsZh || []).slice(0, 3).map((t) => ({ text: t, ok: false }))
    ]);
  }
  return c6State.s1OptionsMap[idx];
}

function collectCurrentDeckAudioItems() {
  const items = [];
  c6State.deck.forEach(({ item }) => {
    if (c6State.stage === 's2') {
      (item.turns || []).forEach((t) => { if (t && t.text) items.push({ text: t.text, voiceId: speakerVoice(t.speaker) }); });
      if (item.questionEn) {
        const lastSpk = item.turns && item.turns[1] ? item.turns[1].speaker : 'W';
        items.push({ text: `Question. ${item.questionEn}`, voiceId: lastSpk === 'M' ? FEMALE_VOICE : MALE_VOICE });
      }
    } else if (item.script) {
      items.push({ text: item.script, voiceId: FEMALE_VOICE });
    }
  });
  return items;
}

function refreshCacheStatusAsync() {
  const el = document.getElementById('c6CacheStat');
  if (!el) return;
  const items = collectCurrentDeckAudioItems();
  if (!items.length) { el.textContent = '当前筛选无音频'; el.className = 'tag'; return; }
  const key = c6State.deckKey;
  countCachedNeuralTexts(items, { accent: 'en-US', rate: c6State.rate }).then((res) => {
    if (c6State.deckKey !== key) return;
    const node = document.getElementById('c6CacheStat');
    if (!node) return;
    if (res.cached >= res.total && res.total > 0) { node.textContent = `已全部离线缓存 ${res.cached}/${res.total} 条`; node.className = 'tag tag-green'; }
    else if (res.cached > 0) { node.textContent = `已缓存 ${res.cached}/${res.total} 条`; node.className = 'tag tag-blue'; }
    else { node.textContent = `尚未离线缓存 (0/${res.total} 条)`; node.className = 'tag'; }
  }).catch(() => {});
}

// ---------- Shared UI Blocks ----------
function renderStepsGuide(answered) {
  const p = answered ? Math.max(2, c6State.stepPhase) : c6State.stepPhase;
  const cls = (n) => (p === n ? 'active' : (p > n ? 'done' : ''));
  return `
    <div class="c6-steps-bar" aria-label="三遍精听步骤">
      <span class="c6-step ${cls(1)}">① ${c6State.rate}x 先听一遍</span>
      <span class="c6-step-arr">→</span>
      <span class="c6-step ${cls(2)}">② 看原文跟听</span>
      <span class="c6-step-arr">→</span>
      <span class="c6-step ${cls(3)}">③ 关字幕复听</span>
    </div>
  `;
}

function renderIntensiveHero(isDialogue, allowDraw = true) {
  return `
    <div class="ctx-audio-hero">
      <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play">
        ${uiIcon('volume', 16)} ${isDialogue ? '播放男女对话 (R)' : '播放短句 (R)'}
      </button>
      <button class="btn btn-sm btn-soft" type="button" data-action="c6-play-bridge" title="词→语块→短句三级桥接播放 (快捷键 B)">
        ${uiIcon('layers', 13)} ${isDialogue ? '词→对话 (B)' : '词→块→句 (B)'}
      </button>
      <button class="btn btn-sm" type="button" data-action="c6-play-slow" title="0.7x 极慢语速再听一遍 (快捷键 S)">
        0.7x 慢听 (S)
      </button>
      <button class="btn btn-sm ${c6State.peekTranscript ? 'btn-primary' : ''}" type="button" data-action="c6-toggle-peek" title="看原文跟听 / 关字幕复听 (快捷键 H)">
        ${uiIcon(c6State.peekTranscript ? 'eye-off' : 'eye', 14)} ${c6State.peekTranscript ? '关字幕复听' : '看原文跟听'}
      </button>
      <button class="btn btn-sm ${c6State.loopOne ? 'btn-primary' : ''}" type="button" data-action="c6-toggle-loop">
        ${uiIcon('repeat', 13)} ${c6State.loopOne ? '循环中' : '单句循环'}
      </button>
      ${allowDraw ? renderDrawTrigger() : ''}
    </div>
    <div id="c6BridgeNow" class="c6-bridge-badge" aria-live="polite"></div>
  `;
}

function renderWordActions(wid) {
  const appState = getState();
  const w = getWord(wid);
  if (!w) return '';
  const freq = getFreq(wid);
  const inFreq = !!appState.frequent.words[wid];
  const inImp = !!appState.important.words[wid];
  const inEb = isEarBlind(wid);
  return `
    <span class="c6-word-pill">
      <button class="c6-wp-main" type="button" data-action="word-detail" data-wid="${esc(wid)}">
        <strong>${esc(w.headword)}</strong>
        ${freq ? `<span class="c6-freq">真题${freq}套</span>` : ''}
      </button>
      <button class="c6-wp-btn ${inEb ? 'on-blue' : ''}" type="button" data-action="c6-toggle-earblind" data-wid="${esc(wid)}" title="${inEb ? '移出听觉盲区本' : '加入听觉盲区本（耳朵不熟）'}">耳</button>
      <button class="c6-wp-btn ${inFreq ? 'on-red' : ''}" type="button" data-action="c6-toggle-freq" data-wid="${esc(wid)}" title="${inFreq ? '移出常错本' : '加入常错本'}">错</button>
      <button class="c6-wp-btn ${inImp ? 'on-amber' : ''}" type="button" data-action="c6-toggle-imp" data-wid="${esc(wid)}" title="${inImp ? '移出重要本' : '加入重要本'}">${inImp ? '★' : '☆'}</button>
    </span>
  `;
}

function renderPeekSentence(item) {
  if (!c6State.peekTranscript) return '';
  const chunk = extractBridgeChunk(item.script, item.form, item.headword);
  return `
    <div class="c6-peek-box">
      <div class="ctx-script-head">
        <span class="muted small" style="font-weight:700">原文对照（跟着声音默读，听熟后点「关字幕复听」）</span>
        <button class="btn btn-xs" type="button" data-action="c6-toggle-peek">关字幕</button>
      </div>
      <div class="ctx-script-en">${highlightForm(item.script, item.form, item.headword)}</div>
      <div class="ctx-script-zh">${esc(item.zh)}</div>
      <div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>
    </div>
  `;
}

function renderPeekDialogue(item) {
  if (!c6State.peekTranscript) return '';
  return `
    <div class="c6-peek-box">
      <div class="ctx-script-head">
        <span class="muted small" style="font-weight:700">双人对话原文对照（点每句喇叭可单独精听）</span>
        <button class="btn btn-xs" type="button" data-action="c6-toggle-peek">关字幕</button>
      </div>
      <div class="c6-turns-list">
        ${(item.turns || []).map((t, ti) => `
          <div class="c6-turn-row ${ti === item.evidenceTurn ? 'is-ev' : ''}">
            <button class="c6-spk-btn ${t.speaker === 'M' ? 'spk-m' : 'spk-w'}" type="button" data-action="c6-play-turn" data-ti="${ti}">
              ${t.speaker === 'M' ? '男' : '女'} ${uiIcon('volume', 11)}
            </button>
            <div class="c6-turn-body">
              <div class="ctx-script-en">${renderAnnotatedTurn(t.text, item.keywords, item.signals)}</div>
              <div class="ctx-script-zh">${esc(t.zh)}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

// ---------- Stage 0 Renderer: 10-Word Auditory Snowball ----------
function renderSnowballView() {
  const ebCount = getEarBlindWids().length;
  const expectedKey = `${c6State.unitId}|${c6State.sbGroup}`;
  if (c6State.sbKey !== expectedKey || (!c6State.sbItems.length && c6State.sbGroup !== 'earblind')) {
    initSnowball(c6State.sbGroup);
  }
  const groupBar = `
    <div class="c6-sb-groups">
      ${c6State.unitId !== '__all__' ? Array.from({ length: 10 }, (_, g) => `
        <button class="chip chip-sm ${c6State.sbGroup === g ? 'chip-active' : ''}" type="button" data-action="c6-sb-group" data-group="${g}">第${g + 1}组 (${g * 10 + 1}–${g * 10 + 10})</button>
      `).join('') : ''}
      <button class="chip chip-sm ${c6State.sbGroup === 'random' ? 'chip-active' : ''}" type="button" data-action="c6-sb-group" data-group="random">随机10词</button>
      <button class="chip chip-sm ${c6State.sbGroup === 'earblind' ? 'chip-active' : ''}" type="button" data-action="c6-sb-group" data-group="earblind">${uiIcon('headphones', 12)} 听觉盲区专练 (${ebCount})</button>
    </div>
  `;

  if (!c6State.sbItems.length) {
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="empty-state" style="padding:32px 16px">
          <div style="font-size:15.5px;font-weight:720;color:var(--text)">${c6State.sbGroup === 'earblind' ? '听觉盲区本目前是空的' : '该组暂无单词'}</div>
          <div class="muted small">平时在滚雪球、短句辨词、诊断测试中听错或手动点「耳」的词都会自动收进来。</div>
          <button class="btn btn-sm btn-primary" type="button" data-action="c6-sb-group" data-group="0" style="margin-top:8px">开始第 1 组 10 词</button>
        </div>
      </div>
    `;
  }

  if (c6State.sbPhase === 'learn') {
    const it = c6State.sbItems[c6State.sbLearnIdx] || c6State.sbItems[0];
    const w = getWord(it.wid);
    const inEb = isEarBlind(it.wid);
    const pct = Math.round(((c6State.sbLearnIdx + 1) / c6State.sbItems.length) * 100);
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="ctx-paper-top">
          <span class="tag tag-blue">Step 1/2 熟音跟读 · ${c6State.sbLearnIdx + 1} / ${c6State.sbItems.length}</span>
          <button class="btn btn-xs btn-soft" type="button" data-action="c6-sb-start-quiz">跳过跟读，直接盲听闯关 →</button>
        </div>
        <div class="progress" style="margin:8px 0 12px"><div class="progress-bar" style="width:${pct}%"></div></div>

        <div class="c6-sb-hero">
          <div class="c6-sb-word">${esc(it.headword)}</div>
          ${w && w.phonetic ? `<div class="c6-sb-ipa">${esc(w.phonetic)}</div>` : ''}
          <div class="c6-sb-mean">${esc(it.meaningZh)}</div>
          <div class="c6-sb-guide">听标准美音，盯着重音<strong>大声跟读 2 遍</strong>，让嘴巴记住这个声音</div>
        </div>

        <div class="ctx-audio-hero" style="justify-content:center">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play">${uiIcon('volume', 16)} 听单词 (R)</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm btn-soft" type="button" data-action="c6-play-bridge">${uiIcon('layers', 13)} 词→块→句 (B)</button>
          <button class="btn btn-sm ${inEb ? 'btn-primary' : ''}" type="button" data-action="c6-toggle-earblind" data-wid="${esc(it.wid)}">${inEb ? '已在听觉盲区' : '耳朵不熟'}</button>
        </div>
        <div id="c6BridgeNow" class="c6-bridge-badge" aria-live="polite"></div>

        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 发音与听音提示</div>
          <div class="ctx-para-text">${esc(it.tip)}</div>
        </div>

        <div class="btn-row" style="margin-top:14px;justify-content:space-between">
          <button class="btn btn-sm" type="button" data-action="c6-sb-learn-prev" ${c6State.sbLearnIdx <= 0 ? 'disabled' : ''}>← 上一词</button>
          <button class="btn btn-primary" type="button" data-action="c6-sb-learn-next">
            ${c6State.sbLearnIdx < c6State.sbItems.length - 1 ? '跟读熟了，下一个 → (Enter)' : '开始 10 词盲听闯关 → (Enter)'}
          </button>
        </div>
      </div>
    `;
  }

  if (c6State.sbPhase === 'quiz') {
    const it = c6State.sbQueue[0];
    const w = getWord(it.wid);
    const clearedCnt = Object.keys(c6State.sbCleared).length;
    const total = c6State.sbItems.length;
    const opts = c6State.sbCurOpts || [];
    const fb = c6State.sbFeedback;
    const pct = Math.round((clearedCnt / Math.max(1, total)) * 100);
    return `
      <div class="ctx-paper">
        ${groupBar}
        <div class="ctx-paper-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="tag tag-green">Step 2/2 盲听通关</span>
            <span class="tag tag-blue">已攻克 ${clearedCnt} / ${total}</span>
            <span class="tag">待测 ${c6State.sbQueue.length} 词</span>
          </div>
          <button class="btn btn-xs" type="button" data-action="c6-sb-back-learn">回 Step 1 重读</button>
        </div>
        <div class="progress" style="margin:8px 0 12px"><div class="progress-bar" style="width:${pct}%"></div></div>

        <div class="ctx-audio-hero">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play">${uiIcon('volume', 16)} 盲听单词 (R)</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm btn-soft" type="button" data-action="c6-sb-hint-sentence">听短句提示 (B)</button>
          ${!fb ? `<button class="btn btn-sm" type="button" data-action="c6-sb-skip">没听出，看词重听</button>` : ''}
        </div>
        <div id="c6BridgeNow" class="c6-bridge-badge" aria-live="polite"></div>

        <div class="c6-options c6-options-grid" role="group" aria-label="四个中文释义">
          ${opts.map((opt, oi) => {
            let cls = 'c6-opt';
            if (fb) {
              if (opt.ok) cls += ' ok';
              else if (oi === fb.picked && !fb.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `<button class="${cls}" type="button" data-action="c6-sb-pick" data-oi="${oi}" ${fb ? 'disabled' : ''}><span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span></button>`;
          }).join('')}
        </div>

        ${fb ? `
          <div class="ctx-verdict ${fb.ok ? 'ok' : 'bad'}">
            ${fb.ok
              ? `${uiIcon('check', 16)} 盲听秒对！<strong>${esc(fb.item.headword)}</strong>${w && w.phonetic ? ` <span class="muted small">${esc(w.phonetic)}</span>` : ''} = ${esc(fb.item.meaningZh)}${fb.graduated ? ' · <span class="tag tag-green">已从听觉盲区毕业</span>' : ''}`
              : `${uiIcon('x', 16)} 没听出：<strong>${esc(fb.item.headword)}</strong>${w && w.phonetic ? ` <span class="muted small">${esc(w.phonetic)}</span>` : ''} = ${esc(fb.item.meaningZh)} · 已放回队列稍后复测，并记入「听觉盲区本」`}
          </div>
          <div class="c6-transcript-card">
            <div class="ctx-script-en">${highlightForm(fb.item.script, fb.item.form, fb.item.headword)}</div>
            <div class="ctx-script-zh">${esc(fb.item.zh)}</div>
          </div>
          <div class="btn-row" style="margin-top:12px">
            <button class="btn btn-primary" type="button" data-action="c6-sb-fb-next">继续下一词 → (Enter)</button>
            <button class="btn btn-sm" type="button" data-action="c6-play-bridge">${uiIcon('layers', 13)} 词→块→句巩固</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  const missedWids = Object.keys(c6State.sbMissed);
  const firstTryOk = c6State.sbItems.length - missedWids.length;
  return `
    <div class="ctx-paper">
      ${groupBar}
      <div class="c6-sb-hero">
        <div style="font-size:22px;font-weight:800;color:var(--green-text)">${uiIcon('award', 22)} 本组 ${c6State.sbItems.length} 词听觉通关！</div>
        <div class="muted" style="margin-top:8px">一次听对 <b>${firstTryOk} / ${c6State.sbItems.length}</b> · 滚雪球复测 <b>${c6State.sbRecycled}</b> 次</div>
        ${missedWids.length ? `
          <div class="c6-word-chips" style="justify-content:center;margin-top:14px">
            <span class="muted small">已记入「听觉盲区本」：</span>
            ${missedWids.map(renderWordActions).join('')}
          </div>
        ` : '<div class="tag tag-green" style="margin-top:12px">全部一次盲听秒过！太棒了</div>'}
      </div>
      <div class="btn-row" style="justify-content:center">
        ${typeof c6State.sbGroup === 'number' && c6State.sbGroup < 9 ? `<button class="btn btn-primary" type="button" data-action="c6-sb-group" data-group="${c6State.sbGroup + 1}">进入下一组（第 ${c6State.sbGroup + 2} 组）→</button>` : ''}
        <button class="btn btn-soft" type="button" data-action="c6-sb-to-s1">去「短句辨词」实战这些词</button>
        <button class="btn" type="button" data-action="c6-sb-start-quiz">再来一轮盲听</button>
      </div>
    </div>
  `;
}

// ---------- Stage 1 / 2 / 3 Cards ----------
function renderStage1Card(entry, idx, total) {
  const item = entry.item;
  const opts = getS1Options(idx, item);
  const pickedInfo = c6State.choiceMap[idx];
  const answered = !!pickedInfo;
  const freq = getFreq(item.wid);
  const chunk = extractBridgeChunk(item.script, item.form, item.headword);
  const doneCount = Object.keys(c6State.choiceMap).length;
  const rightCount = Object.values(c6State.choiceMap).filter((x) => x && x.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 1 关 · ${idx + 1} / ${total}</span>
          ${freq ? `<span class="tag tag-amber">真题 ${freq} 套</span>` : ''}
          <span class="tag ${c6State.orderMode === 'shuffle' ? 'tag-green' : ''}">${c6State.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="c6-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="c6-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已判 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 听不清点「词→块→句」或「看原文跟听」'}
      </div>
      <div class="progress" style="margin:6px 0 10px"><div class="progress-bar" style="width:${pct}%"></div></div>

      ${renderStepsGuide(answered)}
      ${renderIntensiveHero(false, true)}
      ${renderDrawBar()}
      ${renderPeekSentence(item)}

      <div class="c6-draw-stage ${c6State.drawTool !== 'off' ? 'is-drawing' : ''}" id="c6DrawStage">
        <div class="c6-target-banner">
          目标高频词：${answered ? `<strong>${esc(item.headword)}</strong>` : '<span class="muted">先听句子，选出它的中文意思（不会可直接看原文）</span>'}
        </div>
        <div class="c6-options c6-options-grid" role="group" aria-label="四个中文释义">
          ${opts.map((opt, oi) => {
            let cls = 'c6-opt';
            if (answered) {
              if (opt.ok) cls += ' ok';
              else if (oi === pickedInfo.picked && !pickedInfo.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `<button class="${cls}" type="button" data-action="c6-pick-s1" data-oi="${oi}" ${answered ? 'disabled' : ''}><span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span></button>`;
          }).join('')}
        </div>

        ${answered ? `
          <div class="ctx-verdict ${pickedInfo.ok ? 'ok' : 'bad'}">
            ${pickedInfo.ok
              ? `${uiIcon('check', 16)} 辨义正确！<strong>${esc(item.headword)}</strong> = ${esc(item.meaningZh)}`
              : `${uiIcon('x', 16)} 正确意思：<strong>${esc(item.headword)}</strong> = ${esc(item.meaningZh)} · 已加入「听觉盲区本」`}
          </div>
          <div class="c6-transcript-card">
            <div class="ctx-script-head">
              <span class="muted small" style="font-weight:700">原句精听</span>
              <div class="btn-row tight">
                <button class="btn btn-xs btn-soft" type="button" data-action="c6-play-bridge">${uiIcon('layers', 12)} 词→块→句</button>
                <button class="btn btn-xs" type="button" data-action="c6-play-slow">0.7x 慢听</button>
              </div>
            </div>
            <div class="ctx-script-en">${highlightForm(item.script, item.form, item.headword)}</div>
            <div class="ctx-script-zh">${esc(item.zh)}</div>
            <div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>
          </div>
        ` : ''}
        <canvas id="c6DrawCanvas" class="c6-draw-canvas ${c6State.drawTool !== 'off' ? 'active' : ''} ${c6State.drawTool === 'eraser' ? 'eraser' : ''}" aria-hidden="true"></canvas>
      </div>

      ${answered ? `
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 听音提示</div>
          <div class="ctx-para-text">${esc(item.tip)}</div>
        </div>
        <div class="c6-word-chips">${renderWordActions(item.wid)}</div>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" type="button" data-action="c6-next">${idx < total - 1 ? '下一句 →' : '再来一轮'}</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听确认</button>
        </div>
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 播放 · <code>B</code> 词→块→句 · <code>S</code> 0.7x慢听 · <code>H</code> 看/关原文 · <code>P</code> 划线笔</p>
    </div>
  `;
}

function renderStage2Card(entry, idx, total) {
  const item = entry.item;
  const pickedInfo = c6State.choiceMap[idx];
  const answered = !!pickedInfo;
  const showQ = answered || !c6State.hideQuestion || c6State.revealQuestion;
  const doneCount = Object.keys(c6State.choiceMap).length;
  const rightCount = Object.values(c6State.choiceMap).filter((x) => x && x.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);
  const options = c6State.optLang === 'en' ? (item.optionsEn || []) : (item.optionsZh || []);
  const t0 = (item.turns && item.turns[0]) || { speaker: 'M', text: '' };
  const t1 = (item.turns && item.turns[1]) || { speaker: 'W', text: '' };

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 2 关 · ${idx + 1} / ${total}</span>
          <span class="tag tag-amber">${esc(item.scene || '生活')}</span>
          <span class="tag">${esc(item.skill || '转折听后面')}</span>
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="c6-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="c6-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已答 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 真实男女双声（Andrew / Ava），点「词→对话」先熟词再听对话'}
      </div>
      <div class="progress" style="margin:6px 0 10px"><div class="progress-bar" style="width:${pct}%"></div></div>

      ${renderStepsGuide(answered)}
      ${renderIntensiveHero(true, true)}

      <div class="c6-turn-quick-row">
        <button class="btn btn-xs" type="button" data-action="c6-play-turn" data-ti="0">${uiIcon('volume', 11)} 第 1 句（${t0.speaker === 'M' ? '男声' : '女声'}）</button>
        <button class="btn btn-xs" type="button" data-action="c6-play-turn" data-ti="1">${uiIcon('volume', 11)} 第 2 句（${t1.speaker === 'M' ? '男声' : '女声'}）</button>
        <button class="btn btn-xs" type="button" data-action="c6-play-q">${uiIcon('volume', 11)} 只播问题</button>
        <div class="seg seg-xs" style="margin-left:auto" aria-label="选项语言">
          <button class="seg-btn ${c6State.optLang === 'zh' ? 'active' : ''}" type="button" data-action="c6-opt-lang" data-lang="zh">中文选项</button>
          <button class="seg-btn ${c6State.optLang === 'en' ? 'active' : ''}" type="button" data-action="c6-opt-lang" data-lang="en">英文选项</button>
        </div>
      </div>

      ${renderDrawBar()}
      ${renderPeekDialogue(item)}

      <div class="c6-draw-stage ${c6State.drawTool !== 'off' ? 'is-drawing' : ''}" id="c6DrawStage">
        <button type="button" id="c6QuestionText" class="c6-question-box ${showQ ? '' : 'c6-q-hidden'}" data-action="c6-reveal-q">
          ${showQ
            ? (c6State.optLang === 'zh'
              ? `问题：${esc(item.questionZh)} <span class="muted small" style="font-weight:500">(${esc(item.questionEn)})</span>`
              : `Question: ${esc(item.questionEn)}`)
            : `${uiIcon('eye', 14)} 已隐藏题干：先扫选项，播完自动读问题（点击提前查看）`}
        </button>

        <div class="c6-options" role="group" aria-label="四个选项">
          ${options.map((opt, oi) => {
            let cls = 'c6-opt';
            if (answered) {
              if (oi === item.answer) cls += ' ok';
              else if (oi === pickedInfo.picked && !pickedInfo.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `
              <button class="${cls}" type="button" data-action="c6-pick-s2" data-oi="${oi}" ${answered ? 'disabled' : ''}>
                <span>${esc(opt)}</span>
                ${answered && oi === item.answer ? `<span class="c6-opt-badge ok">✓ 正确</span>` : ''}
                ${answered && oi === pickedInfo.picked && !pickedInfo.ok ? `<span class="c6-opt-badge bad">✗ 你的选择</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        ${answered ? `
          <div class="ctx-verdict ${pickedInfo.ok ? 'ok' : 'bad'}">
            ${pickedInfo.ok
              ? `${uiIcon('check', 16)} 回答正确！本题技巧：<span class="c6-skill-tag">${esc(item.skill)}</span>`
              : `${uiIcon('x', 16)} 正确答案是 <strong>${['A', 'B', 'C', 'D'][item.answer]}</strong>。本题技巧：<span class="c6-skill-tag">${esc(item.skill)}</span>`}
          </div>
          <div class="c6-transcript-card">
            <div class="ctx-script-head">
              <span class="muted small" style="font-weight:700">双声对话精讲（点「男/女」单句复听）</span>
              <span class="c6-legend"><span><i class="dot-kw"></i>核心词</span><span><i class="dot-sig"></i>信号词</span><span><i class="dot-ev"></i>答案句</span></span>
            </div>
            <div class="c6-turns-list">
              ${(item.turns || []).map((t, ti) => `
                <div class="c6-turn-row ${ti === item.evidenceTurn ? 'is-ev' : ''}">
                  <button class="c6-spk-btn ${t.speaker === 'M' ? 'spk-m' : 'spk-w'}" type="button" data-action="c6-play-turn" data-ti="${ti}">
                    ${t.speaker === 'M' ? '男' : '女'} ${uiIcon('volume', 11)}
                  </button>
                  <div class="c6-turn-body">
                    <div class="ctx-script-en">${renderAnnotatedTurn(t.text, item.keywords, item.signals)}</div>
                    <div class="ctx-script-zh">${esc(t.zh)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        <canvas id="c6DrawCanvas" class="c6-draw-canvas ${c6State.drawTool !== 'off' ? 'active' : ''} ${c6State.drawTool === 'eraser' ? 'eraser' : ''}" aria-hidden="true"></canvas>
      </div>

      ${answered ? `
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 解题思路（小白直觉版）</div>
          <div class="ctx-para-text">${esc(item.tip)}</div>
        </div>
        <div class="c6-word-chips"><span class="muted small" style="font-weight:660">本题高频词：</span>${(item.targetWids || []).map(renderWordActions).join('')}</div>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" type="button" data-action="c6-next">${idx < total - 1 ? '下一题 →' : '再来一轮'}</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听整段</button>
        </div>
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 播放 · <code>B</code> 词→对话 · <code>S</code> 0.7x慢听 · <code>H</code> 看/关原文 · <code>P</code> 划线笔</p>
    </div>
  `;
}

function renderStage3Card(entry, idx, total) {
  const item = entry.item;
  const res = c6State.choiceMap[idx];
  const answered = !!res;
  const freq = getFreq(item.wid);
  const chunk = extractBridgeChunk(item.script, item.form, item.headword);
  const doneCount = Object.keys(c6State.choiceMap).length;
  const rightCount = Object.values(c6State.choiceMap).filter((x) => x && x.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);
  const formLen = (item.form || item.headword || '').length;

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 3 关 · ${idx + 1} / ${total}</span>
          ${freq ? `<span class="tag tag-amber">真题 ${freq} 套</span>` : ''}
          <span class="tag">${formLen} 个字母</span>
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="c6-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="c6-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已填 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 听短句把空缺高频词填出来，拼写原形或句中变形都算对'}
      </div>
      <div class="progress" style="margin:6px 0 10px"><div class="progress-bar" style="width:${pct}%"></div></div>

      ${renderStepsGuide(answered)}
      ${renderIntensiveHero(false, false)}
      ${renderPeekSentence(item)}

      <div class="c6-spell-box">
        <div class="c6-spell-sentence">${answered ? highlightForm(item.script, item.form, item.headword) : blankScript(item.script, item.form, item.headword)}</div>
        <div class="ctx-script-zh" style="margin-top:8px">中文意思：${esc(item.zh)}</div>
        ${answered ? `<div class="c6-chunk-chip">${uiIcon('layers', 12)} 核心语块：<strong>${esc(chunk)}</strong></div>` : ''}
      </div>

      ${!answered ? `
        <div class="c6-spell-input-row">
          <input id="c6SpellInput" class="input ctx-input" type="text" placeholder="${c6State.spellHint ? `输入空缺单词（首字母 ${esc((item.form || item.headword)[0])}，${formLen} 字母）` : '听声音输入空缺单词…'}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
          <button class="btn btn-primary" type="button" data-action="c6-check-spell">检查</button>
          <button class="btn btn-sm" type="button" data-action="c6-giveup-spell">看答案</button>
        </div>
      ` : `
        <div class="ctx-verdict ${res.ok ? 'ok' : 'bad'}">
          ${res.ok
            ? `${uiIcon('check', 16)} 拼写正确！<strong>${esc(item.form)}</strong>（原形：${esc(item.headword)} · ${esc(item.meaningZh)}）`
            : `${uiIcon('x', 16)} 正确答案：<strong>${esc(item.form)}</strong>（原形：${esc(item.headword)} · ${esc(item.meaningZh)}）${res.input ? ` · 你填了：<code>${esc(res.input)}</code>` : ''} · 已记入听觉盲区本`}
        </div>
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 听音提示</div>
          <div class="ctx-para-text">${esc(item.tip)}</div>
        </div>
        <div class="c6-word-chips">${renderWordActions(item.wid)}</div>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" type="button" data-action="c6-next">${idx < total - 1 ? '下一题 →' : '再来一轮'}</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听确认</button>
        </div>
      `}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 播放 · <code>B</code> 词→块→句 · <code>S</code> 0.7x慢听 · <code>H</code> 看/关原文 · <code>Enter</code> 提交/下一题</p>
    </div>
  `;
}

// ---------- 5-Min Diagnostic Test View ----------
function renderDiagnosticView() {
  const hist = loadDiagHistory();
  const ebCount = getEarBlindWids().length;

  if (c6State.diagStatus === 'running') {
    const q = c6State.diagItems[c6State.diagIdx];
    const partLabel = q.part === 'A' ? 'Part A · 单音辨词' : (q.part === 'B' ? 'Part B · 短句语流' : 'Part C · 对话抓点');
    const pct = Math.round(((c6State.diagIdx + 1) / c6State.diagItems.length) * 100);
    return `
      <div class="ctx-paper">
        <div class="ctx-paper-top">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <span class="tag tag-blue">诊断测试 ${c6State.diagIdx + 1} / 15</span>
            <span class="tag tag-amber">${partLabel}</span>
            <span class="tag">${c6State.diagRate}x</span>
          </div>
          <button class="btn btn-xs" type="button" data-action="c6-diag-reset">退出诊断</button>
        </div>
        <div class="progress" style="margin:8px 0 14px"><div class="progress-bar" style="width:${pct}%"></div></div>

        <div class="ctx-audio-hero">
          <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play">${uiIcon('volume', 16)} 播放题目 (R)</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-slow">0.7x 慢听 (S)</button>
          <button class="btn btn-sm" type="button" data-action="c6-diag-skip">听不懂，跳过</button>
        </div>

        ${q.part === 'C' ? `<div class="c6-question-box">问题：${esc(q.item.questionZh)} <span class="muted small" style="font-weight:500">(${esc(q.item.questionEn)})</span></div>` : `<div class="c6-target-banner">${q.part === 'A' ? '听单个单词，选出中文意思（盲测无文字提示）：' : '听极短句，选出目标高频词的中文意思：'}</div>`}

        <div class="c6-options ${q.part === 'C' ? '' : 'c6-options-grid'}" role="group" aria-label="四个选项">
          ${q.opts.map((opt, oi) => `
            <button class="c6-opt" type="button" data-action="c6-diag-pick" data-oi="${oi}">
              <span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span>
            </button>
          `).join('')}
        </div>
        <p class="muted small center" style="margin:14px 0 0">做完 15 题自动生成三维能力报告与专属训练建议，快捷键 <code>R</code> 播放 · <code>1–4</code> 作答</p>
      </div>
    `;
  }

  if (c6State.diagStatus === 'report' && hist.length) {
    const latest = hist[0];
    const meterCls = (s) => (s >= 4 ? 'ok' : (s >= 2 ? 'warn' : 'bad'));
    let rxTitle = '';
    let rxBody = '';
    let rxStage = 's1';
    let rxLabel = '立即去练「短句辨词 + 词→块→句」';
    if (latest.scoreA <= 2) {
      rxTitle = '当前最大卡点：单音听觉词库薄弱（耳朵还不认识声音）';
      rxBody = '建议每天先花 8 分钟做「⓪ 10词滚雪球」，大声跟读建立“声音→中文”直连，再进短句。';
      rxStage = 's0';
      rxLabel = '立即去练「⓪ 10词滚雪球」';
    } else if (latest.scoreB <= 2 && latest.scoreB <= latest.scoreC) {
      rxTitle = '当前最大卡点：词进句子后的连读/语流断层';
      rxBody = '单个词已经能听出一部分，但放到语流里容易糊掉。建议用「① 短句辨词」多点「词→块→句 (B)」，把单词和连读短语一起记住！';
      rxStage = 's1';
      rxLabel = '立即去练「① 短句桥接精听」';
    } else if (latest.scoreC <= 2) {
      rxTitle = '当前最大卡点：对话抓关键信息与转折信号偏弱';
      rxBody = '单词和短句已有基础，建议进入「② 男女慢速对话」，打开中文选项，专注听清转折词（but / actually / no）后面的答案句。';
      rxStage = 's2';
      rxLabel = '立即去练「② 男女慢速对话」';
    } else {
      rxTitle = '基础非常扎实！可以稳步提速向真题靠拢';
      rxBody = '三维表现都很均衡，建议尝试把语速升到 0.9x–1.0x，并在第 2 关切换「英文选项」或挑战「③ 听短句拼写」。';
      rxStage = 's2';
      rxLabel = '去第 2 关挑战「英文选项」';
    }
    return `
      <div class="ctx-paper">
        <div class="ctx-paper-top">
          <h3 style="margin:0;display:flex;align-items:center;gap:6px">${uiIcon('activity', 18)} 本次 5 分钟诊断报告（${latest.rate}x）</h3>
          <span class="tag tag-blue">总分 ${latest.total} / 15</span>
        </div>

        <div class="c6-diag-grid">
          ${[
            { t: 'A. 单音辨词力', s: latest.scoreA, sub: '听觉词库' },
            { t: 'B. 短句语流力', s: latest.scoreB, sub: '连读与反应' },
            { t: 'C. 对话抓点力', s: latest.scoreC, sub: '转折与抗干扰' }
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
          <button class="btn btn-primary" type="button" data-action="c6-stage" data-stage="${rxStage}">${rxLabel}</button>
          ${ebCount ? `<button class="btn btn-soft" type="button" data-action="c6-open-earblind">复训听觉盲区本（${ebCount} 词）</button>` : ''}
          <button class="btn" type="button" data-action="c6-diag-start">重新测一次</button>
        </div>

        ${renderDiagHistory(hist)}
      </div>
    `;
  }

  return `
    <div class="ctx-paper">
      <h2 style="margin:0 0 6px;display:flex;align-items:center;gap:7px">${uiIcon('activity', 19)} 5 分钟听力分项诊断测试</h2>
      <p class="muted" style="margin:0 0 14px">15 道随机题目，一次拆清你到底是「<strong>耳朵不认识单词</strong>」「<strong>连读语流切不开</strong>」还是「<strong>对话抓不住重点</strong>」。测完自动给出专属训练处方，错词全部收录进听觉盲区本。</p>
      <div class="c6-diag-grid">
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">A. 单音辨词（5题）</div><div class="muted small">听单个美音词选中文，检测“听觉词库”是否建立。</div></div>
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">B. 短句语流（5题）</div><div class="muted small">听 8–12 词极短句抓核心词，检测连读与反应速度。</div></div>
        <div class="c6-diag-dim"><div class="c6-diag-dim-title">C. 对话抓点（5题）</div><div class="muted small">听男女双声慢速短对话，检测逻辑信号与抗干扰力。</div></div>
      </div>
      <div class="ctx-studio-controls" style="margin-bottom:14px">
        <label class="muted small">测试语速
          <select class="input input-sm" id="c6DiagRateSel">
            <option value="0.8" ${c6State.diagRate === 0.8 ? 'selected' : ''}>0.8x（基础入门）</option>
            <option value="0.85" ${c6State.diagRate === 0.85 ? 'selected' : ''}>0.85x（推荐基准）</option>
            <option value="0.9" ${c6State.diagRate === 0.9 ? 'selected' : ''}>0.9x（接近真题）</option>
          </select>
        </label>
        <button class="btn btn-primary" type="button" data-action="c6-diag-start">${uiIcon('play', 14)} 开始 5 分钟诊断测试</button>
        ${ebCount ? `<button class="btn btn-sm btn-soft" type="button" data-action="c6-open-earblind">去练听觉盲区本（${ebCount} 词）</button>` : ''}
      </div>
      ${renderDiagHistory(hist)}
    </div>
  `;
}

function renderDiagHistory(hist) {
  if (!hist || !hist.length) return '';
  return `
    <div class="c6-diag-history">
      <div class="muted small" style="font-weight:700">历史诊断记录（最近 ${hist.length} 次，对比进步轨迹）</div>
      ${hist.slice(0, 6).map((h) => {
        const d = new Date(h.ts);
        const dt = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return `
          <div class="c6-diag-hrow">
            <span><strong>${h.total}/15</strong> · <span class="muted">${dt} · ${h.rate}x</span></span>
            <span>单音 ${h.scoreA}/5 · 语流 ${h.scoreB}/5 · 对话 ${h.scoreC}/5</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// ---------- Main Renderer ----------
export function renderCet6Listening(params = {}) {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units) || !data.units.length || data.version !== 2) {
    return `
      <div class="page-head"><h1>${uiIcon('headphones', 22)} 六级听力精听特训</h1></div>
      <div class="card empty-state">未检测到新版 v2 六级听力题库，请刷新页面或清理缓存后重试。</div>
    `;
  }

  if (params.unit && data.units.some((u) => u.id === params.unit)) c6State.unitId = params.unit;
  if (['s0', 's1', 's2', 's3', 'diag'].includes(params.stage)) c6State.stage = params.stage;

  const isDeckStage = c6State.stage === 's1' || c6State.stage === 's2' || c6State.stage === 's3';
  const deck = isDeckStage ? buildDeck(false) : [];
  const st = loadStats();
  const ebCount = getEarBlindWids().length;
  const activeUnit = data.units.find((u) => u.id === c6State.unitId);
  const activeTitle = c6State.unitId === '__all__' ? '全 8 章随机混合' : (activeUnit ? activeUnit.shortTitle : '');
  const idx = Math.max(0, Math.min(Math.max(0, deck.length - 1), c6State.idx || 0));

  let bodyHtml = '';
  if (c6State.stage === 's0') {
    bodyHtml = renderSnowballView();
  } else if (c6State.stage === 'diag') {
    bodyHtml = renderDiagnosticView();
  } else if (!deck.length) {
    bodyHtml = `
      <div class="ctx-paper empty-state" style="padding:36px 20px">
        <div style="font-size:16px;font-weight:720;color:var(--text)">当前筛选暂无题目</div>
        <div class="muted small">${c6State.scope === 'earblind' ? '听觉盲区本目前还没有符合条件的词！' : (c6State.scope === 'wrong' ? '这一关目前没有错题，先切回「本章全部」练起来！' : '请切换其他章节。')}</div>
        <button class="btn btn-sm btn-primary" type="button" data-action="c6-scope-all" style="margin-top:8px">切回本章全部</button>
      </div>
    `;
  } else if (c6State.stage === 's1') {
    bodyHtml = renderStage1Card(deck[idx], idx, deck.length);
  } else if (c6State.stage === 's2') {
    bodyHtml = renderStage2Card(deck[idx], idx, deck.length);
  } else {
    bodyHtml = renderStage3Card(deck[idx], idx, deck.length);
  }

  return `
    <div id="cet6ListenRoot">
      <div class="page-head">
        <div class="page-head-row">
          <div>
            <h1>${uiIcon('headphones', 22)} 六级听力精听特训 <span class="tag tag-green">基础友好版</span></h1>
            <p class="muted">10词滚雪球 → 词→块→句桥接 → 男女双声慢速对话 → 拼写巩固 · 内置 5 分钟三维诊断与听觉盲区本</p>
          </div>
          <button class="c6-ear-pill" type="button" data-action="c6-open-earblind" title="点击专练听觉盲区本（耳朵不熟的词）">
            ${uiIcon('headphones', 13)} 听觉盲区本 <b>${ebCount}</b> 词
          </button>
        </div>
      </div>

      ${c6State.stage !== 'diag' ? `
        <div class="unit-bar">
          <div class="unit-ribbon" role="tablist" aria-label="章节选择">
            <button class="chip chip-sm ${c6State.unitId === '__all__' ? 'chip-active' : ''}" type="button" data-action="c6-unit" data-unit="__all__">
              <span>全 8 章混合</span>
              <span class="chip-count">${c6State.stage === 's2' ? data.totalDialogue : data.totalWords}</span>
            </button>
            ${data.units.map((u) => {
              const arr = c6State.stage === 's2' ? (u.stage2 || []) : (u.stage1 || []);
              const stKey = c6State.stage === 's0' ? 's1' : c6State.stage;
              const done = arr.filter((it) => !!(st[stKey] && st[stKey][c6State.stage === 's2' ? it.id : it.wid])).length;
              return `
                <button class="chip chip-sm ${c6State.unitId === u.id ? 'chip-active' : ''}" type="button" data-action="c6-unit" data-unit="${esc(u.id)}">
                  <span>${esc(u.shortTitle)}</span>
                  <span class="chip-count">${done ? `${done}/` : ''}${arr.length}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <div class="card ctx-studio">
        <div class="ctx-studio-controls" style="margin-top:0">
          <div class="c6-stage-tabs" role="tablist" aria-label="训练模式">
            <button class="seg-btn ${c6State.stage === 's0' ? 'active' : ''}" type="button" data-action="c6-stage" data-stage="s0">⓪ 10词滚雪球</button>
            <button class="seg-btn ${c6State.stage === 's1' ? 'active' : ''}" type="button" data-action="c6-stage" data-stage="s1">① 短句辨词</button>
            <button class="seg-btn ${c6State.stage === 's2' ? 'active' : ''}" type="button" data-action="c6-stage" data-stage="s2">② 男女慢速对话</button>
            <button class="seg-btn ${c6State.stage === 's3' ? 'active' : ''}" type="button" data-action="c6-stage" data-stage="s3">③ 短句拼写</button>
            <button class="seg-btn ${c6State.stage === 'diag' ? 'active' : ''}" type="button" data-action="c6-stage" data-stage="diag">${uiIcon('activity', 13)} 5分钟诊断</button>
          </div>
        </div>

        ${isDeckStage ? `
          <div class="ctx-studio-controls">
            <div class="seg seg-sm" aria-label="顺序">
              <button class="seg-btn ${c6State.orderMode === 'shuffle' ? 'active' : ''}" type="button" data-action="c6-order" data-order="shuffle">乱序</button>
              <button class="seg-btn ${c6State.orderMode === 'original' ? 'active' : ''}" type="button" data-action="c6-order" data-order="original">顺序</button>
            </div>
            <button class="btn btn-xs btn-soft" type="button" data-action="c6-reshuffle">${uiIcon('refresh', 12)} 洗牌</button>
            <label class="muted small">范围
              <select class="input input-sm" id="c6ScopeSel">
                <option value="all" ${c6State.scope === 'all' ? 'selected' : ''}>本章全部</option>
                <option value="10" ${c6State.scope === '10' ? 'selected' : ''}>随机抽 10 ${c6State.stage === 's2' ? '题' : '句'}</option>
                <option value="20" ${c6State.scope === '20' ? 'selected' : ''}>随机抽 20 ${c6State.stage === 's2' ? '题' : '句'}</option>
                <option value="wrong" ${c6State.scope === 'wrong' ? 'selected' : ''}>仅练错题</option>
                <option value="earblind" ${c6State.scope === 'earblind' ? 'selected' : ''}>仅听觉盲区 (${ebCount})</option>
              </select>
            </label>
            <label class="muted small">语速
              <select class="input input-sm" id="c6RateSel">
                ${SPEED_OPTIONS.map((o) => `<option value="${o.v}" ${Math.abs(Number(c6State.rate) - o.v) < 0.01 ? 'selected' : ''}>${o.label}</option>`).join('')}
              </select>
            </label>
            ${c6State.stage === 's2' ? `<label class="check small"><input type="checkbox" id="c6HideQ" ${c6State.hideQuestion ? 'checked' : ''}> 隐藏题干</label>` : ''}
            ${c6State.stage === 's3' ? `<label class="check small"><input type="checkbox" id="c6SpellHint" ${c6State.spellHint ? 'checked' : ''}> 首字母提示</label>` : ''}
            <label class="check small"><input type="checkbox" id="c6AutoPlay" ${c6State.autoPlay ? 'checked' : ''}> 自动播</label>
          </div>

          <div class="lst-offline-bar">
            <span class="tag" id="c6CacheStat">检测本章离线音频…</span>
            <div class="btn-row tight">
              ${c6State.caching
                ? `<span class="tag tag-blue" id="c6CacheProg">缓存中 ${c6State.cacheDone}/${c6State.cacheTotal}…</span><button class="btn btn-xs btn-danger" type="button" data-action="c6-cache-cancel">取消</button>`
                : `<button class="btn btn-xs btn-soft" type="button" data-action="c6-cache-deck" ${deck.length ? '' : 'disabled'}>${uiIcon('download', 12)} 缓存当前音频</button>`}
              <button class="btn btn-xs" type="button" data-action="nav" data-to="settings">${uiIcon('package', 12)} 导入 .vpack</button>
            </div>
          </div>
        ` : (c6State.stage === 's0' ? `
          <div class="ctx-studio-controls">
            <label class="muted small">原生慢速
              <select class="input input-sm" id="c6RateSel">
                ${SPEED_OPTIONS.map((o) => `<option value="${o.v}" ${Math.abs(Number(c6State.rate) - o.v) < 0.01 ? 'selected' : ''}>${o.label}</option>`).join('')}
              </select>
            </label>
            <label class="check small"><input type="checkbox" id="c6AutoPlay" ${c6State.autoPlay ? 'checked' : ''}> 切词自动播</label>
            <span class="muted small">当前章节：${esc(activeTitle)}</span>
          </div>
        ` : '')}
      </div>

      ${bodyHtml}
    </div>
  `;
}

// ---------- Actions & Keyboard ----------
function submitSpell(giveUp = false, rerender) {
  const cur = c6State.deck[c6State.idx];
  if (!cur || !cur.item || c6State.choiceMap[c6State.idx]) return;
  const item = cur.item;
  const inputEl = document.getElementById('c6SpellInput');
  const raw = giveUp ? '' : String((inputEl && inputEl.value) || '').trim();
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z'-]/g, '');
  const ok = !giveUp && !!raw && (norm(raw) === norm(item.headword) || norm(raw) === norm(item.form));
  c6State.choiceMap[c6State.idx] = { ok, input: raw };
  c6State.stepPhase = 2;
  saveResult('s3', item.wid, ok);
  if (ok) markEarBlindHit(item.wid); else markEarBlindMiss(item.wid);
  if (rerender) rerender();
}

function advance(delta, rerender) {
  if (!c6State.deck.length) return;
  stopCet6ListeningPlayer();
  const next = c6State.idx + delta;
  if (next < 0 || next >= c6State.deck.length) return;
  c6State.idx = next;
  c6State.revealQuestion = false;
  c6State.peekTranscript = false;
  c6State.stepPhase = 1;
  clearDrawing(true);
  if (rerender) rerender();
  if (c6State.autoPlay && !c6State.choiceMap[next]) playCurrent();
}

async function startCache(rerender) {
  if (c6State.caching || !c6State.deck.length) return;
  const items = collectCurrentDeckAudioItems();
  const ctrl = new AbortController();
  c6State.caching = true; c6State.cacheCtrl = ctrl; c6State.cacheDone = 0; c6State.cacheTotal = items.length;
  if (rerender) rerender();
  let lastUi = 0;
  const res = await cacheWordsNeuralAudio(items, { accent: 'en-US', rate: c6State.rate }, (p) => {
    c6State.cacheDone = p.done; c6State.cacheTotal = p.total;
    const now = Date.now();
    if (now - lastUi >= 120 || p.done >= p.total) {
      lastUi = now;
      const b = document.getElementById('c6CacheProg'); if (b) b.textContent = `缓存中 ${p.done}/${p.total}…`;
    }
  }, ctrl.signal);
  c6State.caching = false; c6State.cacheCtrl = null;
  if (rerender) rerender();
  if (res.unavailable) toast('当前无法连接神经语音服务，请用电脑打包 .vpack 导入手机', 'error', 4200);
  else if (res.aborted) toast(`已取消缓存（新增 ${res.newlyCached} 条）`);
  else toast(`缓存完成：新增 ${res.newlyCached} 条（已有 ${res.skipped} 条）`, 'success');
}

export function afterCet6ListeningRender(rerender) {
  if (!document.getElementById('cet6ListenRoot')) return;
  const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('change', () => fn(el)); };
  bind('c6ScopeSel', (el) => { stopCet6ListeningPlayer(); c6State.scope = el.value; buildDeck(true); rerender(); });
  bind('c6RateSel', (el) => { c6State.rate = Number(el.value) || 0.8; rerender(); });
  bind('c6DiagRateSel', (el) => { c6State.diagRate = Number(el.value) || 0.85; });
  bind('c6HideQ', (el) => { c6State.hideQuestion = el.checked; rerender(); });
  bind('c6SpellHint', (el) => { c6State.spellHint = el.checked; rerender(); });
  bind('c6AutoPlay', (el) => { c6State.autoPlay = el.checked; });

  const spellIn = document.getElementById('c6SpellInput');
  if (spellIn) spellIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitSpell(false, rerender); } });

  bindDrawCanvas();

  if (c6State.stage === 's1' || c6State.stage === 's2' || c6State.stage === 's3') {
    if (c6State.deck.length) {
      const upcoming = [];
      c6State.deck.slice(c6State.idx, c6State.idx + 2).forEach(({ item }) => {
        if (c6State.stage === 's2' && Array.isArray(item.turns)) item.turns.forEach((t) => upcoming.push({ text: t.text, voiceId: speakerVoice(t.speaker) }));
        else if (item.script) upcoming.push({ text: item.script, voiceId: FEMALE_VOICE });
      });
      preloadItems(upcoming, { accent: 'en-US', rate: c6State.rate });
    }
    refreshCacheStatusAsync();
  }
}

export function handleCet6ListeningAction(action, el, rerender) {
  if (!action || !action.startsWith('c6-')) return false;
  const cur = c6State.deck[c6State.idx];

  switch (action) {
    case 'c6-unit':
      stopCet6ListeningPlayer();
      c6State.unitId = el.dataset.unit || 'c6l_1';
      c6State.deckKey = '';
      if (c6State.stage === 's0') initSnowball(c6State.unitId === '__all__' ? 'random' : 0);
      rerender();
      return true;
    case 'c6-stage':
      stopCet6ListeningPlayer();
      c6State.stage = ['s0', 's1', 's2', 's3', 'diag'].includes(el.dataset.stage) ? el.dataset.stage : 's1';
      c6State.deckKey = '';
      if (c6State.stage === 's0') initSnowball(c6State.sbGroup);
      rerender();
      return true;
    case 'c6-open-earblind':
      stopCet6ListeningPlayer();
      c6State.stage = 's0';
      initSnowball('earblind');
      rerender();
      return true;
    case 'c6-order':
      stopCet6ListeningPlayer();
      c6State.orderMode = el.dataset.order === 'original' ? 'original' : 'shuffle';
      buildDeck(true); rerender();
      return true;
    case 'c6-reshuffle':
      stopCet6ListeningPlayer();
      c6State.orderMode = 'shuffle';
      buildDeck(true); toast('已重新打乱顺序'); rerender();
      return true;
    case 'c6-scope-all':
      stopCet6ListeningPlayer();
      c6State.scope = 'all'; buildDeck(true); rerender();
      return true;
    case 'c6-opt-lang':
      c6State.optLang = el.dataset.lang === 'en' ? 'en' : 'zh'; rerender();
      return true;
    case 'c6-play':
      playCurrent(); return true;
    case 'c6-play-slow':
      playCurrent(0.7); return true;
    case 'c6-play-bridge':
      if (c6State.stage === 's0') {
        const it = c6State.sbPhase === 'learn' ? c6State.sbItems[c6State.sbLearnIdx] : c6State.sbQueue[0];
        if (it) playBridgeSequence(it, c6State.rate);
      } else if (cur && cur.item) {
        if (c6State.stage === 's2') playDialogueWithKeywords(cur.item, c6State.rate);
        else playBridgeSequence(cur.item, c6State.rate);
      }
      return true;
    case 'c6-play-turn':
      if (cur && cur.item && Array.isArray(cur.item.turns)) {
        const t = cur.item.turns[Number(el.dataset.ti) || 0];
        if (t && t.text) playSingleLine(t.text, speakerVoice(t.speaker), c6State.rate, false);
      }
      return true;
    case 'c6-play-q':
      if (cur && cur.item && cur.item.questionEn) {
        c6State.revealQuestion = true;
        const lastSpk = cur.item.turns && cur.item.turns[1] ? cur.item.turns[1].speaker : 'W';
        playSingleLine(`Question. ${cur.item.questionEn}`, lastSpk === 'M' ? FEMALE_VOICE : MALE_VOICE, c6State.rate, false);
        rerender();
      }
      return true;
    case 'c6-toggle-peek':
      if (!c6State.peekTranscript) { c6State.peekTranscript = true; c6State.stepPhase = 2; }
      else { c6State.peekTranscript = false; c6State.stepPhase = 3; }
      rerender(); return true;
    case 'c6-toggle-loop':
      c6State.loopOne = !c6State.loopOne;
      toast(c6State.loopOne ? '已开启单句/对话循环' : '已关闭循环');
      rerender(); return true;
    case 'c6-reveal-q':
      if (cur && !c6State.revealQuestion && c6State.hideQuestion) { c6State.revealQuestion = true; rerender(); }
      return true;
    // Stage 0 Snowball Actions
    case 'c6-sb-group': {
      stopAudioOnly();
      const rawG = el.dataset.group;
      const g = rawG === 'random' || rawG === 'earblind' ? rawG : (Number(rawG) || 0);
      initSnowball(g);
      rerender();
      if (c6State.autoPlay && c6State.sbItems[0]) playSingleLine(c6State.sbItems[0].headword, FEMALE_VOICE, c6State.rate, false);
      return true;
    }
    case 'c6-sb-learn-prev':
      stopAudioOnly();
      if (c6State.sbLearnIdx > 0) c6State.sbLearnIdx--;
      rerender();
      if (c6State.autoPlay && c6State.sbItems[c6State.sbLearnIdx]) playSingleLine(c6State.sbItems[c6State.sbLearnIdx].headword, FEMALE_VOICE, c6State.rate, false);
      return true;
    case 'c6-sb-learn-next':
      stopAudioOnly();
      if (c6State.sbLearnIdx < c6State.sbItems.length - 1) {
        c6State.sbLearnIdx++;
        rerender();
        if (c6State.autoPlay && c6State.sbItems[c6State.sbLearnIdx]) playSingleLine(c6State.sbItems[c6State.sbLearnIdx].headword, FEMALE_VOICE, c6State.rate, false);
      } else {
        startSnowballQuiz();
        rerender();
        if (c6State.autoPlay && c6State.sbQueue[0]) playSingleLine(c6State.sbQueue[0].headword, FEMALE_VOICE, c6State.rate, false);
      }
      return true;
    case 'c6-sb-start-quiz':
      stopAudioOnly(); startSnowballQuiz(); rerender();
      if (c6State.autoPlay && c6State.sbQueue[0]) playSingleLine(c6State.sbQueue[0].headword, FEMALE_VOICE, c6State.rate, false);
      return true;
    case 'c6-sb-back-learn':
      stopAudioOnly(); c6State.sbPhase = 'learn'; c6State.sbLearnIdx = 0; c6State.sbFeedback = null; rerender();
      return true;
    case 'c6-sb-hint-sentence':
      if (c6State.sbQueue[0]) playSingleLine(c6State.sbQueue[0].script, FEMALE_VOICE, c6State.rate, false);
      return true;
    case 'c6-sb-pick':
      answerSnowball(Number(el.dataset.oi), false); rerender();
      return true;
    case 'c6-sb-skip':
      answerSnowball(-1, true); rerender();
      return true;
    case 'c6-sb-fb-next':
      advanceSnowballFeedback(); rerender();
      return true;
    case 'c6-sb-to-s1':
      stopCet6ListeningPlayer();
      c6State.stage = 's1';
      c6State.deck = c6State.sbItems.map((item) => ({ unitId: c6State.unitId, unitShort: '本组10词', item }));
      c6State.deckKey = `sb_bridge_${Date.now()}`;
      c6State.idx = 0; c6State.choiceMap = {}; c6State.s1OptionsMap = {};
      rerender(); return true;
    // Diagnostic Actions
    case 'c6-diag-start':
      stopAudioOnly(); startDiagnostic(); rerender();
      if (c6State.autoPlay) playCurrent();
      return true;
    case 'c6-diag-reset':
      stopAudioOnly(); c6State.diagStatus = 'idle'; rerender();
      return true;
    case 'c6-diag-pick':
      submitDiagAnswer(Number(el.dataset.oi), false); rerender();
      if (c6State.diagStatus === 'running' && c6State.autoPlay) playCurrent();
      return true;
    case 'c6-diag-skip':
      submitDiagAnswer(-1, true); rerender();
      if (c6State.diagStatus === 'running' && c6State.autoPlay) playCurrent();
      return true;
    // Standard Stage 1/2/3 Actions
    case 'c6-pick-s1':
      if (cur && cur.item && !c6State.choiceMap[c6State.idx]) {
        const oi = Number(el.dataset.oi);
        const ok = !!(getS1Options(c6State.idx, cur.item)[oi] && getS1Options(c6State.idx, cur.item)[oi].ok);
        c6State.choiceMap[c6State.idx] = { picked: oi, ok };
        c6State.drawTool = 'off'; c6State.stepPhase = 2;
        saveResult('s1', cur.item.wid, ok);
        if (ok) markEarBlindHit(cur.item.wid); else markEarBlindMiss(cur.item.wid);
        rerender();
      }
      return true;
    case 'c6-pick-s2':
      if (cur && cur.item && !c6State.choiceMap[c6State.idx]) {
        const oi = Number(el.dataset.oi);
        const ok = oi === cur.item.answer;
        c6State.choiceMap[c6State.idx] = { picked: oi, ok };
        c6State.drawTool = 'off'; c6State.stepPhase = 2;
        saveResult('s2', cur.item.id, ok);
        if (!ok) (cur.item.targetWids || []).forEach((w) => markEarBlindMiss(w));
        rerender();
      }
      return true;
    case 'c6-check-spell': submitSpell(false, rerender); return true;
    case 'c6-giveup-spell': submitSpell(true, rerender); return true;
    case 'c6-prev': advance(-1, rerender); return true;
    case 'c6-next':
      if (c6State.idx < c6State.deck.length - 1) advance(1, rerender);
      else { buildDeck(true); toast('已开启新一轮乱序精听'); rerender(); }
      return true;
    // Draw Scratchpad
    case 'c6-draw-toggle': c6State.drawTool = c6State.drawTool === 'off' ? 'pen' : 'off'; rerender(); return true;
    case 'c6-draw-pen': c6State.drawTool = 'pen'; rerender(); return true;
    case 'c6-draw-eraser': c6State.drawTool = 'eraser'; rerender(); return true;
    case 'c6-draw-off': c6State.drawTool = 'off'; rerender(); return true;
    case 'c6-draw-color':
      if (el.dataset.color && DRAW_INKS[el.dataset.color]) { c6State.drawColor = el.dataset.color; c6State.drawTool = 'pen'; rerender(); }
      return true;
    case 'c6-draw-undo':
      if (c6State.strokes.length) { c6State.strokes.pop(); redrawCanvas(); syncDrawButtons(); }
      return true;
    case 'c6-draw-clear': clearDrawing(false); toast('已擦除本题划线'); return true;
    // Word Lists
    case 'c6-toggle-earblind': {
      const wid = el.dataset.wid;
      if (wid) {
        const on = toggleEarBlindManual(wid);
        toast(on ? '已加入听觉盲区本' : '已移出听觉盲区本');
        rerender();
      }
      return true;
    }
    case 'c6-toggle-freq': {
      const wid = el.dataset.wid;
      if (wid) { toast(toggleFrequent(wid) ? '已加入常错本' : '已移出常错本'); rerender(); }
      return true;
    }
    case 'c6-toggle-imp': {
      const wid = el.dataset.wid;
      if (wid) { toast(toggleImportant(wid) ? '已加入重要本 ★' : '已移出重要本'); rerender(); }
      return true;
    }
    case 'c6-cache-deck': startCache(rerender); return true;
    case 'c6-cache-cancel':
      if (c6State.cacheCtrl) { try { c6State.cacheCtrl.abort(); } catch (e) {} }
      c6State.caching = false; rerender(); return true;
    default: return false;
  }
}

export function handleCet6ListeningKey(e, rerender) {
  if (!document.getElementById('cet6ListenRoot')) return false;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;

  if (e.key === 'r' || e.key === 'R') { e.preventDefault(); playCurrent(); return true; }
  if (e.key === 's' || e.key === 'S') { e.preventDefault(); playCurrent(0.7); return true; }
  if (e.key === 'b' || e.key === 'B') {
    e.preventDefault();
    if (c6State.stage === 's0') {
      const it = c6State.sbPhase === 'learn' ? c6State.sbItems[c6State.sbLearnIdx] : c6State.sbQueue[0];
      if (it) playBridgeSequence(it, c6State.rate);
    } else if (c6State.deck[c6State.idx]) {
      if (c6State.stage === 's2') playDialogueWithKeywords(c6State.deck[c6State.idx].item, c6State.rate);
      else playBridgeSequence(c6State.deck[c6State.idx].item, c6State.rate);
    }
    return true;
  }

  // Stage 0 keys
  if (c6State.stage === 's0') {
    if (c6State.sbPhase === 'learn' && e.key === 'Enter') {
      e.preventDefault();
      handleCet6ListeningAction('c6-sb-learn-next', { dataset: {} }, rerender);
      return true;
    }
    if (c6State.sbPhase === 'quiz') {
      if (!c6State.sbFeedback && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault(); answerSnowball(Number(e.key) - 1, false); rerender(); return true;
      }
      if (c6State.sbFeedback && e.key === 'Enter') {
        e.preventDefault(); advanceSnowballFeedback(); rerender(); return true;
      }
    }
    return false;
  }

  // Diagnostic keys
  if (c6State.stage === 'diag' && c6State.diagStatus === 'running') {
    if (['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      submitDiagAnswer(Number(e.key) - 1, false);
      rerender();
      if (c6State.diagStatus === 'running' && c6State.autoPlay) playCurrent();
      return true;
    }
    return false;
  }

  const cur = c6State.deck[c6State.idx];
  if (!cur) return false;
  if (e.key === 'h' || e.key === 'H') {
    e.preventDefault();
    if (!c6State.peekTranscript) { c6State.peekTranscript = true; c6State.stepPhase = 2; }
    else { c6State.peekTranscript = false; c6State.stepPhase = 3; }
    rerender(); return true;
  }
  if ((e.key === 'p' || e.key === 'P') && c6State.stage !== 's3') {
    e.preventDefault(); c6State.drawTool = c6State.drawTool === 'off' ? 'pen' : 'off'; rerender(); return true;
  }
  if (c6State.drawTool !== 'off') {
    if (e.key === 'e' || e.key === 'E') { e.preventDefault(); c6State.drawTool = 'eraser'; rerender(); return true; }
    if (e.key === 'c' || e.key === 'C') { e.preventDefault(); clearDrawing(false); toast('已擦除本题划线'); return true; }
    if (e.key === 'Escape') { e.preventDefault(); c6State.drawTool = 'off'; rerender(); return true; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault(); if (c6State.strokes.length) { c6State.strokes.pop(); redrawCanvas(); syncDrawButtons(); } return true;
    }
  }
  if (['1', '2', '3', '4'].includes(e.key) && c6State.stage !== 's3' && !c6State.choiceMap[c6State.idx]) {
    e.preventDefault();
    const oi = Number(e.key) - 1;
    c6State.drawTool = 'off'; c6State.stepPhase = 2;
    if (c6State.stage === 's1') {
      const ok = !!(getS1Options(c6State.idx, cur.item)[oi] && getS1Options(c6State.idx, cur.item)[oi].ok);
      c6State.choiceMap[c6State.idx] = { picked: oi, ok };
      saveResult('s1', cur.item.wid, ok);
      if (ok) markEarBlindHit(cur.item.wid); else markEarBlindMiss(cur.item.wid);
    } else {
      const ok = oi === cur.item.answer;
      c6State.choiceMap[c6State.idx] = { picked: oi, ok };
      saveResult('s2', cur.item.id, ok);
      if (!ok) (cur.item.targetWids || []).forEach((w) => markEarBlindMiss(w));
    }
    rerender(); return true;
  }
  if (e.key === 'Enter' && c6State.choiceMap[c6State.idx]) {
    e.preventDefault();
    if (c6State.idx < c6State.deck.length - 1) advance(1, rerender);
    else { buildDeck(true); rerender(); }
    return true;
  }
  if (e.key === 'ArrowLeft') { e.preventDefault(); advance(-1, rerender); return true; }
  if (e.key === 'ArrowRight') { e.preventDefault(); advance(1, rerender); return true; }
  return false;
}
