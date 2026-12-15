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
  getState, getVisibleBooks, getBook, getBookWords, getUnitWords, getWord,
  setSettings, markMastered, toggleFrequent, toggleImportant,
  isWangluGreen, toggleWangluGreen, clearWangluGreen,
  evaluateEn, evaluateAnswer, isCorrect, updateWord
} from '../core/store.js';
import { ORAL_PLAN } from '../core/catalog.js';
import { stageLabel } from '../core/srs.js';
import { speakWord, speak, stopSpeech, preloadItems, cacheWordsNeuralAudio } from '../core/speech.js';
import { esc, debounce } from '../core/utils.js';
import {
  examBadge, posBadge, speakBtn, meaningPreview, renderWordDetails,
  modal, closeModal, confirmBox, toast
} from '../ui/components.js';

const PAGE_SIZE = 180;

const browseState = {
  key: '',
  query: '',
  page: 0,
  oralHideEn: false,
  oralHideZh: false
};

const cardState = {
  index: 0,
  flipped: false,
  practiceDir: 'zh2en'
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
  ids: [],
  idx: 0,
  repeatDone: 0,
  playing: false,
  paused: false,
  loop: false,
  token: 0,
  gapTimer: null
};

export function resetStudyCard() {
  cardState.index = 0;
  cardState.flipped = false;
}

export function stopContinuousPlayer() {
  player.playing = false;
  player.paused = false;
  player.token++;
  player.repeatDone = 0;
  if (player.gapTimer) { clearTimeout(player.gapTimer); player.gapTimer = null; }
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
  if (!currentStudyBookId) return [];
  return currentStudyUnitId
    ? getUnitWords(currentStudyBookId, currentStudyUnitId)
    : getBookWords(currentStudyBookId);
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

  if (idx >= ids.length) {
    if (player.loop) {
      idx = 0;
      rep = 0;
    } else {
      player.playing = false;
      player.paused = false;
      player.idx = 0;
      player.repeatDone = 0;
      renderFloatingPlayer();
      updatePlayerInlineUI();
      toast('本单元播放完毕 ✓', 'success');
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
  player.mode = mode;

  if (!opts.greenOnly && player.paused && player.ids.length && player.mode === mode) {
    player.paused = false;
    player.playing = true;
    playStep(Math.min(player.idx, player.ids.length - 1), 0);
    return;
  }

  let ids = currentBrowseIds.slice();
  if (!ids.length) { toast('当前单元没有内容', 'error'); return; }

  let startIdx = 0;
  if (!opts.greenOnly && player.ids.length && player.ids.join(',') === ids.join(',')) {
    startIdx = Math.max(0, Math.min(ids.length - 1, player.idx || 0));
  }
  if (opts.greenOnly) {
    ids = ids.filter((id) => isWangluGreen(id));
    if (!ids.length) { toast('本单元还没有标绿的单词：点 ⚪ 或按 G 键即可标绿', 'error'); return; }
    startIdx = 0;
  }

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
  const ids = player.ids.length ? player.ids : currentBrowseIds.slice();
  if (!ids.length) return;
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

export function updatePlayerInlineUI() {
  const prog = document.getElementById('studioProgress');
  const sl = document.getElementById('studioSeek');
  const lb = document.getElementById('studioSeekLabel');
  const ids = player.ids.length ? player.ids : currentBrowseIds;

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
  if (prog) {
    if (player.playing) prog.textContent = `朗读中 ${player.idx + 1} / ${player.ids.length}${player.loop ? ' · 循环' : ''}（空格暂停）`;
    else if (player.paused) prog.textContent = `已暂停 ${player.idx + 1} / ${player.ids.length}（空格继续）`;
    else prog.textContent = '准备就绪（按 ▶ 或空格开始）';
  }
}

export function renderFloatingPlayer() {
  const root = document.getElementById('floatingRoot');
  if (!root) return;
  const hasWordList = !!document.getElementById('wordList');
  const show = hasWordList && (player.playing || player.paused) && player.ids.length > 0;
  if (!show) {
    root.innerHTML = '';
    return;
  }
  const idx = Math.min(player.idx, player.ids.length - 1);
  const w = getWord(player.ids[idx]);
  const isWanglu = player.mode === 'wanglu';
  const isGreen = !!(w && isWanglu && isWangluGreen(w.id));
  const isBlind = isWanglu && !!getState().settings.wangluBlind;

  root.innerHTML = `
    <div class="floating-player" id="floatingPlayer">
      <button class="fp-btn primary" type="button" data-action="studio-toggle">${player.playing ? '⏸ 暂停' : '▶ 继续'}</button>
      <button class="fp-btn" type="button" data-action="studio-prev" title="上一个 (←)">⏮</button>
      <button class="fp-btn" type="button" data-action="studio-next" title="下一个 (→)">⏭</button>
      ${isWanglu && w ? `<button class="fp-btn ${isGreen ? 'green' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" title="快捷键 G">${isGreen ? '🟢 已绿' : '⚪ 标绿'}</button>` : ''}
      <span class="fp-txt">${idx + 1}/${player.ids.length}${w && !isBlind ? ` ${esc(w.headword)}` : ' (盲听中)'}</span>
      <button class="fp-btn" type="button" data-action="studio-stop">⏹</button>
    </div>
  `;
}

// In-place green mark toggle (NO full-page re-render, ZERO scroll jump!)
export function toggleWangluGreenInPlace(wid) {
  const targetWid = wid || (player.ids[Math.min(player.idx, player.ids.length - 1)] || '');
  if (!targetWid) return;
  const on = toggleWangluGreen(targetWid);
  toast(on ? '已标绿 🟢' : '已取消绿色标记');

  const row = document.querySelector(`#wordList .word-row[data-wid="${CSS.escape(targetWid)}"]`);
  if (row) {
    row.classList.toggle('row-green', on);
    const btn = row.querySelector('.green-btn');
    if (btn) {
      btn.classList.toggle('on', on);
      btn.textContent = on ? '🟢' : '⚪';
    }
  }
  const greenCount = currentBrowseIds.filter((id) => isWangluGreen(id)).length;
  const greenPlayBtn = document.getElementById('wangluGreenPlayBtn');
  if (greenPlayBtn) greenPlayBtn.textContent = `▶ 只听绿色（${greenCount}）`;
  renderFloatingPlayer();
}

// ---------- Main Study Renderer ----------
export function renderStudy(params = {}) {
  const bookId = params.book || '';
  const unitId = params.unit || '';
  const viewMode = params.mode || 'browse'; // 'browse' | 'card'
  currentStudyBookId = bookId;
  currentStudyUnitId = unitId;

  if (!bookId) {
    stopContinuousPlayer();
    const books = getVisibleBooks();
    return `
      <div class="page-head">
        <h1>📖 学习工作台</h1>
        <p class="muted">选择一本词库开始浏览、拼写跟打、卡片记忆、王陆连续听写或口语跟读。</p>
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

  const words = unitId ? getUnitWords(bookId, unitId) : getBookWords(bookId);
  const st = getState();
  const listMode = st.settings.studyListMode || 'browse';

  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h1>${esc(book.name)}</h1>
          ${examBadge(book.examType)}
        </div>
        <div class="btn-row tight">
          <button class="btn btn-sm" type="button" data-action="nav" data-to="books">← 返回词库</button>
          <div class="seg">
            <button class="seg-btn ${viewMode === 'browse' ? 'active' : ''}" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="${esc(unitId)}" data-mode="browse">列表模式</button>
            <button class="seg-btn ${viewMode === 'card' ? 'active' : ''}" type="button" data-action="study-mode" data-book="${esc(bookId)}" data-unit="${esc(unitId)}" data-mode="card">卡片模式</button>
          </div>
          ${book.kind !== 'oral' ? `
            <button class="btn btn-sm btn-primary" type="button" data-action="test-book-unit" data-book="${esc(bookId)}" data-unit="${esc(unitId)}">
              ${book.kind === 'listening' ? '🔊 听音写意测试' : (unitId ? '✓ 测试本单元' : '✓ 测试词库')}
            </button>
          ` : ''}
        </div>
      </div>
    </div>
  `;

  // Oral 16-week plan selector vs standard unit chips
  if (book.id === 'oral') {
    if (!unitId) {
      stopContinuousPlayer();
      html += `
        <div class="section-title">
          <h2>📅 16 周出国口语跟读计划</h2>
          <div class="btn-row tight">
            ${audioCacheTask.running
              ? `<span class="tag tag-blue" id="unitCacheProg">正在缓存神经语音 ${audioCacheTask.done}/${audioCacheTask.total}…</span><button class="btn btn-xs btn-danger" type="button" data-action="cancel-unit-audio">取消</button>`
              : `<button class="btn btn-sm btn-soft" type="button" data-action="cache-unit-audio">⬇️ 缓存整本语音 (${words.length})</button>`}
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
    html += `<div class="chip-row">
      <button class="chip ${!unitId ? 'chip-active' : ''}" type="button" data-action="study-unit" data-book="${esc(bookId)}" data-unit="">全部 (${book.wordIds.length})</button>
      ${book.units.map((u) => `
        <button class="chip ${unitId === u.id ? 'chip-active' : ''}" type="button" data-action="study-unit" data-book="${esc(bookId)}" data-unit="${esc(u.id)}">${esc(u.name)}</button>
      `).join('')}
    </div>`;
  }

  if (viewMode === 'card') {
    stopContinuousPlayer();
    return html + renderStudyCard(book, words);
  }
  return html + renderStudyList(book, words, unitId, listMode);
}

function renderWangluStudioPanel(st) {
  const rate = Number(st.settings.wangluRate) || 1;
  const gap = st.settings.wangluGap != null ? Number(st.settings.wangluGap) : 1;
  const repeat = Number(st.settings.wangluRepeat) || 1;
  const accent = st.settings.wangluAccent || 'us';
  const blind = !!st.settings.wangluBlind;
  const greenCount = currentBrowseIds.filter((id) => isWangluGreen(id)).length;

  return `
    <div class="card studio-player">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div>
          <strong>🎧 王陆语料库 · 专业连续听写台</strong>
          <div class="muted small">快捷键：<code>空格</code> 暂停/继续 · <code>G</code> 标绿生词 · <code>← / →</code> 上下切换</div>
        </div>
        <span class="tag tag-blue" id="studioProgress">准备就绪（按 ▶ 或空格开始）</span>
      </div>

      <div class="studio-controls">
        <button class="btn btn-sm btn-primary" type="button" data-action="studio-play" data-studio="wanglu">▶ 播放 / 继续</button>
        <button class="btn btn-sm" type="button" data-action="studio-pause">⏸ 暂停</button>
        <button class="btn btn-sm" type="button" data-action="studio-stop">⏹ 停止</button>
        <button class="btn btn-sm btn-soft" type="button" id="wangluGreenPlayBtn" data-action="wanglu-play-green">▶ 只听绿色（${greenCount}）</button>
        <button class="btn btn-sm" type="button" data-action="wanglu-green-clear">🧹 清空绿色</button>
      </div>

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
        <label class="check small"><input type="checkbox" id="wangluBlindToggle" ${blind ? 'checked' : ''}> 🙈 盲听遮词</label>
        <label class="check small"><input type="checkbox" id="studioLoop" ${player.loop ? 'checked' : ''}> 🔁 循环单元</label>
      </div>

      <div class="studio-seek">
        <input type="range" id="studioSeek" min="1" max="${Math.max(1, currentBrowseIds.length)}" value="1" step="1">
        <span class="muted small" id="studioSeekLabel">拖动选择起点</span>
      </div>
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
          <strong>💬 口语跟读控制台（神经语音逐句领读）</strong>
          <div class="muted small">开启「遮挡英文」练看中文说英文；开启「遮挡中文」练纯听理解；按 <code>空格</code> 暂停跟读。</div>
        </div>
        <span class="tag tag-blue" id="studioProgress">准备就绪</span>
      </div>
      <div class="studio-controls">
        <button class="btn btn-sm btn-primary" type="button" data-action="studio-play" data-studio="oral">▶ 连续领读</button>
        <button class="btn btn-sm" type="button" data-action="studio-pause">⏸ 暂停</button>
        <button class="btn btn-sm" type="button" data-action="studio-stop">⏹ 停止</button>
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
        <label class="check small"><input type="checkbox" id="studioLoop" ${player.loop ? 'checked' : ''}> 🔁 循环</label>
      </div>
    </div>
  `;
}

function renderStudyList(book, words, unitId, listMode) {
  currentBrowseIds = words.map((w) => w.id);
  const key = `${book.id}|${unitId || 'all'}`;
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
        : `<button class="btn btn-sm btn-soft" type="button" data-action="cache-unit-audio" title="将本单元/整本微软神经网络美音离线存进浏览器，出门无 VPN 也可听">${unitId ? `⬇️ 缓存本单元语音 (${words.length})` : `⬇️ 缓存整本语音 (${words.length})`}</button>`
    ) : ''}
    <span class="muted small">${kw ? `匹配 ${filtered.length} / ` : ''}${words.length} ${isOral ? '句' : '词'}</span>
  </div>`;

  html += '<div class="word-list" id="wordList">';
  let lastGroup = null;
  shown.forEach((w) => {
    if (typeof w.group === 'number' && w.group !== lastGroup) {
      html += `<div class="group-header">词群 ${w.group + 1}</div>`;
      lastGroup = w.group;
    }
    const mastered = !!st.mastered[w.id];
    const green = isListening && isWangluGreen(w.id);

    if (!isOral && listMode === 'dictation') {
      const zh = (w.senses || []).map((s) => s.meaning).filter(Boolean).join('；');
      html += `
        <div class="word-row typing-row ${green ? 'row-green' : ''}" data-wid="${esc(w.id)}">
          <div class="word-row-main"><span class="word-mean" style="white-space:normal;max-width:none;font-weight:600;color:var(--text)">${esc(zh)}</span></div>
          <div class="typing-side">
            ${isListening ? `<button class="green-btn ${green ? 'on' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}">${green ? '🟢' : '⚪'}</button>` : ''}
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
            <span class="word-h ${blind || (isOral && browseState.oralHideEn) ? 'blind' : ''}">${esc(w.headword)}</span>
            ${w.phonetic && !blind ? `<span class="phonetic">${esc(w.phonetic)}</span>` : ''}
            ${!blind ? posBadge(w.pos) : ''}
            <span class="word-mean ${isOral && browseState.oralHideZh ? 'blind' : ''}">${meaningPreview(w, isOral ? 80 : 48)}</span>
          </div>
          <div class="word-row-side">
            ${mastered ? '<span class="tag tag-green">已掌握</span>' : ''}
            ${isOral ? `<button class="icon-btn" type="button" data-action="toggle-mastered-inline" data-wid="${esc(w.id)}" title="标记已掌握">${mastered ? '✅' : '☑️'}</button>` : ''}
            ${isListening ? `<button class="green-btn ${green ? 'on' : ''}" type="button" data-action="wanglu-green" data-wid="${esc(w.id)}" title="标绿生词 (G)">${green ? '🟢' : '⚪'}</button>` : ''}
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

function renderStudyCard(book, words) {
  if (!words.length) return '<div class="card empty-state">该单元暂无单词。</div>';
  if (cardState.index >= words.length) cardState.index = 0;
  const w = words[cardState.index];
  const st = getState();
  const mastered = !!st.mastered[w.id];
  const inFreq = !!st.frequent.words[w.id];
  const inImp = !!st.important.words[w.id];
  const srsRec = st.srs && st.srs[w.id];

  return `
    <div class="card-study">
      <div class="muted small center">${cardState.index + 1} / ${words.length}${srsRec ? ` · 记忆阶段：${stageLabel(srsRec.stage)}` : ''}</div>
      <div class="flashcard ${cardState.flipped ? 'flipped' : ''}" id="flashcard" data-action="card-flip">
        <div class="flash-inner">
          <div class="flash-front">
            <div class="flash-word">${esc(w.headword)}</div>
            ${w.phonetic ? `<div class="phonetic">${esc(w.phonetic)}</div>` : ''}
            <div class="flash-front-bottom">
              ${posBadge(w.pos)}
              ${speakBtn(w.id)}
              <button class="star-btn ${inImp ? 'on' : ''}" type="button" data-action="toggle-important" data-wid="${esc(w.id)}" title="重要单词本">${inImp ? '★' : '☆'}</button>
            </div>
            <div class="muted small" style="margin-top:10px">点击卡片或按空格键翻面</div>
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
            <strong>✍️ 键盘即时默写（不计错题）</strong>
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
export function cardFlip(rerender) {
  cardState.flipped = !cardState.flipped;
  if (cardState.flipped && getState().settings.autoSpeak) {
    const words = getCurrentWords();
    const w = words[cardState.index];
    if (w) speakWord(w);
  }
  rerender();
}

export function cardMove(delta, rerender) {
  const words = getCurrentWords();
  const next = cardState.index + delta;
  if (next < 0 || next >= words.length) {
    toast(next < 0 ? '已经是第一张' : '已经是最后一张');
    return;
  }
  cardState.index = next;
  cardState.flipped = false;
  rerender();
  if (getState().settings.autoSpeak && words[next]) speakWord(words[next]);
}

export function cardMark(know, rerender) {
  const words = getCurrentWords();
  const w = words[cardState.index];
  if (!w) return;
  if (know) {
    markMastered(w.id, true);
    toast('已标记掌握 ✓', 'success');
    if (cardState.index < words.length - 1) {
      cardState.index++;
      cardState.flipped = false;
      rerender();
      if (getState().settings.autoSpeak && words[cardState.index]) speakWord(words[cardState.index]);
    } else {
      rerender();
    }
  } else {
    toggleFrequent(w.id, true);
    toast('已加入经常错词本 🔥');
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
    toast(`✅ 已离线缓存 ${res.newlyCached} 条神经美音（跳过已缓存 ${res.skipped} 条，出门无 VPN 可听）`, 'success', 3800);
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
      <button class="icon-btn" type="button" data-action="modal-close">✕</button>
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
      <button class="btn ${mastered ? 'btn-success' : ''}" type="button" data-action="modal-toggle-mastered" data-wid="${esc(wid)}">${mastered ? '已掌握 ✓' : '标记掌握'}</button>
      <button class="btn ${inFreq ? 'btn-danger' : ''}" type="button" data-action="modal-toggle-frequent" data-wid="${esc(wid)}">${inFreq ? '已在常错本' : '加入常错本'}</button>
      <button class="btn star-btn ${inImp ? 'on' : ''}" type="button" data-action="modal-toggle-important" data-wid="${esc(wid)}">${inImp ? '★ 已在重要本' : '☆ 加入重要本'}</button>
      <button class="btn" type="button" data-action="edit-word" data-wid="${esc(wid)}">✏️ 编辑资料</button>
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
      <h3>✏️ 编辑单词：${esc(w.headword)}</h3>
      <button class="icon-btn" type="button" data-action="modal-close">✕</button>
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
