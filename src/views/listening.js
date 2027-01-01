// ============================================================
// Standalone Section: 雅思听力填空练习 (#/listening)
// - Completely decoupled from vocabulary word list study
// - Default SHUFFLED random order (anti-alphabet guessing) + reshuffle
// - Pure "做一题看一题" instant feedback (no batch exam submission)
// - Standard American Neural Voice (en-US) default for CET-6 / NECCS
// - Switchable to British (en-GB) or US/UK alternating
// - Live offline audio readiness count + 1-tap unit caching + .vpack guide
// ============================================================

import { getState, isWangluGreen, toggleWangluGreen } from '../core/store.js';
import {
  speak, stopSpeech, preloadItems, cacheWordsNeuralAudio, countCachedNeuralTexts
} from '../core/speech.js';
import { esc } from '../core/utils.js';
import { toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const STATS_KEY = 'vocab_pro_listening_v1';

const lstState = {
  chapterId: 'ch3',
  unitId: 'wanglu_3_2',     // or '__all_ch3__'
  orderMode: 'shuffle',     // 'shuffle' (DEFAULT) | 'original'
  scope: 'all',             // 'all' | '20' | '30' | '50' | 'weak'
  promptView: 'note',       // 'note' | 'script'
  accent: 'us',             // 'us' (default) | 'uk' | 'alt'
  rate: 1.0,
  autoPlay: true,
  deck: [],                 // ordered list of { unitId, item }
  deckKey: '',
  idx: 0,
  inputVal: '',
  checked: false,
  isRight: false,
  results: {},              // { [deckIdx]: { input, ok } }
  caching: false,
  cacheCtrl: null,
  cacheDone: 0,
  cacheTotal: 0,
  cacheHit: -1,
  cacheAll: 0
};

function getData() {
  return (typeof window !== 'undefined' && window.WANGLU_LISTENING_DATA) || null;
}

function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveWordResult(wid, ok) {
  if (!wid) return;
  const stats = loadStats();
  const prev = stats[wid] || { right: 0, wrong: 0, lastTs: 0 };
  stats[wid] = {
    right: (prev.right || 0) + (ok ? 1 : 0),
    wrong: (prev.wrong || 0) + (ok ? 0 : 1),
    lastOk: !!ok,
    lastTs: Date.now()
  };
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) {}
}

function reEsc(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function makeAnsRx(ans) {
  const target = String(ans || '').trim();
  if (!target) return null;
  const prefix = /^[a-zA-Z0-9]/.test(target) ? '\\b' : '';
  const suffix = /[a-zA-Z0-9]$/.test(target) ? '\\b' : '';
  return new RegExp(`${prefix}${reEsc(target)}${suffix}`, 'i');
}

function normalizeAns(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,!?;:'"()\-]+|[\s.,!?;:'"()\-]+$/g, '')
    .toLowerCase();
}

function checkAns(item, raw) {
  const userNorm = normalizeAns(raw);
  if (!userNorm) return false;
  if (userNorm === normalizeAns(item && item.ans)) return true;
  if (item && Array.isArray(item.accept)) {
    return item.accept.some((a) => userNorm === normalizeAns(a));
  }
  return false;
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

function formatNoteHtml(rawNote) {
  return String(rawNote || '').split('______').map((p) => esc(p)).join('<span class="ctx-blank">______</span>');
}

function blankScript(rawScript, ans) {
  const text = String(rawScript || '');
  const rx = makeAnsRx(ans);
  if (!rx) return esc(text);
  const m = rx.exec(text);
  if (!m) return esc(text);
  return `${esc(text.slice(0, m.index))}<span class="ctx-blank">______</span>${esc(text.slice(m.index + m[0].length))}`;
}

function highlightScript(rawScript, ans) {
  const text = String(rawScript || '');
  const rx = makeAnsRx(ans);
  if (!rx) return esc(text);
  const m = rx.exec(text);
  if (!m) return esc(text);
  return `${esc(text.slice(0, m.index))}<mark class="ctx-hit">${esc(m[0])}</mark>${esc(text.slice(m.index + m[0].length))}`;
}

function getChapterUnits(chapterId) {
  const data = getData();
  if (!data) return [];
  const ch = (data.chapters || []).find((c) => c.id === chapterId);
  if (!ch || !ch.unitIds) return [];
  return ch.unitIds.map((uid) => data.units[uid]).filter(Boolean);
}

function getPoolItems(chapterId, unitId) {
  const units = getChapterUnits(chapterId);
  if (!units.length) return [];
  if (unitId === '__all__') {
    const out = [];
    units.forEach((u) => {
      (u.items || []).forEach((item) => out.push({ unitId: u.id, unitName: u.shortName || u.name, item }));
    });
    return out;
  }
  const u = units.find((x) => x.id === unitId) || units[0];
  return (u.items || []).map((item) => ({ unitId: u.id, unitName: u.shortName || u.name, item }));
}

function buildDeck(forceReshuffle = false) {
  const key = `${lstState.chapterId}|${lstState.unitId}|${lstState.orderMode}|${lstState.scope}`;
  if (!forceReshuffle && lstState.deckKey === key && lstState.deck.length) {
    return lstState.deck;
  }

  let pool = getPoolItems(lstState.chapterId, lstState.unitId);
  const stats = loadStats();

  if (lstState.scope === 'weak') {
    pool = pool.filter(({ item }) => {
      const s = stats[item.wid];
      return isWangluGreen(item.wid) || (s && s.wrong > 0 && s.lastOk === false);
    });
  }

  if (lstState.orderMode === 'shuffle' || lstState.scope === '20' || lstState.scope === '30' || lstState.scope === '50') {
    pool = shuffleArray(pool);
  }

  if (lstState.scope === '20' || lstState.scope === '30' || lstState.scope === '50') {
    const n = Number(lstState.scope);
    pool = pool.slice(0, n);
  }

  lstState.deck = pool;
  lstState.deckKey = key;
  lstState.idx = 0;
  lstState.inputVal = '';
  lstState.checked = false;
  lstState.isRight = false;
  lstState.results = {};
  lstState.cacheHit = -1;
  return pool;
}

export function stopListeningPlayer() {
  stopSpeech();
}

function playCurrentItem(entry, idx) {
  if (!entry || !entry.item) return Promise.resolve(false);
  return speak(entry.item.script, {
    accent: resolveAccent(idx),
    rate: lstState.rate,
    wid: entry.item.wid
  });
}

function refreshCacheStatusAsync() {
  const el = document.getElementById('lstCacheStat');
  if (!el) return;
  const scripts = lstState.deck.map((e) => e.item.script);
  if (!scripts.length) {
    el.textContent = '当前筛选无音频';
    el.className = 'tag';
    return;
  }
  const expectedKey = lstState.deckKey;
  const accent = lstState.accent === 'uk' ? 'en-GB' : 'en-US';
  countCachedNeuralTexts(scripts, { accent }).then((res) => {
    if (lstState.deckKey !== expectedKey) return;
    const node = document.getElementById('lstCacheStat');
    if (!node) return;
    lstState.cacheHit = res.cached;
    lstState.cacheAll = res.total;
    if (res.cached >= res.total && res.total > 0) {
      node.textContent = `已全部离线缓存 ${res.cached}/${res.total} 句`;
      node.className = 'tag tag-green';
    } else if (res.cached > 0) {
      node.textContent = `已缓存 ${res.cached}/${res.total} 句`;
      node.className = 'tag tag-blue';
    } else {
      node.textContent = `尚未离线缓存 (0/${res.total} 句)`;
      node.className = 'tag';
    }
  }).catch(() => {});
}

export function renderListening(params = {}) {
  const data = getData();
  if (!data || !data.chapters || !data.chapters.length) {
    return `
      <div class="page-head">
        <h1>${uiIcon('headphones', 22)} 雅思听力填空练习</h1>
        <p class="muted">正在等待听力题库加载，请刷新页面重试。</p>
      </div>
      <div class="card empty-state">未检测到 <code>data/wanglu_context.js</code> 题库数据。</div>
    `;
  }

  if (params.unit && data.units[params.unit]) {
    const u = data.units[params.unit];
    if (lstState.unitId !== u.id) {
      lstState.chapterId = u.chapter || 'ch3';
      lstState.unitId = u.id;
    }
  }

  const chapters = data.chapters;
  const activeUnits = getChapterUnits(lstState.chapterId);
  if (lstState.unitId !== '__all__' && !activeUnits.some((u) => u.id === lstState.unitId) && activeUnits.length) {
    lstState.unitId = activeUnits[0].id;
  }

  const deck = buildDeck(false);
  const stats = loadStats();
  const totalChWords = activeUnits.reduce((acc, u) => acc + (u.items || []).length, 0);
  const activeUnitObj = activeUnits.find((u) => u.id === lstState.unitId);
  const activeTitle = lstState.unitId === '__all__' ? `全章随机混合` : (activeUnitObj ? activeUnitObj.shortName : '');

  const doneCount = Object.keys(lstState.results).length;
  const rightCount = Object.values(lstState.results).filter((r) => r && r.ok).length;
  const sessAcc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;

  let bodyHtml = '';
  if (!deck.length) {
    bodyHtml = `
      <div class="ctx-paper empty-state" style="padding:36px 20px">
        <div style="font-size:16px;font-weight:720;color:var(--text)">当前筛选暂无题目</div>
        <div class="muted small">
          ${lstState.scope === 'weak' ? '本节目前还没有做错或标绿的单词，先切回「本节全部」开练吧！' : '请切换其他单元或章节。'}
        </div>
        ${lstState.scope === 'weak' ? `<button class="btn btn-sm btn-primary" type="button" data-action="lst-scope-all" style="margin-top:8px">切回本节全部</button>` : ''}
      </div>
    `;
  } else {
    const idx = Math.max(0, Math.min(deck.length - 1, lstState.idx || 0));
    const entry = deck[idx];
    const item = entry.item;
    const saved = lstState.results[idx];
    const checked = lstState.checked || !!saved;
    const isRight = saved ? saved.ok : lstState.isRight;
    const inputVal = saved ? saved.input : lstState.inputVal;
    const green = isWangluGreen(item.wid);
    const pct = Math.round(((idx + 1) / Math.max(1, deck.length)) * 100);
    const allDone = doneCount >= deck.length;

    bodyHtml = `
      <div class="ctx-paper">
        <div class="ctx-paper-top">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <span class="tag tag-blue">第 ${idx + 1} / ${deck.length} 题</span>
            <span class="tag ${lstState.orderMode === 'shuffle' ? 'tag-green' : ''}">${lstState.orderMode === 'shuffle' ? '乱序' : '顺序'}</span>
            <span class="tag tag-amber">${esc(item.scene || '考场语境')}</span>
            ${lstState.unitId === '__all__' ? `<span class="tag">${esc(entry.unitName)}</span>` : ''}
          </div>
          <div class="ctx-mini-nav">
            <button class="btn btn-xs" type="button" data-action="lst-prev" ${idx <= 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一题</button>
            <button class="btn btn-xs" type="button" data-action="lst-next" ${idx >= deck.length - 1 ? 'disabled' : ''}>下一题 ${uiIcon('chevron-right', 13)}</button>
          </div>
        </div>

        <div class="lst-sess-meta muted small">
          本轮已答 <b>${doneCount}</b> / ${deck.length}${doneCount ? ` · 正确 <b>${rightCount}</b> · 正确率 <b>${sessAcc}%</b>` : ' · 做一题看一题，答完按 Enter 立即看解析'}
        </div>
        <div class="progress" style="margin:6px 0 14px"><div class="progress-bar" style="width:${pct}%"></div></div>

        <div class="ctx-audio-hero">
          <button class="btn btn-primary ctx-play-hero" type="button" id="lstPlayBtn" data-action="lst-play">
            ${uiIcon('volume', 16)} 播放${accentLabel()}原句 (R)
          </button>
          <span class="muted small">抓关键词与干扰修正，注意单复数与拼写</span>
        </div>

        <div class="ctx-prompt-box">
          <div class="ctx-prompt-label">${lstState.promptView === 'note' ? '考场笔记挖空（同义替换提示）' : '原句挖空（精听抓词）'}</div>
          <div class="ctx-prompt-text">
            ${lstState.promptView === 'note' ? formatNoteHtml(item.note) : blankScript(item.script, item.ans)}
          </div>
        </div>

        <div class="ctx-input-row">
          <input type="text" id="lstInput" class="input ctx-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
            placeholder="输入空缺英文单词，按 Enter 核对…" value="${esc(inputVal)}" ${checked ? 'readonly' : ''}>
          ${!checked ? `
            <button class="btn btn-primary" type="button" data-action="lst-check">核对答案</button>
            <button class="btn" type="button" data-action="lst-reveal">看答案</button>
          ` : `
            <button class="btn btn-primary" type="button" data-action="lst-next">${idx < deck.length - 1 ? '下一题 →' : '再来一轮'}</button>
          `}
        </div>

        ${checked ? `
          <div class="ctx-verdict ${isRight ? 'ok' : 'bad'}">
            ${isRight
              ? `${uiIcon('check', 16)} 拼写完全正确：<strong>${esc(item.ans)}</strong>`
              : `${uiIcon('x', 16)} 正确答案：<strong>${esc(item.ans)}</strong>${inputVal ? `<span class="muted small">（你的输入：${esc(inputVal)}）</span>` : '<span class="muted small">（已跳过）</span>'}`}
          </div>

          <div class="ctx-script-box">
            <div class="ctx-script-head">
              <span class="muted small" style="font-weight:660">听力原文</span>
              <button class="btn btn-xs btn-soft" type="button" data-action="lst-play">${uiIcon('volume', 13)} 重播</button>
            </div>
            <div class="ctx-script-en">${highlightScript(item.script, item.ans)}</div>
            <div class="ctx-script-zh">${esc(item.zh)}</div>
          </div>

          <div class="detail-block tip-callout">
            <div class="detail-label">${uiIcon('lightbulb', 14)} 同义替换 / 考场防坑解析</div>
            <div class="ctx-para-text">${esc(item.para)}</div>
          </div>

          <div class="btn-row" style="margin-top:12px">
            <button class="btn btn-sm ${green ? 'btn-success' : ''}" type="button" data-action="lst-green" data-wid="${esc(item.wid)}">
              <span class="green-dot" aria-hidden="true"></span> ${green ? '已标绿强化' : '标绿强化 (G)'}
            </button>
            <button class="btn btn-sm" type="button" data-action="word-detail" data-wid="${esc(item.wid)}">${uiIcon('book', 13)} 词汇详情</button>
            <button class="btn btn-sm" type="button" data-action="lst-retry">${uiIcon('rotate-ccw', 13)} 重做此题</button>
          </div>
        ` : ''}

        ${allDone ? `
          <div class="ctx-summary-bar">
            <div>
              <strong>本轮全部完成：${rightCount} / ${deck.length}（正确率 ${sessAcc}%）</strong>
              <div class="muted small">错题已自动记录，可点「重新洗牌」再来一轮乱序巩固。</div>
            </div>
            <div class="btn-row tight">
              <button class="btn btn-sm btn-primary" type="button" data-action="lst-reshuffle">${uiIcon('refresh', 13)} 重新洗牌再练</button>
            </div>
          </div>
        ` : ''}

        <p class="muted small center" style="margin:14px 0 0">快捷键：<code>Enter</code> 核对/下一题 · <code>R</code> 重播 · <code>G</code> 标绿 · <code>← / →</code> 切题</p>
      </div>
    `;
  }

  return `
    <div id="listeningRoot">
      <div class="page-head">
        <div class="page-head-row">
          <div>
            <h1>${uiIcon('headphones', 22)} 雅思听力填空练习</h1>
            <p class="muted">独立语境精听板块 · 默认乱序防猜词 · 做一题看一题 · 美音优先兼顾六级 / 大英赛 / 雅思</p>
          </div>
          <span class="tag tag-blue">${esc(activeTitle)} · ${deck.length} 题</span>
        </div>
      </div>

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
            return `
              <button class="chip chip-sm ${lstState.unitId === u.id ? 'chip-active' : ''}" type="button" data-action="lst-unit" data-unit="${esc(u.id)}">
                <span>${esc(u.shortName || u.name)}</span>
                <span class="chip-count">${practiced ? `${practiced}/` : ''}${(u.items || []).length}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card ctx-studio">
        <div class="ctx-studio-controls" style="margin-top:0">
          <div class="seg seg-sm" aria-label="出题顺序">
            <button class="seg-btn ${lstState.orderMode === 'shuffle' ? 'active' : ''}" type="button" data-action="lst-order" data-order="shuffle">乱序随机</button>
            <button class="seg-btn ${lstState.orderMode === 'original' ? 'active' : ''}" type="button" data-action="lst-order" data-order="original">原书顺序</button>
          </div>
          <button class="btn btn-xs btn-soft" type="button" data-action="lst-reshuffle">${uiIcon('refresh', 12)} 重新洗牌</button>
          <div class="seg seg-sm" aria-label="挖空形式">
            <button class="seg-btn ${lstState.promptView === 'note' ? 'active' : ''}" type="button" data-action="lst-pview" data-pview="note">笔记挖空</button>
            <button class="seg-btn ${lstState.promptView === 'script' ? 'active' : ''}" type="button" data-action="lst-pview" data-pview="script">原句挖空</button>
          </div>
        </div>

        <div class="ctx-studio-controls">
          <label class="muted small">题量
            <select class="input input-sm" id="lstScopeSel">
              <option value="all" ${lstState.scope === 'all' ? 'selected' : ''}>本节全部</option>
              <option value="20" ${lstState.scope === '20' ? 'selected' : ''}>随机抽 20 题</option>
              <option value="30" ${lstState.scope === '30' ? 'selected' : ''}>随机抽 30 题</option>
              <option value="50" ${lstState.scope === '50' ? 'selected' : ''}>随机抽 50 题</option>
              <option value="weak" ${lstState.scope === 'weak' ? 'selected' : ''}>仅错题与标绿</option>
            </select>
          </label>
          <label class="muted small">口音
            <select class="input input-sm" id="lstAccentSel">
              <option value="us" ${lstState.accent === 'us' ? 'selected' : ''}>标准美音（六级/大英赛）</option>
              <option value="uk" ${lstState.accent === 'uk' ? 'selected' : ''}>标准英音（雅思）</option>
              <option value="alt" ${lstState.accent === 'alt' ? 'selected' : ''}>美英交替</option>
            </select>
          </label>
          <label class="muted small">语速
            <select class="input input-sm" id="lstRateSel">
              ${[0.8, 0.9, 1.0, 1.15, 1.25].map((x) => `<option value="${x}" ${Number(lstState.rate) === x ? 'selected' : ''}>${x}x${x === 1 ? '（标准）' : ''}</option>`).join('')}
            </select>
          </label>
          <label class="check small"><input type="checkbox" id="lstAutoPlay" ${lstState.autoPlay ? 'checked' : ''}> 切题自动播报</label>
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
      </div>

      ${bodyHtml}
    </div>
  `;
}

function submitCurrent(revealOnly, rerender) {
  const entry = lstState.deck[lstState.idx];
  if (!entry) return;
  const item = entry.item;
  const inp = document.getElementById('lstInput');
  const raw = revealOnly ? '' : (inp ? inp.value : lstState.inputVal);
  if (!revealOnly && !String(raw || '').trim()) {
    toast('请先输入听到的英文单词，或点「看答案」', 'error');
    if (inp) inp.focus();
    return;
  }
  const ok = !revealOnly && checkAns(item, raw);
  lstState.inputVal = raw;
  lstState.checked = true;
  lstState.isRight = ok;
  lstState.results[lstState.idx] = { input: raw, ok };
  saveWordResult(item.wid, ok);
  if (rerender) rerender();
}

function advanceIdx(delta, rerender) {
  if (!lstState.deck.length) return;
  stopSpeech();
  const next = lstState.idx + delta;
  if (next < 0 || next >= lstState.deck.length) return;
  lstState.idx = next;
  const saved = lstState.results[next];
  lstState.inputVal = saved ? saved.input : '';
  lstState.checked = !!saved;
  lstState.isRight = saved ? saved.ok : false;
  if (rerender) rerender();
  if (lstState.autoPlay && !saved && lstState.deck[next]) {
    playCurrentItem(lstState.deck[next], next);
  }
  setTimeout(() => {
    const inp = document.getElementById('lstInput');
    if (inp && !inp.readOnly) { try { inp.focus({ preventScroll: true }); } catch (e) {} }
  }, 40);
}

async function startCacheDeck(rerender) {
  if (lstState.caching || !lstState.deck.length) return;
  const ctrl = new AbortController();
  lstState.caching = true;
  lstState.cacheCtrl = ctrl;
  lstState.cacheDone = 0;
  lstState.cacheTotal = lstState.deck.length;
  if (rerender) rerender();

  const accent = lstState.accent === 'uk' ? 'en-GB' : 'en-US';
  const items = lstState.deck.map((e) => ({ headword: e.item.script }));
  let lastUi = 0;
  const res = await cacheWordsNeuralAudio(items, { accent }, (p) => {
    lstState.cacheDone = p.done;
    lstState.cacheTotal = p.total;
    const now = Date.now();
    if (now - lastUi >= 120 || p.done >= p.total) {
      lastUi = now;
      const badge = document.getElementById('lstCacheProg');
      if (badge) badge.textContent = `缓存中 ${p.done}/${p.total}…`;
    }
  }, ctrl.signal);

  lstState.caching = false;
  lstState.cacheCtrl = null;
  if (rerender) rerender();

  if (res.unavailable) {
    toast('当前网络无法连接神经语音服务：请用电脑打包 .vpack 离线包导入手机', 'error', 4200);
  } else if (res.aborted) {
    toast(`已取消缓存（新增 ${res.newlyCached} 句）`);
  } else {
    toast(`离线缓存完成：新增 ${res.newlyCached} 句（已有 ${res.skipped} 句）`, 'success', 3600);
  }
}

export function afterListeningRender(rerender) {
  if (!document.getElementById('listeningRoot')) return;

  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => fn(el));
  };
  bind('lstScopeSel', (el) => {
    stopSpeech();
    lstState.scope = el.value;
    buildDeck(true);
    if (rerender) rerender();
  });
  bind('lstAccentSel', (el) => {
    lstState.accent = el.value;
    if (rerender) rerender();
  });
  bind('lstRateSel', (el) => { lstState.rate = Number(el.value) || 1.0; });
  bind('lstAutoPlay', (el) => { lstState.autoPlay = el.checked; });

  const inp = document.getElementById('lstInput');
  if (inp) {
    inp.addEventListener('input', () => { lstState.inputVal = inp.value; });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (lstState.checked || lstState.results[lstState.idx]) {
          if (lstState.idx < lstState.deck.length - 1) advanceIdx(1, rerender);
          else {
            buildDeck(true);
            if (rerender) rerender();
          }
        } else {
          submitCurrent(false, rerender);
        }
      }
    });
  }

  // Preload next 3 sentences for snappy playback
  if (lstState.deck.length) {
    const up = lstState.deck.slice(lstState.idx, lstState.idx + 3).map((e) => ({ headword: e.item.script }));
    preloadItems(up, { accent: resolveAccent(lstState.idx) });
  }

  refreshCacheStatusAsync();
}

export function handleListeningAction(action, el, rerender) {
  if (!action || !action.startsWith('lst-')) return false;

  switch (action) {
    case 'lst-chapter':
      stopSpeech();
      lstState.chapterId = el.dataset.ch || 'ch3';
      lstState.unitId = '';
      lstState.deckKey = '';
      rerender();
      return true;
    case 'lst-unit':
      stopSpeech();
      lstState.unitId = el.dataset.unit || 'wanglu_3_2';
      lstState.deckKey = '';
      rerender();
      return true;
    case 'lst-order':
      stopSpeech();
      lstState.orderMode = el.dataset.order === 'original' ? 'original' : 'shuffle';
      buildDeck(true);
      rerender();
      return true;
    case 'lst-reshuffle':
      stopSpeech();
      lstState.orderMode = 'shuffle';
      buildDeck(true);
      toast('已重新随机打乱顺序');
      rerender();
      return true;
    case 'lst-scope-all':
      stopSpeech();
      lstState.scope = 'all';
      buildDeck(true);
      rerender();
      return true;
    case 'lst-pview':
      lstState.promptView = el.dataset.pview === 'script' ? 'script' : 'note';
      rerender();
      return true;
    case 'lst-play':
      if (lstState.deck[lstState.idx]) playCurrentItem(lstState.deck[lstState.idx], lstState.idx);
      return true;
    case 'lst-check':
      submitCurrent(false, rerender);
      return true;
    case 'lst-reveal':
      submitCurrent(true, rerender);
      return true;
    case 'lst-retry':
      delete lstState.results[lstState.idx];
      lstState.inputVal = '';
      lstState.checked = false;
      lstState.isRight = false;
      rerender();
      return true;
    case 'lst-prev':
      advanceIdx(-1, rerender);
      return true;
    case 'lst-next':
      if (lstState.idx < lstState.deck.length - 1) advanceIdx(1, rerender);
      else {
        buildDeck(true);
        toast('已开启新一轮乱序练习');
        rerender();
      }
      return true;
    case 'lst-green': {
      const wid = el.dataset.wid;
      if (wid) {
        const on = toggleWangluGreen(wid);
        toast(on ? '已标绿强化（与王陆词库互通）' : '已取消绿色标记');
        rerender();
      }
      return true;
    }
    case 'lst-cache-unit':
      startCacheDeck(rerender);
      return true;
    case 'lst-cache-cancel':
      if (lstState.cacheCtrl) {
        try { lstState.cacheCtrl.abort(); } catch (e) {}
      }
      lstState.caching = false;
      rerender();
      return true;
    default:
      return false;
  }
}

export function handleListeningKey(e, rerender) {
  if (!document.getElementById('listeningRoot')) return false;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  const cur = lstState.deck[lstState.idx];
  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    if (cur) playCurrentItem(cur, lstState.idx);
    return true;
  }
  if (e.key === 'g' || e.key === 'G') {
    e.preventDefault();
    if (cur) {
      const on = toggleWangluGreen(cur.item.wid);
      toast(on ? '已标绿强化' : '已取消绿色标记');
      if (rerender) rerender();
    }
    return true;
  }
  if (e.key === 'ArrowLeft') { e.preventDefault(); advanceIdx(-1, rerender); return true; }
  if (e.key === 'ArrowRight') { e.preventDefault(); advanceIdx(1, rerender); return true; }
  return false;
}
