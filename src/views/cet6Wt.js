// ============================================================
// Standalone Section: 六级写译特训 v5.4.0 (#/cet6-wt)
// Pure, focused reading & writing practice — ZERO audio/TTS clutter!
// 1. 整句写译特训 (practice):
//    - Prominent direction toggle: 汉译英（中→英） ⇄ 英译汉（英→中）
//    - Default mode = 整句翻译 (full); secondary optional = 核心词挖空 / 四选一避坑
//    - Post-answer card: 参考译文 + 升级对照 + 延伸知识点精讲 (points) + 核心语块 + 模板
// 2. 800词真题词表 (vocab800):
//    - 10 sections × 80 words = 800 (原 500 核心 + 2016–2024 六级真题高频补录 300)
//    - Flexible group size input (每组 N 词 / 整版块) — no rigid 20/50 buttons
//    - 3 seamless ways to launch whole-sentence practice:
//      (a) 当前组练整句  (b) 用刚背过的 K 词练整句  (c) 勾选任意生词练整句
// 3. 我的金句本 (saved): 支持全部 645 条句子持久化复盘 + 整句再练
// ============================================================

import { esc, isTypingTarget } from '../core/utils.js';
import { getAiConfig, getAiStatus, gradeTranslation, askAiFollowup } from '../core/ai.js';
import { toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const SAVED_KEY = 'vocab_pro_cet6_wt_saved_v1';
const STATS_KEY = 'vocab_pro_cet6_wt_stats_v1';
const DICT_KEY = 'vocab_pro_cet6_wt_dict800_v1';
const LEGACY_DICT_KEY = 'vocab_pro_cet6_wt_dict500_v1';

const GROUP_SIZE_PRESETS = [
  { val: 15, label: '15' },
  { val: 25, label: '25' },
  { val: 40, label: '40' },
  { val: 0, label: '整版块' }
];

const POINT_TYPE_CLS = {
  '语法结构': 'pt-grammar',
  '词汇辨析': 'pt-vocab',
  '高频搭配': 'pt-colloc',
  '翻译技巧': 'pt-trans',
  '考场避坑': 'pt-trap'
};

const wtState = {
  tab: 'practice',           // 'practice' | 'vocab800' | 'saved'
  dir: 'zh2en',              // 'zh2en' | 'en2zh'
  themeId: 'wt_1',           // 'wt_1'..'wt_8' | '__all__' | '__wrong__' | '__saved__'
  orderMode: 'original',     // 'original' | 'shuffle'
  zh2enMode: 'full',         // DEFAULT = 'full' (整句汉译英) | optional 'cloze'
  en2zhMode: 'full',         // DEFAULT = 'full' (整句英译汉) | optional 'choice'
  showHint: false,
  deck: [],
  deckKey: '',
  idx: 0,
  // Per-item transient session answers
  zh2enResult: {},           // { [key]: { mode, input, ok, targetHit?, inflectionNote?, hits?, missing?, total? } }
  en2zhResult: {},           // { [key]: { mode, picked, pickedKind?, ok, input? } }
  en2zhOptsMap: {},          // { [sentId]: [{ text, kind: 'natural'|'stiff'|'wrong' }] }
  // Word-to-sentence linked session
  w2sSession: null,          // null | { label, items: [{ vocabNum, vocabEn, vocabZh, sentId, span }], hideTargetEn: true }
  // 800-word vocab state
  dictScope: 'w1',           // '__all__' | '__writing__' | '__translation__' | '__cet6__' | '__wrong__' | 'w1'..'w4' | 't1'..'t6'
  dictGroupSize: 0,          // 0 = whole section/scope, or positive int N
  dictGroupIdx: 0,           // 0-based page within current scope
  dictMode: 'list',          // 'list' (速览/勾选/背诵) | 'quiz' (默写模式)
  dictOrder: 'original',     // 'original' | 'shuffle'
  dictHint: false,
  dictDeck: [],
  dictDeckKey: '',
  dictIdx: 0,
  dictFeedback: null,        // { input, ok, item }
  dictSearch: '',
  dictExpanded: {},          // { [num]: true }
  dictExpandAll: false,
  sessionStudiedNums: [],    // words studied/checked/skipped in current quiz session
  selectedNums: {},          // { [num]: true } checked checkboxes in list view
  // Saved filter
  savedFilter: '__all__',
  // Per-sentence AI grading & follow-up Q&A state (keyed by `${dir}:${rKey}`)
  aiGrades: {},              // { [aiKey]: { status: 'loading'|'done'|'error', data?, error?, userText } }
  aiChats: {},               // { [aiKey]: [{ role: 'user'|'assistant', text }] }
  aiAskLoading: {}           // { [aiKey]: boolean }
};

function aiStateKey(item, dir = wtState.dir) {
  return `${dir}:${itemResultKey(item)}`;
}

const AI_QUICK_QUESTIONS = [
  '我这样写扣分点在哪？',
  '还能怎么换种更地道的表达？',
  '这句考场最容易踩什么坑？'
];

const AI_ISSUE_CLS = {
  '语法错误': 'ai-iss-red',
  '漏译/误译': 'ai-iss-red',
  '搭配不当': 'ai-iss-amber',
  '翻译腔': 'ai-iss-amber',
  '拼写/词形': 'ai-iss-blue',
  '表达可升级': 'ai-iss-green'
};

function getData() {
  return (typeof window !== 'undefined' && window.CET6_WT_DATA) || null;
}

function getVocabRoot(data) {
  return (data && (data.vocab800 || data.vocab500)) || null;
}

function shuffleArray(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

// ---------- Persistent Storage ----------
function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (e) { return []; }
}
function saveSaved(list) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch (e) {}
}
function isSaved(id) { return loadSaved().includes(id); }
function toggleSavedId(id) {
  const list = loadSaved();
  const idx = list.indexOf(id);
  let added = false;
  if (idx >= 0) list.splice(idx, 1);
  else { list.unshift(id); added = true; }
  saveSaved(list);
  return added;
}

function loadStats() {
  try {
    const p = JSON.parse(localStorage.getItem(STATS_KEY) || '{}');
    return {
      zh2en: p.zh2en || {},
      en2zh: p.en2zh || {},
      wrong: p.wrong || {}
    };
  } catch (e) { return { zh2en: {}, en2zh: {}, wrong: {} }; }
}
function saveStats(st) {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(st)); } catch (e) {}
}
function recordSentenceStat(dir, id, ok) {
  const st = loadStats();
  const bucket = dir === 'en2zh' ? st.en2zh : st.zh2en;
  const cur = bucket[id] || { done: 0, ok: 0, wrong: 0 };
  cur.done++;
  if (ok) {
    cur.ok++;
    if (st.wrong[id] && cur.ok >= 1) delete st.wrong[id];
  } else {
    cur.wrong++;
    st.wrong[id] = true;
  }
  bucket[id] = cur;
  saveStats(st);
}

function loadDictStore() {
  try {
    const raw = localStorage.getItem(DICT_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return { done: p.done || {}, wrong: p.wrong || {} };
    }
    // Lightweight fallback so legacy progress doesn't break anything
    const oldRaw = localStorage.getItem(LEGACY_DICT_KEY);
    if (oldRaw) {
      const p = JSON.parse(oldRaw);
      return { done: p.done || {}, wrong: p.wrong || {} };
    }
  } catch (e) {}
  return { done: {}, wrong: {} };
}
function saveDictStore(ds) {
  try { localStorage.setItem(DICT_KEY, JSON.stringify(ds)); } catch (e) {}
}
function recordDictResult(num, ok) {
  const ds = loadDictStore();
  const cur = ds.done[num] || { ok: 0, wrong: 0, last: false };
  if (ok) {
    cur.ok++;
    cur.last = true;
    delete ds.wrong[num];
  } else {
    cur.wrong++;
    cur.last = false;
    ds.wrong[num] = true;
  }
  ds.done[num] = cur;
  saveDictStore(ds);
  if (!wtState.sessionStudiedNums.includes(num)) {
    wtState.sessionStudiedNums.push(num);
  }
}

// ---------- Data Helpers ----------
function flattenSentences(data) {
  if (!data || !Array.isArray(data.themes)) return [];
  const out = [];
  for (const t of data.themes) {
    for (const it of t.items || []) {
      out.push({ ...it, themeId: t.id, themeTitle: t.shortTitle || t.title, themeFull: t.title });
    }
  }
  return out;
}

function getAllSentenceMap(data) {
  const map = {};
  if (!data) return map;
  for (const t of data.themes || []) {
    for (const it of t.items || []) {
      map[it.id] = { ...it, themeId: t.id, themeTitle: t.shortTitle || t.title, themeFull: t.title };
    }
  }
  for (const it of data.vocabSentences || []) {
    map[it.id] = { ...it, themeId: it.themeId || 'vocab_ext', themeTitle: it.themeTitle || it.modShort || '真题例句' };
  }
  return map;
}

function getSentenceById(data, id) {
  return getAllSentenceMap(data)[id] || null;
}

function itemResultKey(item) {
  return wtState.w2sSession && item.vocabNum ? `w2s_${item.vocabNum}` : item.id;
}

function highlightSpan(text, span) {
  const s = String(text || '');
  const sp = String(span || '').trim();
  if (!sp) return esc(s);
  const pos = s.indexOf(sp);
  if (pos < 0) return esc(s);
  return `${esc(s.slice(0, pos))}<mark class="wt-hi">${esc(s.slice(pos, pos + sp.length))}</mark>${esc(s.slice(pos + sp.length))}`;
}

function ensureDeck(data, forceRebuild = false) {
  const sessionTag = wtState.w2sSession
    ? `w2s:${wtState.w2sSession.label}:${wtState.w2sSession.items.map((x) => x.vocabNum).join(',')}`
    : `theme:${wtState.themeId}`;
  const key = `${sessionTag}|${wtState.orderMode}`;
  if (!forceRebuild && wtState.deckKey === key && wtState.deck.length) return wtState.deck;

  let pool = [];
  if (wtState.w2sSession) {
    const map = getAllSentenceMap(data);
    pool = wtState.w2sSession.items
      .map((entry) => {
        const sent = map[entry.sentId];
        if (!sent) return null;
        return {
          ...sent,
          cloze: entry.span || sent.cloze,
          targetSpan: entry.span || sent.cloze,
          vocabNum: entry.vocabNum,
          vocabEn: entry.vocabEn,
          vocabZh: entry.vocabZh
        };
      })
      .filter(Boolean);
  } else {
    const all = flattenSentences(data);
    if (wtState.themeId === '__all__') {
      pool = all;
    } else if (wtState.themeId === '__wrong__') {
      const st = loadStats();
      const map = getAllSentenceMap(data);
      pool = Object.keys(st.wrong).map((id) => map[id]).filter(Boolean);
    } else if (wtState.themeId === '__saved__') {
      const map = getAllSentenceMap(data);
      pool = loadSaved().map((id) => map[id]).filter(Boolean);
    } else {
      pool = all.filter((it) => it.themeId === wtState.themeId);
    }
  }
  wtState.deck = wtState.orderMode === 'shuffle' ? shuffleArray(pool) : pool;
  wtState.deckKey = key;
  wtState.idx = 0;
  return wtState.deck;
}

function getDictModules(data) {
  const root = getVocabRoot(data);
  return (root && Array.isArray(root.modules)) ? root.modules : [];
}

function getAllDictItems(data) {
  const mods = getDictModules(data);
  const all = [];
  for (const m of mods) {
    for (const it of m.items || []) all.push({ ...it, modId: m.id, modShort: m.short, modGroup: m.group });
  }
  all.sort((a, b) => a.num - b.num);
  return all;
}

function getDictScopeItems(data) {
  const all = getAllDictItems(data);
  const ds = loadDictStore();
  if (wtState.dictScope === '__all__') return all;
  if (wtState.dictScope === '__writing__') return all.filter((x) => x.modGroup === 'writing');
  if (wtState.dictScope === '__translation__') return all.filter((x) => x.modGroup === 'translation');
  if (wtState.dictScope === '__cet6__') return all.filter((x) => x.origin === 'cet6');
  if (wtState.dictScope === '__wrong__') return all.filter((x) => ds.wrong[x.num]);
  return all.filter((x) => x.modId === wtState.dictScope);
}

function getDictScopeLabel(data) {
  const mods = getDictModules(data);
  if (wtState.dictScope === '__all__') return '全部 800 词';
  if (wtState.dictScope === '__writing__') return '写作篇 320 词';
  if (wtState.dictScope === '__translation__') return '翻译篇 480 词';
  if (wtState.dictScope === '__cet6__') return '六级真题补录';
  if (wtState.dictScope === '__wrong__') return '错词本';
  const m = mods.find((x) => x.id === wtState.dictScope);
  return m ? m.short : '当前版块';
}

function getDictPool(data) {
  const scopeItems = getDictScopeItems(data);
  const size = parseInt(wtState.dictGroupSize, 10) || 0;
  if (!size || size <= 0 || size >= scopeItems.length) {
    wtState.dictGroupIdx = 0;
    return scopeItems;
  }
  const maxIdx = Math.max(0, Math.ceil(scopeItems.length / size) - 1);
  wtState.dictGroupIdx = Math.max(0, Math.min(wtState.dictGroupIdx, maxIdx));
  const start = wtState.dictGroupIdx * size;
  return scopeItems.slice(start, start + size);
}

function getDictGroupLabel(data) {
  const scopeItems = getDictScopeItems(data);
  const base = getDictScopeLabel(data);
  const size = parseInt(wtState.dictGroupSize, 10) || 0;
  if (!size || size <= 0 || size >= scopeItems.length) return base;
  const maxIdx = Math.ceil(scopeItems.length / size);
  const s = wtState.dictGroupIdx * size + 1;
  const e = Math.min(scopeItems.length, s + size - 1);
  return `${base} · 第 ${wtState.dictGroupIdx + 1}/${maxIdx} 组（${s}–${e}）`;
}

function getDictDeckKey() {
  return `${wtState.dictScope}|${wtState.dictGroupSize}|${wtState.dictGroupIdx}|${wtState.dictOrder}`;
}

function ensureDictDeck(data, forceRebuild = false) {
  const key = getDictDeckKey();
  if (!forceRebuild && wtState.dictDeckKey === key) return wtState.dictDeck;
  const pool = getDictPool(data);
  wtState.dictDeck = wtState.dictOrder === 'shuffle' ? shuffleArray(pool) : pool;
  wtState.dictDeckKey = key;
  wtState.dictIdx = 0;
  wtState.dictFeedback = null;
  return wtState.dictDeck;
}

// ---------- Normalization & Grading ----------
function normEng(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildDictCandidates(enRaw) {
  const raw = String(enRaw || '').trim();
  const cands = new Set();
  const add = (s) => {
    const n = normEng(s).replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim();
    if (n) cands.add(n);
    const nh = n.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
    if (nh) cands.add(nh);
  };
  add(raw);
  if (raw.includes('/')) raw.split('/').forEach((p) => add(p));
  if (raw.includes('...')) add(raw.replace(/\s*\.\.\.\s*/g, ' '));
  return Array.from(cands);
}

function gradeCloze(userInput, targetCloze, extraVocabEn = '') {
  const u = normEng(userInput);
  const t = normEng(targetCloze);
  if (!u) return { ok: false, empty: true };
  if (u === t || u.replace(/-/g, ' ') === t.replace(/-/g, ' ')) return { ok: true, exact: true };

  const stripArt = (x) => x.replace(/^(?:the|a|an)\s+/i, '');
  if (stripArt(u) === stripArt(t)) return { ok: true, exact: false };

  if (extraVocabEn) {
    const uNoHyphen = u.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
    const baseCands = buildDictCandidates(extraVocabEn);
    if (baseCands.includes(u) || baseCands.includes(uNoHyphen)) {
      return { ok: true, exact: false, inflectionNote: targetCloze };
    }
    const stem = (w) => w.replace(/(?:ing|ied|ies|es|ed|ly|s|d)$/i, '');
    if (!u.includes(' ') && !t.includes(' ') && u.length >= 4 && stem(u) === stem(t)) {
      return { ok: true, exact: false, inflectionNote: targetCloze };
    }
  }
  return { ok: false, exact: false };
}

function extractKeyTokens(item) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were', 'has', 'have', 'can', 'will', 'not', 'but', 'its', 'our', 'their', 'more', 'most', 'very', 'than', 'also']);
  const tokens = [];
  for (const ch of item.chunks || []) {
    normEng(ch.en).split(/\s+/).forEach((w) => {
      if (w.length >= 4 && !stop.has(w) && !tokens.includes(w)) tokens.push(w);
    });
  }
  normEng(item.targetSpan || item.cloze).split(/\s+/).forEach((w) => {
    if (w.length >= 4 && !stop.has(w) && !tokens.includes(w)) tokens.push(w);
  });
  return tokens.slice(0, 6);
}

function checkTargetWordHit(userNorm, item) {
  if (!item.vocabEn && !item.targetSpan) return null;
  const cands = [];
  if (item.targetSpan) cands.push(normEng(item.targetSpan));
  if (item.vocabEn) cands.push(...buildDictCandidates(item.vocabEn));
  for (const c of cands) {
    if (!c) continue;
    if (userNorm.includes(c) || userNorm.replace(/-/g, ' ').includes(c.replace(/-/g, ' '))) return true;
    const parts = c.split(/\s+/).filter((w) => w.length >= 4);
    if (parts.length && parts.every((w) => userNorm.includes(w.slice(0, Math.max(4, w.length - 2))))) return true;
  }
  return false;
}

function gradeFullEn(userInput, item) {
  const u = normEng(userInput);
  if (!u) return { ok: false, empty: true, hits: [], missing: [], total: 0, targetHit: null };
  const keys = extractKeyTokens(item);
  const hits = keys.filter((k) => {
    const stem = k.length > 5 ? k.slice(0, k.length - 2) : k;
    return u.includes(k) || (stem.length >= 4 && u.includes(stem));
  });
  const targetHit = wtState.w2sSession ? checkTargetWordHit(u, item) : null;
  const ratio = keys.length ? hits.length / keys.length : 1;
  return {
    ok: targetHit === true ? true : ratio >= 0.45,
    hits,
    missing: keys.filter((k) => !hits.includes(k)),
    total: keys.length,
    targetHit
  };
}

function gradeDictItem(userInput, item) {
  const u = normEng(userInput).replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim();
  if (!u) return { ok: false, empty: true };
  const uNoHyphen = u.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const cands = buildDictCandidates(item.en);
  if (cands.includes(u) || cands.includes(uNoHyphen)) return { ok: true };
  if (item.en.includes('...')) {
    const pat = item.en
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\.\\\.\\\./g, '.+');
    try {
      if (new RegExp(`^${pat}$`).test(userInput.trim().toLowerCase())) return { ok: true };
    } catch (e) {}
  }
  return { ok: false };
}

function buildClozeHint(cloze) {
  return String(cloze || '')
    .trim()
    .split(/\s+/)
    .map((w) => {
      const m = w.match(/^([A-Za-z]+)([^A-Za-z]*)$/);
      if (!m) return w;
      const letters = m[1];
      const tail = m[2] || '';
      if (letters.length <= 2) return `${letters[0]}_${tail}`;
      return `${letters[0]}${'·'.repeat(Math.min(letters.length - 1, 5))}(${letters.length})${tail}`;
    })
    .join(' ');
}

function getEn2ZhOptions(item) {
  if (wtState.en2zhOptsMap[item.id]) return wtState.en2zhOptsMap[item.id];
  const tr = item.en2zhTrap || {};
  const opts = [
    { text: tr.natural || item.zh, kind: 'natural' },
    { text: tr.stiff, kind: 'stiff' }
  ];
  const extras = Array.isArray(tr.wrongOpts) ? tr.wrongOpts.slice(0, 2) : [];
  extras.forEach((txt) => opts.push({ text: txt, kind: 'wrong' }));
  const shuffled = shuffleArray(opts.filter((o) => o.text));
  wtState.en2zhOptsMap[item.id] = shuffled;
  return shuffled;
}

// No-op stub kept for router compatibility (audio intentionally removed from writing/translation view)
export function stopCet6WtPlayer() {}

// ---------- Render Sub-Components ----------
function renderPointsSection(points) {
  if (!Array.isArray(points) || !points.length) return '';
  return `
    <div class="wt-section-label">${uiIcon('book', 13)} 延伸知识点精讲</div>
    <div class="wt-points-list">
      ${points.map((pt) => {
        const cls = POINT_TYPE_CLS[pt.type] || 'pt-vocab';
        return `
          <div class="wt-point-card">
            <div class="wt-point-head">
              <span class="wt-point-badge ${cls}">${esc(pt.type || '知识点')}</span>
              <span class="wt-point-title">${esc(pt.title || '')}</span>
            </div>
            <div class="wt-point-detail">${esc(pt.detail || '')}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderAiGradeCard(item, dir, userText) {
  const aiKey = aiStateKey(item, dir);
  const aiState = wtState.aiGrades[aiKey] || null;
  const aiStatus = getAiStatus();
  const chats = wtState.aiChats[aiKey] || [];
  const askLoading = !!wtState.aiAskLoading[aiKey];

  if (!aiStatus.ready) {
    return `
      <div class="wt-ai-card wt-ai-unconfigured">
        <div class="wt-ai-head">
          <span class="wt-ai-title">${uiIcon('sparkles', 15)} AI 老师逐句批改与教学</span>
          <button class="btn btn-xs btn-primary" type="button" data-action="nav" data-to="settings">去配置 DeepSeek Key ${uiIcon('arrow-right', 12)}</button>
        </div>
        <div class="muted small">配置后可智能判断「译法不同但正确」，针对你的原句逐点纠错、按六级 15 分制估分，并支持当前句子内直接追问。</div>
      </div>
    `;
  }

  if (!aiState) {
    if (!userText || !userText.trim()) return '';
    return `
      <div class="wt-ai-card wt-ai-cta-box">
        <div class="wt-ai-head">
          <span class="wt-ai-title">${uiIcon('sparkles', 15)} AI 老师逐句批改（${esc(aiStatus.model)}）</span>
          <button class="btn btn-sm btn-primary" type="button" data-action="wt-ai-grade">${uiIcon('sparkles', 13)} 请 AI 老师批改我的译文</button>
        </div>
        <div class="muted small">会结合你的原句判断“换种说法是否算对”、定位具体语法/翻译腔问题并讲透知识点。</div>
      </div>
    `;
  }

  if (aiState.status === 'loading') {
    return `
      <div class="wt-ai-card wt-ai-loading">
        <div class="wt-ai-head">
          <span class="wt-ai-title">${uiIcon('sparkles', 15)} AI 老师正在逐句批改你的译文并拆解知识点…</span>
        </div>
        <div class="muted small">正在评估语义准确度、语法/搭配细节与六级得分点，通常只需 2–4 秒。</div>
      </div>
    `;
  }

  if (aiState.status === 'error') {
    return `
      <div class="wt-ai-card wt-ai-err">
        <div class="wt-ai-head">
          <span class="wt-ai-title">${uiIcon('alert-triangle', 15)} AI 批改失败</span>
          <button class="btn btn-xs btn-primary" type="button" data-action="wt-ai-grade">重试批改</button>
        </div>
        <div class="small">${esc(aiState.error || '请求失败，请检查网络或 API Key')}</div>
      </div>
    `;
  }

  const d = aiState.data || {};
  const vCls = d.verdict === 'correct' ? 'v-ok' : (d.verdict === 'wrong' ? 'v-bad' : 'v-mid');
  const issues = Array.isArray(d.issues) ? d.issues : [];

  return `
    <div class="wt-ai-card">
      <div class="wt-ai-head">
        <div class="wt-ai-verdict-row">
          <span class="wt-ai-verdict ${vCls}">${esc(d.verdictLabel || '批改完成')}</span>
          <span class="wt-ai-score"><b>${d.score}</b> / 15 分</span>
        </div>
        <button class="btn btn-xs" type="button" data-action="wt-ai-grade">${uiIcon('refresh', 12)} 重新批改</button>
      </div>

      ${d.summary ? `<div class="wt-ai-summary">${esc(d.summary)}</div>` : ''}

      ${issues.length ? `
        <div class="wt-section-label">${uiIcon('target', 13)} 逐点批改与知识点精讲</div>
        <div class="wt-ai-issues">
          ${issues.map((iss) => {
            const icls = AI_ISSUE_CLS[iss.type] || 'ai-iss-blue';
            return `
              <div class="wt-ai-issue">
                <div class="wt-ai-issue-top">
                  <span class="wt-ai-iss-badge ${icls}">${esc(iss.type)}</span>
                  ${iss.excerpt ? `<span class="wt-ai-excerpt">${esc(iss.excerpt)}</span>` : ''}
                  ${iss.excerpt && iss.fix ? `<span class="wt-ai-arrow">→</span>` : ''}
                  ${iss.fix ? `<span class="wt-ai-fix">${esc(iss.fix)}</span>` : ''}
                </div>
                ${iss.rule ? `<div class="wt-ai-rule">${esc(iss.rule)}</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      ${d.polished ? `
        <div class="wt-ai-polished">
          <div class="wt-section-label" style="margin-top:0">${uiIcon('sparkles', 12)} 基于你原句的最小改动提分版</div>
          <div class="wt-ai-polished-txt">${esc(d.polished)}</div>
          ${d.whyBetter ? `<div class="wt-ai-why">${esc(d.whyBetter)}</div>` : ''}
        </div>
      ` : ''}

      <div class="wt-ai-qa">
        <div class="wt-section-label" style="margin-top:0">${uiIcon('message', 13)} 还有疑问？直接追问 AI 老师</div>
        <div class="wt-ai-quick-row">
          ${AI_QUICK_QUESTIONS.map((q) => `
            <button class="wt-ai-quick" type="button" data-action="wt-ai-quick-ask" data-q="${esc(q)}" ${askLoading ? 'disabled' : ''}>${esc(q)}</button>
          `).join('')}
        </div>
        ${chats.length ? `
          <div class="wt-ai-thread">
            ${chats.map((m) => `
              <div class="wt-ai-msg ${m.role === 'user' ? 'is-user' : 'is-ai'}">
                <span class="wt-ai-msg-role">${m.role === 'user' ? '我' : 'AI'}</span>
                <div class="wt-ai-msg-body">${esc(m.text)}</div>
              </div>
            `).join('')}
            ${askLoading ? `<div class="wt-ai-msg is-ai"><span class="wt-ai-msg-role">AI</span><div class="wt-ai-msg-body muted">正在思考解答…</div></div>` : ''}
          </div>
        ` : (askLoading ? `<div class="wt-ai-thread"><div class="wt-ai-msg is-ai"><span class="wt-ai-msg-role">AI</span><div class="wt-ai-msg-body muted">正在思考解答…</div></div></div>` : '')}
        <div class="wt-ai-ask-row">
          <input class="wt-ai-ask-in" id="wtAiAskInput" type="text" placeholder="例如：这里能用 because 吗？换这个词会扣分吗？" ${askLoading ? 'disabled' : ''}>
          <button class="btn btn-sm btn-primary" type="button" data-action="wt-ai-ask" ${askLoading ? 'disabled' : ''}>${askLoading ? '回复中…' : '发送追问'}</button>
        </div>
      </div>
    </div>
  `;
}

function renderTakeawayCard(item, dir) {
  const saved = isSaved(item.id);
  const up = item.upgrade || {};
  const tr = item.en2zhTrap || {};
  const chunks = Array.isArray(item.chunks) ? item.chunks : [];

  return `
    <div class="wt-takeaway">
      <div class="wt-takeaway-head">
        <span class="wt-takeaway-title">${uiIcon('sparkles', 15)} 做完必学 · ${dir === 'en2zh' ? '去翻译腔与深度精讲' : '高分升级与深度精讲'}</span>
        <button class="btn btn-xs ${saved ? 'wt-star-btn on' : 'wt-star-btn'}" type="button" data-action="wt-toggle-save" data-id="${esc(item.id)}">
          ${uiIcon(saved ? 'star-fill' : 'star', 13)} ${saved ? '已收藏金句' : '收藏进金句本'}
        </button>
      </div>

      ${dir === 'zh2en' ? `
        <div class="wt-upgrade-box">
          <div class="wt-up-row">
            <span class="wt-up-badge plain">普通表达</span>
            <span class="wt-up-text plain">${esc(up.plain || '')}</span>
          </div>
          <div class="wt-up-arrow" aria-hidden="true">${uiIcon('arrow-right', 14)}</div>
          <div class="wt-up-row">
            <span class="wt-up-badge pro">六级高分</span>
            <span class="wt-up-text pro">${esc(up.pro || '')}</span>
          </div>
          ${up.why ? `<div class="wt-up-why">${esc(up.why)}</div>` : ''}
        </div>
      ` : `
        <div class="wt-upgrade-box">
          <div class="wt-up-row">
            <span class="wt-up-badge plain">直译翻译腔</span>
            <span class="wt-up-text plain">${esc(tr.stiff || '')}</span>
          </div>
          <div class="wt-up-arrow" aria-hidden="true">${uiIcon('arrow-right', 14)}</div>
          <div class="wt-up-row">
            <span class="wt-up-badge pro">地道中文</span>
            <span class="wt-up-text pro">${esc(tr.natural || item.zh)}</span>
          </div>
          ${tr.tip ? `<div class="wt-up-why">${uiIcon('lightbulb', 13)} ${esc(tr.tip)}</div>` : ''}
        </div>
      `}

      ${renderPointsSection(item.points)}

      ${chunks.length ? `
        <div class="wt-section-label">核心表达语块</div>
        <div class="wt-chunks">
          ${chunks.map((c) => `
            <span class="wt-chunk-pill">
              <span class="wt-chunk-en">${esc(c.en)}</span>
              <span class="wt-chunk-zh">${esc(c.zh)}</span>
            </span>
          `).join('')}
        </div>
      ` : ''}

      <div class="wt-meta-grid">
        ${item.frame ? `
          <div class="wt-meta-box">
            <div class="wt-section-label">${uiIcon('layers', 13)} 万能套用模板</div>
            <div class="wt-frame-text">${esc(item.frame)}</div>
          </div>
        ` : ''}
        ${item.note ? `
          <div class="wt-meta-box">
            <div class="wt-section-label">${uiIcon('lightbulb', 13)} 考点小结</div>
            <div class="wt-note-text">${esc(item.note)}</div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function renderW2sBanner() {
  const s = wtState.w2sSession;
  if (!s) return '';
  return `
    <div class="wt-w2s-banner">
      <div class="wt-w2s-banner-info">
        <div class="wt-w2s-banner-title">${uiIcon('link', 14)} 词→句联动整句特训：${esc(s.label)}（共 ${s.items.length} 词）</div>
        <div class="muted small">切换下方「汉译英 / 英译汉」即可用同一批词双向整句练习。</div>
      </div>
      <div class="wt-w2s-banner-ops">
        ${wtState.dir === 'zh2en' ? `
          <button class="btn btn-xs" type="button" data-action="wt-w2s-toggle-en">
            ${uiIcon(s.hideTargetEn ? 'eye' : 'eye-off', 13)} ${s.hideTargetEn ? '显示目标英文' : '隐藏目标英文'}
          </button>
        ` : ''}
        <button class="btn btn-xs" type="button" data-action="wt-w2s-back">${uiIcon('arrow-left', 13)} 返回词表</button>
        <button class="btn btn-xs" type="button" data-action="wt-w2s-exit">${uiIcon('x', 13)} 退出联动</button>
      </div>
    </div>
  `;
}

function renderDirectionBar() {
  return `
    <div class="wt-dir-bar">
      <div class="seg wt-dir-seg" role="group" aria-label="翻译方向">
        <button class="seg-btn ${wtState.dir === 'zh2en' ? 'active' : ''}" type="button" data-action="wt-dir" data-dir="zh2en">
          ${uiIcon('edit', 14)} 汉译英（中 → 英）
        </button>
        <button class="seg-btn ${wtState.dir === 'en2zh' ? 'active' : ''}" type="button" data-action="wt-dir" data-dir="en2zh">
          ${uiIcon('globe', 14)} 英译汉（英 → 中）
        </button>
      </div>
      <div class="wt-ctrl-right">
        <div class="seg seg-compact" title="默认整句翻译；也可切换辅助训练模式">
          ${wtState.dir === 'zh2en' ? `
            <button class="seg-btn ${wtState.zh2enMode === 'full' ? 'active' : ''}" type="button" data-action="wt-zmode" data-mode="full">整句翻译</button>
            <button class="seg-btn ${wtState.zh2enMode === 'cloze' ? 'active' : ''}" type="button" data-action="wt-zmode" data-mode="cloze">核心词挖空</button>
          ` : `
            <button class="seg-btn ${wtState.en2zhMode === 'full' ? 'active' : ''}" type="button" data-action="wt-emode" data-mode="full">整句翻译</button>
            <button class="seg-btn ${wtState.en2zhMode === 'choice' ? 'active' : ''}" type="button" data-action="wt-emode" data-mode="choice">四选一避坑</button>
          `}
        </div>
        <button class="btn btn-xs" type="button" data-action="wt-order">
          ${uiIcon('repeat', 13)} ${wtState.orderMode === 'shuffle' ? '已乱序' : '顺序'}
        </button>
        ${wtState.dir === 'zh2en' && wtState.zh2enMode === 'cloze' ? `
          <button class="btn btn-xs ${wtState.showHint ? 'wt-hint-on' : ''}" type="button" data-action="wt-toggle-hint">
            ${uiIcon('lightbulb', 13)} 提示${wtState.showHint ? '开' : '关'}
          </button>
        ` : ''}
      </div>
    </div>
  `;
}

function renderScopeBar(data) {
  const st = loadStats();
  const wrongCnt = Object.keys(st.wrong).length;
  const savedCnt = loadSaved().length;
  const themes = data.themes || [];
  const themeSentCnt = data.themeSentences || themes.reduce((a, t) => a + (t.items?.length || 0), 0);
  const activeTheme = !wtState.w2sSession ? themes.find((t) => t.id === wtState.themeId) : null;

  return `
    <div class="wt-scope-bar">
      <div class="wt-theme-pills" role="tablist" aria-label="写译主题筛选">
        ${themes.map((t) => `
          <button class="wt-pill ${!wtState.w2sSession && wtState.themeId === t.id ? 'active' : ''}" type="button" data-action="wt-theme" data-theme="${esc(t.id)}">
            ${esc(t.num)}. ${esc(t.shortTitle)}
          </button>
        `).join('')}
        <button class="wt-pill ${!wtState.w2sSession && wtState.themeId === '__all__' ? 'active' : ''}" type="button" data-action="wt-theme" data-theme="__all__">全部 (${themeSentCnt})</button>
        <button class="wt-pill ${!wtState.w2sSession && wtState.themeId === '__wrong__' ? 'active' : ''}" type="button" data-action="wt-theme" data-theme="__wrong__">待巩固 (${wrongCnt})</button>
        <button class="wt-pill ${!wtState.w2sSession && wtState.themeId === '__saved__' ? 'active' : ''}" type="button" data-action="wt-theme" data-theme="__saved__">金句 (${savedCnt})</button>
      </div>
      ${activeTheme && activeTheme.examTrend ? `
        <div class="wt-trend-banner">${uiIcon('target', 13)} <span>${esc(activeTheme.examTrend)}</span></div>
      ` : ''}
    </div>
  `;
}

function renderTargetWordPill(item, revealed, hideEn) {
  if (!item.vocabNum) return '';
  if (hideEn && !revealed) {
    return `<div class="wt-target-word-pill">${uiIcon('target', 13)} 本句目标词 <b>#${item.vocabNum}</b>：<span>${esc(item.vocabZh || '')}</span></div>`;
  }
  return `<div class="wt-target-word-pill revealed">${uiIcon('target', 13)} 本句目标词 <b>#${item.vocabNum}</b>：<code>${esc(item.vocabEn || '')}</code>（${esc(item.vocabZh || '')}）</div>`;
}

function renderPractice(data) {
  const deck = ensureDeck(data);
  const isZh2En = wtState.dir === 'zh2en';

  if (!deck.length) {
    return `
      ${renderW2sBanner()}
      ${renderScopeBar(data)}
      ${renderDirectionBar()}
      <div class="wt-card wt-empty">
        <div style="font-weight:750;margin-bottom:6px">${wtState.themeId === '__wrong__' ? '当前没有待巩固错句' : '当前筛选下暂无句子'}</div>
        <div class="muted small" style="margin-bottom:12px">切换其他主题，或到「800词真题词表」挑选词组发起整句翻译特训。</div>
        <button class="btn btn-primary btn-sm" type="button" data-action="wt-theme" data-theme="wt_1">回到主题 1 练习</button>
      </div>
    `;
  }

  const idx = Math.max(0, Math.min(wtState.idx, deck.length - 1));
  wtState.idx = idx;
  const item = deck[idx];
  const rKey = itemResultKey(item);
  const saved = isSaved(item.id);
  const pct = Math.round(((idx + 1) / deck.length) * 100);
  const isW2s = !!wtState.w2sSession;

  if (isZh2En) {
    const res = wtState.zh2enResult[rKey] || null;
    const isFull = wtState.zh2enMode === 'full';
    const hideTargetEn = isW2s ? !!wtState.w2sSession.hideTargetEn : false;

    let clozeHtml = '';
    if (!isFull) {
      const pos = item.en.indexOf(item.cloze);
      const before = pos >= 0 ? item.en.slice(0, pos) : item.en;
      const after = pos >= 0 ? item.en.slice(pos + item.cloze.length) : '';
      const blankLen = Math.max(10, Math.min(34, item.cloze.length + 3));
      if (res) {
        clozeHtml = `<p class="wt-en-sentence">${esc(before)}<span class="wt-cloze-ans ${res.ok ? 'ok' : 'bad'}">${esc(item.cloze)}</span>${esc(after)}</p>`;
      } else {
        clozeHtml = `
          <p class="wt-en-sentence wt-cloze-wrap">
            ${esc(before)}<input class="wt-cloze-input" id="wtClozeInput" type="text" autocomplete="off" spellcheck="false" style="width:${blankLen}ch" placeholder="${wtState.showHint ? esc(buildClozeHint(item.cloze)) : '填入目标表达'}" />${esc(after)}
          </p>
        `;
      }
    }

    return `
      ${renderW2sBanner()}
      ${renderScopeBar(data)}
      ${renderDirectionBar()}

      <div class="wt-card">
        <div class="wt-card-top">
          <div class="wt-card-badges">
            <span class="wt-badge-num">${idx + 1} / ${deck.length}</span>
            <span class="tag tag-blue">${esc(item.themeTitle || '')}</span>
            <span class="tag">${esc(item.tag)}</span>
          </div>
          <div class="wt-card-actions-top">
            <button class="btn btn-xs wt-star-btn ${saved ? 'on' : ''}" type="button" data-action="wt-toggle-save" data-id="${esc(item.id)}" title="收藏金句 (S)">${uiIcon(saved ? 'star-fill' : 'star', 13)} ${saved ? '已收藏' : '收藏'}</button>
          </div>
        </div>

        <div class="wt-progress"><div class="wt-progress-bar" style="width:${pct}%"></div></div>

        ${isW2s ? renderTargetWordPill(item, !!res, hideTargetEn) : ''}

        <div class="wt-prompt-label">${isFull ? '整句汉译英：请将下面这句中文完整翻译为地道六级英语' : '核心词挖空（辅助模式）：填入括号处高分英文表达'}</div>
        <div class="wt-zh-prompt">${esc(item.zh)}</div>

        ${isFull ? `
          ${!res ? `
            <textarea class="wt-textarea" id="wtFullInput" rows="3" placeholder="在这里写下你的完整英文译句（也可在脑中构思好，直接点「直接看范文与精讲」核对）…"></textarea>
            <div class="wt-btn-row">
              <button class="btn btn-primary" type="button" data-action="wt-check-full">提交对照与精讲</button>
              <button class="btn" type="button" data-action="wt-reveal-full">直接看范文与精讲</button>
            </div>
          ` : `
            ${res.input ? `<div class="wt-user-draft"><div class="wt-section-label">你的整句译文</div><div>${esc(res.input)}</div></div>` : ''}
            <div class="wt-result-banner ${res.ok ? 'ok' : 'info'}">
              <div class="wt-result-title">
                ${res.targetHit === true ? `目标词已成功写入句中 ✓` : (res.targetHit === false ? `提示：参考范文使用了目标词「${esc(item.targetSpan || item.vocabEn || '')}」` : (res.total ? `核心表达命中 ${res.hits.length} / ${res.total}` : '参考范文与延伸知识点已展开'))}
              </div>
              ${res.hits && res.hits.length ? `<div class="small">已命中：${res.hits.map((w) => `<span class="wt-hit-chip">${esc(w)}</span>`).join(' ')}</div>` : ''}
              ${res.missing && res.missing.length ? `<div class="small" style="margin-top:4px">建议留意：${res.missing.map((w) => `<span class="wt-miss-chip">${esc(w)}</span>`).join(' ')}</div>` : ''}
            </div>
            <div class="wt-ref-box">
              <div class="wt-section-label">六级高分参考整句</div>
              <div class="wt-en-sentence">${item.targetSpan ? highlightSpan(item.en, item.targetSpan) : esc(item.en)}</div>
            </div>
            ${renderAiGradeCard(item, 'zh2en', res.input || '')}
            ${renderTakeawayCard(item, 'zh2en')}
          `}
        ` : `
          ${clozeHtml}
          ${wtState.showHint && !res ? `<div class="wt-hint-line">${uiIcon('lightbulb', 13)} 提示：目标为 <b>${esc(item.cloze.trim().split(/\s+/).length)}</b> 个词（${esc(buildClozeHint(item.cloze))}）</div>` : ''}
          ${!res ? `
            <div class="wt-btn-row">
              <button class="btn btn-primary" type="button" data-action="wt-check-cloze">核对答案 (Enter)</button>
              <button class="btn" type="button" data-action="wt-reveal-cloze">直接看范文与精讲</button>
            </div>
          ` : `
            <div class="wt-result-banner ${res.ok ? 'ok' : 'bad'}">
              <div class="wt-result-title">${res.ok ? (res.inflectionNote ? `回答正确！目标词命中（句中规范形式为「${esc(res.inflectionNote)}」）` : '回答正确！表达精准地道') : `再记一遍：参考表达为「${esc(item.cloze)}」`}</div>
              ${!res.ok && res.input ? `<div class="small">你的作答：<code>${esc(res.input)}</code></div>` : ''}
            </div>
            ${renderTakeawayCard(item, 'zh2en')}
          `}
        `}

        <div class="wt-nav-row">
          <button class="btn btn-sm" type="button" data-action="wt-prev" ${idx === 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 14)} 上一句</button>
          <span class="muted small">第 ${idx + 1} / ${deck.length} 句</span>
          <button class="btn btn-sm btn-primary" type="button" data-action="wt-next" ${idx >= deck.length - 1 ? 'disabled' : ''}>下一句 ${uiIcon('chevron-right', 14)}</button>
        </div>
      </div>
    `;
  }

  // EN -> ZH
  const res = wtState.en2zhResult[rKey] || null;
  const isFull = wtState.en2zhMode === 'full';
  const opts = isFull ? [] : getEn2ZhOptions(item);

  return `
    ${renderW2sBanner()}
    ${renderScopeBar(data)}
    ${renderDirectionBar()}

    <div class="wt-card">
      <div class="wt-card-top">
        <div class="wt-card-badges">
          <span class="wt-badge-num">${idx + 1} / ${deck.length}</span>
          <span class="tag tag-blue">${esc(item.themeTitle || '')}</span>
          <span class="tag">${esc(item.tag)}</span>
        </div>
        <div class="wt-card-actions-top">
          <button class="btn btn-xs wt-star-btn ${saved ? 'on' : ''}" type="button" data-action="wt-toggle-save" data-id="${esc(item.id)}" title="收藏金句 (S)">${uiIcon(saved ? 'star-fill' : 'star', 13)} ${saved ? '已收藏' : '收藏'}</button>
        </div>
      </div>

      <div class="wt-progress"><div class="wt-progress-bar" style="width:${pct}%"></div></div>

      ${isW2s ? renderTargetWordPill(item, true, false) : ''}

      <div class="wt-prompt-label">${isFull ? '整句英译汉：请将下面这句英文完整意译为自然流畅的中文' : '四选一避坑（辅助模式）：选出最地道、最无翻译腔的中文译文'}</div>
      <div class="wt-en-prompt">${item.targetSpan ? highlightSpan(item.en, item.targetSpan) : esc(item.en)}</div>

      ${isFull ? `
        ${!res ? `
          <textarea class="wt-textarea" id="wtEn2ZhInput" rows="3" placeholder="在这里写下你的完整中文译文，注意拆句与语序调整，避免逐字硬译…"></textarea>
          <div class="wt-btn-row">
            <button class="btn btn-primary" type="button" data-action="wt-check-en2zh-full">提交对照与精讲</button>
            <button class="btn" type="button" data-action="wt-reveal-en2zh-full">直接看地道译文</button>
          </div>
        ` : `
          ${res.input ? `<div class="wt-user-draft"><div class="wt-section-label">你的中文译文</div><div>${esc(res.input)}</div></div>` : ''}
          <div class="wt-ref-box">
            <div class="wt-section-label">参考地道中文译文</div>
            <div class="wt-zh-ref">${esc((item.en2zhTrap && item.en2zhTrap.natural) || item.zh)}</div>
          </div>
          ${renderAiGradeCard(item, 'en2zh', res.input || '')}
          ${renderTakeawayCard(item, 'en2zh')}
        `}
      ` : `
        <div class="wt-opt-list">
          ${opts.map((opt, oi) => {
            let cls = 'wt-opt';
            let tagHtml = '';
            if (res) {
              if (opt.kind === 'natural') { cls += ' is-correct'; tagHtml = '<span class="wt-opt-tag ok">地道佳译</span>'; }
              else if (res.picked === oi) {
                cls += ' is-wrong';
                tagHtml = opt.kind === 'stiff'
                  ? '<span class="wt-opt-tag bad">翻译腔陷阱</span>'
                  : '<span class="wt-opt-tag bad">逻辑有误</span>';
              } else if (opt.kind === 'stiff') {
                tagHtml = '<span class="wt-opt-tag warn">翻译腔</span>';
              }
            }
            return `
              <button class="${cls}" type="button" data-action="wt-pick-en2zh" data-idx="${oi}" ${res ? 'disabled' : ''}>
                <span class="wt-opt-letter">${String.fromCharCode(65 + oi)}</span>
                <span class="wt-opt-text">${esc(opt.text)}</span>
                ${tagHtml}
              </button>
            `;
          }).join('')}
        </div>
        ${res ? `
          <div class="wt-result-banner ${res.ok ? 'ok' : 'bad'}">
            <div class="wt-result-title">${res.ok ? '判断准确！成功避开直译翻译腔' : (res.pickedKind === 'stiff' ? '踩到了直译翻译腔陷阱，对照下方精讲升级语感' : '理解有偏差，看看地道译法与知识点')}</div>
          </div>
          ${renderTakeawayCard(item, 'en2zh')}
        ` : ''}
      `}

      <div class="wt-nav-row">
        <button class="btn btn-sm" type="button" data-action="wt-prev" ${idx === 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 14)} 上一句</button>
        <span class="muted small">第 ${idx + 1} / ${deck.length} 句</span>
        <button class="btn btn-sm btn-primary" type="button" data-action="wt-next" ${idx >= deck.length - 1 ? 'disabled' : ''}>下一句 ${uiIcon('chevron-right', 14)}</button>
      </div>
    </div>
  `;
}

function renderInlineSentenceBlock(data, item) {
  if (!item || !item.sentId) return '';
  const sent = getSentenceById(data, item.sentId);
  if (!sent) return '';
  return `
    <div class="wt-inline-sent">
      <div class="wt-inline-sent-head">
        <span class="wt-inline-sent-label">${uiIcon('link', 13)} 对应六级例句（#${item.num}）</span>
        <div class="wt-card-actions-top">
          <button class="btn btn-xs btn-primary" type="button" data-action="wt-launch-single-w2s" data-num="${item.num}" data-dir="zh2en">整句汉译英</button>
          <button class="btn btn-xs" type="button" data-action="wt-launch-single-w2s" data-num="${item.num}" data-dir="en2zh">整句英译汉</button>
        </div>
      </div>
      <div class="wt-inline-sent-en">${highlightSpan(sent.en, item.span)}</div>
      <div class="wt-inline-sent-zh">${esc(sent.zh)}</div>
    </div>
  `;
}

function renderW2sActionBar(pool, ds) {
  const studiedCnt = wtState.sessionStudiedNums.length;
  const selectedCnt = Object.keys(wtState.selectedNums).filter((k) => wtState.selectedNums[k]).length;
  const wrongInPool = pool.filter((it) => ds.wrong[it.num]).length;

  return `
    <div class="wt-w2s-bar">
      <div class="wt-w2s-bar-info">
        <span class="wt-w2s-bar-title">${uiIcon('link', 15)} 词→句联动整句练习</span>
        <span class="muted small">本组 <b>${pool.length}</b> 词 · 800/800 已全量绑定六级单句${studiedCnt ? ` · 刚背过 <b>${studiedCnt}</b> 词` : ''}${selectedCnt ? ` · 已勾选 <b>${selectedCnt}</b> 词` : ''}</span>
      </div>
      <div class="wt-w2s-bar-btns">
        ${selectedCnt > 0 ? `
          <button class="btn btn-xs btn-primary" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="selected">用已选 ${selectedCnt} 词练汉译英</button>
          <button class="btn btn-xs" type="button" data-action="wt-launch-w2s" data-dir="en2zh" data-subset="selected">英译汉</button>
        ` : ''}
        ${studiedCnt > 0 ? `
          <button class="btn btn-xs btn-primary" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="studied">用刚背过的 ${studiedCnt} 词练整句</button>
        ` : ''}
        ${pool.length > 0 ? `
          <button class="btn btn-xs ${!selectedCnt && !studiedCnt ? 'btn-primary' : ''}" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="all">练本组 ${pool.length} 词汉译英</button>
          <button class="btn btn-xs" type="button" data-action="wt-launch-w2s" data-dir="en2zh" data-subset="all">练本组英译汉</button>
        ` : ''}
        ${wrongInPool > 0 ? `<button class="btn btn-xs wt-btn-warn" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="wrong">错词练句 (${wrongInPool})</button>` : ''}
      </div>
    </div>
  `;
}

function renderVocab800(data) {
  const mods = getDictModules(data);
  const allItems = getAllDictItems(data);
  const ds = loadDictStore();
  const wrongCnt = Object.keys(ds.wrong).length;
  const cet6Cnt = allItems.filter((x) => x.origin === 'cet6').length;
  const writingCnt = allItems.filter((x) => x.modGroup === 'writing').length;
  const transCnt = allItems.filter((x) => x.modGroup === 'translation').length;
  const okCnt = Object.values(ds.done).filter((x) => x.last).length;

  const scopeItems = getDictScopeItems(data);
  const pool = getDictPool(data);
  const deck = ensureDictDeck(data);
  const curLabel = getDictGroupLabel(data);
  const size = parseInt(wtState.dictGroupSize, 10) || 0;
  const maxGroups = size > 0 ? Math.max(1, Math.ceil(scopeItems.length / size)) : 1;

  const scopeBar = `
    <div class="wt-scope-bar">
      <div class="wt-theme-pills" role="tablist" aria-label="真题词表总分类">
        <button class="wt-pill ${wtState.dictScope === '__all__' ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="__all__">全部 (${allItems.length})</button>
        <button class="wt-pill ${wtState.dictScope === '__writing__' ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="__writing__">写作篇 (${writingCnt})</button>
        <button class="wt-pill ${wtState.dictScope === '__translation__' ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="__translation__">翻译篇 (${transCnt})</button>
        <button class="wt-pill ${wtState.dictScope === '__cet6__' ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="__cet6__">六级真题补录 (${cet6Cnt})</button>
        <button class="wt-pill ${wtState.dictScope === '__wrong__' ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="__wrong__">错词本 (${wrongCnt})</button>
      </div>
      <div class="wt-theme-pills" style="margin-top:6px" aria-label="10 大版块">
        ${mods.map((m) => `
          <button class="wt-pill wt-pill-sub ${wtState.dictScope === m.id ? 'active' : ''}" type="button" data-action="wt-dict-scope" data-scope="${esc(m.id)}">
            ${esc(m.short)} (${m.items.length})
          </button>
        `).join('')}
      </div>
      <div class="wt-size-bar">
        <div class="wt-size-left">
          <span class="muted small">每组词数：</span>
          <input class="wt-range-in" id="wtGroupSizeIn" type="number" min="1" max="800" value="${size > 0 ? size : ''}" placeholder="全部">
          <button class="btn btn-xs" type="button" data-action="wt-group-size-apply">应用</button>
          ${GROUP_SIZE_PRESETS.map((p) => `
            <button class="wt-pill wt-pill-sub ${size === p.val ? 'active' : ''}" type="button" data-action="wt-group-size" data-size="${p.val}">${p.label}</button>
          `).join('')}
        </div>
        ${size > 0 && scopeItems.length > size ? `
          <div class="wt-size-pager">
            <button class="btn btn-xs" type="button" data-action="wt-group-step" data-delta="-1" ${wtState.dictGroupIdx === 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 13)} 上一组</button>
            <span class="muted small">第 ${wtState.dictGroupIdx + 1}/${maxGroups} 组</span>
            <button class="btn btn-xs" type="button" data-action="wt-group-step" data-delta="1" ${wtState.dictGroupIdx >= maxGroups - 1 ? 'disabled' : ''}>下一组 ${uiIcon('chevron-right', 13)}</button>
          </div>
        ` : ''}
      </div>
    </div>
  `;

  const w2sBar = renderW2sActionBar(pool, ds);

  const ctrlBar = `
    <div class="wt-ctrl-row">
      <div class="seg seg-compact">
        <button class="seg-btn ${wtState.dictMode === 'list' ? 'active' : ''}" type="button" data-action="wt-dict-mode" data-mode="list">速览与勾选 (${pool.length})</button>
        <button class="seg-btn ${wtState.dictMode === 'quiz' ? 'active' : ''}" type="button" data-action="wt-dict-mode" data-mode="quiz">默写模式</button>
      </div>
      <div class="wt-ctrl-right">
        <span class="tag tag-green">已过关 ${okCnt}/800</span>
        ${wtState.dictMode === 'list' ? `
          <button class="btn btn-xs" type="button" data-action="wt-select-group">${uiIcon('check-square', 13)} 勾选本组</button>
          ${Object.keys(wtState.selectedNums).some((k) => wtState.selectedNums[k]) ? `<button class="btn btn-xs" type="button" data-action="wt-clear-select">清空勾选</button>` : ''}
          <button class="btn btn-xs" type="button" data-action="wt-dict-expand-all">${uiIcon(wtState.dictExpandAll ? 'eye-off' : 'eye', 13)} ${wtState.dictExpandAll ? '收起例句' : '展开例句'}</button>
        ` : `
          <button class="btn btn-xs" type="button" data-action="wt-dict-order">${uiIcon('repeat', 13)} ${wtState.dictOrder === 'shuffle' ? '已乱序' : '顺序'}</button>
          <button class="btn btn-xs ${wtState.dictHint ? 'wt-hint-on' : ''}" type="button" data-action="wt-dict-hint">${uiIcon('lightbulb', 13)} 提示${wtState.dictHint ? '开' : '关'}</button>
        `}
      </div>
    </div>
  `;

  if (wtState.dictMode === 'list') {
    const q = wtState.dictSearch.trim().toLowerCase();
    const filtered = q
      ? pool.filter((it) => it.en.toLowerCase().includes(q) || it.zh.toLowerCase().includes(q))
      : pool;
    return `
      ${scopeBar}
      ${w2sBar}
      ${ctrlBar}
      <div class="wt-card">
        <div class="wt-list-head">
          <div>
            <div style="font-weight:750">${esc(curLabel)}</div>
            <div class="muted small">勾选任意单词即可一键整句互译；点「例句」可直接预览绑定句子</div>
          </div>
          <input class="wt-search-in" id="wtDictSearch" type="search" value="${esc(wtState.dictSearch)}" placeholder="搜索英文或中文…">
        </div>
        ${filtered.length ? `
          <div class="wt-word-table">
            ${filtered.map((it) => {
              const st = ds.done[it.num];
              const isW = !!ds.wrong[it.num];
              const checked = !!wtState.selectedNums[it.num];
              const expanded = wtState.dictExpandAll || !!wtState.dictExpanded[it.num];
              const sent = expanded ? getSentenceById(data, it.sentId) : null;
              return `
                <div class="wt-word-item ${isW ? 'is-wrong' : (st && st.last ? 'is-ok' : '')} ${checked ? 'is-selected' : ''}">
                  <div class="wt-word-row">
                    <label class="wt-check-wrap" title="勾选加入整句练习">
                      <input class="wt-word-check" type="checkbox" data-num="${it.num}" ${checked ? 'checked' : ''}>
                      <span class="wt-word-num">#${it.num}</span>
                    </label>
                    <span class="wt-word-en">
                      ${esc(it.en)}
                      ${it.origin === 'cet6' ? '<span class="wt-origin-badge">真题</span>' : ''}
                    </span>
                    <span class="wt-word-zh">${esc(it.zh)}</span>
                    <span class="wt-word-ops">
                      ${isW ? '<span class="tag tag-red">错</span>' : (st && st.last ? '<span class="tag tag-green">✓</span>' : '')}
                      <button class="btn btn-xs wt-sent-toggle ${expanded ? 'on' : ''}" type="button" data-action="wt-dict-toggle-sent" data-num="${it.num}">${expanded ? '收起' : '例句'}</button>
                    </span>
                  </div>
                  ${expanded && sent ? `
                    <div class="wt-word-sent-exp">
                      <div class="wt-inline-sent-en">${highlightSpan(sent.en, it.span)}</div>
                      <div class="wt-inline-sent-zh">${esc(sent.zh)}</div>
                      <div class="wt-word-sent-ops">
                        <button class="btn btn-xs btn-primary" type="button" data-action="wt-launch-single-w2s" data-num="${it.num}" data-dir="zh2en">整句汉译英</button>
                        <button class="btn btn-xs" type="button" data-action="wt-launch-single-w2s" data-num="${it.num}" data-dir="en2zh">整句英译汉</button>
                      </div>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        ` : `<div class="wt-empty muted">没有匹配的词条</div>`}
      </div>
    `;
  }

  // Quiz mode
  if (!deck.length) {
    return `
      ${scopeBar}
      ${ctrlBar}
      <div class="wt-card wt-empty">
        <div style="font-weight:750;margin-bottom:6px">${wtState.dictScope === '__wrong__' ? '恭喜！错词本已经清空' : '当前版块暂无词条'}</div>
        <button class="btn btn-primary btn-sm" type="button" data-action="wt-dict-scope" data-scope="w1">回到 W1 论证衔接</button>
      </div>
    `;
  }

  const idx = Math.max(0, Math.min(wtState.dictIdx, deck.length - 1));
  wtState.dictIdx = idx;
  const item = deck[idx];
  const fb = wtState.dictFeedback;
  const pct = Math.round(((idx + 1) / deck.length) * 100);

  return `
    ${scopeBar}
    ${w2sBar}
    ${ctrlBar}
    <div class="wt-card wt-dict-card">
      <div class="wt-card-top">
        <div class="wt-card-badges">
          <span class="wt-badge-num">#${item.num} · ${idx + 1}/${deck.length}</span>
          <span class="tag tag-blue">${esc(item.modShort || '')}</span>
          ${item.origin === 'cet6' ? '<span class="wt-origin-badge">真题补录</span>' : ''}
          ${ds.wrong[item.num] ? '<span class="tag tag-red">曾答错</span>' : ''}
        </div>
        ${wtState.sessionStudiedNums.length ? `<button class="btn btn-xs btn-primary" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="studied">用刚背过的 ${wtState.sessionStudiedNums.length} 词练整句</button>` : ''}
      </div>
      <div class="wt-progress"><div class="wt-progress-bar" style="width:${pct}%"></div></div>

      <div class="wt-prompt-label">请默写对应的英文词 / 高频搭配：</div>
      <div class="wt-dict-zh">${esc(item.zh)}</div>
      ${wtState.dictHint && !fb ? `<div class="wt-hint-line">${uiIcon('lightbulb', 13)} 首字母提示：<b>${esc(buildClozeHint(item.en))}</b></div>` : ''}

      ${!fb ? `
        <input class="wt-dict-input" id="wtDictInput" type="text" autocomplete="off" spellcheck="false" placeholder="输入英文后按 Enter 核对">
        <div class="wt-btn-row" style="justify-content:center">
          <button class="btn btn-primary" type="button" data-action="wt-dict-check">核对拼写 (Enter)</button>
          <button class="btn" type="button" data-action="wt-dict-skip">不会，看答案</button>
        </div>
      ` : `
        <div class="wt-result-banner ${fb.ok ? 'ok' : 'bad'}">
          <div class="wt-result-title">${fb.ok ? '拼写正确！已标记过关' : '记住正确拼写（已加入错词本）'}</div>
          <div class="wt-dict-answer">${esc(item.en)}</div>
          ${!fb.ok && fb.input ? `<div class="small">你的输入：<code>${esc(fb.input)}</code></div>` : ''}
        </div>
        ${renderInlineSentenceBlock(data, item)}
        <div class="wt-btn-row" style="justify-content:center">
          <button class="btn btn-primary" type="button" data-action="wt-dict-next">下一词 (Enter) ${uiIcon('chevron-right', 14)}</button>
          ${wtState.sessionStudiedNums.length >= 2 ? `<button class="btn" type="button" data-action="wt-launch-w2s" data-dir="zh2en" data-subset="studied">拿这 ${wtState.sessionStudiedNums.length} 词练整句</button>` : ''}
        </div>
      `}

      <div class="wt-nav-row">
        <button class="btn btn-sm" type="button" data-action="wt-dict-prev" ${idx === 0 ? 'disabled' : ''}>${uiIcon('chevron-left', 14)} 上一词</button>
        <button class="btn btn-sm" type="button" data-action="wt-dict-reset-group">${uiIcon('refresh', 13)} 重置本组</button>
        <button class="btn btn-sm" type="button" data-action="wt-dict-next" ${idx >= deck.length - 1 ? 'disabled' : ''}>下一词 ${uiIcon('chevron-right', 14)}</button>
      </div>
    </div>
  `;
}

function renderSaved(data) {
  const savedIds = loadSaved();
  const map = getAllSentenceMap(data);
  const items = savedIds.map((id) => map[id]).filter(Boolean);
  const themeKeys = Array.from(new Set(items.map((it) => it.themeId)));
  const shown = wtState.savedFilter === '__all__'
    ? items
    : items.filter((it) => it.themeId === wtState.savedFilter);

  if (!items.length) {
    return `
      <div class="wt-card wt-empty">
        <div style="font-size:17px;font-weight:750;margin-bottom:6px">我的金句本还是空的</div>
        <div class="muted small" style="margin-bottom:14px">在「整句写译特训」中点击 <b>收藏进金句本</b>，高分表达、延伸知识点和万能模板都会汇总在这里。</div>
        <button class="btn btn-primary btn-sm" type="button" data-action="wt-tab" data-tab="practice">去练整句并收藏</button>
      </div>
    `;
  }

  return `
    <div class="wt-scope-bar">
      <div class="wt-saved-top">
        <div class="wt-theme-pills">
          <button class="wt-pill ${wtState.savedFilter === '__all__' ? 'active' : ''}" type="button" data-action="wt-saved-filter" data-theme="__all__">全部金句 (${items.length})</button>
          ${themeKeys.map((tid) => {
            const t = data.themes.find((x) => x.id === tid);
            const label = t ? t.shortTitle : (tid === 'vocab_ext' ? '真题例句' : tid);
            const cnt = items.filter((it) => it.themeId === tid).length;
            return `<button class="wt-pill ${wtState.savedFilter === tid ? 'active' : ''}" type="button" data-action="wt-saved-filter" data-theme="${esc(tid)}">${esc(label)} (${cnt})</button>`;
          }).join('')}
        </div>
        <div class="wt-card-actions-top">
          <button class="btn btn-primary btn-sm" type="button" data-action="wt-practice-saved" data-dir="zh2en">整句汉译英 (${items.length})</button>
          <button class="btn btn-sm" type="button" data-action="wt-practice-saved" data-dir="en2zh">英译汉</button>
        </div>
      </div>
    </div>

    <div class="wt-saved-list">
      ${shown.map((it) => `
        <div class="wt-card wt-saved-item">
          <div class="wt-card-top">
            <div class="wt-card-badges">
              <span class="tag tag-blue">${esc(it.themeTitle || '')}</span>
              <span class="tag">${esc(it.tag)}</span>
            </div>
            <div class="wt-card-actions-top">
              <button class="btn btn-xs wt-star-btn on" type="button" data-action="wt-toggle-save" data-id="${esc(it.id)}" title="取消收藏">${uiIcon('star-fill', 13)} 移出</button>
            </div>
          </div>
          <div class="wt-saved-zh">${esc(it.zh)}</div>
          <div class="wt-saved-en">${esc(it.en)}</div>
          <div class="wt-saved-meta">
            ${it.upgrade && it.upgrade.pro ? `<div><span class="wt-up-badge pro">升级</span> <b>${esc(it.upgrade.pro)}</b> <span class="muted small">← ${esc(it.upgrade.plain)}</span></div>` : ''}
            ${it.frame ? `<div class="muted small" style="margin-top:4px">${uiIcon('layers', 12)} 模板：${esc(it.frame)}</div>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

// ---------- Main Render ----------
export function renderCet6Wt() {
  const data = getData();
  if (!data) {
    return `
      <div class="page-head"><h1>六级写译特训</h1></div>
      <div class="wt-card wt-empty">写译数据尚未加载，请刷新页面后重试（<code>data/cet6_wt_data.js</code>）。</div>
    `;
  }
  const savedCnt = loadSaved().length;
  const st = loadStats();
  const zhDone = Object.keys(st.zh2en).length;
  const enDone = Object.keys(st.en2zh).length;
  const ds = loadDictStore();
  const dDone = Object.values(ds.done).filter((x) => x.last).length;
  const totalSents = data.totalSentences || 240;
  const totalVocab = data.totalVocab || 800;

  return `
    <div class="page-head wt-page-head">
      <div>
        <h1>六级写译特训 <span class="tag tag-blue">整句读写</span></h1>
        <p class="muted">基于 2016–2024 六级真题扩充至 <b>${totalVocab} 词（10 大版块）</b> · ${totalSents} 条独立单句全覆盖 · 默认整句中英互译 + 延伸知识点精讲。</p>
      </div>
      <div class="wt-head-stats">
        <span class="tag tag-green">汉译英 ${zhDone}/${totalSents}</span>
        <span class="tag tag-blue">英译汉 ${enDone}/${totalSents}</span>
        <span class="tag">词表 ${dDone}/${totalVocab}</span>
      </div>
    </div>

    <div class="wt-main-tabs" role="tablist" aria-label="六级写译板块">
      <button class="wt-main-tab ${wtState.tab === 'practice' ? 'active' : ''}" type="button" data-action="wt-tab" data-tab="practice">
        ${uiIcon('edit', 15)} <span>整句写译特训</span>
      </button>
      <button class="wt-main-tab ${wtState.tab === 'vocab800' ? 'active' : ''}" type="button" data-action="wt-tab" data-tab="vocab800">
        ${uiIcon('books', 15)} <span>800词真题词表</span>
      </button>
      <button class="wt-main-tab ${wtState.tab === 'saved' ? 'active' : ''}" type="button" data-action="wt-tab" data-tab="saved">
        ${uiIcon('star', 15)} <span>我的金句本${savedCnt ? ` (${savedCnt})` : ''}</span>
      </button>
    </div>

    <section class="wt-body">
      ${wtState.tab === 'practice' ? renderPractice(data) : ''}
      ${wtState.tab === 'vocab800' ? renderVocab800(data) : ''}
      ${wtState.tab === 'saved' ? renderSaved(data) : ''}
    </section>
  `;
}

// ---------- After Render ----------
export function afterCet6WtRender(rerender) {
  const searchEl = document.getElementById('wtDictSearch');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      wtState.dictSearch = searchEl.value;
      const pos = searchEl.selectionStart;
      rerender();
      const next = document.getElementById('wtDictSearch');
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch (e) {}
      }
    });
  }
  const sizeEl = document.getElementById('wtGroupSizeIn');
  if (sizeEl) {
    sizeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCustomGroupSize(rerender);
      }
    });
  }
  // Row checkbox toggles for free selection
  document.querySelectorAll('.wt-word-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      const num = chk.dataset.num;
      if (!num) return;
      if (chk.checked) wtState.selectedNums[num] = true;
      else delete wtState.selectedNums[num];
      rerender();
    });
  });
  const clozeEl = document.getElementById('wtClozeInput');
  if (clozeEl) {
    clozeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCloze(rerender);
      }
    });
  }
  const askEl = document.getElementById('wtAiAskInput');
  if (askEl) {
    askEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitAiAsk(rerender);
      }
    });
  }
  const dictEl = document.getElementById('wtDictInput');
  if (dictEl) {
    dictEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitDictCheck(rerender);
      }
    });
    if (!wtState.dictFeedback) {
      setTimeout(() => { try { dictEl.focus(); } catch (e) {} }, 20);
    }
  }
}

function applyCustomGroupSize(rerender) {
  const el = document.getElementById('wtGroupSizeIn');
  const raw = (el ? el.value : '').trim();
  const n = parseInt(raw, 10);
  wtState.dictGroupSize = (!raw || Number.isNaN(n) || n <= 0) ? 0 : Math.min(800, n);
  wtState.dictGroupIdx = 0;
  const data = getData();
  if (data) ensureDictDeck(data, true);
  rerender();
}

// ---------- Launch Word-to-Sentence Session ----------
function launchW2sSession(data, dir, subset, rerender) {
  const all = getAllDictItems(data);
  const pool = getDictPool(data);
  const ds = loadDictStore();
  let chosen = pool;
  let label = getDictGroupLabel(data);

  if (subset === 'wrong') {
    chosen = pool.filter((it) => ds.wrong[it.num]);
    label = `${label} · 错词`;
  } else if (subset === 'studied') {
    const studiedSet = new Set(wtState.sessionStudiedNums);
    chosen = all.filter((it) => studiedSet.has(it.num));
    label = `本轮刚背过的词`;
  } else if (subset === 'selected') {
    chosen = all.filter((it) => wtState.selectedNums[it.num]);
    label = `已勾选生词`;
  }

  const map = getAllSentenceMap(data);
  const items = chosen
    .filter((it) => it.sentId && map[it.sentId])
    .map((it) => ({
      vocabNum: it.num,
      vocabEn: it.en,
      vocabZh: it.zh,
      sentId: it.sentId,
      span: it.span
    }));
  if (!items.length) {
    toast('当前筛选下没有可练习的绑定例句', 'error');
    return;
  }

  wtState.w2sSession = {
    label,
    items,
    hideTargetEn: true
  };
  wtState.zh2enResult = {};
  wtState.en2zhResult = {};
  wtState.dir = dir === 'en2zh' ? 'en2zh' : 'zh2en';
  wtState.zh2enMode = 'full';   // Always default to whole-sentence translation!
  wtState.en2zhMode = 'full';
  wtState.tab = 'practice';
  ensureDeck(data, true);
  toast(`已开启整句联动：共 ${items.length} 词`, 'success');
  rerender();
}

// ---------- AI Grading & Follow-Up Q&A ----------
async function runAiGrade(item, dir, userText, rerender) {
  if (!item || !userText || !userText.trim()) return;
  const aiKey = aiStateKey(item, dir);
  wtState.aiGrades[aiKey] = { status: 'loading', userText };
  rerender();
  try {
    const result = await gradeTranslation({
      dir,
      zh: item.zh,
      en: item.en,
      userText: userText.trim(),
      targetWord: item.vocabEn ? `${item.vocabEn}（${item.vocabZh || ''}）` : '',
      refNote: item.note || ''
    });
    wtState.aiGrades[aiKey] = { status: 'done', data: result, userText };
    rerender();
  } catch (err) {
    wtState.aiGrades[aiKey] = { status: 'error', error: err.message || String(err), userText };
    rerender();
  }
}

async function submitAiAsk(rerender, presetQuestion = '') {
  const data = getData();
  if (!data) return;
  const deck = ensureDeck(data);
  const item = deck[wtState.idx];
  if (!item) return;
  const dir = wtState.dir;
  const aiKey = aiStateKey(item, dir);
  if (wtState.aiAskLoading[aiKey]) return;

  const inp = document.getElementById('wtAiAskInput');
  const question = (presetQuestion || (inp ? inp.value : '')).trim();
  if (!question) {
    toast('先输入想追问的问题');
    if (inp) inp.focus();
    return;
  }
  const aiState = wtState.aiGrades[aiKey];
  const history = wtState.aiChats[aiKey] ? wtState.aiChats[aiKey].slice() : [];
  if (!wtState.aiChats[aiKey]) wtState.aiChats[aiKey] = [];
  wtState.aiChats[aiKey].push({ role: 'user', text: question });
  wtState.aiAskLoading[aiKey] = true;
  rerender();

  try {
    const reply = await askAiFollowup({
      dir,
      zh: item.zh,
      en: item.en,
      userText: aiState ? aiState.userText : '',
      gradeResult: aiState && aiState.status === 'done' ? aiState.data : null,
      history,
      question
    });
    wtState.aiChats[aiKey].push({ role: 'assistant', text: reply });
  } catch (err) {
    wtState.aiChats[aiKey].push({ role: 'assistant', text: `回复失败：${err.message || String(err)}` });
  } finally {
    wtState.aiAskLoading[aiKey] = false;
    rerender();
  }
}

// ---------- Grading Actions ----------
function submitCloze(rerender) {
  const data = getData();
  const deck = ensureDeck(data);
  const item = deck[wtState.idx];
  if (!item) return;
  const inp = document.getElementById('wtClozeInput');
  const val = (inp ? inp.value : '').trim();
  const res = gradeCloze(val, item.cloze, wtState.w2sSession ? item.vocabEn : '');
  if (res.empty) {
    toast('先填入目标英文再核对，或点击「直接看范文与精讲」', 'error');
    if (inp) inp.focus();
    return;
  }
  wtState.zh2enResult[itemResultKey(item)] = {
    mode: 'cloze',
    input: val,
    ok: res.ok,
    inflectionNote: res.inflectionNote || ''
  };
  recordSentenceStat('zh2en', item.id, res.ok);
  rerender();
}

function submitFullZh2En(rerender) {
  const data = getData();
  const deck = ensureDeck(data);
  const item = deck[wtState.idx];
  if (!item) return;
  const inp = document.getElementById('wtFullInput');
  const val = (inp ? inp.value : '').trim();
  const res = gradeFullEn(val, item);
  wtState.zh2enResult[itemResultKey(item)] = { mode: 'full', input: val, ...res };
  recordSentenceStat('zh2en', item.id, !res.empty && res.ok);
  rerender();
  if (val && getAiStatus().ready && getAiConfig().autoGrade) {
    runAiGrade(item, 'zh2en', val, rerender);
  }
}

function submitDictCheck(rerender) {
  const data = getData();
  const deck = ensureDictDeck(data);
  const item = deck[wtState.dictIdx];
  if (!item) return;
  const inp = document.getElementById('wtDictInput');
  const val = (inp ? inp.value : '').trim();
  const res = gradeDictItem(val, item);
  if (res.empty) {
    toast('请输入英文拼写，或点「不会，看答案」');
    if (inp) inp.focus();
    return;
  }
  wtState.dictFeedback = { input: val, ok: res.ok, item };
  recordDictResult(item.num, res.ok);
  rerender();
}

// ---------- Action Dispatch ----------
export function handleCet6WtAction(action, el, rerender) {
  if (!action || !action.startsWith('wt-')) return false;
  const data = getData();
  if (!data) return true;

  switch (action) {
    case 'wt-tab':
      wtState.tab = el.dataset.tab || 'practice';
      if (wtState.tab === 'practice' && !wtState.w2sSession && wtState.themeId === '__saved__' && !loadSaved().length) {
        wtState.themeId = 'wt_1';
      }
      rerender();
      return true;
    case 'wt-dir':
      wtState.dir = el.dataset.dir === 'en2zh' ? 'en2zh' : 'zh2en';
      rerender();
      return true;
    case 'wt-theme':
      wtState.w2sSession = null;
      wtState.themeId = el.dataset.theme || 'wt_1';
      ensureDeck(data, true);
      rerender();
      return true;
    case 'wt-zmode':
      wtState.zh2enMode = el.dataset.mode === 'cloze' ? 'cloze' : 'full';
      rerender();
      return true;
    case 'wt-emode':
      wtState.en2zhMode = el.dataset.mode === 'choice' ? 'choice' : 'full';
      rerender();
      return true;
    case 'wt-order':
      wtState.orderMode = wtState.orderMode === 'shuffle' ? 'original' : 'shuffle';
      ensureDeck(data, true);
      rerender();
      return true;
    case 'wt-toggle-hint':
      wtState.showHint = !wtState.showHint;
      rerender();
      return true;
    case 'wt-toggle-save': {
      const id = el.dataset.id;
      if (!id) return true;
      const added = toggleSavedId(id);
      toast(added ? '已收藏进金句本 ⭐' : '已从金句本移除', added ? 'success' : undefined);
      rerender();
      return true;
    }
    case 'wt-check-cloze':
      submitCloze(rerender);
      return true;
    case 'wt-reveal-cloze': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (item) {
        wtState.zh2enResult[itemResultKey(item)] = { mode: 'cloze', input: '', ok: false };
        rerender();
      }
      return true;
    }
    case 'wt-check-full':
      submitFullZh2En(rerender);
      return true;
    case 'wt-reveal-full': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (item) {
        wtState.zh2enResult[itemResultKey(item)] = { mode: 'full', input: '', ok: false, hits: [], missing: [], total: 0, targetHit: null };
        rerender();
      }
      return true;
    }
    case 'wt-pick-en2zh': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (!item || wtState.en2zhResult[itemResultKey(item)]) return true;
      const oi = parseInt(el.dataset.idx || '0', 10);
      const opts = getEn2ZhOptions(item);
      const chosen = opts[oi];
      if (!chosen) return true;
      const ok = chosen.kind === 'natural';
      wtState.en2zhResult[itemResultKey(item)] = { mode: 'choice', picked: oi, pickedKind: chosen.kind, ok };
      recordSentenceStat('en2zh', item.id, ok);
      rerender();
      return true;
    }
    case 'wt-check-en2zh-full': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (!item) return true;
      const inp = document.getElementById('wtEn2ZhInput');
      const val = (inp ? inp.value : '').trim();
      wtState.en2zhResult[itemResultKey(item)] = { mode: 'full', input: val, ok: !!val };
      recordSentenceStat('en2zh', item.id, !!val);
      rerender();
      if (val && getAiStatus().ready && getAiConfig().autoGrade) {
        runAiGrade(item, 'en2zh', val, rerender);
      }
      return true;
    }
    case 'wt-ai-grade': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (!item) return true;
      const dir = wtState.dir;
      const rKey = itemResultKey(item);
      const res = dir === 'en2zh' ? wtState.en2zhResult[rKey] : wtState.zh2enResult[rKey];
      const userText = (res && res.input) || '';
      if (!userText.trim()) {
        toast('先输入你的译文，再请 AI 老师批改');
        return true;
      }
      runAiGrade(item, dir, userText, rerender);
      return true;
    }
    case 'wt-ai-ask':
      submitAiAsk(rerender);
      return true;
    case 'wt-ai-quick-ask':
      submitAiAsk(rerender, el.dataset.q || '');
      return true;
    case 'wt-reveal-en2zh-full': {
      const deck = ensureDeck(data);
      const item = deck[wtState.idx];
      if (!item) return true;
      wtState.en2zhResult[itemResultKey(item)] = { mode: 'full', input: '', ok: false };
      rerender();
      return true;
    }
    case 'wt-prev':
      if (wtState.idx > 0) { wtState.idx--; rerender(); }
      return true;
    case 'wt-next': {
      const deck = ensureDeck(data);
      if (wtState.idx < deck.length - 1) { wtState.idx++; rerender(); }
      return true;
    }
    // Word-to-sentence linked session controls
    case 'wt-launch-w2s':
      launchW2sSession(data, el.dataset.dir || 'zh2en', el.dataset.subset || 'all', rerender);
      return true;
    case 'wt-launch-single-w2s': {
      const num = parseInt(el.dataset.num || '0', 10);
      const it = getAllDictItems(data).find((x) => x.num === num);
      if (!it || !it.sentId) return true;
      wtState.w2sSession = {
        label: `单词 #${it.num}`,
        items: [{ vocabNum: it.num, vocabEn: it.en, vocabZh: it.zh, sentId: it.sentId, span: it.span }],
        hideTargetEn: true
      };
      wtState.zh2enResult = {};
      wtState.en2zhResult = {};
      wtState.dir = el.dataset.dir === 'en2zh' ? 'en2zh' : 'zh2en';
      wtState.zh2enMode = 'full';
      wtState.en2zhMode = 'full';
      wtState.tab = 'practice';
      ensureDeck(data, true);
      rerender();
      return true;
    }
    case 'wt-w2s-toggle-en':
      if (wtState.w2sSession) {
        wtState.w2sSession.hideTargetEn = !wtState.w2sSession.hideTargetEn;
        rerender();
      }
      return true;
    case 'wt-w2s-back':
      wtState.tab = 'vocab800';
      rerender();
      return true;
    case 'wt-w2s-exit':
      wtState.w2sSession = null;
      ensureDeck(data, true);
      rerender();
      return true;
    // 800-word vocab controls
    case 'wt-dict-scope':
      wtState.dictScope = el.dataset.scope || 'w1';
      wtState.dictGroupIdx = 0;
      ensureDictDeck(data, true);
      rerender();
      return true;
    case 'wt-group-size':
      wtState.dictGroupSize = parseInt(el.dataset.size || '0', 10) || 0;
      wtState.dictGroupIdx = 0;
      ensureDictDeck(data, true);
      rerender();
      return true;
    case 'wt-group-size-apply':
      applyCustomGroupSize(rerender);
      return true;
    case 'wt-group-step': {
      const delta = parseInt(el.dataset.delta || '0', 10);
      const size = parseInt(wtState.dictGroupSize, 10) || 0;
      const scopeLen = getDictScopeItems(data).length;
      const maxIdx = size > 0 ? Math.max(0, Math.ceil(scopeLen / size) - 1) : 0;
      wtState.dictGroupIdx = Math.max(0, Math.min(maxIdx, wtState.dictGroupIdx + delta));
      ensureDictDeck(data, true);
      rerender();
      return true;
    }
    case 'wt-dict-mode':
      wtState.dictMode = el.dataset.mode === 'quiz' ? 'quiz' : 'list';
      rerender();
      return true;
    case 'wt-dict-order':
      wtState.dictOrder = wtState.dictOrder === 'shuffle' ? 'original' : 'shuffle';
      ensureDictDeck(data, true);
      rerender();
      return true;
    case 'wt-dict-hint':
      wtState.dictHint = !wtState.dictHint;
      rerender();
      return true;
    case 'wt-select-group': {
      const pool = getDictPool(data);
      for (const it of pool) wtState.selectedNums[it.num] = true;
      toast(`已勾选本组 ${pool.length} 词`, 'success');
      rerender();
      return true;
    }
    case 'wt-clear-select':
      wtState.selectedNums = {};
      rerender();
      return true;
    case 'wt-dict-expand-all':
      wtState.dictExpandAll = !wtState.dictExpandAll;
      rerender();
      return true;
    case 'wt-dict-toggle-sent': {
      const num = el.dataset.num;
      if (num) {
        wtState.dictExpandAll = false;
        wtState.dictExpanded[num] = !wtState.dictExpanded[num];
        rerender();
      }
      return true;
    }
    case 'wt-dict-reset-group':
      ensureDictDeck(data, true);
      rerender();
      return true;
    case 'wt-dict-check':
      submitDictCheck(rerender);
      return true;
    case 'wt-dict-skip': {
      const deck = ensureDictDeck(data);
      const item = deck[wtState.dictIdx];
      if (!item) return true;
      wtState.dictFeedback = { input: '', ok: false, item };
      recordDictResult(item.num, false);
      rerender();
      return true;
    }
    case 'wt-dict-prev':
      if (wtState.dictIdx > 0) {
        wtState.dictIdx--;
        wtState.dictFeedback = null;
        rerender();
      }
      return true;
    case 'wt-dict-next': {
      const deck = ensureDictDeck(data);
      if (wtState.dictIdx < deck.length - 1) {
        wtState.dictIdx++;
        wtState.dictFeedback = null;
        rerender();
      } else {
        toast('本组练习已到最后一词！可点击上方「用刚背过的词练整句」。', 'success');
      }
      return true;
    }
    // Saved deck
    case 'wt-saved-filter':
      wtState.savedFilter = el.dataset.theme || '__all__';
      rerender();
      return true;
    case 'wt-practice-saved':
      wtState.w2sSession = null;
      wtState.tab = 'practice';
      wtState.dir = el.dataset.dir === 'en2zh' ? 'en2zh' : 'zh2en';
      wtState.zh2enMode = 'full';
      wtState.en2zhMode = 'full';
      wtState.themeId = '__saved__';
      ensureDeck(data, true);
      rerender();
      return true;
  }
  return false;
}

// ---------- Keyboard Shortcuts ----------
export function handleCet6WtKey(e, rerender) {
  const data = getData();
  if (!data) return false;
  const typing = isTypingTarget(e.target);

  if (wtState.tab === 'vocab800' && wtState.dictMode === 'quiz' && wtState.dictFeedback && !typing && e.key === 'Enter') {
    e.preventDefault();
    const deck = ensureDictDeck(data);
    if (wtState.dictIdx < deck.length - 1) {
      wtState.dictIdx++;
      wtState.dictFeedback = null;
      rerender();
    }
    return true;
  }

  if (typing) return false;

  if (wtState.tab === 'practice' && wtState.dir === 'en2zh' && wtState.en2zhMode === 'choice') {
    const num = parseInt(e.key, 10);
    if (num >= 1 && num <= 4) {
      const btn = document.querySelector(`[data-action="wt-pick-en2zh"][data-idx="${num - 1}"]`);
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); return true; }
    }
  }

  if (wtState.tab === 'practice') {
    const deck = ensureDeck(data);
    if (e.key === 'ArrowRight' && wtState.idx < deck.length - 1) {
      e.preventDefault(); wtState.idx++; rerender(); return true;
    }
    if (e.key === 'ArrowLeft' && wtState.idx > 0) {
      e.preventDefault(); wtState.idx--; rerender(); return true;
    }
    if (e.key === 's' || e.key === 'S') {
      const item = deck[wtState.idx];
      if (item) {
        e.preventDefault();
        const added = toggleSavedId(item.id);
        toast(added ? '已收藏进金句本 ⭐' : '已从金句本移除', added ? 'success' : undefined);
        rerender();
        return true;
      }
    }
  }
  return false;
}
