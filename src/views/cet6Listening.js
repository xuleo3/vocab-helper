// ============================================================
// Standalone Section: 六级听力技巧特训 (#/cet6-listening)
// - Built on 800 genuine high-frequency CET-6 listening words (2016–2024)
// - Mode 1 (mcq): 400 Micro-CET6 4-choice questions embedding 6 exam skills
//   (hidden question option for authentic exam scanning, 3-color transcript,
//    per-option trap breakdown, paraphrase pairs, core word frequency badges)
// - Mode 2 (rapid): 800 single-sentence rapid-meaning warm-up drills
// - Standard American Neural Voice (en-US) default, shuffled order, offline cache
// ============================================================

import { getState, getWord, toggleFrequent, toggleImportant } from '../core/store.js';
import {
  speak, stopSpeech, preloadItems, cacheWordsNeuralAudio, countCachedNeuralTexts
} from '../core/speech.js';
import { esc } from '../core/utils.js';
import { toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const STATS_KEY = 'vocab_pro_cet6_listen_v1';

const c6State = {
  unitId: 'c6l_1',          // 'c6l_1'..'c6l_8' | '__all__'
  mode: 'mcq',              // 'mcq' (default) | 'rapid'
  orderMode: 'shuffle',     // 'shuffle' (default) | 'original'
  scope: 'all',             // 'all' | '10' | '20' | 'wrong'
  hideQuestion: true,       // Authentic CET-6 exam mode: scan options first!
  revealQuestion: false,
  rate: 1.0,
  autoPlay: true,
  deck: [],
  deckKey: '',
  idx: 0,
  choiceMap: {},            // { [deckIdx]: { picked, ok } }
  rapidOptionsMap: {},      // { [deckIdx]: [{ text, ok }, ...] }
  playSeq: 0,
  playTimer: null,
  caching: false,
  cacheCtrl: null,
  cacheDone: 0,
  cacheTotal: 0,
  drawTool: 'off',          // 'off' | 'pen' | 'eraser'
  drawColor: 'red',         // 'red' | 'blue' | 'yellow'
  strokes: [],              // [{ tool, color, width, points: [[x,y], ...] }]
  _ro: null
};

const DRAW_INKS = {
  red: { stroke: '#ef4444', darkStroke: '#f87171', width: 2.6, label: '红笔' },
  blue: { stroke: '#2563eb', darkStroke: '#60a5fa', width: 2.6, label: '蓝笔' },
  yellow: { stroke: 'rgba(250, 204, 21, 0.45)', darkStroke: 'rgba(250, 204, 21, 0.42)', width: 13, label: '荧光笔' }
};

function isDarkTheme() {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
}

function getInkSpec(colorKey = c6State.drawColor) {
  return DRAW_INKS[colorKey] || DRAW_INKS.red;
}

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
  if (pts.length === 1) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[0][0] + 0.01, pts[0][1] + 0.01);
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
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
  const { ctx, w, h } = sized;
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < c6State.strokes.length; i++) {
    strokeOnCtx(ctx, c6State.strokes[i]);
  }
}

function syncDrawButtons() {
  const has = c6State.strokes.length > 0;
  const undoBtn = document.getElementById('c6UndoBtn');
  if (undoBtn) undoBtn.disabled = !has;
  const clearBtn = document.getElementById('c6ClearBtn');
  if (clearBtn) clearBtn.disabled = !has;
  const triggerClear = document.getElementById('c6TriggerClearBtn');
  if (triggerClear) triggerClear.hidden = !has || c6State.drawTool !== 'off';
}

function bindDrawCanvas() {
  if (c6State._ro) {
    try { c6State._ro.disconnect(); } catch (e) {}
    c6State._ro = null;
  }
  const stage = document.getElementById('c6DrawStage');
  const canvas = document.getElementById('c6DrawCanvas');
  if (!stage || !canvas) return;

  redrawCanvas();
  syncDrawButtons();

  let activeStroke = null;
  let activePointerId = null;

  const getPt = (e) => {
    const r = canvas.getBoundingClientRect();
    return [
      Math.round((e.clientX - r.left) * 10) / 10,
      Math.round((e.clientY - r.top) * 10) / 10
    ];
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
    activeStroke = null;
    activePointerId = null;
    redrawCanvas();
    syncDrawButtons();
  };

  canvas.onpointerup = finishStroke;
  canvas.onpointercancel = finishStroke;

  if (typeof ResizeObserver !== 'undefined') {
    c6State._ro = new ResizeObserver(() => {
      if (!document.getElementById('c6DrawCanvas')) return;
      redrawCanvas();
    });
    c6State._ro.observe(stage);
  }
}

function renderDrawTrigger() {
  const isDrawing = c6State.drawTool !== 'off';
  const hasStrokes = c6State.strokes.length > 0;
  return `
    <button class="btn btn-sm ${isDrawing ? 'btn-primary' : 'btn-soft'} c6-draw-trigger" type="button" data-action="c6-draw-toggle" title="临时划线笔 (快捷键 P)">
      ${uiIcon('edit', 13)} ${isDrawing ? '退出划线' : '划线笔'}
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

function getTrainData() {
  return (typeof window !== 'undefined' && window.CET6_LISTEN_TRAIN) || null;
}

function getFreq(wid) {
  const m = (typeof window !== 'undefined' && window.CET6_LISTEN_FREQ) || {};
  return m[wid] || 0;
}

function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      mcq: parsed.mcq || {},
      rapid: parsed.rapid || {}
    };
  } catch (e) {
    return { mcq: {}, rapid: {} };
  }
}

function saveResult(mode, key, ok) {
  if (!key) return;
  const st = loadStats();
  if (!st[mode]) st[mode] = {};
  st[mode][key] = { ok: !!ok, ts: Date.now() };
  try { localStorage.setItem(STATS_KEY, JSON.stringify(st)); } catch (e) {}
}

function shuffleArray(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function reEsc(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightRapidScript(rawScript, headword) {
  const text = String(rawScript || '');
  const hw = String(headword || '').trim();
  if (!hw) return esc(text);
  const stem = hw.length >= 5 && /[ey]$/i.test(hw) ? hw.slice(0, -1) : hw;
  const rx = new RegExp(`\\b${reEsc(stem)}[a-zA-Z]*\\b`, 'gi');
  let out = '';
  let last = 0;
  let m;
  while ((m = rx.exec(text)) !== null) {
    if (m.index > last) out += esc(text.slice(last, m.index));
    out += `<mark class="c6-kw">${esc(m[0])}</mark>`;
    last = rx.lastIndex;
  }
  if (last === 0) return esc(text);
  if (last < text.length) out += esc(text.slice(last));
  return out;
}

/**
 * Safely renders 3-color CET-6 annotated transcript:
 * - soft green span (.c6-ev) around `evidence`
 * - yellow pill (.c6-kw) around target `keywords`
 * - royal blue underline (.c6-sig) around logic `signals`
 * Always parses on RAW strings and escapes every text chunk via esc().
 */
function renderAnnotatedSegment(segRaw, keywords = [], signals = []) {
  const seg = String(segRaw || '');
  if (!seg) return '';
  const patterns = [];
  (keywords || []).forEach((k) => {
    const t = String(k || '').trim();
    if (t.length >= 2) patterns.push({ term: t, cls: 'c6-kw', prio: 2 });
  });
  (signals || []).forEach((s) => {
    const t = String(s || '').trim();
    if (t.length >= 2) patterns.push({ term: t, cls: 'c6-sig', prio: 1 });
  });
  if (!patterns.length) return esc(seg);

  // Build non-overlapping ranges sorted by start, longer/higher priority first
  const ranges = [];
  patterns.forEach(({ term, cls, prio }) => {
    const rx = new RegExp(`\\b${reEsc(term)}\\b`, 'gi');
    let m;
    while ((m = rx.exec(seg)) !== null) {
      ranges.push({ start: m.index, end: m.index + m[0].length, cls, prio });
    }
  });
  ranges.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || b.prio - a.prio);

  const merged = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start >= cursor) {
      merged.push(r);
      cursor = r.end;
    }
  }
  if (!merged.length) return esc(seg);

  let out = '';
  let last = 0;
  for (const r of merged) {
    if (r.start > last) out += esc(seg.slice(last, r.start));
    const chunk = esc(seg.slice(r.start, r.end));
    out += r.cls === 'c6-kw' ? `<mark class="c6-kw">${chunk}</mark>` : `<span class="c6-sig">${chunk}</span>`;
    last = r.end;
  }
  if (last < seg.length) out += esc(seg.slice(last));
  return out;
}

function renderAnnotatedTranscript(item) {
  const script = String((item && item.script) || '');
  const ev = String((item && item.evidence) || '').trim();
  const kws = item.keywords || [];
  const sigs = item.signals || [];
  if (!ev) return renderAnnotatedSegment(script, kws, sigs);
  const idx = script.toLowerCase().indexOf(ev.toLowerCase());
  if (idx < 0) return renderAnnotatedSegment(script, kws, sigs);
  const before = script.slice(0, idx);
  const mid = script.slice(idx, idx + ev.length);
  const after = script.slice(idx + ev.length);
  return `${renderAnnotatedSegment(before, kws, sigs)}<span class="c6-ev">${renderAnnotatedSegment(mid, kws, sigs)}</span>${renderAnnotatedSegment(after, kws, sigs)}`;
}

export function stopCet6ListeningPlayer() {
  c6State.playSeq++;
  if (c6State.playTimer) {
    clearTimeout(c6State.playTimer);
    c6State.playTimer = null;
  }
  if (c6State._ro) {
    try { c6State._ro.disconnect(); } catch (e) {}
    c6State._ro = null;
  }
  c6State.strokes = [];
  c6State.drawTool = 'off';
  stopSpeech();
}

function playMcqFull(item) {
  if (!item) return;
  stopCet6ListeningPlayer();
  const seq = c6State.playSeq;
  speak(item.script, { accent: 'en-US', rate: c6State.rate }).then(() => {
    if (seq !== c6State.playSeq) return;
    c6State.playTimer = setTimeout(() => {
      c6State.playTimer = null;
      if (seq !== c6State.playSeq) return;
      c6State.revealQuestion = true;
      const qBox = document.getElementById('c6QuestionText');
      if (qBox) {
        qBox.textContent = `Question: ${item.question}`;
        qBox.classList.remove('c6-q-hidden');
      }
      speak(`Question. ${item.question}`, { accent: 'en-US', rate: c6State.rate });
    }, 650);
  });
}

function playTextOnly(text) {
  if (!text) return;
  stopCet6ListeningPlayer();
  speak(text, { accent: 'en-US', rate: c6State.rate });
}

function getPool() {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units)) return [];
  const srcUnits = c6State.unitId === '__all__'
    ? data.units
    : data.units.filter((u) => u.id === c6State.unitId);
  const out = [];
  srcUnits.forEach((u) => {
    const arr = c6State.mode === 'rapid' ? (u.rapid || []) : (u.mcq || []);
    arr.forEach((item) => out.push({ unitId: u.id, unitShort: u.shortTitle || u.title, item }));
  });
  return out;
}

function buildDeck(forceReshuffle = false) {
  const key = `${c6State.unitId}|${c6State.mode}|${c6State.orderMode}|${c6State.scope}`;
  if (!forceReshuffle && c6State.deckKey === key && c6State.deck.length) {
    return c6State.deck;
  }

  let pool = getPool();
  const st = loadStats();
  if (c6State.scope === 'wrong') {
    pool = pool.filter(({ item }) => {
      const k = c6State.mode === 'rapid' ? item.wid : item.id;
      const rec = st[c6State.mode] && st[c6State.mode][k];
      return rec && rec.ok === false;
    });
  }
  if (c6State.orderMode === 'shuffle' || c6State.scope === '10' || c6State.scope === '20') {
    pool = shuffleArray(pool);
  }
  if (c6State.scope === '10' || c6State.scope === '20') {
    pool = pool.slice(0, Number(c6State.scope));
  }

  c6State.deck = pool;
  c6State.deckKey = key;
  c6State.idx = 0;
  c6State.revealQuestion = false;
  c6State.choiceMap = {};
  c6State.rapidOptionsMap = {};
  c6State.strokes = [];
  c6State.drawTool = 'off';
  return pool;
}

function getRapidOptions(idx, item) {
  if (!c6State.rapidOptionsMap[idx]) {
    const opts = [
      { text: item.meaningZh, ok: true },
      ...(item.distractorsZh || []).slice(0, 3).map((t) => ({ text: t, ok: false }))
    ];
    c6State.rapidOptionsMap[idx] = shuffleArray(opts);
  }
  return c6State.rapidOptionsMap[idx];
}

function collectCurrentDeckAudioTexts() {
  const texts = [];
  c6State.deck.forEach(({ item }) => {
    if (c6State.mode === 'rapid') {
      if (item.script) texts.push(item.script);
    } else {
      if (item.script) texts.push(item.script);
      if (item.question) texts.push(`Question. ${item.question}`);
    }
  });
  return texts;
}

function refreshCacheStatusAsync() {
  const el = document.getElementById('c6CacheStat');
  if (!el) return;
  const texts = collectCurrentDeckAudioTexts();
  if (!texts.length) {
    el.textContent = '当前筛选无音频';
    el.className = 'tag';
    return;
  }
  const key = c6State.deckKey;
  countCachedNeuralTexts(texts, { accent: 'en-US' }).then((res) => {
    if (c6State.deckKey !== key) return;
    const node = document.getElementById('c6CacheStat');
    if (!node) return;
    if (res.cached >= res.total && res.total > 0) {
      node.textContent = `已全部离线缓存 ${res.cached}/${res.total} 条`;
      node.className = 'tag tag-green';
    } else if (res.cached > 0) {
      node.textContent = `已缓存 ${res.cached}/${res.total} 条`;
      node.className = 'tag tag-blue';
    } else {
      node.textContent = `尚未离线缓存 (0/${res.total} 条)`;
      node.className = 'tag';
    }
  }).catch(() => {});
}

function renderMcqCard(entry, idx, total) {
  const item = entry.item;
  const pickedInfo = c6State.choiceMap[idx];
  const answered = !!pickedInfo;
  const appState = getState();
  const showQ = answered || !c6State.hideQuestion || c6State.revealQuestion;
  const doneCount = Object.keys(c6State.choiceMap).length;
  const rightCount = Object.values(c6State.choiceMap).filter((x) => x && x.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);
  const allDone = doneCount >= total;

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 ${idx + 1} / ${total} 题</span>
          <span class="tag tag-amber">${esc(item.type || '短文')}</span>
          <span class="tag ${c6State.orderMode === 'shuffle' ? 'tag-green' : ''}">${c6State.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
          ${c6State.unitId === '__all__' ? `<span class="tag">${esc(entry.unitShort)}</span>` : ''}
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="c6-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
          <button class="btn btn-xs" type="button" data-action="c6-next" ${idx >= total - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已答 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 先扫选项抓差异词，再播音频选答案'}
      </div>
      <div class="progress" style="margin:6px 0 14px"><div class="progress-bar" style="width:${pct}%"></div></div>

      <div class="ctx-audio-hero">
        <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play-full">
          ${uiIcon('volume', 16)} 播放正文 + 问题 (R)
        </button>
        <button class="btn btn-sm" type="button" data-action="c6-play-script">只播正文</button>
        <button class="btn btn-sm" type="button" data-action="c6-play-q">只播问题</button>
        ${renderDrawTrigger()}
      </div>

      ${renderDrawBar()}

      <div class="c6-draw-stage ${c6State.drawTool !== 'off' ? 'is-drawing' : ''}" id="c6DrawStage">
        <button type="button" id="c6QuestionText" class="c6-question-box ${showQ ? '' : 'c6-q-hidden'}" data-action="c6-reveal-q">
          ${showQ
            ? `Question: ${esc(item.question)}`
            : `${uiIcon('eye', 14)} 仿考场隐藏题干：先快速扫下方 A–D 选项抓焦点，播完录音自动读出问题（点击可提前查看）`}
        </button>

        <div class="c6-options" role="group" aria-label="四个选项">
          ${(item.options || []).map((opt, oi) => {
            let cls = 'c6-opt';
            if (answered) {
              if (oi === item.answer) cls += ' ok';
              else if (oi === pickedInfo.picked && !pickedInfo.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `
              <button class="${cls}" type="button" data-action="c6-pick-mcq" data-oi="${oi}" ${answered ? 'disabled' : ''}>
                <span>${esc(opt)}</span>
                ${answered && oi === item.answer ? `<span class="c6-opt-badge ok">✓ 正确答案</span>` : ''}
                ${answered && oi === pickedInfo.picked && !pickedInfo.ok ? `<span class="c6-opt-badge bad">✗ 你的选择</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        ${answered ? `
          <div class="ctx-verdict ${pickedInfo.ok ? 'ok' : 'bad'}">
            ${pickedInfo.ok
              ? `${uiIcon('check', 16)} 回答正确！本题核心技巧：`
              : `${uiIcon('x', 16)} 答错了，正确答案是 <strong>${['A', 'B', 'C', 'D'][item.answer]}</strong>。本题技巧：`}
            <span class="c6-skill-row">
              ${(item.skills || []).map((s) => `<span class="c6-skill-tag">${esc(s)}</span>`).join('')}
            </span>
          </div>

          <div class="c6-transcript-card">
            <div class="ctx-script-head">
              <span class="muted small" style="font-weight:700">听力原文三色精讲</span>
              <span class="c6-legend">
                <span><i class="dot-kw"></i>核心词</span>
                <span><i class="dot-sig"></i>信号词</span>
                <span><i class="dot-ev"></i>答案依据句</span>
              </span>
            </div>
            <div class="ctx-script-en">${renderAnnotatedTranscript(item)}</div>
            <div class="ctx-script-zh">${esc(item.zh)}</div>
          </div>
        ` : ''}

        <canvas id="c6DrawCanvas" class="c6-draw-canvas ${c6State.drawTool !== 'off' ? 'active' : ''} ${c6State.drawTool === 'eraser' ? 'eraser' : ''}" aria-hidden="true"></canvas>
      </div>

      ${answered ? `
        <div class="c6-traps-box">
          <div class="c6-correct-note">
            <strong>${uiIcon('check-circle', 14)} 同义替换与正解思路：</strong>${esc(item.explain.correct)}
          </div>
          <div class="c6-trap-list">
            ${(item.explain.traps || []).map((t) => `<div class="c6-trap-item">${esc(t)}</div>`).join('')}
          </div>
        </div>

        <div class="c6-word-chips">
          <span class="muted small" style="font-weight:660">本题高频词：</span>
          ${(item.targetWids || []).map((wid) => {
            const w = getWord(wid);
            if (!w) return '';
            const freq = getFreq(wid);
            const inFreq = !!appState.frequent.words[wid];
            const inImp = !!appState.important.words[wid];
            return `
              <span class="c6-word-pill">
                <button class="c6-wp-main" type="button" data-action="word-detail" data-wid="${esc(wid)}">
                  <strong>${esc(w.headword)}</strong>
                  ${freq ? `<span class="c6-freq">真题${freq}套</span>` : ''}
                </button>
                <button class="c6-wp-btn ${inFreq ? 'on-red' : ''}" type="button" data-action="c6-toggle-freq" data-wid="${esc(wid)}" title="${inFreq ? '移出常错本' : '加入常错本'}">错</button>
                <button class="c6-wp-btn ${inImp ? 'on-amber' : ''}" type="button" data-action="c6-toggle-imp" data-wid="${esc(wid)}" title="${inImp ? '移出重要本' : '加入重要本'}">${inImp ? '★' : '☆'}</button>
              </span>
            `;
          }).join('')}
        </div>

        <div class="btn-row" style="margin-top:14px">
          <button class="btn btn-primary" type="button" data-action="c6-next">${idx < total - 1 ? '下一题 →' : '再来一轮乱序'}</button>
          <button class="btn btn-sm" type="button" data-action="c6-play-full">${uiIcon('volume', 13)} 重听完整录音</button>
        </div>
      ` : ''}

      ${allDone ? `
        <div class="ctx-summary-bar">
          <div>
            <strong>本轮完成：${rightCount} / ${total}（正确率 ${acc}%）</strong>
            <div class="muted small">错题已自动收录进本板块「仅练错题」，可重新洗牌再练一遍巩固技巧。</div>
          </div>
          <button class="btn btn-sm btn-primary" type="button" data-action="c6-reshuffle">${uiIcon('refresh', 13)} 重新洗牌再练</button>
        </div>
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 重播 · <code>P</code> 划线笔 · <code>1–4</code> 选 A–D · <code>Enter</code> 下一题 · <code>← / →</code> 切题</p>
    </div>
  `;
}

function renderRapidCard(entry, idx, total) {
  const item = entry.item;
  const opts = getRapidOptions(idx, item);
  const pickedInfo = c6State.choiceMap[idx];
  const answered = !!pickedInfo;
  const appState = getState();
  const freq = getFreq(item.wid);
  const inFreq = !!appState.frequent.words[item.wid];
  const inImp = !!appState.important.words[item.wid];
  const doneCount = Object.keys(c6State.choiceMap).length;
  const rightCount = Object.values(c6State.choiceMap).filter((x) => x && x.ok).length;
  const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
  const pct = Math.round(((idx + 1) / Math.max(1, total)) * 100);

  return `
    <div class="ctx-paper">
      <div class="ctx-paper-top">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <span class="tag tag-blue">第 ${idx + 1} / ${total} 词</span>
          ${freq ? `<span class="tag tag-amber">真题 ${freq} 套</span>` : ''}
          <span class="tag ${c6State.orderMode === 'shuffle' ? 'tag-green' : ''}">${c6State.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
        </div>
        <div class="ctx-mini-nav">
          <button class="btn btn-xs" type="button" data-action="c6-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一词</button>
          <button class="btn btn-xs" type="button" data-action="c6-next" ${idx >= total - 1 ? 'disabled' : ''}>下一词 ${uiIcon('chevron-right', 13)}</button>
        </div>
      </div>

      <div class="lst-sess-meta muted small">
        本轮已判 <b>${doneCount}</b> / ${total}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${acc}%</b>` : ' · 听一句美音，3 秒秒选目标词意思（不考拼写）'}
      </div>
      <div class="progress" style="margin:6px 0 14px"><div class="progress-bar" style="width:${pct}%"></div></div>

      <div class="ctx-audio-hero">
        <button class="btn btn-primary ctx-play-hero" type="button" data-action="c6-play-script">
          ${uiIcon('volume', 16)} 播放美音例句 (R)
        </button>
        <span class="muted small">目标词：${answered ? `<strong style="color:var(--text)">${esc(item.headword)}</strong>` : '盲听识别中…'}</span>
        ${renderDrawTrigger()}
      </div>

      ${renderDrawBar()}

      <div class="c6-draw-stage ${c6State.drawTool !== 'off' ? 'is-drawing' : ''}" id="c6DrawStage">
        <div class="c6-options c6-options-grid" role="group" aria-label="四个中文释义">
          ${opts.map((opt, oi) => {
            let cls = 'c6-opt';
            if (answered) {
              if (opt.ok) cls += ' ok';
              else if (oi === pickedInfo.picked && !pickedInfo.ok) cls += ' bad';
              else cls += ' dim';
            }
            return `
              <button class="${cls}" type="button" data-action="c6-pick-rapid" data-oi="${oi}" ${answered ? 'disabled' : ''}>
                <span>${['A', 'B', 'C', 'D'][oi]}. ${esc(opt.text)}</span>
              </button>
            `;
          }).join('')}
        </div>

        ${answered ? `
          <div class="ctx-verdict ${pickedInfo.ok ? 'ok' : 'bad'}">
            ${pickedInfo.ok
              ? `${uiIcon('check', 16)} 秒判正确：<strong>${esc(item.headword)}</strong> = ${esc(item.meaningZh)}`
              : `${uiIcon('x', 16)} 正确意思：<strong>${esc(item.headword)}</strong> = ${esc(item.meaningZh)}`}
          </div>

          <div class="ctx-script-box">
            <div class="ctx-script-head">
              <span class="muted small" style="font-weight:660">原句语境</span>
              <button class="btn btn-xs btn-soft" type="button" data-action="c6-play-script">${uiIcon('volume', 13)} 重播</button>
            </div>
            <div class="ctx-script-en">${highlightRapidScript(item.script, item.headword)}</div>
            <div class="ctx-script-zh">${esc(item.zh)}</div>
          </div>
        ` : ''}

        <canvas id="c6DrawCanvas" class="c6-draw-canvas ${c6State.drawTool !== 'off' ? 'active' : ''} ${c6State.drawTool === 'eraser' ? 'eraser' : ''}" aria-hidden="true"></canvas>
      </div>

      ${answered ? `
        <div class="detail-block tip-callout">
          <div class="detail-label">${uiIcon('lightbulb', 14)} 听音技巧提示</div>
          <div class="ctx-para-text">${esc(item.tip)}</div>
        </div>

        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-primary" type="button" data-action="c6-next">${idx < total - 1 ? '下一词 →' : '再来一轮'}</button>
          <button class="btn btn-sm ${inFreq ? 'btn-danger' : ''}" type="button" data-action="c6-toggle-freq" data-wid="${esc(item.wid)}">${inFreq ? '已在常错本' : '加入常错本'}</button>
          <button class="btn btn-sm star-btn ${inImp ? 'on' : ''}" type="button" data-action="c6-toggle-imp" data-wid="${esc(item.wid)}">${uiIcon(inImp ? 'star-fill' : 'star', 13)} ${inImp ? '已标星' : '重要本'}</button>
          <button class="btn btn-sm" type="button" data-action="word-detail" data-wid="${esc(item.wid)}">${uiIcon('book', 13)} 详情</button>
        </div>
      ` : ''}
      <p class="muted small center" style="margin:14px 0 0">快捷键：<code>R</code> 重播 · <code>P</code> 划线笔 · <code>1–4</code> 选 A–D · <code>Enter</code> 下一词</p>
    </div>
  `;
}

export function renderCet6Listening(params = {}) {
  const data = getTrainData();
  if (!data || !Array.isArray(data.units) || !data.units.length) {
    return `
      <div class="page-head"><h1>${uiIcon('headphones', 22)} 六级听力技巧特训</h1></div>
      <div class="card empty-state">未检测到 <code>data/cet6_listening_data.js</code> 题库数据，请刷新页面重试。</div>
    `;
  }

  if (params.unit && data.units.some((u) => u.id === params.unit)) {
    c6State.unitId = params.unit;
  }
  if (params.mode === 'rapid' || params.mode === 'mcq') {
    c6State.mode = params.mode;
  }

  const deck = buildDeck(false);
  const st = loadStats();
  const activeUnit = data.units.find((u) => u.id === c6State.unitId);
  const activeTitle = c6State.unitId === '__all__' ? '全 8 章随机混合' : (activeUnit ? activeUnit.shortTitle : '');
  const idx = Math.max(0, Math.min(Math.max(0, deck.length - 1), c6State.idx || 0));

  const bodyHtml = !deck.length
    ? `
      <div class="ctx-paper empty-state" style="padding:36px 20px">
        <div style="font-size:16px;font-weight:720;color:var(--text)">当前筛选暂无题目</div>
        <div class="muted small">${c6State.scope === 'wrong' ? '这一章目前还没有错题，先切回「本章全部」练起来！' : '请切换其他章节。'}</div>
        ${c6State.scope === 'wrong' ? `<button class="btn btn-sm btn-primary" type="button" data-action="c6-scope-all" style="margin-top:8px">切回本章全部</button>` : ''}
      </div>
    `
    : (c6State.mode === 'rapid' ? renderRapidCard(deck[idx], idx, deck.length) : renderMcqCard(deck[idx], idx, deck.length));

  return `
    <div id="cet6ListenRoot">
      <div class="page-head">
        <div class="page-head-row">
          <div>
            <h1>${uiIcon('headphones', 22)} 六级听力技巧特训</h1>
            <p class="muted">基于 2016–2024 本地真题词频校准 · 800 核心高频词 · 400 微真题四选一（融 6 大实战技巧）</p>
          </div>
          <span class="tag tag-blue">${esc(activeTitle)} · ${deck.length} ${c6State.mode === 'rapid' ? '词' : '题'}</span>
        </div>
      </div>

      <div class="unit-bar">
        <div class="unit-ribbon" role="tablist" aria-label="章节选择">
          <button class="chip chip-sm ${c6State.unitId === '__all__' ? 'chip-active' : ''}" type="button" data-action="c6-unit" data-unit="__all__">
            <span>全 8 章混合</span>
            <span class="chip-count">${c6State.mode === 'rapid' ? data.totalWords : data.totalMcq}</span>
          </button>
          ${data.units.map((u) => {
            const arr = c6State.mode === 'rapid' ? u.rapid : u.mcq;
            const done = arr.filter((it) => !!(st[c6State.mode] && st[c6State.mode][c6State.mode === 'rapid' ? it.wid : it.id])).length;
            return `
              <button class="chip chip-sm ${c6State.unitId === u.id ? 'chip-active' : ''}" type="button" data-action="c6-unit" data-unit="${esc(u.id)}">
                <span>${esc(u.shortTitle)}</span>
                <span class="chip-count">${done ? `${done}/` : ''}${arr.length}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card ctx-studio">
        <div class="ctx-studio-controls" style="margin-top:0">
          <div class="seg seg-sm" aria-label="练习模式">
            <button class="seg-btn ${c6State.mode === 'mcq' ? 'active' : ''}" type="button" data-action="c6-mode" data-mode="mcq">微真题四选一（技巧）</button>
            <button class="seg-btn ${c6State.mode === 'rapid' ? 'active' : ''}" type="button" data-action="c6-mode" data-mode="rapid">听音秒辨义（800词）</button>
          </div>
          <div class="seg seg-sm" aria-label="顺序">
            <button class="seg-btn ${c6State.orderMode === 'shuffle' ? 'active' : ''}" type="button" data-action="c6-order" data-order="shuffle">乱序</button>
            <button class="seg-btn ${c6State.orderMode === 'original' ? 'active' : ''}" type="button" data-action="c6-order" data-order="original">顺序</button>
          </div>
          <button class="btn btn-xs btn-soft" type="button" data-action="c6-reshuffle">${uiIcon('refresh', 12)} 重新洗牌</button>
        </div>

        <div class="ctx-studio-controls">
          <label class="muted small">题量
            <select class="input input-sm" id="c6ScopeSel">
              <option value="all" ${c6State.scope === 'all' ? 'selected' : ''}>本章全部</option>
              <option value="10" ${c6State.scope === '10' ? 'selected' : ''}>随机抽 10 ${c6State.mode === 'rapid' ? '词' : '题'}</option>
              <option value="20" ${c6State.scope === '20' ? 'selected' : ''}>随机抽 20 ${c6State.mode === 'rapid' ? '词' : '题'}</option>
              <option value="wrong" ${c6State.scope === 'wrong' ? 'selected' : ''}>仅练错题</option>
            </select>
          </label>
          <label class="muted small">美音语速
            <select class="input input-sm" id="c6RateSel">
              ${[0.85, 1.0, 1.15, 1.25].map((x) => `<option value="${x}" ${Number(c6State.rate) === x ? 'selected' : ''}>${x}x${x === 1 ? '（标准）' : ''}</option>`).join('')}
            </select>
          </label>
          ${c6State.mode === 'mcq' ? `<label class="check small"><input type="checkbox" id="c6HideQ" ${c6State.hideQuestion ? 'checked' : ''}> 仿考场隐藏题干</label>` : ''}
          <label class="check small"><input type="checkbox" id="c6AutoPlay" ${c6State.autoPlay ? 'checked' : ''}> 切题自动播报</label>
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
      </div>

      ${bodyHtml}
    </div>
  `;
}

function advance(delta, rerender) {
  if (!c6State.deck.length) return;
  stopCet6ListeningPlayer();
  const next = c6State.idx + delta;
  if (next < 0 || next >= c6State.deck.length) return;
  c6State.idx = next;
  c6State.revealQuestion = false;
  clearDrawing(true);
  if (rerender) rerender();
  if (c6State.autoPlay && !c6State.choiceMap[next] && c6State.deck[next]) {
    const it = c6State.deck[next].item;
    if (c6State.mode === 'rapid') playTextOnly(it.script);
    else playMcqFull(it);
  }
}

async function startCache(rerender) {
  if (c6State.caching || !c6State.deck.length) return;
  const texts = collectCurrentDeckAudioTexts();
  const ctrl = new AbortController();
  c6State.caching = true;
  c6State.cacheCtrl = ctrl;
  c6State.cacheDone = 0;
  c6State.cacheTotal = texts.length;
  if (rerender) rerender();

  let lastUi = 0;
  const res = await cacheWordsNeuralAudio(texts.map((t) => ({ headword: t })), { accent: 'en-US' }, (p) => {
    c6State.cacheDone = p.done;
    c6State.cacheTotal = p.total;
    const now = Date.now();
    if (now - lastUi >= 120 || p.done >= p.total) {
      lastUi = now;
      const b = document.getElementById('c6CacheProg');
      if (b) b.textContent = `缓存中 ${p.done}/${p.total}…`;
    }
  }, ctrl.signal);

  c6State.caching = false;
  c6State.cacheCtrl = null;
  if (rerender) rerender();
  if (res.unavailable) toast('当前无法连接神经语音服务，请用电脑打包 .vpack 导入手机', 'error', 4200);
  else if (res.aborted) toast(`已取消缓存（新增 ${res.newlyCached} 条）`);
  else toast(`缓存完成：新增 ${res.newlyCached} 条（已有 ${res.skipped} 条）`, 'success');
}

export function afterCet6ListeningRender(rerender) {
  if (!document.getElementById('cet6ListenRoot')) return;

  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => fn(el));
  };
  bind('c6ScopeSel', (el) => { stopCet6ListeningPlayer(); c6State.scope = el.value; buildDeck(true); rerender(); });
  bind('c6RateSel', (el) => { c6State.rate = Number(el.value) || 1.0; });
  bind('c6HideQ', (el) => { c6State.hideQuestion = el.checked; rerender(); });
  bind('c6AutoPlay', (el) => { c6State.autoPlay = el.checked; });

  bindDrawCanvas();

  if (c6State.deck.length) {
    const upcoming = c6State.deck.slice(c6State.idx, c6State.idx + 2).map((e) => ({ headword: e.item.script }));
    preloadItems(upcoming, { accent: 'en-US' });
  }
  refreshCacheStatusAsync();
}

export function handleCet6ListeningAction(action, el, rerender) {
  if (!action || !action.startsWith('c6-')) return false;
  const cur = c6State.deck[c6State.idx];

  switch (action) {
    case 'c6-unit':
      stopCet6ListeningPlayer();
      c6State.unitId = el.dataset.unit || 'c6l_1';
      c6State.deckKey = '';
      rerender();
      return true;
    case 'c6-mode':
      stopCet6ListeningPlayer();
      c6State.mode = el.dataset.mode === 'rapid' ? 'rapid' : 'mcq';
      c6State.deckKey = '';
      rerender();
      return true;
    case 'c6-order':
      stopCet6ListeningPlayer();
      c6State.orderMode = el.dataset.order === 'original' ? 'original' : 'shuffle';
      buildDeck(true);
      rerender();
      return true;
    case 'c6-reshuffle':
      stopCet6ListeningPlayer();
      c6State.orderMode = 'shuffle';
      buildDeck(true);
      toast('已重新打乱顺序');
      rerender();
      return true;
    case 'c6-scope-all':
      stopCet6ListeningPlayer();
      c6State.scope = 'all';
      buildDeck(true);
      rerender();
      return true;
    case 'c6-play-full':
      if (cur && cur.item) playMcqFull(cur.item);
      return true;
    case 'c6-play-script':
      if (cur && cur.item) playTextOnly(cur.item.script);
      return true;
    case 'c6-play-q':
      if (cur && cur.item && cur.item.question) {
        c6State.revealQuestion = true;
        const qBox = document.getElementById('c6QuestionText');
        if (qBox) { qBox.textContent = `Question: ${cur.item.question}`; qBox.classList.remove('c6-q-hidden'); }
        playTextOnly(`Question. ${cur.item.question}`);
      }
      return true;
    case 'c6-reveal-q':
      if (cur && !c6State.revealQuestion && c6State.hideQuestion) {
        c6State.revealQuestion = true;
        rerender();
      }
      return true;
    case 'c6-pick-mcq':
      if (cur && cur.item && !c6State.choiceMap[c6State.idx]) {
        const oi = Number(el.dataset.oi);
        const ok = oi === cur.item.answer;
        c6State.choiceMap[c6State.idx] = { picked: oi, ok };
        c6State.drawTool = 'off';
        saveResult('mcq', cur.item.id, ok);
        rerender();
      }
      return true;
    case 'c6-pick-rapid':
      if (cur && cur.item && !c6State.choiceMap[c6State.idx]) {
        const oi = Number(el.dataset.oi);
        const opts = getRapidOptions(c6State.idx, cur.item);
        const ok = !!(opts[oi] && opts[oi].ok);
        c6State.choiceMap[c6State.idx] = { picked: oi, ok };
        c6State.drawTool = 'off';
        saveResult('rapid', cur.item.wid, ok);
        rerender();
      }
      return true;
    case 'c6-draw-toggle':
      c6State.drawTool = c6State.drawTool === 'off' ? 'pen' : 'off';
      rerender();
      return true;
    case 'c6-draw-pen':
      c6State.drawTool = 'pen';
      rerender();
      return true;
    case 'c6-draw-eraser':
      c6State.drawTool = 'eraser';
      rerender();
      return true;
    case 'c6-draw-off':
      c6State.drawTool = 'off';
      rerender();
      return true;
    case 'c6-draw-color':
      if (el.dataset.color && DRAW_INKS[el.dataset.color]) {
        c6State.drawColor = el.dataset.color;
        c6State.drawTool = 'pen';
        rerender();
      }
      return true;
    case 'c6-draw-undo':
      if (c6State.strokes.length) {
        c6State.strokes.pop();
        redrawCanvas();
        syncDrawButtons();
      }
      return true;
    case 'c6-draw-clear':
      clearDrawing(false);
      toast('已擦除本题划线');
      return true;
    case 'c6-prev':
      advance(-1, rerender);
      return true;
    case 'c6-next':
      if (c6State.idx < c6State.deck.length - 1) advance(1, rerender);
      else {
        buildDeck(true);
        toast('已开启新一轮乱序特训');
        rerender();
      }
      return true;
    case 'c6-toggle-freq': {
      const wid = el.dataset.wid;
      if (wid) {
        const on = toggleFrequent(wid);
        toast(on ? '已加入常错本' : '已移出常错本');
        rerender();
      }
      return true;
    }
    case 'c6-toggle-imp': {
      const wid = el.dataset.wid;
      if (wid) {
        const on = toggleImportant(wid);
        toast(on ? '已加入重要本 ★' : '已移出重要本');
        rerender();
      }
      return true;
    }
    case 'c6-cache-deck':
      startCache(rerender);
      return true;
    case 'c6-cache-cancel':
      if (c6State.cacheCtrl) { try { c6State.cacheCtrl.abort(); } catch (e) {} }
      c6State.caching = false;
      rerender();
      return true;
    default:
      return false;
  }
}

export function handleCet6ListeningKey(e, rerender) {
  if (!document.getElementById('cet6ListenRoot')) return false;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  const cur = c6State.deck[c6State.idx];
  if (!cur) return false;
  if (e.key === 'p' || e.key === 'P') {
    e.preventDefault();
    c6State.drawTool = c6State.drawTool === 'off' ? 'pen' : 'off';
    rerender();
    return true;
  }
  if (c6State.drawTool !== 'off') {
    if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      c6State.drawTool = 'eraser';
      rerender();
      return true;
    }
    if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      clearDrawing(false);
      toast('已擦除本题划线');
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      c6State.drawTool = 'off';
      rerender();
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (c6State.strokes.length) {
        c6State.strokes.pop();
        redrawCanvas();
        syncDrawButtons();
      }
      return true;
    }
  }
  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    if (c6State.mode === 'rapid') playTextOnly(cur.item.script);
    else playMcqFull(cur.item);
    return true;
  }
  if (['1', '2', '3', '4'].includes(e.key) && !c6State.choiceMap[c6State.idx]) {
    e.preventDefault();
    const oi = Number(e.key) - 1;
    c6State.drawTool = 'off';
    if (c6State.mode === 'rapid') {
      const opts = getRapidOptions(c6State.idx, cur.item);
      const ok = !!(opts[oi] && opts[oi].ok);
      c6State.choiceMap[c6State.idx] = { picked: oi, ok };
      saveResult('rapid', cur.item.wid, ok);
    } else {
      const ok = oi === cur.item.answer;
      c6State.choiceMap[c6State.idx] = { picked: oi, ok };
      saveResult('mcq', cur.item.id, ok);
    }
    rerender();
    return true;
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
