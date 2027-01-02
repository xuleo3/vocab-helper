// ============================================================
// Study View:
// - Clean 4-Mode Study: Browse / Inline Typing / Dictation / 3D Flashcards
// - Wanglu Studio Player: Blind Mode, US/UK/Alternating Accent, 1x/2x/3x Repeat,
//   Seek Slider, Loop, Green-Only, Spacebar Pause, G to Mark Green, Floating Bar
// - Oral English 16-Week Shadowing Studio: Continuous sentence playback,
//   Hide EN / Hide ZH toggles, Slow/Normal speed, Shadowing pause gap
// - Word Detail & Working Edit Modal (saves overrides for built-in words!)
// ============================================================

import {
  getState, getAllBooks, getVisibleBooks, getBook, getBookWords, getUnitWords, getWord,
  setSettings, markMastered, toggleFrequent, toggleImportant,
  isWangluGreen, toggleWangluGreen, clearWangluGreen,
  evaluateEn, evaluateAnswer, isCorrect, updateWord,
  getCustomClusters, createCustomCluster, updateCustomCluster, deleteCustomCluster,
  addWordToCustomCluster, removeWordFromCustomCluster
} from '../core/store.js';
import { ORAL_PLAN } from '../core/catalog.js';
import { stageLabel } from '../core/srs.js';
import { speakWord, speak, stopSpeech, preloadItems, cacheWordsNeuralAudio } from '../core/speech.js';
import { esc, debounce } from '../core/utils.js';
import {
  examBadge, posBadge, speakBtn, meaningPreview, renderWordDetails,
  modal, closeModal, confirmBox, toast
} from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const PAGE_SIZE = 180;
const CLUSTER_PAGE_SIZE = 24;

const browseState = {
  key: '',
  query: '',
  page: 0,
  oralHideEn: false,
  oralHideZh: false
};

const clusterState = {
  bookId: '',
  tab: 'lookalike', // 'lookalike' | 'synonym' | 'antonym' | 'custom'
  query: '',
  page: 0
};

const cardState = {
  index: 0,
  flipped: false,
  practiceDir: 'zh2en',
  spokenIdx: -1,
  customWordIds: null,
  scopeLabel: ''
};

let currentBrowseIds = [];
let currentStudyBookId = '';
let currentStudyUnitId = '';

// Unit offline neural audio batch-cache state
const audioCacheTask = {
  running: false,
  ctrl: null,
  done: 0,
  total: 0
};

// Unified continuous player for Wanglu listening & Oral shadowing
const player = {
  mode: null, // 'wanglu' | 'oral'
  scopeKey: '', // `${bookId}|${unitId || 'all'}`
  ids: [],
  idx: 0,
  repeatDone: 0,
  playing: false,
  paused: false,
  loop: false,
  rangeStart: 0, // 1-based inclusive (0 = full list)
  rangeEnd: 0,   // 1-based inclusive (0 = full list)
  dockMode: 'compact', // 'compact' | 'expanded' | 'mini'
  token: 0,
  gapTimer: null
};

function currentScopeKey() {
  return `${currentStudyBookId}|${currentStudyUnitId || 'all'}`;
}

function syncPlayerScope(key) {
  if (player.scopeKey === key) return;
  if (player.playing || player.paused || player.ids.length || player.scopeKey) {
    player.playing = false;
    player.paused = false;
    player.token++;
    player.repeatDone = 0;
    if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
    stopSpeech();
    player.ids = [];
    player.idx = 0;
    player.rangeStart = 0;
    player.rangeEnd = 0;
  }
  player.scopeKey = key;
}

export function setFloatingDockMode(mode) {
  player.dockMode = (mode === 'expanded' || mode === 'mini') ? mode : 'compact';
  renderFloatingPlayer();
}

export function resetStudyCard(keepCluster = false) {
  cardState.index = 0;
  cardState.flipped = false;
  cardState.spokenIdx = -1;
  if (!keepCluster) {
    cardState.customWordIds = null;
    cardState.scopeLabel = '';
  }
}

export function stopContinuousPlayer() {
  player.playing = false;
  player.paused = false;
  player.token++;
  player.repeatDone = 0;
  if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
  player.ids = [];
  player.idx = 0;
  player.rangeStart = 0;
  player.rangeEnd = 0;
  player.scopeKey = '';
  stopSpeech();
  renderFloatingPlayer();
  updatePlayerInlineUI();
}

export function isPlayerActive() {
  return player.playing || player.paused;
}

function getCurrentBook() {
  return currentStudyBookId ? getBook(currentStudyBookId) : null;
}

function getCurrentWords() {
  if (cardState.customWordIds && cardState.customWordIds.length) {
    return cardState.customWordIds.map((id) => getWord(id)).filter(Boolean);
  }
  if (!currentStudyBookId) return [];
  return currentStudyUnitId
    ? getUnitWords(currentStudyBookId, currentStudyUnitId)
    : getBookWords(currentStudyBookId);
}

function activeRangeBounds(totalLen) {
  if (totalLen <= 0) return { startIdx: 0, endIdx: 0 };
  const rs = player.rangeStart > 0 ? Math.max(1, Math.min(totalLen, player.rangeStart)) - 1 : 0;
  const re = player.rangeEnd > 0 ? Math.max(1, Math.min(totalLen, player.rangeEnd)) - 1 : totalLen - 1;
  return rs <= re ? { startIdx: rs, endIdx: re } : { startIdx: re, endIdx: rs };
}

// ---------- Continuous Studio Playback (Wanglu & Oral) ----------
function getPlayerSettings() {
  const s = getState().settings;
  if (player.mode === 'oral') {
    return {
      rate: Number(s.oralRate) || 0.95,
      gapMs: Math.max(0, (Number(s.oralGap) || 1.5) * 1000),
      repeat: 1,
      accentMode: 'default'
    };
  }
  return {
    rate: Number(s.wangluRate) || 1,
    gapMs: Math.max(0, (Number(s.wangluGap != null ? s.wangluGap : 1)) * 1000),
    repeat: Math.max(1, Math.min(3, Number(s.wangluRepeat) || 1)),
    accentMode: s.wangluAccent || 'us'
  };
}

function accentForStep(accentMode, idx, rep) {
  if (accentMode === 'uk') return 'en-GB';
  if (accentMode === 'us') return 'en-US';
  if (accentMode === 'alt') return ((idx + rep) % 2 === 1) ? 'en-GB' : 'en-US';
  return undefined;
}

function highlightRow(wid) {
  const list = document.getElementById('wordList');
  if (!list) return;
  list.querySelectorAll('.word-row.row-active').forEach((r) => r.classList.remove('row-active'));
  const row = list.querySelector(`.word-row[data-wid="${CSS.escape(wid)}"]`);
  if (row) {
    row.classList.add('row-active');
    try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  }
}

function playStep(idx, rep = 0) {
  if (!player.playing) return;
  const ids = player.ids;
  if (!ids.length) { stopContinuousPlayer(); return; }

  const bounds = activeRangeBounds(ids.length);
  if (idx < bounds.startIdx) idx = bounds.startIdx;
  if (idx > bounds.endIdx) {
    if (player.loop) {
      idx = bounds.startIdx;
      rep = 0;
    } else {
      player.playing = false;
      player.paused = false;
      player.idx = bounds.startIdx;
      player.repeatDone = 0;
      renderFloatingPlayer();
      updatePlayerInlineUI();
      toast(player.rangeStart > 0 || player.rangeEnd > 0 ? '区间播放完毕 ✓' : '本单元播放完毕 ✓', 'success');
      return;
    }
  }

  player.idx = idx;
  player.repeatDone = rep;
  const w = getWord(ids[idx]);
  if (!w) { playStep(idx + 1, 0); return; }

  highlightRow(w.id);
  const myToken = ++player.token;
  const cfg = getPlayerSettings();
  const accent = accentForStep(cfg.accentMode, idx, rep);

  renderFloatingPlayer();
  updatePlayerInlineUI();

  // Preload next 4 upcoming words/sentences so transitions are instant!
  const upcoming = [];
  for (let k = 1; k <= 4; k++) {
    const nw = getWord(ids[(idx + k) % ids.length]);
    if (nw) upcoming.push(nw);
  }
  preloadItems(upcoming, accent ? { accent } : {});

  speakWord(w, {
    rate: cfg.rate,
    accent,
    onend: () => {
      if (!player.playing || myToken !== player.token) return;
      const nextRep = rep + 1;
      const goNext = () => {
        player.gapTimer = null;
        if (!player.playing || myToken !== player.token) return;
        if (nextRep < cfg.repeat) playStep(idx, nextRep);
        else playStep(idx + 1, 0);
      };
      const waitMs = nextRep < cfg.repeat ? Math.min(600, Math.max(350, cfg.gapMs)) : cfg.gapMs;
      if (waitMs > 0) {
        if (player.gapTimer) clearTimeout(player.gapTimer);
        player.gapTimer = setTimeout(goNext, waitMs);
      } else {
        goNext();
      }
    }
  });
}

export function startContinuousPlayer(mode, opts = {}) {
  if (player.playing) return;
  const lp = document.getElementById('studioLoop');
  player.loop = !!(lp && lp.checked);
  const scopeKey = currentScopeKey();
  player.mode = mode;

  if (!opts.greenOnly && player.paused && player.ids.length && player.mode === mode && player.scopeKey === scopeKey) {
    player.paused = false;
    player.playing = true;
    playStep(Math.min(player.idx, player.ids.length - 1), 0);
    return;
  }

  let ids = currentBrowseIds.slice();
  if (!ids.length) { toast('当前单元没有内容', 'error'); return; }

  const sameScope = player.scopeKey === scopeKey;
  if (!sameScope) {
    player.rangeStart = 0;
    player.rangeEnd = 0;
  }
  let startIdx = 0;
  if (!opts.greenOnly && sameScope && player.ids.length && player.ids.join(',') === ids.join(',')) {
    startIdx = Math.max(0, Math.min(ids.length - 1, player.idx || 0));
  }
  if (opts.greenOnly) {
    ids = ids.filter((id) => isWangluGreen(id));
    if (!ids.length) { toast('本单元还没有标绿的单词：点圆点按钮或按 G 键即可标绿', 'error'); return; }
    startIdx = 0;
  }

  player.scopeKey = scopeKey;
  player.ids = ids;
  player.idx = startIdx;
  player.paused = false;
  player.playing = true;
  playStep(startIdx, 0);
}

export function pauseContinuousPlayer() {
  if (!player.playing) return;
  if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
  player.playing = false;
  player.paused = true;
  player.token++;
  stopSpeech();
  renderFloatingPlayer();
  updatePlayerInlineUI();
}

export function toggleContinuousPlayer(mode) {
  if (player.playing) pauseContinuousPlayer();
  else startContinuousPlayer(mode || player.mode || 'wanglu');
}

export function seekContinuousPlayer(oneBasedPos) {
  const scopeKey = currentScopeKey();
  const ids = (player.ids.length && player.scopeKey === scopeKey) ? player.ids : currentBrowseIds.slice();
  if (!ids.length) return;
  player.scopeKey = scopeKey;
  player.ids = ids;
  const i = Math.max(0, Math.min(ids.length - 1, (Number(oneBasedPos) || 1) - 1));
  player.idx = i;
  if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
  if (player.playing) {
    player.token++;
    stopSpeech();
    playStep(i, 0);
  } else {
    const w = getWord(ids[i]);
    if (w) highlightRow(w.id);
    renderFloatingPlayer();
    updatePlayerInlineUI();
  }
}

export function stepContinuousPlayer(delta) {
  const ids = player.ids.length ? player.ids : currentBrowseIds.slice();
  if (!ids.length) return;
  const next = Math.max(0, Math.min(ids.length - 1, (player.idx || 0) + delta));
  seekContinuousPlayer(next + 1);
  if (!player.playing) {
    const w = getWord(ids[next]);
    if (w) speakWord(w);
  }
}

export function startPlayerFromIndex(zeroBasedIdx, mode) {
  const ids = currentBrowseIds.slice();
  if (!ids.length) { toast('当前单元没有内容', 'error'); return; }
  const lp = document.getElementById('studioLoop');
  if (lp) player.loop = !!lp.checked;
  player.mode = mode || player.mode || (getCurrentBook()?.kind === 'oral' ? 'oral' : 'wanglu');
  player.scopeKey = currentScopeKey();
  player.ids = ids;
  const target = Math.max(0, Math.min(ids.length - 1, Number(zeroBasedIdx) || 0));
  player.idx = target;
  player.paused = false;
  player.playing = true;
  if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
  player.token++;
  stopSpeech();
  playStep(target, 0);
}

export function jumpContinuousPlayer(delta) {
  const ids = player.ids.length ? player.ids : currentBrowseIds.slice();
  if (!ids.length) return;
  const next = Math.max(0, Math.min(ids.length - 1, (player.idx || 0) + delta));
  seekContinuousPlayer(next + 1);
  toast(`已跳到第 ${next + 1} / ${ids.length} 词`);
}

export function setPlayerRange(startOneBased, endOneBased) {
  const scopeKey = currentScopeKey();
  const ids = (player.ids.length && player.scopeKey === scopeKey) ? player.ids : currentBrowseIds.slice();
  const total = Math.max(1, ids.length);
  const s = Math.max(1, Math.min(total, Number(startOneBased) || 1));
  const e = Math.max(1, Math.min(total, Number(endOneBased) || total));
  player.scopeKey = scopeKey;
  player.rangeStart = Math.min(s, e);
  player.rangeEnd = Math.max(s, e);
  player.loop = true;
  const lp = document.getElementById('studioLoop');
  if (lp) lp.checked = true;
  renderFloatingPlayer();
  updatePlayerInlineUI();
  toast(`已设区间循环：第 ${player.rangeStart} ~ ${player.rangeEnd} 词`, 'success');
}

export function clearPlayerRange() {
  player.rangeStart = 0;
  player.rangeEnd = 0;
  renderFloatingPlayer();
  updatePlayerInlineUI();
  toast('已清除区间，恢复整单元顺序');
}

export function locateCurrentPlayerRow(rerender) {
  const ids = player.ids.length ? player.ids : currentBrowseIds;
  if (!ids.length) return;
  const idx = Math.max(0, Math.min(ids.length - 1, player.idx || 0));
  const wid = ids[idx];
  let row = document.querySelector(`#wordList .word-row[data-wid="${CSS.escape(wid)}"]`);
  if (!row && rerender) {
    browseState.query = '';
    browseState.page = Math.floor(idx / PAGE_SIZE);
    rerender();
    row = document.querySelector(`#wordList .word-row[data-wid="${CSS.escape(wid)}"]`);
  }
  if (row) {
    document.querySelectorAll('#wordList .word-row.row-active').forEach((r) => r.classList.remove('row-active'));
    row.classList.add('row-active');
    try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  }
}

export function openJumpRangeModal(rerender) {
  const ids = player.ids.length ? player.ids : currentBrowseIds;
  if (!ids.length) { toast('当前单元没有单词', 'error'); return; }
  const total = ids.length;
  const curPos = Math.min(total, (player.idx || 0) + 1);
  const back20 = Math.max(1, curPos - 20);
  const curEnd = player.rangeEnd > 0 ? Math.min(total, player.rangeEnd) : total;
  const curStart = player.rangeStart > 0 ? Math.min(total, player.rangeStart) : 1;

  const ov = modal(`
    <div class="modal-head">
      <h3>${uiIcon('target', 16)} 快捷跳词 / 区间循环（共 ${total} 词）</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label>一键快捷跳转</label>
        <div class="btn-row tight">
          <button class="btn btn-sm btn-soft" type="button" id="jpStart">${uiIcon('skip-back', 13)} 回到第 1 词</button>
          <button class="btn btn-sm btn-soft" type="button" id="jpBack20">${uiIcon('rewind', 13)} 往前 20 词 (→#${back20})</button>
          <button class="btn btn-sm btn-soft" type="button" id="jpFirst20">${uiIcon('repeat', 13)} 循环前 20 词 (1–${Math.min(20, total)})</button>
          <button class="btn btn-sm btn-soft" type="button" id="jpRound20">${uiIcon('repeat', 13)} 本组 20 词 (${back20}–${curPos})</button>
        </div>
      </div>

      <div class="form-group">
        <label>直接跳到指定序号（当前在第 <b>${curPos}</b> 词）</label>
        <div class="btn-row tight">
          <input class="input" id="jpIndex" type="number" min="1" max="${total}" value="${curPos}" inputmode="numeric" style="flex:1">
          <button class="btn btn-primary" type="button" id="jpGoBtn">${uiIcon('play', 12)} 立刻从此词播</button>
        </div>
      </div>

      <div class="form-group" style="padding-top:12px;border-top:1px solid var(--border)">
        <label>A–B 区间循环播放（适合反复磨耳朵）</label>
        <div class="btn-row tight">
          <input class="input" id="jpRangeS" type="number" min="1" max="${total}" value="${curStart}" inputmode="numeric" placeholder="开始" style="width:92px">
          <span class="muted">～</span>
          <input class="input" id="jpRangeE" type="number" min="1" max="${total}" value="${curEnd}" inputmode="numeric" placeholder="结束" style="width:92px">
          <button class="btn btn-primary" type="button" id="jpRangeBtn">启用区间</button>
          <button class="btn" type="button" id="jpClearRange">清除</button>
        </div>
      </div>
    </div>
  `);
  if (!ov) return;
  const playAt = (oneBased) => {
    closeModal();
    startPlayerFromIndex(Math.max(0, Math.min(total - 1, oneBased - 1)));
    locateCurrentPlayerRow(rerender);
  };
  ov.querySelector('#jpStart')?.addEventListener('click', () => playAt(1));
  ov.querySelector('#jpBack20')?.addEventListener('click', () => playAt(back20));
  ov.querySelector('#jpFirst20')?.addEventListener('click', () => {
    setPlayerRange(1, Math.min(20, total));
    playAt(1);
  });
  ov.querySelector('#jpRound20')?.addEventListener('click', () => {
    setPlayerRange(back20, curPos);
    playAt(back20);
  });
  ov.querySelector('#jpGoBtn')?.addEventListener('click', () => {
    const n = parseInt(ov.querySelector('#jpIndex')?.value || '1', 10) || 1;
    playAt(n);
  });
  ov.querySelector('#jpRangeBtn')?.addEventListener('click', () => {
    const s = parseInt(ov.querySelector('#jpRangeS')?.value || '1', 10) || 1;
    const e = parseInt(ov.querySelector('#jpRangeE')?.value || String(total), 10) || total;
    setPlayerRange(s, e);
    playAt(Math.min(s, e));
  });
  ov.querySelector('#jpClearRange')?.addEventListener('click', () => {
    clearPlayerRange();
    closeModal();
  });
}

export function updatePlayerInlineUI() {
  const prog = document.getElementById('studioProgress');
  const sl = document.getElementById('studioSeek');
  const lb = document.getElementById('studioSeekLabel');
  const rangeBadge = document.getElementById('studioRangeBadge');
  const ids = player.ids.length ? player.ids : currentBrowseIds;
  const hasRange = player.rangeStart > 0 || player.rangeEnd > 0;
  const bounds = activeRangeBounds(ids.length);

  if (sl) {
    const total = Math.max(1, ids.length);
    sl.max = String(total);
    sl.value = String(Math.min(total, (player.idx || 0) + 1));
  }
  if (lb && ids.length) {
    const i = Math.min(ids.length - 1, player.idx || 0);
    const w = getWord(ids[i]);
    const isBlind = player.mode === 'wanglu' && !!getState().settings.wangluBlind;
    lb.textContent = `第 ${i + 1} / ${ids.length}${w && !isBlind ? `：${w.headword}` : ''}`;
  }
  if (rangeBadge) {
    rangeBadge.textContent = hasRange ? `区间 ${bounds.startIdx + 1}–${bounds.endIdx + 1}` : '';
    rangeBadge.style.display = hasRange ? '' : 'none';
  }
  if (prog) {
    const rTxt = hasRange ? ` · 区间${bounds.startIdx + 1}-${bounds.endIdx + 1}` : '';
    if (player.playing) prog.textContent = `朗读中 ${player.idx + 1} / ${player.ids.length}${rTxt}${player.loop ? ' · 循环' : ''}`;
    else if (player.paused) prog.textContent = `已暂停 ${player.idx + 1} / ${player.ids.length}${rTxt}`;
    else prog.textContent = `准备就绪${rTxt}`;
  }
  if (ids.length) {
    const i = Math.min(ids.length - 1, Math.max(0, player.idx || 0));
    const tw = getWord(ids[i]);
    const isBlind = player.mode === 'wanglu' && !!getState().settings.wangluBlind;
    const pct = ids.length > 1 ? Math.round((i / (ids.length - 1)) * 100) : 100;
    const pFill = document.getElementById('fpProgressFill');
    if (pFill) pFill.style.width = `${pct}%`;
    const cWord = document.getElementById('fpCompactWord');
    if (cWord) cWord.textContent = tw && !isBlind ? tw.headword : (isBlind ? '盲听模式' : '准备就绪');
    const cIdx = document.getElementById('fpCompactIdx');
    if (cIdx) cIdx.textContent = `${i + 1}/${ids.length}`;
    const mCnt = document.getElementById('fpMiniCount');
    if (mCnt) mCnt.textContent = `${i + 1}/${ids.length}`;
  }
}

export function renderFloatingPlayer() {
  const root = document.getElementById('floatingRoot');
  if (!root) return;
  const hasWordList = !!document.getElementById('wordList');
  const book = getCurrentBook();
  const isWangluBook = !!(book && book.kind === 'listening');
  const isOralBook = !!(book && book.kind === 'oral');
  const ids = player.ids.length ? player.ids : currentBrowseIds;
  const active = player.playing || player.paused;
  const show = hasWordList && ids.length > 0 && (active || isWangluBook || isOralBook);
  if (!show) {
    root.innerHTML = '';
    return;
  }
  const idx = Math.min(Math.max(0, player.idx || 0), ids.length - 1);
  const w = getWord(ids[idx]);
  const isWanglu = isWangluBook || player.mode === 'wanglu';
  const isGreen = !!(w && isWanglu && isWangluGreen(w.id));
  const isBlind = isWanglu && !!getState().settings.wangluBlind;
  const hasRange = player.rangeStart > 0 || player.rangeEnd > 0;
  const bounds = activeRangeBounds(ids.length);
  const pct = ids.length > 1 ? Math.round((idx / (ids.length - 1)) * 100) : 100;
  const mode = player.dockMode || 'compact';

  if (mode === 'mini') {
    root.innerHTML = `
      <div class="floating-player fp-mini" id="floatingPlayer">
        <button class="fp-btn primary" type="button" data-action="studio-toggle" aria-label="${player.playing ? '暂停' : '播放'}">${uiIcon(player.playing ? 'pause' : 'play', 13)}</button>
        <button class="fp-mini-label" type="button" data-action="studio-dock-mode" data-mode="compact" title="展开播控条" aria-label="展开播控条">
          <span id="fpMiniCount">${idx + 1}/${ids.length}</span>
          ${uiIcon('chevron-up', 13)}
        </button>
      </div>
    `;
    return;
  }

  if (mode === 'compact') {
    root.innerHTML = `
      <div class="floating-player fp-compact" id="floatingPlayer">
        <div class="fp-progress-track" aria-hidden="true"><div class="fp-progress-fill" id="fpProgressFill" style="width:${pct}%"></div></div>
        <div class="fp-row fp-compact-row">
          <button class="fp-btn primary" type="button" data-action="studio-toggle" aria-label="${player.playing ? '暂停' : '播放'}">${uiIcon(player.playing ? 'pause' : 'play', 14)}</button>
          <button class="fp-word-pill" type="button" data-action="studio-dock-mode" data-mode="expanded" title="点此展开完整播控与进度条">
            <span class="fp-word-idx" id="fpCompactIdx">${idx + 1}/${ids.length}</span>
            <span class="fp-word-text" id="fpCompactWord">${w && !isBlind ? esc(w.headword) : (isBlind ? '盲听模式' : '准备就绪')}</span>
            ${hasRange ? `<span class="fp-range-chip">${bounds.startIdx + 1}-${bounds.endIdx + 1}</span>` : ''}
          </button>
          ${isWanglu && w ? `<button class="fp-btn ${isGreen ? 'green' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" title="标绿 (G)" aria-label="${isGreen ? '取消标绿' : '标绿'}"><span class="green-dot" aria-hidden="true"></span></button>` : ''}
          <button class="fp-btn" type="button" data-action="studio-jump-modal" title="指定跳词或 A-B 区间循环">跳词</button>
          <button class="fp-btn fp-icon-only" type="button" data-action="studio-dock-mode" data-mode="expanded" title="展开完整播控" aria-label="展开完整播控">${uiIcon('chevron-up', 14)}</button>
          <button class="fp-btn fp-icon-only" type="button" data-action="studio-dock-mode" data-mode="mini" title="收起为悬浮球" aria-label="收起为悬浮球">${uiIcon('minus', 14)}</button>
        </div>
      </div>
    `;
    return;
  }

  root.innerHTML = `
    <div class="floating-player fp-expanded" id="floatingPlayer">
      <div class="fp-row fp-head-row">
        <span class="fp-txt fp-head-txt" id="fpSeekLabel">${idx + 1}/${ids.length}${w && !isBlind ? ` ${esc(w.headword)}` : ''}${hasRange ? ` · ${bounds.startIdx + 1}-${bounds.endIdx + 1}` : ''}</span>
        <div class="fp-head-actions">
          <button class="fp-btn fp-icon-only" type="button" data-action="studio-dock-mode" data-mode="compact" title="收起为精简条" aria-label="收起为精简条">${uiIcon('chevron-down', 14)}</button>
          <button class="fp-btn fp-icon-only" type="button" data-action="studio-dock-mode" data-mode="mini" title="收起为悬浮球" aria-label="收起为悬浮球">${uiIcon('minus', 14)}</button>
        </div>
      </div>
      <div class="fp-row fp-seek-row">
        <input type="range" id="fpSeek" min="1" max="${Math.max(1, ids.length)}" value="${idx + 1}" step="1" aria-label="快速跳转进度条">
      </div>
      <div class="fp-row fp-controls-row">
        <button class="fp-btn primary" type="button" data-action="studio-toggle" aria-label="${player.playing ? '暂停' : '播放'}">${uiIcon(player.playing ? 'pause' : 'play', 14)}</button>
        <button class="fp-btn" type="button" data-action="studio-home" title="回到第 1 词">${uiIcon('skip-back', 14)}</button>
        <button class="fp-btn" type="button" data-action="studio-back20" title="往前 20 词">-20</button>
        <button class="fp-btn" type="button" data-action="studio-prev" title="上一个 (←)">${uiIcon('chevron-left', 15)}</button>
        <button class="fp-btn" type="button" data-action="studio-next" title="下一个 (→)">${uiIcon('chevron-right', 15)}</button>
        <button class="fp-btn" type="button" data-action="studio-jump-modal" title="指定跳词或 A-B 区间循环">跳词</button>
        ${isWanglu && w ? `<button class="fp-btn ${isGreen ? 'green' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" title="标绿 (G)" aria-label="${isGreen ? '取消标绿' : '标绿'}"><span class="green-dot" aria-hidden="true"></span></button>` : ''}
        <button class="fp-btn" type="button" data-action="studio-locate" title="定位当前词">${uiIcon('target', 14)}</button>
        ${active ? `<button class="fp-btn" type="button" data-action="studio-stop" title="停止">${uiIcon('stop', 12)}</button>` : ''}
      </div>
    </div>
  `;

  const fpSeek = document.getElementById('fpSeek');
  if (fpSeek) {
    fpSeek.addEventListener('input', () => {
      const i = Math.max(0, Math.min(ids.length - 1, (Number(fpSeek.value) || 1) - 1));
      const tw = getWord(ids[i]);
      const lb = document.getElementById('fpSeekLabel');
      if (lb) lb.textContent = `${i + 1}/${ids.length}${tw && !isBlind ? ` ${tw.headword}` : ''}`;
    });
    fpSeek.addEventListener('change', () => seekContinuousPlayer(fpSeek.value));
  }
}

// In-place green mark toggle (NO full-page re-render, ZERO scroll jump!)
export function toggleWangluGreenInPlace(wid) {
  const targetWid = wid || (player.ids[Math.min(player.idx, player.ids.length - 1)] || '');
  if (!targetWid) return;
  const on = toggleWangluGreen(targetWid);
  toast(on ? '已标绿强化' : '已取消绿色标记');

  const row = document.querySelector(`#wordList .word-row[data-wid="${CSS.escape(targetWid)}"]`);
  if (row) {
    row.classList.toggle('row-green', on);
    const btn = row.querySelector('.green-btn');
    if (btn) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-label', on ? '取消标绿' : '标绿');
    }
  }
  const greenCount = currentBrowseIds.filter((id) => isWangluGreen(id)).length;
  const greenPlayBtn = document.getElementById('wangluGreenPlayBtn');
  if (greenPlayBtn) greenPlayBtn.innerHTML = `${uiIcon('play', 12)} 只听绿色（${greenCount}）`;
  renderFloatingPlayer();
}

// ---------- Main Study Renderer ----------
export function renderStudy(params = {}) {
  const bookId = params.book || '';
  const unitId = params.unit || '';
  const viewMode = params.mode || 'browse'; // 'browse' | 'card' | 'clusters'
  const isClusterCard = !!(params.cluster && viewMode === 'card' && cardState.customWordIds && cardState.customWordIds.length);
  currentStudyBookId = bookId;
  currentStudyUnitId = unitId;

  if (!isClusterCard && (cardState.customWordIds && viewMode !== 'card')) {
    cardState.customWordIds = null;
    cardState.scopeLabel = '';
  }

  if (!bookId) {
    stopContinuousPlayer();
    const books = getVisibleBooks();
    return `
      <div class="page-head">
        <h1>${uiIcon('book', 22)} 学习工作台</h1>
        <p class="muted">选择一本词库开始浏览、拼写跟打、卡片记忆、相似词对比、王陆连续听写或口语跟读。</p>
      </div>
      <div class="book-grid">
        ${books.map((b) => `
          <button class="card book-card" type="button" style="text-align:left;cursor:pointer" data-action="study-book" data-book="${esc(b.id)}">
            <div class="book-title">${esc(b.name)}</div>
            <div class="chips">${examBadge(b.examType)}<span class="muted small">${b.wordIds.length} ${b.kind === 'oral' ? '句' : '词'} · ${b.units.length} 单元</span></div>
          </button>
        `).join('')}
      </div>
    `;
  }

  const book = getBook(bookId);
  if (!book) return '<div class="card empty-state">找不到指定词库。</div>';

  const words = isClusterCard
    ? cardState.customWordIds.map((id) => getWord(id)).filter(Boolean)
    : (unitId ? getUnitWords(bookId, unitId) : getBookWords(bookId));
  const st = getState();
  const listMode = st.settings.studyListMode || 'browse';
  const supportsClusters = book.kind !== 'oral' && book.kind !== 'listening';

  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h1>${esc(book.name)}</h1>
          ${examBadge(book.examType)}
          ${book.id === 'cet6' ? `<span class="tag tag-blue">${viewMode === 'clusters' ? '相似词对比版' : '原版单元版'}</span>` : ''}
        </div>
        <div class="btn-row tight">
          <button class="btn btn-sm" type="button" data-action="nav" data-to="books">${uiIcon('arrow-left', 14)} 返回词库</button>
          <div class="seg">
            <button class="seg-btn ${viewMode === 'browse' ? 'active' : ''}" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="${esc(unitId)}" data-mode="browse">列表模式</button>
            <button class="seg-btn ${viewMode === 'card' ? 'active' : ''}" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="${esc(unitId)}" data-mode="card">卡片模式</button>
            ${supportsClusters ? `<button class="seg-btn ${viewMode === 'clusters' ? 'active' : ''}" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="${esc(unitId)}" data-mode="clusters">${uiIcon('layers', 14)} 相似词对比</button>` : ''}
          </div>
          ${book.kind !== 'oral' && viewMode !== 'clusters' && !isClusterCard ? `
            <button class="btn btn-sm btn-primary" type="button" data-action="test-book-unit" data-book="${esc(bookId)}" data-unit="${esc(unitId)}">
              ${book.kind === 'listening' ? `${uiIcon('headphones', 14)} 听音写意测试` : (unitId ? `${uiIcon('check', 14)} 测试本单元` : `${uiIcon('check', 14)} 测试词库`)}
            </button>
          ` : ''}
        </div>
      </div>
    </div>
  `;

  if (viewMode === 'clusters' && supportsClusters) {
    stopContinuousPlayer();
    return html + renderStudyClusters(book);
  }

  if (isClusterCard) {
    stopContinuousPlayer();
    html += `
      <div class="btn-row" style="margin-bottom:10px;align-items:center">
        <button class="btn btn-sm" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="" data-mode="clusters">← 返回对比词组</button>
        <span class="tag tag-blue">当前练习：${esc(cardState.scopeLabel || '对比记忆组')}（${words.length} 词）</span>
      </div>
    `;
    return html + renderStudyCard(book, words);
  }

  // Oral 16-week plan selector vs standard unit chips
  if (book.id === 'oral') {
    if (!unitId) {
      stopContinuousPlayer();
      html += `
        <div class="section-title">
          <h2>${uiIcon('calendar', 16)} 16 周出国口语跟读计划</h2>
          <div class="btn-row tight">
            ${audioCacheTask.running
              ? `<span class="tag tag-blue" id="unitCacheProg">正在缓存神经语音 ${audioCacheTask.done}/${audioCacheTask.total}…</span><button class="btn btn-xs btn-danger" type="button" data-action="cancel-unit-audio">取消</button>`
              : `<button class="btn btn-sm btn-soft" type="button" data-action="cache-unit-audio">${uiIcon('download', 14)} 缓存整本语音 (${words.length})</button>`}
          </div>
        </div>
        <p class="muted small" style="margin-bottom:14px">每周一个真实生活场景：支持微软神经网络标准美音连续朗读、慢速跟读、遮挡英文练口译、遮挡中文练听力。</p>
        <div class="oral-plan-grid">
          ${ORAL_PLAN.map((wk) => {
            const u = book.units.find((x) => x.id === wk.unit);
            if (!u) return '';
            const ws = getUnitWords(book.id, u.id);
            const learned = ws.filter((w) => !!st.mastered[w.id]).length;
            const pct = ws.length ? Math.round((learned / ws.length) * 100) : 0;
            return `
              <div class="card">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
                  <span class="oral-week">第 ${wk.week} 周</span>
                  <strong style="font-size:15.5px">${esc(wk.title)}</strong>
                </div>
                <div class="muted small">${esc(wk.focus)} · ${ws.length} 句 · 已掌握 ${learned} 句</div>
                <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
                <div class="btn-row">
                  <button class="btn btn-sm btn-primary" type="button" data-action="study-unit" data-book="${esc(bookId)}" data-unit="${esc(u.id)}">开始本周跟读</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
      return html;
    } else {
      html += `<div class="btn-row" style="margin-bottom:12px"><button class="btn btn-sm" type="button" data-action="study-unit" data-book="${esc(bookId)}" data-unit="">← 返回 16 周口语计划</button></div>`;
    }
  } else {
    html += renderCompactUnitBar(book, unitId);
  }

  if (viewMode === 'card') {
    stopContinuousPlayer();
    return html + renderStudyCard(book, words);
  }
  return html + renderStudyList(book, words, unitId, listMode);
}

function groupUnitsSmart(units) {
  if (units.length <= 10) return null;
  // Detect repeated prefix before space / middle dot (e.g. "高频词 Word List 1", "Chapter 3 · 核心词汇")
  const groups = [];
  const byPrefix = new Map();
  let multiGroupCount = 0;
  units.forEach((u) => {
    const m = String(u.name || '').match(/^([^·\s]+(?:\s+\d+)?)(?:\s+Word\s+List|\s*·|\s+Test)/i);
    const key = m ? m[1].trim() : '';
    if (key) {
      if (!byPrefix.has(key)) {
        const g = { id: key, label: key, units: [] };
        byPrefix.set(key, g);
        groups.push(g);
      }
      byPrefix.get(key).units.push(u);
    }
  });
  multiGroupCount = groups.filter((g) => g.units.length >= 2).length;
  const coveredCount = groups.reduce((s, g) => s + g.units.length, 0);

  if (groups.length >= 2 && multiGroupCount >= 1 && coveredCount >= units.length * 0.7) {
    // Keep any unmatched units in an "其他" bucket
    const covered = new Set(groups.flatMap((g) => g.units.map((u) => u.id)));
    const rest = units.filter((u) => !covered.has(u.id));
    if (rest.length) groups.push({ id: '其他', label: '其他', units: rest });
    return groups;
  }

  // Fallback: clean numbered chunks of 10 units
  const chunkSize = 10;
  const paged = [];
  for (let i = 0; i < units.length; i += chunkSize) {
    const slice = units.slice(i, i + chunkSize);
    paged.push({
      id: `g_${i}`,
      label: `${i + 1}–${i + slice.length}`,
      units: slice
    });
  }
  return paged;
}

function shortRibbonLabel(unitName, groupLabel) {
  let s = String(unitName || '').trim();
  if (groupLabel && s.startsWith(groupLabel)) {
    s = s.slice(groupLabel.length).replace(/^[·\-\s]+/, '').trim();
  }
  return s.replace(/Word\s+List\s*/i, 'List ').trim() || unitName;
}

function renderCompactUnitBar(book, unitId) {
  const units = book.units || [];
  if (!units.length) return '';

  const groups = groupUnitsSmart(units);
  if (!groups) {
    return `
      <div class="unit-bar">
        <div class="unit-ribbon">
          <button class="chip chip-sm ${!unitId ? 'chip-active' : ''}" type="button" data-action="study-unit" data-book="${esc(book.id)}" data-unit="">全部 (${book.wordIds.length})</button>
          ${units.map((u) => `
            <button class="chip chip-sm ${unitId === u.id ? 'chip-active' : ''}" type="button" data-action="study-unit" data-book="${esc(book.id)}" data-unit="${esc(u.id)}">${esc(u.name)}</button>
          `).join('')}
        </div>
      </div>
    `;
  }

  const activeGroup = (unitId && groups.find((g) => g.units.some((u) => u.id === unitId))) || groups[0];
  const activeIdx = unitId ? units.findIndex((u) => u.id === unitId) : -1;

  return `
    <div class="unit-bar">
      <div class="unit-bar-top">
        <div class="unit-groups">
          <button class="chip chip-sm ${!unitId ? 'chip-active' : ''}" type="button" data-action="study-unit-group" data-book="${esc(book.id)}" data-gid="__all__">全部 (${book.wordIds.length})</button>
          ${groups.map((g) => {
            const isAct = !!unitId && activeGroup && activeGroup.id === g.id;
            return `<button class="chip chip-sm ${isAct ? 'chip-active' : ''}" type="button" data-action="study-unit-group" data-book="${esc(book.id)}" data-gid="${esc(g.id)}" data-first-unit="${esc(g.units[0].id)}">${esc(g.label)} <span class="chip-count">${g.units.length}</span></button>`;
          }).join('')}
        </div>
        <div class="unit-jump">
          <button class="icon-btn icon-btn-sm" type="button" data-action="study-unit-step" data-book="${esc(book.id)}" data-delta="-1" title="上一单元" ${activeIdx === 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 14)}</button>
          <select class="input input-sm unit-select" id="studyUnitSelect" data-book="${esc(book.id)}" aria-label="快速选择单元">
            <option value="" ${!unitId ? 'selected' : ''}>全部单元 (${book.wordIds.length})</option>
            ${units.map((u) => `<option value="${esc(u.id)}" ${unitId === u.id ? 'selected' : ''}>${esc(u.name)} (${u.wordIds.length})</option>`).join('')}
          </select>
          <button class="icon-btn icon-btn-sm" type="button" data-action="study-unit-step" data-book="${esc(book.id)}" data-delta="1" title="下一单元" ${activeIdx >= units.length - 1 ? 'disabled' : ''}>${uiIcon('chevron-right', 14)}</button>
        </div>
      </div>
      ${unitId && activeGroup ? `
        <div class="unit-ribbon">
          ${activeGroup.units.map((u) => `
            <button class="chip chip-sm ${unitId === u.id ? 'chip-active' : ''}" type="button" data-action="study-unit" data-book="${esc(book.id)}" data-unit="${esc(u.id)}">${esc(shortRibbonLabel(u.name, activeGroup.label))}</button>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `;
}

function renderWangluStudioPanel(st) {
  const rate = Number(st.settings.wangluRate) || 1;
  const gap = st.settings.wangluGap != null ? Number(st.settings.wangluGap) : 1;
  const repeat = Number(st.settings.wangluRepeat) || 1;
  const accent = st.settings.wangluAccent || 'us';
  const blind = !!st.settings.wangluBlind;
  const greenCount = currentBrowseIds.filter((id) => isWangluGreen(id)).length;
  const accentLabel = accent === 'uk' ? '英音' : (accent === 'alt' ? '英美交替' : '美音');
  const openAttr = typeof window !== 'undefined' && window.innerWidth <= 820 ? '' : 'open';

  return `
    <div class="card studio-player studio-player-compact">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <strong class="inline-meta">${uiIcon('headphones', 15)} 王陆语料库 · 连续听写</strong>
        <span class="tag tag-blue" id="studioProgress">准备就绪</span>
      </div>

      <div class="studio-controls">
        <button class="btn btn-sm btn-primary" type="button" data-action="studio-play" data-studio="wanglu">${uiIcon('play', 12)} 播放 / 继续</button>
        <button class="btn btn-sm" type="button" data-action="studio-pause">${uiIcon('pause', 12)} 暂停</button>
        <button class="btn btn-sm" type="button" data-action="studio-stop">${uiIcon('stop', 11)} 停止</button>
        <button class="btn btn-sm btn-soft" type="button" id="wangluGreenPlayBtn" data-action="wanglu-play-green">${uiIcon('play', 12)} 只听绿色（${greenCount}）</button>
        <button class="btn btn-sm" type="button" data-action="studio-jump-modal">${uiIcon('target', 12)} 跳词/区间</button>
      </div>

      <details class="studio-more" ${openAttr}>
        <summary class="studio-more-summary">
          <span class="inline-meta">${uiIcon('sliders', 13)} 听写参数与进度（${accentLabel} · ${repeat}遍 · ${rate}x · 间隔${gap}秒${blind ? ' · 盲听' : ''}）</span>
          <span class="studio-more-chev" aria-hidden="true">${uiIcon('chevron-down', 14)}</span>
        </summary>
        <div class="studio-more-body">
          <div class="studio-controls">
            <label class="muted small">口音
              <select class="input input-sm" id="wangluAccentSel">
                <option value="us" ${accent === 'us' ? 'selected' : ''}>标准美音</option>
                <option value="uk" ${accent === 'uk' ? 'selected' : ''}>标准英音</option>
                <option value="alt" ${accent === 'alt' ? 'selected' : ''}>英美交替</option>
              </select>
            </label>
            <label class="muted small">每词
              <select class="input input-sm" id="wangluRepeatSel">
                ${[1, 2, 3].map((n) => `<option value="${n}" ${repeat === n ? 'selected' : ''}>读 ${n} 遍</option>`).join('')}
              </select>
            </label>
            <label class="muted small">倍速
              <select class="input input-sm" id="wangluRateSel">
                ${[0.6, 0.8, 1, 1.2, 1.5].map((x) => `<option value="${x}" ${rate === x ? 'selected' : ''}>${x}x</option>`).join('')}
              </select>
            </label>
            <label class="muted small">间隔
              <select class="input input-sm" id="wangluGapSel">
                ${[0, 0.5, 1, 1.5, 2, 3, 5].map((x) => `<option value="${x}" ${gap === x ? 'selected' : ''}>${x}秒</option>`).join('')}
              </select>
            </label>
            <label class="check small"><input type="checkbox" id="wangluBlindToggle" ${blind ? 'checked' : ''}> ${uiIcon('eye-off', 13)} 盲听遮词</label>
            <label class="check small"><input type="checkbox" id="studioLoop" ${player.loop ? 'checked' : ''}> ${uiIcon('repeat', 13)} 循环单元</label>
            <button class="btn btn-xs" type="button" data-action="wanglu-green-clear">${uiIcon('trash', 12)} 清空绿色</button>
          </div>

          <div class="studio-seek">
            <button class="btn btn-xs" type="button" data-action="studio-home" title="回到第 1 词">${uiIcon('skip-back', 12)} 开头</button>
            <button class="btn btn-xs" type="button" data-action="studio-back20" title="往前退 20 词">-20</button>
            <input type="range" id="studioSeek" min="1" max="${Math.max(1, currentBrowseIds.length)}" value="1" step="1">
            <span class="muted small" id="studioSeekLabel">拖动选择起点</span>
            <span class="tag tag-amber" id="studioRangeBadge" style="display:none"></span>
          </div>
          <div class="muted small inline-meta" style="margin-top:8px">${uiIcon('sparkles', 13)} <span>快捷键：<code>空格</code> 暂停/继续 · <code>G</code> 标绿 · <code>← / →</code> 上下切换</span></div>
        </div>
      </details>
    </div>
  `;
}

function renderOralStudioPanel(st) {
  const rate = Number(st.settings.oralRate) || 0.95;
  const gap = Number(st.settings.oralGap) || 1.5;

  return `
    <div class="card studio-player">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div>
          <strong class="inline-meta">${uiIcon('message', 15)} 口语跟读控制台（神经语音逐句领读）</strong>
          <div class="muted small">开启「遮挡英文」练看中文说英文；开启「遮挡中文」练纯听理解；按 <code>空格</code> 暂停跟读。</div>
        </div>
        <span class="tag tag-blue" id="studioProgress">准备就绪</span>
      </div>
      <div class="studio-controls">
        <button class="btn btn-sm btn-primary" type="button" data-action="studio-play" data-studio="oral">${uiIcon('play', 12)} 连续领读</button>
        <button class="btn btn-sm" type="button" data-action="studio-pause">${uiIcon('pause', 12)} 暂停</button>
        <button class="btn btn-sm" type="button" data-action="studio-stop">${uiIcon('stop', 11)} 停止</button>
        <label class="muted small">语速
          <select class="input input-sm" id="oralRateSel">
            ${[0.7, 0.85, 0.95, 1.0, 1.15].map((x) => `<option value="${x}" ${rate === x ? 'selected' : ''}>${x}x</option>`).join('')}
          </select>
        </label>
        <label class="muted small">留白跟读
          <select class="input input-sm" id="oralGapSel">
            ${[0.5, 1.5, 2.5, 4].map((x) => `<option value="${x}" ${gap === x ? 'selected' : ''}>${x}秒</option>`).join('')}
          </select>
        </label>
        <label class="check small"><input type="checkbox" id="oralHideEn" ${browseState.oralHideEn ? 'checked' : ''}> 遮挡英文</label>
        <label class="check small"><input type="checkbox" id="oralHideZh" ${browseState.oralHideZh ? 'checked' : ''}> 遮挡中文</label>
        <label class="check small"><input type="checkbox" id="studioLoop" ${player.loop ? 'checked' : ''}> ${uiIcon('repeat', 13)} 循环</label>
      </div>
    </div>
  `;
}

function renderStudyList(book, words, unitId, listMode) {
  currentBrowseIds = words.map((w) => w.id);
  const key = `${book.id}|${unitId || 'all'}`;
  syncPlayerScope(key);
  if (browseState.key !== key) {
    browseState.key = key;
    browseState.query = '';
    browseState.page = 0;
  }

  const kw = browseState.query.trim().toLowerCase();
  const filtered = kw
    ? words.filter((w) => (`${w.headword} ${w.phonetic || ''} ${(w.senses || []).map((s) => s.meaning || '').join(' ')}`).toLowerCase().includes(kw))
    : words;

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (browseState.page >= pages) browseState.page = pages - 1;
  const start = browseState.page * PAGE_SIZE;
  const shown = filtered.slice(start, start + PAGE_SIZE);
  const st = getState();
  const isListening = book.kind === 'listening';
  const isOral = book.kind === 'oral';
  const blind = isListening && !!st.settings.wangluBlind;

  let html = '';
  if (isListening) html += renderWangluStudioPanel(st);
  if (isOral) html += renderOralStudioPanel(st);

  html += `<div class="study-toolbar">
    <input type="search" id="studySearch" class="input search-input" placeholder="跨整本词库搜索英文、中文或音标…" value="${esc(browseState.query)}">
    ${!isOral ? `
      <div class="seg" aria-label="列表练习模式">
        <button class="seg-btn ${listMode === 'browse' ? 'active' : ''}" type="button" data-action="set-list-mode" data-lmode="browse">纯净浏览</button>
        <button class="seg-btn ${listMode === 'inline' ? 'active' : ''}" type="button" data-action="set-list-mode" data-lmode="inline">跟打拼写</button>
        <button class="seg-btn ${listMode === 'dictation' ? 'active' : ''}" type="button" data-action="set-list-mode" data-lmode="dictation">遮词默写</button>
      </div>
    ` : ''}
    ${words.length ? (
      audioCacheTask.running
        ? `<span class="tag tag-blue" id="unitCacheProg">正在缓存神经语音 ${audioCacheTask.done}/${audioCacheTask.total}…</span><button class="btn btn-xs btn-danger" type="button" data-action="cancel-unit-audio">取消</button>`
        : `<button class="btn btn-sm btn-soft" type="button" data-action="cache-unit-audio" title="将本单元/整本微软神经网络美音离线存进浏览器，出门无 VPN 也可听">${uiIcon('download', 13)} ${unitId ? `缓存本单元语音 (${words.length})` : `缓存整本语音 (${words.length})`}</button>`
    ) : ''}
    <span class="muted small">${kw ? `匹配 ${filtered.length} / ` : ''}${words.length} ${isOral ? '句' : '词'}</span>
  </div>`;

  html += '<div class="word-list" id="wordList">';
  let lastGroup = null;
  const idToListIdx = new Map();
  currentBrowseIds.forEach((id, i) => idToListIdx.set(id, i));

  shown.forEach((w) => {
    if (typeof w.group === 'number' && w.group !== lastGroup) {
      html += `<div class="group-header">词群 ${w.group + 1}</div>`;
      lastGroup = w.group;
    }
    const mastered = !!st.mastered[w.id];
    const green = isListening && isWangluGreen(w.id);
    const listIdx = idToListIdx.has(w.id) ? idToListIdx.get(w.id) : 0;

    if (!isOral && listMode === 'dictation') {
      const zh = (w.senses || []).map((s) => s.meaning).filter(Boolean).join('；');
      html += `
        <div class="word-row typing-row ${green ? 'row-green' : ''}" data-wid="${esc(w.id)}">
          <div class="word-row-main">
            ${isListening ? `<span class="row-num">#${listIdx + 1}</span>` : ''}
            <span class="word-mean" style="white-space:normal;max-width:none;font-weight:600;color:var(--text)">${esc(zh)}</span>
          </div>
          <div class="typing-side">
            ${isListening ? `<button class="play-from-btn" type="button" data-action="studio-play-from" data-idx="${listIdx}" title="从第 ${listIdx + 1} 词开始连续朗读">${uiIcon('play', 11)}</button>` : ''}
            ${isListening ? `<button class="green-btn ${green ? 'on' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" aria-label="${green ? '取消标绿' : '标绿'}"><span class="green-dot" aria-hidden="true"></span></button>` : ''}
            ${speakBtn(w.id)}
            <input class="input typing-in" data-wid="${esc(w.id)}" placeholder="根据中文默写英文，回车检查" autocomplete="off" spellcheck="false">
            <button class="btn btn-sm btn-primary" type="button" data-action="typing-check" data-wid="${esc(w.id)}">检查</button>
          </div>
          <div class="typing-result" data-rid="${esc(w.id)}"></div>
        </div>
      `;
    } else {
      html += `
        <div class="word-row ${green ? 'row-green' : ''}" data-action="${isOral ? 'speak' : 'word-detail'}" data-wid="${esc(w.id)}">
          <div class="word-row-main">
            ${isListening ? `<span class="row-num">#${listIdx + 1}</span>` : ''}
            <span class="word-h ${blind || (isOral && browseState.oralHideEn) ? 'blind' : ''}">${esc(w.headword)}</span>
            ${w.phonetic && !blind ? `<span class="phonetic">${esc(w.phonetic)}</span>` : ''}
            ${!blind ? posBadge(w.pos) : ''}
            <span class="word-mean ${isOral && browseState.oralHideZh ? 'blind' : ''}">${meaningPreview(w, isOral ? 80 : 48)}</span>
          </div>
          <div class="word-row-side">
            ${mastered ? '<span class="tag tag-green">已掌握</span>' : ''}
            ${isOral ? `<button class="icon-btn icon-btn-sm ${mastered ? 'btn-mastered-on' : ''}" type="button" data-action="toggle-mastered-inline" data-wid="${esc(w.id)}" title="标记已掌握" aria-label="标记已掌握">${uiIcon(mastered ? 'check-square' : 'square', 15)}</button>` : ''}
            ${isListening ? `<button class="play-from-btn" type="button" data-action="studio-play-from" data-idx="${listIdx}" title="从第 ${listIdx + 1} 词开始连续朗读">${uiIcon('play', 11)}</button>` : ''}
            ${isListening ? `<button class="green-btn ${green ? 'on' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" title="标绿生词 (G)" aria-label="${green ? '取消标绿' : '标绿'}"><span class="green-dot" aria-hidden="true"></span></button>` : ''}
            ${!isOral && listMode === 'inline' ? `<input class="input row-type-in" data-wid="${esc(w.id)}" placeholder="跟打一遍" autocomplete="off" spellcheck="false"><span class="row-type-fb" data-rid="${esc(w.id)}"></span>` : ''}
            ${speakBtn(w.id)}
          </div>
        </div>
      `;
    }
  });
  html += '</div>';

  if (!shown.length) {
    html += '<div class="card empty-state">没有找到匹配的单词，试试换个关键词。</div>';
  }
  if (pages > 1) {
    html += `
      <div class="pager">
        <button class="btn btn-sm" type="button" data-action="study-page" data-page="${browseState.page - 1}" ${browseState.page <= 0 ? 'disabled' : ''}>← 上一页</button>
        <span class="muted small">第 ${browseState.page + 1} / ${pages} 页</span>
        <button class="btn btn-sm" type="button" data-action="study-page" data-page="${browseState.page + 1}" ${browseState.page >= pages - 1 ? 'disabled' : ''}>下一页 →</button>
      </div>
    `;
  }
  return html;
}

function getBuiltinClustersByType(type) {
  const data = (typeof window !== 'undefined' && window.CET6_CLUSTERS) || null;
  if (!data) return [];
  const arr = data[type];
  return Array.isArray(arr) ? arr : [];
}

function getClusterObject(clusterId, clusterType) {
  if (clusterType === 'custom') {
    return getCustomClusters().find((c) => c.id === clusterId) || null;
  }
  return getBuiltinClustersByType(clusterType).find((c) => c.id === clusterId) || null;
}

export function setClusterTab(tab) {
  clusterState.tab = tab;
  clusterState.page = 0;
  clusterState.query = '';
}

export function setClusterPage(p) {
  clusterState.page = Math.max(0, Number(p) || 0);
}

export function startClusterCards(clusterId, clusterType, navigate) {
  const cl = getClusterObject(clusterId, clusterType);
  if (!cl || !cl.wordIds || !cl.wordIds.length) {
    toast('该对比组暂无单词', 'error');
    return;
  }
  cardState.customWordIds = cl.wordIds.slice();
  cardState.scopeLabel = cl.title;
  cardState.index = 0;
  cardState.flipped = false;
  cardState.spokenIdx = -1;
  navigate('study', { book: currentStudyBookId || 'cet6', mode: 'card', cluster: 1 });
}

export function startClusterQuiz(clusterId, clusterType, buildQuizFn, navigate) {
  const cl = getClusterObject(clusterId, clusterType);
  if (!cl || !cl.wordIds || !cl.wordIds.length) {
    toast('该对比组暂无单词', 'error');
    return;
  }
  const words = cl.wordIds.map((id) => getWord(id)).filter(Boolean);
  if (!words.length) { toast('无法加载该组单词', 'error'); return; }
  buildQuizFn(words, {
    preset: 'custom-cluster',
    shuffle: true,
    count: 'all',
    showPhonetic: true,
    scopeLabel: `对比组：${cl.title}`
  }, navigate);
}

function renderStudyClusters(book) {
  const isCet6 = book.id === 'cet6';
  if (clusterState.bookId !== book.id) {
    clusterState.bookId = book.id;
    clusterState.tab = isCet6 ? 'lookalike' : 'custom';
    clusterState.query = '';
    clusterState.page = 0;
  }
  if (!isCet6 && clusterState.tab !== 'custom') clusterState.tab = 'custom';

  const st = getState();
  const tab = clusterState.tab;
  const lookList = isCet6 ? getBuiltinClustersByType('lookalike') : [];
  const synList = isCet6 ? getBuiltinClustersByType('synonym') : [];
  const antList = isCet6 ? getBuiltinClustersByType('antonym') : [];
  const customList = getCustomClusters();

  let sourceList = customList;
  if (tab === 'lookalike') sourceList = lookList;
  else if (tab === 'synonym') sourceList = synList;
  else if (tab === 'antonym') sourceList = antList;

  const kw = clusterState.query.trim().toLowerCase();
  const filtered = kw
    ? sourceList.filter((cl) => {
        if (`${cl.title} ${cl.note || ''}`.toLowerCase().includes(kw)) return true;
        return (cl.wordIds || []).some((id) => {
          const w = getWord(id);
          if (!w) return false;
          const zh = (w.senses || []).map((s) => s.meaning || '').join(' ');
          return `${w.headword} ${zh}`.toLowerCase().includes(kw);
        });
      })
    : sourceList;

  const pages = Math.max(1, Math.ceil(filtered.length / CLUSTER_PAGE_SIZE));
  if (clusterState.page >= pages) clusterState.page = pages - 1;
  const start = clusterState.page * CLUSTER_PAGE_SIZE;
  const shown = filtered.slice(start, start + CLUSTER_PAGE_SIZE);

  const badgeLabel = tab === 'lookalike' ? '形近 / 同根'
    : (tab === 'synonym' ? '近义替换' : (tab === 'antonym' ? '反义对立' : '我的自建组'));
  const badgeCls = tab === 'lookalike' ? 'tag-blue'
    : (tab === 'synonym' ? 'tag-green' : (tab === 'antonym' ? 'tag-amber' : 'tag-blue'));

  let html = `
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div>
          <strong class="inline-meta">${isCet6 ? `${uiIcon('layers', 15)} 六级词汇闪过 · 相似词对比记忆版（仅取本书 5,356 词）` : `${uiIcon('star-fill', 15)} 我的自定义相似词对比组`}</strong>
          <div class="muted small" style="margin-top:4px">
            ${isCet6
              ? '把长相相似、同词根、意思相近或相反的六级词放在一起串联记忆；随时可点顶部「列表模式」切回原书单元顺序。'
              : '可将易混单词自由打包成对比记忆组；六级词库已内置 AI 整理的 540+ 组形近 / 近义 / 反义对比词。'}
          </div>
        </div>
        <div class="btn-row tight">
          ${!isCet6 ? `<button class="btn btn-sm btn-soft" type="button" data-action="study-mode" data-book="cet6" data-unit="" data-mode="clusters">查看六级 AI 对比版 →</button>` : ''}
          <button class="btn btn-sm btn-primary" type="button" data-action="cluster-create">${uiIcon('plus', 14)} 新建我的对比组</button>
        </div>
      </div>

      <div class="chip-row" style="margin-bottom:4px">
        ${isCet6 ? `
          <button class="chip chip-sm ${tab === 'lookalike' ? 'chip-active' : ''}" type="button" data-action="cluster-tab" data-tab="lookalike">形近 / 同根易混 (${lookList.length})</button>
          <button class="chip chip-sm ${tab === 'synonym' ? 'chip-active' : ''}" type="button" data-action="cluster-tab" data-tab="synonym">近义词群 (${synList.length})</button>
          <button class="chip chip-sm ${tab === 'antonym' ? 'chip-active' : ''}" type="button" data-action="cluster-tab" data-tab="antonym">反义词组 (${antList.length})</button>
        ` : ''}
        <button class="chip chip-sm ${tab === 'custom' ? 'chip-active' : ''}" type="button" data-action="cluster-tab" data-tab="custom">我的对比组 (${customList.length})</button>
      </div>
    </div>

    <div class="study-toolbar">
      <input type="search" id="clusterSearch" class="input search-input" placeholder="搜索组名、辨析说明、英文单词或中文释义…" value="${esc(clusterState.query)}">
      <span class="muted small">${kw ? `匹配 ${filtered.length} / ` : ''}${sourceList.length} 组</span>
    </div>
  `;

  if (!shown.length) {
    html += `
      <div class="card empty-state">
        <div style="font-weight:700;margin-bottom:6px">${tab === 'custom' && !kw ? '还没有自建对比组' : '没有找到匹配的词组'}</div>
        <div class="muted small">${tab === 'custom' && !kw ? '点击上方「新建我的对比组」，或在任意单词详情弹窗里点「加入对比组」即可随手归类！' : '试试换个关键词，或切换上面的分类标签。'}</div>
      </div>
    `;
    return html;
  }

  html += '<div class="cluster-grid">';
  shown.forEach((cl) => {
    const memberWords = (cl.wordIds || []).map((id) => getWord(id)).filter(Boolean);
    html += `
      <div class="card cluster-card">
        <div class="cluster-head">
          <div style="min-width:0;width:100%">
            <div class="cluster-title-row">
              <span class="tag ${badgeCls}">${badgeLabel}</span>
              <strong class="cluster-title">${esc(cl.title)}</strong>
              <span class="muted small cluster-count">${memberWords.length} 词</span>
            </div>
            ${cl.note ? `<div class="cluster-note">${esc(cl.note)}</div>` : ''}
          </div>
          <div class="cluster-actions">
            <button class="btn btn-xs btn-soft" type="button" data-action="cluster-cards" data-cid="${esc(cl.id)}" data-ctype="${esc(tab)}">${uiIcon('layers', 13)} 卡片记本组</button>
            <button class="btn btn-xs btn-primary" type="button" data-action="cluster-quiz" data-cid="${esc(cl.id)}" data-ctype="${esc(tab)}">${uiIcon('check', 13)} 测试本组</button>
            ${tab === 'custom' ? `
              <button class="btn btn-xs" type="button" data-action="cluster-edit" data-cid="${esc(cl.id)}">编辑</button>
              <button class="btn btn-xs btn-danger" type="button" data-action="cluster-delete" data-cid="${esc(cl.id)}">删</button>
            ` : ''}
          </div>
        </div>
        <div class="cluster-words">
          ${memberWords.map((w) => {
            const mastered = !!st.mastered[w.id];
            return `
              <div class="cluster-word-item" data-action="word-detail" data-wid="${esc(w.id)}">
                <div class="cluster-word-main">
                  <span class="word-h">${esc(w.headword)}</span>
                  ${w.phonetic ? `<span class="phonetic small">${esc(w.phonetic)}</span>` : ''}
                  ${posBadge(w.pos)}
                  <span class="muted small">${meaningPreview(w, 34)}</span>
                </div>
                <div class="cluster-word-side">
                  ${mastered ? '<span class="tag tag-green" style="font-size:11px">已掌握</span>' : ''}
                  ${speakBtn(w.id, 'btn-xs')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  });
  html += '</div>';

  if (pages > 1) {
    html += `
      <div class="pager">
        <button class="btn btn-sm" type="button" data-action="cluster-page" data-page="${clusterState.page - 1}" ${clusterState.page <= 0 ? 'disabled' : ''}>← 上一页</button>
        <span class="muted small">第 ${clusterState.page + 1} / ${pages} 页</span>
        <button class="btn btn-sm" type="button" data-action="cluster-page" data-page="${clusterState.page + 1}" ${clusterState.page >= pages - 1 ? 'disabled' : ''}>下一页 →</button>
      </div>
    `;
  }
  return html;
}

function searchAllVocabWords(query, limit = 16) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const books = getAllBooks().filter((b) => b.kind !== 'oral');
  const seen = new Set();
  const hits = [];
  for (const b of books) {
    for (const id of b.wordIds) {
      if (seen.has(id)) continue;
      const w = getWord(id);
      if (!w) continue;
      const hw = (w.headword || '').toLowerCase();
      const zh = (w.senses || []).map((s) => s.meaning || '').join(' ').toLowerCase();
      if (hw.includes(q) || zh.includes(q)) {
        seen.add(id);
        hits.push({ w, bookName: b.name, rank: hw === q ? 0 : (hw.startsWith(q) ? 1 : 2) });
      }
      if (hits.length >= 120) break;
    }
    if (hits.length >= 120) break;
  }
  hits.sort((a, b) => a.rank - b.rank || a.w.headword.length - b.w.headword.length);
  return hits.slice(0, limit);
}

export function openCreateClusterModal(initialWordIds = [], rerender) {
  openClusterEditorModal(null, initialWordIds, rerender);
}

export function openEditClusterModal(clusterId, rerender) {
  const cl = getCustomClusters().find((c) => c.id === clusterId);
  if (!cl) return;
  openClusterEditorModal(cl, cl.wordIds || [], rerender);
}

function openClusterEditorModal(existing, initialWordIds, rerender) {
  const selectedIds = Array.from(new Set(initialWordIds || []));
  const ov = modal(`
    <div class="modal-head">
      <h3 class="inline-meta">${existing ? `${uiIcon('edit', 16)} 编辑对比词组` : `${uiIcon('plus', 16)} 新建我的相似词对比组`}</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label>组名（必填）</label>
        <input class="input" id="clTitle" value="${esc(existing ? existing.title : '')}" placeholder="例如：容易混的 -ceed 结尾词 / 写作表“重要”">
      </div>
      <div class="form-group">
        <label>辨析 / 记忆笔记（选填）</label>
        <textarea class="input" id="clNote" rows="2" placeholder="写下这几个词的区别或串联记忆方法…">${esc(existing ? existing.note : '')}</textarea>
      </div>
      <div class="form-group">
        <label>已选单词（点击 × 移除）</label>
        <div class="chips" id="clSelectedChips" style="min-height:30px"></div>
      </div>
      <div class="form-group">
        <label>搜索并添加单词</label>
        <input class="input" id="clWordSearch" placeholder="输入英文或中文关键词搜索（支持全部词库）…" autocomplete="off">
        <div id="clSearchResults" class="cluster-search-results"></div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-action="modal-close">取消</button>
      <button class="btn btn-primary" type="button" id="clSaveBtn">${existing ? '保存修改' : '创建对比组'}</button>
    </div>
  `, { size: 'lg' });
  if (!ov) return;

  const chipsBox = ov.querySelector('#clSelectedChips');
  const resBox = ov.querySelector('#clSearchResults');
  const sInp = ov.querySelector('#clWordSearch');

  const renderSelected = () => {
    if (!selectedIds.length) {
      chipsBox.innerHTML = '<span class="muted small">暂未添加单词，可在下方搜索添加。</span>';
      return;
    }
    chipsBox.innerHTML = selectedIds.map((id) => {
      const w = getWord(id);
      return `<span class="chip chip-sm chip-active" style="gap:6px">${esc(w ? w.headword : id)} <button type="button" class="chip-x" data-rm="${esc(id)}" aria-label="移除">×</button></span>`;
    }).join('');
    chipsBox.querySelectorAll('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = selectedIds.indexOf(btn.dataset.rm);
        if (idx >= 0) selectedIds.splice(idx, 1);
        renderSelected();
      });
    });
  };

  const renderResults = () => {
    const q = sInp.value.trim();
    if (!q) { resBox.innerHTML = ''; return; }
    const hits = searchAllVocabWords(q, 14);
    if (!hits.length) { resBox.innerHTML = '<div class="muted small" style="padding:8px 0">未找到匹配单词</div>'; return; }
    resBox.innerHTML = hits.map(({ w, bookName }) => {
      const added = selectedIds.includes(w.id);
      return `
        <button type="button" class="cluster-pick-row ${added ? 'added' : ''}" data-pick="${esc(w.id)}">
          <span><strong>${esc(w.headword)}</strong> <span class="muted small">${meaningPreview(w, 28)} · ${esc(bookName)}</span></span>
          <span class="tag ${added ? 'tag-green' : 'tag-blue'}">${added ? '已加入' : '+ 添加'}</span>
        </button>
      `;
    }).join('');
    resBox.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pick;
        const pos = selectedIds.indexOf(id);
        if (pos >= 0) selectedIds.splice(pos, 1);
        else selectedIds.push(id);
        renderSelected();
        renderResults();
      });
    });
  };

  sInp.addEventListener('input', debounce(renderResults, 120));
  renderSelected();

  ov.querySelector('#clSaveBtn').addEventListener('click', () => {
    const title = (ov.querySelector('#clTitle')?.value || '').trim();
    const note = (ov.querySelector('#clNote')?.value || '').trim();
    if (!title) { toast('请填写对比组名称', 'error'); return; }
    if (!selectedIds.length) { toast('请至少添加 1 个单词', 'error'); return; }
    if (existing) {
      updateCustomCluster(existing.id, { title, note, wordIds: selectedIds });
      toast('对比词组已更新 ✓', 'success');
    } else {
      createCustomCluster({ title, note, wordIds: selectedIds });
      clusterState.tab = 'custom';
      toast('已新建对比词组 ✓', 'success');
    }
    closeModal();
    if (rerender) rerender();
  });
}

export function openDeleteClusterConfirm(clusterId, rerender) {
  const cl = getCustomClusters().find((c) => c.id === clusterId);
  if (!cl) return;
  confirmBox('删除对比词组', `确定删除自建对比组「${cl.title}」吗？（不会删除词库里的原单词）`, () => {
    deleteCustomCluster(clusterId);
    toast('已删除对比组');
    if (rerender) rerender();
  }, { yesText: '删除' });
}

export function openAddToClusterModal(wid, rerender) {
  const w = getWord(wid);
  if (!w) return;
  const list = getCustomClusters();
  const ov = modal(`
    <div class="modal-head">
      <h3 class="inline-meta">${uiIcon('layers', 16)} 将「${esc(w.headword)}」加入对比组</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      ${list.length ? `
        <div class="form-group">
          <label>点选已有对比组（可加入或移出）</label>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${list.map((cl) => {
              const has = (cl.wordIds || []).includes(wid);
              return `
                <button type="button" class="cluster-pick-row ${has ? 'added' : ''}" data-toggle-cid="${esc(cl.id)}">
                  <span><strong>${esc(cl.title)}</strong> <span class="muted small">(${(cl.wordIds || []).length} 词)</span></span>
                  <span class="tag ${has ? 'tag-green' : 'tag-blue'}">${has ? '✓ 已在此组' : '+ 加入'}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : '<p class="muted small">你还没有创建过自定义对比组，直接在下面新建一个并加入此词吧！</p>'}
      <div class="form-group" style="padding-top:10px;border-top:1px solid var(--border)">
        <button class="btn btn-primary" type="button" id="quickNewClusterBtn">＋ 新建对比组并加入「${esc(w.headword)}」</button>
      </div>
    </div>
  `);
  if (!ov) return;
  ov.querySelectorAll('[data-toggle-cid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.toggleCid;
      const cl = getCustomClusters().find((x) => x.id === cid);
      if (!cl) return;
      if ((cl.wordIds || []).includes(wid)) {
        removeWordFromCustomCluster(cid, wid);
        toast(`已从「${cl.title}」移出`);
      } else {
        addWordToCustomCluster(cid, wid);
        toast(`已加入「${cl.title}」✓`, 'success');
      }
      openAddToClusterModal(wid, rerender);
    });
  });
  ov.querySelector('#quickNewClusterBtn')?.addEventListener('click', () => {
    openCreateClusterModal([wid], rerender);
  });
}

function renderStudyCard(book, words) {
  if (!words.length) return '<div class="card empty-state">该单元暂无单词。</div>';
  if (cardState.index >= words.length) cardState.index = 0;
  const w = words[cardState.index];
  const st = getState();
  const timing = st.settings.cardSpeakTiming || (st.settings.autoSpeak ? 'before' : 'manual');
  const mastered = !!st.mastered[w.id];
  const inFreq = !!st.frequent.words[w.id];
  const inImp = !!st.important.words[w.id];
  const srsRec = st.srs && st.srs[w.id];

  return `
    <div class="card-study">
      <div class="card-timing-bar">
        <span class="muted small" style="display:inline-flex;align-items:center;gap:4px">${uiIcon('volume', 14)} 发音时机</span>
        <div class="seg seg-sm" role="group" aria-label="卡片发音时机">
          <button class="seg-btn ${timing === 'before' ? 'active' : ''}" type="button" data-action="card-speak-timing" data-timing="before">出卡先读</button>
          <button class="seg-btn ${timing === 'after' ? 'active' : ''}" type="button" data-action="card-speak-timing" data-timing="after">作答/翻面后读</button>
          <button class="seg-btn ${timing === 'manual' ? 'active' : ''}" type="button" data-action="card-speak-timing" data-timing="manual">仅手动</button>
        </div>
      </div>
      <div class="muted small center">${cardState.index + 1} / ${words.length}${srsRec ? ` · 记忆阶段：${stageLabel(srsRec.stage)}` : ''}</div>
      <div class="flashcard ${cardState.flipped ? 'flipped' : ''}" id="flashcard" data-action="card-flip">
        <div class="flash-inner">
          <div class="flash-front">
            <div class="flash-word">${esc(w.headword)}</div>
            ${w.phonetic ? `<div class="phonetic">${esc(w.phonetic)}</div>` : ''}
            <div class="flash-front-bottom">
              ${posBadge(w.pos)}
              ${speakBtn(w.id)}
              <button class="star-btn ${inImp ? 'on' : ''}" type="button" data-action="toggle-important" data-wid="${esc(w.id)}" title="重要单词本" aria-label="重要单词本">${uiIcon(inImp ? 'star-fill' : 'star', 16)}</button>
            </div>
            <div class="muted small" style="margin-top:10px">点击卡片或按空格键翻面${timing === 'after' ? '（翻面或点认识/下一张时发音）' : ''}</div>
          </div>
          <div class="flash-back">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
              <strong>${esc(w.headword)}</strong>
              ${speakBtn(w.id)}
            </div>
            ${renderWordDetails(w)}
          </div>
        </div>
      </div>

      <div class="btn-row center">
        <button class="btn" type="button" data-action="card-prev">← 上一张</button>
        <button class="btn btn-primary" type="button" data-action="card-flip">翻面 (Space)</button>
        <button class="btn" type="button" data-action="card-next">下一张 →</button>
      </div>
      <div class="btn-row center">
        <button class="btn btn-success ${mastered ? 'on' : ''}" type="button" data-action="card-know">认识 ✓ (1)</button>
        <button class="btn btn-danger ${inFreq ? 'on' : ''}" type="button" data-action="card-unknown">不认识 ✗ (2)</button>
      </div>

      ${book.kind !== 'oral' ? `
        <div class="card" style="margin-top:18px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <strong style="display:inline-flex;align-items:center;gap:6px">${uiIcon('edit', 14)} 键盘即时默写（不计错题）</strong>
            <div class="seg">
              <button class="seg-btn ${cardState.practiceDir === 'zh2en' ? 'active' : ''}" type="button" data-action="card-pdir" data-dir="zh2en">中文→英文</button>
              <button class="seg-btn ${cardState.practiceDir === 'en2zh' ? 'active' : ''}" type="button" data-action="card-pdir" data-dir="en2zh">英文→中文</button>
            </div>
          </div>
          <div class="muted" style="font-weight:700;margin-bottom:8px">
            ${cardState.practiceDir === 'zh2en' ? esc((w.senses && w.senses[0] && w.senses[0].meaning) || '') : esc(w.headword)}
          </div>
          <div class="btn-row tight">
            <input class="input" style="flex:1" id="cardPracticeInput" placeholder="输入后按 Enter 检查" autocomplete="off" spellcheck="false">
            <button class="btn btn-primary" type="button" data-action="card-practice-check">检查</button>
          </div>
          <div id="cardPracticeFb" style="margin-top:8px"></div>
        </div>
      ` : ''}

      <p class="muted small center" style="margin-top:12px">快捷键：<code>Space</code> 翻面 · <code>← / →</code> 切换 · <code>R</code> 重播发音 · <code>1</code> 认识 · <code>2</code> 不认识</p>
    </div>
  `;
}

// ---------- Study Event Wiring (called after Study view renders) ----------
export function afterStudyRender(rerender) {
  const unitSel = document.getElementById('studyUnitSelect');
  if (unitSel) {
    unitSel.addEventListener('change', () => {
      const bid = unitSel.dataset.book || currentStudyBookId;
      const val = unitSel.value || '';
      const mode = document.getElementById('flashcard') ? 'card' : 'browse';
      resetStudyCard();
      location.hash = `#/study/${encodeURIComponent(bid)}?${new URLSearchParams(Object.assign(val ? { unit: val } : {}, { mode })).toString()}`;
    });
  }

  const search = document.getElementById('studySearch');
  if (search) {
    const onInput = debounce(() => {
      browseState.query = search.value;
      browseState.page = 0;
      rerender();
      const next = document.getElementById('studySearch');
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
    }, 150);
    search.addEventListener('input', onInput);
  }

  const cSearch = document.getElementById('clusterSearch');
  if (cSearch) {
    const onCInput = debounce(() => {
      clusterState.query = cSearch.value;
      clusterState.page = 0;
      rerender();
      const next = document.getElementById('clusterSearch');
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
    }, 150);
    cSearch.addEventListener('input', onCInput);
  }

  // Wanglu Studio controls
  const bindChange = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => fn(el));
  };
  bindChange('wangluAccentSel', (el) => { setSettings({ wangluAccent: el.value }); toast('已切换听写口音'); });
  bindChange('wangluRepeatSel', (el) => { setSettings({ wangluRepeat: Number(el.value) || 1 }); });
  bindChange('wangluRateSel', (el) => { setSettings({ wangluRate: Number(el.value) || 1 }); });
  bindChange('wangluGapSel', (el) => { setSettings({ wangluGap: Number(el.value) || 0 }); });
  bindChange('wangluBlindToggle', (el) => { setSettings({ wangluBlind: el.checked }); rerender(); });
  bindChange('studioLoop', (el) => { player.loop = el.checked; updatePlayerInlineUI(); });

  // Oral Studio controls
  bindChange('oralRateSel', (el) => { setSettings({ oralRate: Number(el.value) || 0.95 }); });
  bindChange('oralGapSel', (el) => { setSettings({ oralGap: Number(el.value) || 1.5 }); });
  bindChange('oralHideEn', (el) => { browseState.oralHideEn = el.checked; rerender(); });
  bindChange('oralHideZh', (el) => { browseState.oralHideZh = el.checked; rerender(); });

  // Seek slider
  const seek = document.getElementById('studioSeek');
  if (seek) {
    seek.addEventListener('input', () => {
      const ids = player.ids.length ? player.ids : currentBrowseIds;
      const i = Math.max(0, Math.min(ids.length - 1, (Number(seek.value) || 1) - 1));
      const w = getWord(ids[i]);
      const lb = document.getElementById('studioSeekLabel');
      const isBlind = player.mode === 'wanglu' && !!getState().settings.wangluBlind;
      if (lb) lb.textContent = `第 ${i + 1} / ${ids.length}${w && !isBlind ? `：${w.headword}` : ''}`;
    });
    seek.addEventListener('change', () => seekContinuousPlayer(seek.value));
  }

  // Inline / Dictation typing inputs
  document.querySelectorAll('.row-type-in, .typing-in').forEach((inp) => {
    ['click', 'mousedown', 'focus'].forEach((evt) => inp.addEventListener(evt, (e) => e.stopPropagation()));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        moveActiveRow(e.key === 'ArrowDown' ? 1 : -1, true);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (inp.classList.contains('typing-in')) checkDictationRow(inp.dataset.wid);
        else checkInlineRow(inp.dataset.wid);
        moveActiveRow(1, true);
      }
    });
    if (inp.classList.contains('row-type-in')) {
      inp.addEventListener('blur', () => checkInlineRow(inp.dataset.wid));
    }
  });

  // Card practice Enter
  const cp = document.getElementById('cardPracticeInput');
  if (cp) {
    cp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); checkCardPractice(); }
    });
  }

  // Keep player synced if unit changed
  if (player.playing && (!document.getElementById('wordList') || currentBrowseIds.join(',') !== player.ids.join(','))) {
    // Allow green-only subset to keep playing on the same unit
    const curSet = new Set(currentBrowseIds);
    const stillInUnit = player.ids.length > 0 && player.ids.every((id) => curSet.has(id));
    if (!stillInUnit) stopContinuousPlayer();
  }
  updatePlayerInlineUI();
  renderFloatingPlayer();

  // Preload first 3 flashcard words for instant audio
  if (document.getElementById('flashcard')) {
    const words = getCurrentWords();
    const upcoming = words.slice(cardState.index, cardState.index + 3);
    preloadItems(upcoming);
  }
}

export function checkInlineRow(wid) {
  const inp = document.querySelector(`.row-type-in[data-wid="${CSS.escape(wid)}"]`);
  const fb = document.querySelector(`.row-type-fb[data-rid="${CSS.escape(wid)}"]`);
  const w = getWord(wid);
  if (!inp || !fb || !w) return;
  const val = inp.value.trim();
  if (!val) { fb.textContent = ''; fb.className = 'row-type-fb'; return; }
  const ev = evaluateEn(w, val);
  if (ev.correct) { fb.textContent = '✓'; fb.className = 'row-type-fb ok'; }
  else { fb.textContent = `✗ ${ev.expected[0] || w.headword}`; fb.className = 'row-type-fb bad'; }
}

export function checkDictationRow(wid) {
  const inp = document.querySelector(`.typing-in[data-wid="${CSS.escape(wid)}"]`);
  const res = document.querySelector(`.typing-result[data-rid="${CSS.escape(wid)}"]`);
  const w = getWord(wid);
  if (!inp || !res || !w) return;
  const val = inp.value.trim();
  if (!val) return;
  const ev = evaluateEn(w, val);
  if (ev.correct) {
    res.innerHTML = `<span class="typing-ok">✓ ${esc(w.headword)}</span>${w.aliases && w.aliases.length ? `<span class="muted small">（${esc(w.aliases.join('；'))}）</span>` : ''}`;
  } else {
    res.innerHTML = `<span class="typing-bad">✗ 正确答案：${esc(ev.expected.join(' / ') || w.headword)}</span>`;
  }
}

export function moveActiveRow(delta, speakIt = true) {
  const rows = Array.from(document.querySelectorAll('#wordList .word-row'));
  if (!rows.length) return;
  let cur = -1;
  const focused = document.activeElement;
  if (focused && focused.closest) {
    const fr = focused.closest('#wordList .word-row');
    if (fr) cur = rows.indexOf(fr);
  }
  if (cur < 0) {
    const active = document.querySelector('#wordList .word-row.row-active');
    cur = active ? rows.indexOf(active) : (delta > 0 ? -1 : rows.length);
  }
  const next = Math.max(0, Math.min(rows.length - 1, cur + delta));
  rows.forEach((r) => r.classList.remove('row-active'));
  const row = rows[next];
  row.classList.add('row-active');
  const inp = row.querySelector('.row-type-in, .typing-in');
  if (inp) { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } }
  try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  if (speakIt) {
    const wid = row.dataset.wid;
    const w = wid ? getWord(wid) : null;
    if (w) speakWord(w);
  }
}

// ---------- Card Operations ----------
function getCardSpeakTiming() {
  const s = getState().settings || {};
  return s.cardSpeakTiming || (s.autoSpeak ? 'before' : 'manual');
}

export function cardFlip(rerender) {
  cardState.flipped = !cardState.flipped;
  const timing = getCardSpeakTiming();
  if (cardState.flipped && timing !== 'manual') {
    const words = getCurrentWords();
    const w = words[cardState.index];
    if (w) {
      speakWord(w);
      cardState.spokenIdx = cardState.index;
    }
  }
  rerender();
}

export function cardMove(delta, rerender) {
  const words = getCurrentWords();
  const prevIdx = cardState.index;
  const prevWord = words[prevIdx];
  const next = prevIdx + delta;
  if (next < 0 || next >= words.length) {
    toast(next < 0 ? '已经是第一张' : '已经是最后一张');
    return;
  }
  const timing = getCardSpeakTiming();
  const shouldSpeakPrev = timing === 'after' && delta > 0 && prevWord && cardState.spokenIdx !== prevIdx;
  cardState.index = next;
  cardState.flipped = false;
  cardState.spokenIdx = -1;
  rerender();
  if (shouldSpeakPrev) {
    // Pronounce the word you just left cleanly while viewing the next silent card
    speakWord(prevWord);
  } else if (timing === 'before' && words[next]) {
    speakWord(words[next]);
    cardState.spokenIdx = next;
  }
}

export function cardMark(know, rerender) {
  const words = getCurrentWords();
  const curIdx = cardState.index;
  const w = words[curIdx];
  if (!w) return;
  const timing = getCardSpeakTiming();
  if (know) {
    markMastered(w.id, true);
    toast('已标记掌握 ✓', 'success');
    const shouldSpeakJustAnswered = timing === 'after' && cardState.spokenIdx !== curIdx;
    if (curIdx < words.length - 1) {
      cardState.index = curIdx + 1;
      cardState.flipped = false;
      cardState.spokenIdx = -1;
      rerender();
      if (shouldSpeakJustAnswered) {
        speakWord(w);
      } else if (timing === 'before' && words[cardState.index]) {
        speakWord(words[cardState.index]);
        cardState.spokenIdx = cardState.index;
      }
    } else {
      if (shouldSpeakJustAnswered) {
        speakWord(w);
        cardState.spokenIdx = curIdx;
      }
      rerender();
    }
  } else {
    toggleFrequent(w.id, true);
    cardState.flipped = true;
    toast('已加入经常错词本（已翻面查看词根注释）');
    if (timing !== 'manual') {
      speakWord(w);
      cardState.spokenIdx = curIdx;
    }
    rerender();
  }
}

export function setCardPracticeDir(dir, rerender) {
  cardState.practiceDir = dir === 'en2zh' ? 'en2zh' : 'zh2en';
  rerender();
}

export function checkCardPractice() {
  const inp = document.getElementById('cardPracticeInput');
  const fb = document.getElementById('cardPracticeFb');
  const words = getCurrentWords();
  const w = words[cardState.index];
  if (!inp || !fb || !w) return;
  const val = inp.value.trim();
  if (!val) { toast('请先输入答案', 'error'); return; }
  if (cardState.practiceDir === 'zh2en') {
    const ev = evaluateEn(w, val);
    fb.innerHTML = (ev.correct ? '<div class="quiz-verdict ok">✓ 拼写正确！</div>' : '<div class="quiz-verdict no">✗ 不对，再试试</div>') +
      `<div class="muted small">参考英文：${esc(ev.expected.join(' / ') || w.headword)}</div>`;
    if (ev.correct) inp.select();
  } else {
    const ev = evaluateAnswer(w, val);
    const ok = isCorrect(ev);
    fb.innerHTML = (ok ? '<div class="quiz-verdict ok">✓ 释义正确！</div>' : '<div class="quiz-verdict no">✗ 不对，再想想</div>') +
      `<div class="muted small">参考释义：${esc((w.senses || []).map((s) => s.meaning).join('；'))}</div>`;
    if (ok) inp.select();
  }
}

export function speakCurrentCard() {
  const words = getCurrentWords();
  const w = words[cardState.index];
  if (w) speakWord(w);
}

export function setBrowsePage(p) {
  browseState.page = Math.max(0, Number(p) || 0);
}

export function clearUnitWangluGreen(rerender) {
  const count = currentBrowseIds.filter((id) => isWangluGreen(id)).length;
  if (!count) { toast('本单元还没有标绿的单词'); return; }
  confirmBox('清空本单元绿色标记', `确定清空本单元 ${count} 个绿色标记吗？`, () => {
    clearWangluGreen(currentBrowseIds);
    toast('已清空本单元绿色标记');
    rerender();
  }, { yesText: '清空' });
}

export function cancelUnitAudioCache(rerender) {
  if (audioCacheTask.ctrl) {
    try { audioCacheTask.ctrl.abort(); } catch (e) {}
  }
  audioCacheTask.running = false;
  if (rerender) rerender();
}

export async function startUnitAudioCache(rerender) {
  if (audioCacheTask.running) return;
  const allWords = getCurrentWords();
  if (!allWords.length) { toast('当前范围没有单词', 'error'); return; }

  const batch = allWords;
  if (!currentStudyUnitId && batch.length >= 1000) {
    toast(`开始缓存整本 ${batch.length} 词（随时可点取消，已缓存的会自动跳过）`, 'info', 3500);
  }

  const ctrl = new AbortController();
  audioCacheTask.running = true;
  audioCacheTask.ctrl = ctrl;
  audioCacheTask.done = 0;
  audioCacheTask.total = batch.length;
  if (rerender) rerender();

  const book = getCurrentBook();
  const st = getState().settings || {};
  const opts = (book && book.kind === 'listening' && st.wangluAccent === 'uk')
    ? { accent: 'en-GB' }
    : {};

  let lastUiAt = 0;
  const res = await cacheWordsNeuralAudio(batch, opts, (p) => {
    audioCacheTask.done = p.done;
    audioCacheTask.total = p.total;
    const now = Date.now();
    if (now - lastUiAt >= 120 || p.done >= p.total) {
      lastUiAt = now;
      const badge = document.getElementById('unitCacheProg');
      if (badge) badge.textContent = `正在缓存神经语音 ${p.done}/${p.total}（新增 ${p.newlyCached} · 已有 ${p.skipped}）…`;
    }
  }, ctrl.signal);

  audioCacheTask.running = false;
  audioCacheTask.ctrl = null;
  if (rerender) rerender();

  if (res.unavailable) {
    toast('当前网络无法连接神经语音服务器：请在家同 Wi-Fi 直连电脑缓存，或临时开一下 VPN 缓存一次即可永久离线听', 'error', 4600);
  } else if (res.aborted) {
    toast(`已取消，已完成 ${res.newlyCached} 条新缓存`);
  } else if (res.failed > 0 && res.newlyCached === 0 && res.skipped === 0) {
    toast('缓存失败，请检查网络连接', 'error');
  } else {
    toast(`已离线缓存 ${res.newlyCached} 条神经美音（跳过已缓存 ${res.skipped} 条，出门无 VPN 可听）`, 'success', 3800);
  }
}

// ---------- Word Detail & Real Working Edit Modal ----------
export function openWordModal(wid, rerender) {
  const w = getWord(wid);
  if (!w) return;
  const st = getState();
  const mastered = !!st.mastered[wid];
  const inFreq = !!st.frequent.words[wid];
  const inImp = !!st.important.words[wid];
  const book = w.bookId ? getBook(w.bookId) : null;
  const srsRec = st.srs && st.srs[wid];

  modal(`
    <div class="modal-head">
      <div class="word-title-row">
        <span class="word-big">${esc(w.headword)}</span>
        ${w.phonetic ? `<span class="phonetic">${esc(w.phonetic)}</span>` : ''}
        ${speakBtn(w.id)}
      </div>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="meta-row">
        ${posBadge(w.pos)}
        ${examBadge(w.examType)}
        ${book ? `<span class="muted small">${esc(book.name)}</span>` : ''}
        ${srsRec ? `<span class="tag tag-blue">记忆阶段：${stageLabel(srsRec.stage)}</span>` : ''}
      </div>
      ${renderWordDetails(w)}
    </div>
    <div class="modal-foot">
      <button class="btn ${mastered ? 'btn-success' : ''}" type="button" data-action="modal-toggle-mastered" data-wid="${esc(wid)}">${mastered ? `${uiIcon('check', 14)} 已掌握` : '标记掌握'}</button>
      <button class="btn ${inFreq ? 'btn-danger' : ''}" type="button" data-action="modal-toggle-frequent" data-wid="${esc(wid)}">${inFreq ? '已在常错本' : '加入常错本'}</button>
      <button class="btn star-btn ${inImp ? 'on' : ''}" type="button" data-action="modal-toggle-important" data-wid="${esc(wid)}">${uiIcon(inImp ? 'star-fill' : 'star', 14)} ${inImp ? '已在重要本' : '加入重要本'}</button>
      <button class="btn btn-soft" type="button" data-action="add-to-cluster" data-wid="${esc(wid)}">${uiIcon('layers', 14)} 加入对比组</button>
      <button class="btn" type="button" data-action="edit-word" data-wid="${esc(wid)}">${uiIcon('edit', 14)} 编辑资料</button>
    </div>
  `, { size: 'lg' });
}

export function openEditWordModal(wid, rerender) {
  const w = getWord(wid);
  if (!w) return;
  const sensesText = (w.senses || []).map((s) => s.meaning || '').join('；');
  const examplesText = (w.senses || []).map((s) => (s.examples || []).join('|')).filter(Boolean).join('；');

  const ov = modal(`
    <div class="modal-head">
      <h3 class="inline-meta">${uiIcon('edit', 16)} 编辑单词：${esc(w.headword)}</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <p class="muted small" style="margin-top:0">修改会安全保存在你的个人覆盖层中，不会破坏原始词库，且支持云同步。</p>
      <div class="form-group"><label>音标</label><input class="input" id="edPhonetic" value="${esc(w.phonetic || '')}" placeholder="/əˈbændən/"></div>
      <div class="form-group"><label>词性</label><input class="input" id="edPos" value="${esc(w.pos || '')}" placeholder="v. / n. / adj."></div>
      <div class="form-group"><label>中文释义（多个义项用分号 ； 隔开）</label><textarea class="input" id="edSenses" rows="2">${esc(sensesText)}</textarea></div>
      <div class="form-group"><label>例句（同一义项用 | 分隔，义项间用 ； 隔开）</label><textarea class="input" id="edExamples" rows="3">${esc(examplesText)}</textarea></div>
      <div class="form-group"><label>词组 / 搭配（每行一个）</label><textarea class="input" id="edCollocations" rows="2">${esc((w.collocations || []).join('\n'))}</textarea></div>
      <div class="form-group"><label>助记小提示（每行一个）</label><textarea class="input" id="edTips" rows="2">${esc((w.tips || []).join('\n'))}</textarea></div>
      <div class="form-group"><label>同义词（用逗号隔开）</label><input class="input" id="edSynonyms" value="${esc((w.synonyms || []).join(', '))}"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-action="modal-close">取消</button>
      <button class="btn btn-primary" type="button" id="saveWordBtn">保存修改</button>
    </div>
  `, { size: 'lg' });

  if (!ov) return;
  ov.querySelector('#saveWordBtn').addEventListener('click', () => {
    const val = (id) => (ov.querySelector(`#${id}`)?.value || '').trim();
    const sParts = val('edSenses').split(/[；;]/).map((x) => x.trim()).filter(Boolean);
    const eParts = val('edExamples').split(/[；;]/).map((x) => x.trim());
    const senses = sParts.length
      ? sParts.map((m, i) => ({ meaning: m, examples: eParts[i] ? eParts[i].split('|').map((x) => x.trim()).filter(Boolean) : [] }))
      : [{ meaning: val('edSenses'), examples: [] }];

    const ok = updateWord(wid, {
      phonetic: val('edPhonetic'),
      pos: val('edPos'),
      senses,
      collocations: val('edCollocations').split(/\n/).map((x) => x.trim()).filter(Boolean),
      tips: val('edTips').split(/\n/).map((x) => x.trim()).filter(Boolean),
      synonyms: val('edSynonyms').split(/[,，]/).map((x) => x.trim()).filter(Boolean)
    });
    if (ok) {
      closeModal();
      toast('单词资料已保存 ✓', 'success');
      if (rerender) rerender();
    } else {
      toast('保存失败：未找到该单词', 'error');
    }
  });
}
