// ============================================================
// Unified Persistent State Store (vocab_app_v1 compatible)
// Key improvements over v68:
// - Built-in books/words live in Catalog (read-only), NEVER bloated into localStorage
// - Editing built-in words persists in `wordOverrides` (really saves & syncs!)
// - `sessionKey` includes direction & listen mode (no cross-mode collision!)
// - Integrated Ebbinghaus SRS (`srs`) & daily streak log (`dailyLog`)
// - Field-level smart merge for zero-loss multi-device CloudSync
// ============================================================

import { getBuiltinBooks, getBuiltinBook, getBuiltinWord, initCatalog } from './catalog.js';
import { evaluateZhAnswer, isZhCorrect, evaluateEnAnswer, getEnglishAcceptList, normalizeZh, normEn } from './grader.js';
import { recordReview, getDueWordIds, getMemorySummary, mergeSrsMaps } from './srs.js';
import { uid, dayKey, calcStreak } from './utils.js';

const LS_KEY = 'vocab_app_v1';

let state = null;
const saveListeners = new Set();

export function defaultSettings() {
  return {
    defaultExam: 'cet6',
    voiceEngine: 'auto',          // 'auto' | 'neural' | 'dict' | 'browser'
    voiceId: 'en-US-AvaNeural',   // Default standard American Neural voice
    ukVoiceId: 'en-GB-SoniaNeural',
    accent: 'en-US',              // 'en-US' (default for all books) | 'en-GB' | 'auto-exam'
    ttsLang: 'en-US',             // backward compat alias
    ttsRate: 0.95,
    autoSpeak: true,
    cardSpeakTiming: 'before',    // 'before' | 'after' | 'manual'
    studyListMode: 'browse',      // 'browse' | 'inline' | 'dictation'
    wangluRate: 1,
    wangluGap: 1,
    wangluRepeat: 1,              // 1 | 2 | 3 times per word
    wangluAccent: 'us',           // 'us' | 'uk' | 'alt'
    wangluBlind: false,           // Hide English word while listening
    oralRate: 0.95,
    oralGap: 1.5,
    polysemy: 'lenient',
    freqThreshold: 2,
    errorMasterStreak: 2,         // 1 | 2 | 3 consecutive correct answers to graduate error words
    autoMaster: true,
    dailyGoal: 30,
    cloudOrigin: '',              // '' = default https://vocab-helper-blond.vercel.app
    posterTheme: 'indigo',        // 'indigo' | 'emerald' | 'midnight'
    uiStyle: 'minimal',           // 'minimal' | 'paper' | 'classic'
    theme: 'light'
  };
}

function defaultState() {
  return {
    schemaVersion: 3,
    customBooks: [],      // Imported user books only
    customWords: {},      // Imported user words only
    wordOverrides: {},    // User edits on built-in words: wid -> patch
    customClusters: [],   // User-created similarity/contrast groups: { id, title, note, wordIds, createdAt, updatedAt }
    errorBooks: [],
    frequent: { words: {} },
    wangluGreen: {},
    important: { words: {} },
    testSessions: {},
    testRecords: [],
    answerAliases: {},
    answerEn: {},
    mastered: {},
    wordStats: {},
    srs: {},              // wid -> { stage, nextDue, lastAt, streak, lapses }
    dailyLog: {},         // 'YYYY-MM-DD' -> { studied, tested, correct }
    settings: defaultSettings(),
    sync: { lastSavedAt: 0, localChangedAt: 0, dirty: false },
    stats: { testsTaken: 0, answered: 0, correct: 0, startDate: Date.now() },
    lastStudy: null,              // { bookId, unitId, at }
    activity: []
  };
}

function migrateLegacyState(rawObj) {
  const base = defaultState();
  if (!rawObj || typeof rawObj !== 'object') return base;

  // Migrate imported books/words from v1/v68 format (`books` / `words`)
  const customBooks = Array.isArray(rawObj.customBooks) ? rawObj.customBooks.slice() : [];
  const customWords = Object.assign({}, rawObj.customWords || {});

  if (Array.isArray(rawObj.books)) {
    const existingIds = new Set(customBooks.map((b) => b.id));
    rawObj.books.forEach((b) => {
      if (b && b.source === 'imported' && !existingIds.has(b.id)) {
        customBooks.push(b);
        existingIds.add(b.id);
      }
    });
  }
  if (rawObj.words && typeof rawObj.words === 'object') {
    for (const wid of Object.keys(rawObj.words)) {
      if (!getBuiltinWord(wid) && !customWords[wid]) {
        customWords[wid] = rawObj.words[wid];
      }
    }
  }

  // Migrate legacy settings cleanly
  const mergedSettings = Object.assign(defaultSettings(), rawObj.settings || {});
  if (rawObj.settings && typeof rawObj.settings.keyTyping === 'boolean' && !rawObj.settings.studyListMode) {
    mergedSettings.studyListMode = rawObj.settings.keyTyping ? 'dictation' : 'browse';
  }
  // Ensure default voice is AvaNeural US unless user explicitly chose a neural voice
  if (!mergedSettings.voiceId) mergedSettings.voiceId = 'en-US-AvaNeural';
  if (!mergedSettings.accent) mergedSettings.accent = 'en-US';
  if (!['minimal', 'paper', 'classic'].includes(mergedSettings.uiStyle)) mergedSettings.uiStyle = 'minimal';

  // Seed SRS lazily from existing mastered words if SRS is empty
  const srs = Object.assign({}, rawObj.srs || {});
  if (!Object.keys(srs).length && rawObj.mastered && Object.keys(rawObj.mastered).length) {
    const DAY = 86400000;
    for (const wid of Object.keys(rawObj.mastered)) {
      const ts = Number(rawObj.mastered[wid]) || Date.now();
      srs[wid] = { stage: 2, nextDue: ts + 2 * DAY, lastAt: ts, streak: 1, lapses: 0 };
    }
  }

  const errStreak = Math.max(1, Math.min(3, Number(mergedSettings.errorMasterStreak) || 2));
  mergedSettings.errorMasterStreak = errStreak;

  return Object.assign(base, {
    customBooks,
    customWords,
    wordOverrides: Object.assign({}, rawObj.wordOverrides || {}),
    customClusters: Array.isArray(rawObj.customClusters) ? rawObj.customClusters.slice() : [],
    errorBooks: consolidateErrorBooks(Array.isArray(rawObj.errorBooks) ? rawObj.errorBooks : [], errStreak),
    frequent: rawObj.frequent && rawObj.frequent.words ? rawObj.frequent : { words: {} },
    wangluGreen: Object.assign({}, rawObj.wangluGreen || {}),
    important: rawObj.important && rawObj.important.words ? rawObj.important : { words: {} },
    testSessions: Object.assign({}, rawObj.testSessions || {}),
    testRecords: Array.isArray(rawObj.testRecords) ? rawObj.testRecords : [],
    answerAliases: Object.assign({}, rawObj.answerAliases || {}),
    answerEn: Object.assign({}, rawObj.answerEn || {}),
    mastered: Object.assign({}, rawObj.mastered || {}),
    wordStats: Object.assign({}, rawObj.wordStats || {}),
    srs,
    dailyLog: Object.assign({}, rawObj.dailyLog || {}),
    settings: mergedSettings,
    sync: Object.assign(base.sync, rawObj.sync || {}),
    stats: Object.assign(base.stats, rawObj.stats || {}),
    lastStudy: rawObj.lastStudy && rawObj.lastStudy.bookId ? rawObj.lastStudy : null,
    activity: Array.isArray(rawObj.activity) ? rawObj.activity : []
  });
}

function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch (e) {
    console.error('[Store] persist failed:', e);
  }
}

function save() {
  state.sync = state.sync || { lastSavedAt: 0, localChangedAt: 0, dirty: false };
  state.sync.localChangedAt = Date.now();
  state.sync.dirty = true;
  persist();
  saveListeners.forEach((fn) => {
    try { fn(); } catch (e) {}
  });
}

function saveQuiet() {
  persist();
}

function logDaily(kind, correct = false) {
  const k = dayKey();
  const rec = state.dailyLog[k] || (state.dailyLog[k] = { studied: 0, tested: 0, correct: 0 });
  if (kind === 'study') rec.studied++;
  else if (kind === 'test') {
    rec.tested++;
    if (correct) rec.correct++;
  }
}

export function initStore() {
  initCatalog();
  try {
    const raw = localStorage.getItem(LS_KEY);
    state = raw ? migrateLegacyState(JSON.parse(raw)) : defaultState();
  } catch (e) {
    state = defaultState();
  }
  return state;
}

export function onSave(fn) {
  saveListeners.add(fn);
  return () => saveListeners.delete(fn);
}

export function getState() {
  if (!state) initStore();
  return state;
}

export function getAllBooks() {
  return [...getBuiltinBooks(), ...(getState().customBooks || [])];
}

export function isOwnerMode() {
  try { return localStorage.getItem('vocab_owner_mode') !== '0'; } catch (e) { return true; }
}

export function getVisibleBooks() {
  const all = getAllBooks();
  if (isOwnerMode()) return all;
  const unlocked = new Set(['gaokao']);
  if (progress('gaokao').pct >= 80) unlocked.add('cet4');
  if (progress('cet4').pct >= 80) unlocked.add('cet6');
  return all.filter((b) => unlocked.has(b.id));
}

export function getBook(bookId) {
  const b = getBuiltinBook(bookId);
  if (b) return b;
  return (getState().customBooks || []).find((x) => x.id === bookId) || null;
}

function isCleanTipStr(t) {
  const s = String(t || '').trim();
  return s.length >= 4 && /[\u4e00-\u9fff]/.test(s);
}

export function getWord(wid) {
  if (!wid) return null;
  const st = getState();
  if (st.customWords[wid]) return st.customWords[wid];
  const base = getBuiltinWord(wid);
  if (!base) return null;
  let result = base;
  // Non-destructively layer curated root notes, collocations, word families & inflections
  // for study books only (explicitly excluding wanglu listening & oral speaking).
  const enrichMap = (typeof window !== 'undefined' && window.VOCAB_ENRICH) || null;
  if (enrichMap && base.bookId !== 'wanglu' && base.bookId !== 'oral') {
    const hl = String(base.headword || '').trim().toLowerCase();
    const en = enrichMap[hl];
    const cleanBaseTips = (base.tips || []).filter(isCleanTipStr);
    const needTipClean = (base.tips || []).length !== cleanBaseTips.length;
    if (en || needTipClean) {
      const patched = {};
      if (needTipClean) patched.tips = cleanBaseTips;
      if (en) {
        if ((!cleanBaseTips.length) && en.t) patched.tips = [en.t];
        if ((!(base.collocations && base.collocations.length)) && en.c && en.c.length) patched.collocations = en.c;
        if ((!(base.synonyms && base.synonyms.length)) && en.s && en.s.length) patched.synonyms = en.s;
        if (en.f && en.f.length) patched.family = en.f;
        if (en.e) patched.exchange = en.e;
      }
      if (Object.keys(patched).length) result = Object.assign({}, base, patched);
    }
  }
  const override = st.wordOverrides && st.wordOverrides[wid];
  return override ? Object.assign({}, result, override) : result;
}

// ---------- User Custom Contrast / Similarity Clusters ----------
export function getCustomClusters() {
  const st = getState();
  if (!Array.isArray(st.customClusters)) st.customClusters = [];
  return st.customClusters;
}

export function createCustomCluster({ title, note = '', wordIds = [] }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return null;
  const list = getCustomClusters();
  const now = Date.now();
  const uniqIds = Array.from(new Set((wordIds || []).filter(Boolean)));
  const item = {
    id: uid('ccl'),
    title: cleanTitle,
    note: String(note || '').trim(),
    wordIds: uniqIds,
    createdAt: now,
    updatedAt: now
  };
  list.unshift(item);
  save();
  return item;
}

export function updateCustomCluster(id, patch = {}) {
  const list = getCustomClusters();
  const item = list.find((c) => c.id === id);
  if (!item) return false;
  if (patch.title != null) item.title = String(patch.title).trim() || item.title;
  if (patch.note != null) item.note = String(patch.note).trim();
  if (Array.isArray(patch.wordIds)) item.wordIds = Array.from(new Set(patch.wordIds.filter(Boolean)));
  item.updatedAt = Date.now();
  save();
  return true;
}

export function deleteCustomCluster(id) {
  const st = getState();
  const before = getCustomClusters().length;
  st.customClusters = getCustomClusters().filter((c) => c.id !== id);
  if (st.customClusters.length !== before) { save(); return true; }
  return false;
}

export function addWordToCustomCluster(clusterId, wid) {
  const item = getCustomClusters().find((c) => c.id === clusterId);
  if (!item || !wid) return false;
  if (!item.wordIds.includes(wid)) {
    item.wordIds.push(wid);
    item.updatedAt = Date.now();
    save();
  }
  return true;
}

export function removeWordFromCustomCluster(clusterId, wid) {
  const item = getCustomClusters().find((c) => c.id === clusterId);
  if (!item || !wid) return false;
  const next = item.wordIds.filter((x) => x !== wid);
  if (next.length !== item.wordIds.length) {
    item.wordIds = next;
    item.updatedAt = Date.now();
    save();
    return true;
  }
  return false;
}

export function getBookWords(bookId) {
  const b = getBook(bookId);
  if (!b) return [];
  return b.wordIds.map((id) => getWord(id)).filter(Boolean);
}

export function getUnitWords(bookId, unitId) {
  const b = getBook(bookId);
  if (!b) return [];
  const u = b.units.find((x) => x.id === unitId);
  if (!u) return [];
  return u.wordIds.map((id) => getWord(id)).filter(Boolean);
}

export function unitNameOf(w) {
  if (!w || w.unit == null) return '';
  const b = getBook(w.bookId);
  if (!b || !b.units) return '';
  const u = b.units[w.unit];
  return u ? u.name : '';
}

export function getUnitIdByName(bookId, name) {
  const b = getBook(bookId);
  if (!b || !b.units) return '';
  const u = b.units.find((x) => x.name === name);
  return u ? u.id : '';
}

// ---------- Unified Error Books & 3-Stage Graduation ----------
// Stages:
//   pending:       !mastered && correctStreak === 0 (待复习)
//   consolidating: !mastered && correctStreak > 0   (巩固中, e.g. 1/2)
//   mastered:      !!mastered                       (已彻底攻克，归档)

export function getErrorMasterTarget() {
  const st = getState();
  return Math.max(1, Math.min(3, Number(st.settings && st.settings.errorMasterStreak) || 2));
}

function consolidateErrorBooks(rawList, targetStreak = 2) {
  if (!Array.isArray(rawList) || !rawList.length) return [];
  const byBook = new Map();
  const order = [];

  for (const eb of rawList) {
    if (!eb || typeof eb !== 'object') continue;
    const bid = eb.bookId || 'general';
    let target = byBook.get(bid);
    if (!target) {
      const bk = getBuiltinBook(bid);
      const cleanName = bk ? `${bk.name} · 错题本` : String(eb.name || '错题本').replace(/\s*·\s*第\d+[次轮].*$/, '') + (String(eb.name || '').includes('错题本') ? '' : ' · 错题本');
      target = {
        id: eb.id || uid('eb'),
        bookId: bid,
        parentId: null,
        kind: 'main',
        name: cleanName,
        round: 1,
        words: {},
        createdAt: Number(eb.createdAt) || Date.now()
      };
      byBook.set(bid, target);
      order.push(target);
    } else if (eb.kind === 'main' && target.kind !== 'main') {
      target.id = eb.id;
    }

    const srcWords = eb.words || {};
    for (const wid of Object.keys(srcWords)) {
      const sw = srcWords[wid];
      if (!sw) continue;
      const lw = target.words[wid];
      const swStreak = Number(sw.correctStreak) || (sw.mastered ? targetStreak : 0);
      if (!lw) {
        target.words[wid] = {
          wrongCount: Number(sw.wrongCount) || 1,
          missedSenses: Array.isArray(sw.missedSenses) ? sw.missedSenses.slice() : [],
          firstAt: Number(sw.firstAt) || Date.now(),
          lastAt: Number(sw.lastAt) || Date.now(),
          correctStreak: swStreak,
          mastered: !!sw.mastered,
          lastCorrectAt: Number(sw.lastCorrectAt) || 0,
          graduatedAt: Number(sw.graduatedAt) || (sw.mastered ? (Number(sw.lastAt) || Date.now()) : 0)
        };
      } else {
        const sLast = Number(sw.lastAt) || 0;
        const lLast = Number(lw.lastAt) || 0;
        const mergedMastered = sLast > lLast ? !!sw.mastered : (lLast > sLast ? !!lw.mastered : (!!lw.mastered && !!sw.mastered));
        const mergedStreak = mergedMastered
          ? Math.max(lw.correctStreak || 0, swStreak, targetStreak)
          : Math.min(targetStreak - 1, Math.max(lw.correctStreak || 0, swStreak));
        const senses = Array.from(new Set([...(lw.missedSenses || []), ...(Array.isArray(sw.missedSenses) ? sw.missedSenses : [])]));
        target.words[wid] = {
          wrongCount: Math.max(lw.wrongCount || 1, Number(sw.wrongCount) || 1),
          missedSenses: senses,
          firstAt: Math.min(lw.firstAt || Date.now(), Number(sw.firstAt) || Date.now()),
          lastAt: Math.max(lLast, sLast),
          correctStreak: mergedStreak,
          mastered: mergedMastered,
          lastCorrectAt: Math.max(lw.lastCorrectAt || 0, Number(sw.lastCorrectAt) || 0),
          graduatedAt: mergedMastered ? Math.max(lw.graduatedAt || 0, Number(sw.graduatedAt) || 0) : 0
        };
      }
    }
  }

  return order.filter((b) => Object.keys(b.words).length > 0);
}

export function getErrorBook(id) {
  return getState().errorBooks.find((b) => b.id === id) || null;
}

export function getUnifiedErrorBookForBook(bookId) {
  if (!bookId) return null;
  return getState().errorBooks.find((b) => b.bookId === bookId) || null;
}

export function childrenOf() {
  return [];
}

export function getErrorBookWords(eb, activeOnly = false) {
  if (!eb || !eb.words) return [];
  const entries = Object.keys(eb.words)
    .filter((id) => !activeOnly || !eb.words[id].mastered)
    .map((id) => ({ id, e: eb.words[id], w: getWord(id) }))
    .filter((x) => !!x.w);
  if (activeOnly) {
    // Pending (streak 0) first, then consolidating, ordered by wrongCount desc
    entries.sort((a, b) => {
      const sa = (a.e.correctStreak || 0) > 0 ? 1 : 0;
      const sb = (b.e.correctStreak || 0) > 0 ? 1 : 0;
      if (sa !== sb) return sa - sb;
      return (b.e.wrongCount || 0) - (a.e.wrongCount || 0);
    });
  }
  return entries.map((x) => x.w);
}

export function getErrorBookCounts(eb) {
  const entries = eb && eb.words ? Object.values(eb.words) : [];
  let pending = 0;
  let consolidating = 0;
  let mastered = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e && e.mastered) mastered++;
    else if (e && (e.correctStreak || 0) > 0) consolidating++;
    else pending++;
  }
  return { total: entries.length, pending, consolidating, active: pending + consolidating, mastered };
}

export function ensureErrorBook({ bookId }) {
  const st = getState();
  const bid = bookId || 'general';
  let eb = st.errorBooks.find((b) => b.bookId === bid);
  if (!eb) {
    const book = getBook(bid);
    eb = {
      id: uid('eb'),
      bookId: bid,
      parentId: null,
      kind: 'main',
      name: `${book ? book.name : '词库'} · 错题本`,
      round: 1,
      words: {},
      createdAt: Date.now()
    };
    st.errorBooks.push(eb);
    save();
  }
  return eb;
}

export function newSubErrorBook(parentId) {
  return getErrorBook(parentId) || ensureErrorBook({ bookId: 'general' });
}

export function recordWrongWord({ wid, bookId, targetEbId, missedSenses = [] }) {
  const w = getWord(wid);
  if (!w) return null;
  const st = getState();
  const resolvedBookId = bookId || w.bookId || 'general';
  const eb = (targetEbId && getErrorBook(targetEbId)) || ensureErrorBook({ bookId: resolvedBookId });
  const now = Date.now();
  if (eb) {
    const entry = eb.words[wid] || (eb.words[wid] = {
      wrongCount: 0, missedSenses: [], firstAt: now, lastAt: now,
      correctStreak: 0, mastered: false, lastCorrectAt: 0, graduatedAt: 0
    });
    entry.wrongCount = (entry.wrongCount || 0) + 1;
    entry.lastAt = now;
    entry.correctStreak = 0; // Reset consolidation streak on miss (resurrect if archived!)
    entry.mastered = false;
    entry.graduatedAt = 0;
    missedSenses.forEach((mi) => { if (!entry.missedSenses.includes(mi)) entry.missedSenses.push(mi); });
  }
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: now, lastAt: now });
  ws.wrongCount++;
  ws.lastAt = now;
  if (ws.wrongCount >= st.settings.freqThreshold && !st.frequent.words[wid]) {
    st.frequent.words[wid] = { wrongCount: ws.wrongCount, firstAt: ws.firstAt, lastAt: ws.lastAt, manual: false };
  }
  delete st.mastered[wid];
  recordReview(st.srs, wid, false, now);
  logDaily('test', false);
  save();
  return eb;
}

export function markCorrectWord(wid, masterInBookId = null) {
  const st = getState();
  const now = Date.now();
  const target = getErrorMasterTarget();
  const w = getWord(wid);
  const eb = (masterInBookId && getErrorBook(masterInBookId)) || (w && w.bookId ? getUnifiedErrorBookForBook(w.bookId) : null);
  let info = { inErrorBook: false, graduated: false, streak: 0, target, ebId: eb ? eb.id : null };

  if (eb && eb.words && eb.words[wid]) {
    const entry = eb.words[wid];
    if (!entry.mastered) {
      entry.correctStreak = (Number(entry.correctStreak) || 0) + 1;
      entry.lastCorrectAt = now;
      if (entry.correctStreak >= target) {
        entry.mastered = true;
        entry.graduatedAt = now;
        info = { inErrorBook: true, graduated: true, streak: entry.correctStreak, target, ebId: eb.id };
      } else {
        info = { inErrorBook: true, graduated: false, streak: entry.correctStreak, target, ebId: eb.id };
      }
    } else {
      info = { inErrorBook: true, graduated: true, streak: entry.correctStreak || target, target, ebId: eb.id };
    }
  }

  if (st.settings.autoMaster) st.mastered[wid] = now;
  recordReview(st.srs, wid, true, now);
  logDaily('test', true);
  save();
  return info;
}

export function graduateErrorWord(ebId, wid) {
  const st = getState();
  const eb = getErrorBook(ebId);
  if (!eb || !eb.words || !eb.words[wid]) return false;
  const now = Date.now();
  const target = getErrorMasterTarget();
  const entry = eb.words[wid];
  entry.mastered = true;
  entry.correctStreak = Math.max(entry.correctStreak || 0, target);
  entry.lastCorrectAt = now;
  entry.graduatedAt = now;
  st.mastered[wid] = now;
  recordReview(st.srs, wid, true, now);
  save();
  return true;
}

export function reopenErrorWord(ebId, wid) {
  const eb = getErrorBook(ebId);
  if (!eb || !eb.words || !eb.words[wid]) return false;
  const entry = eb.words[wid];
  entry.mastered = false;
  entry.correctStreak = 0;
  entry.graduatedAt = 0;
  entry.lastAt = Date.now();
  save();
  return true;
}

export function bumpWordStats(wid) {
  const st = getState();
  const now = Date.now();
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: now, lastAt: now });
  ws.wrongCount++;
  ws.lastAt = now;
  delete st.mastered[wid];
  recordReview(st.srs, wid, false, now);
  logDaily('test', false);
  save();
}

export function finishTestStats(answered, correct) {
  const st = getState();
  st.stats.testsTaken++;
  st.stats.answered += answered;
  st.stats.correct += correct;
  save();
}

export function removeErrorWord(ebId, wid) {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  delete eb.words[wid];
  save();
}

export function clearErrorBook(ebId) {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  eb.words = {};
  save();
}

// ---------- Important / Frequent / Mastered / Wanglu Green ----------
export function toggleFrequent(wid, on) {
  const st = getState();
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: Date.now(), lastAt: Date.now() });
  if (on) st.frequent.words[wid] = { wrongCount: ws.wrongCount, firstAt: ws.firstAt, lastAt: ws.lastAt, manual: true };
  else delete st.frequent.words[wid];
  save();
}

export function removeFrequent(wid) {
  delete getState().frequent.words[wid];
  save();
}

export function getFrequentWords() {
  return Object.keys(getState().frequent.words).map((id) => getWord(id)).filter(Boolean);
}

export function toggleImportant(wid, on) {
  const st = getState();
  const next = typeof on === 'boolean' ? on : !st.important.words[wid];
  if (next) st.important.words[wid] = { addedAt: Date.now() };
  else delete st.important.words[wid];
  save();
  return next;
}

export function removeImportant(wid) {
  delete getState().important.words[wid];
  save();
}

export function getImportantWords() {
  return Object.keys(getState().important.words).map((id) => getWord(id)).filter(Boolean);
}

export function markMastered(wid, on) {
  const st = getState();
  const now = Date.now();
  if (on) {
    st.mastered[wid] = now;
    recordReview(st.srs, wid, true, now);
    logDaily('study', true);
  } else {
    delete st.mastered[wid];
  }
  save();
}

export function isWangluGreen(wid) {
  return !!(getState().wangluGreen && getState().wangluGreen[wid]);
}

export function toggleWangluGreen(wid, on) {
  const st = getState();
  const next = typeof on === 'boolean' ? on : !st.wangluGreen[wid];
  if (next) st.wangluGreen[wid] = Date.now();
  else delete st.wangluGreen[wid];
  save();
  return next;
}

export function clearWangluGreen(ids) {
  const st = getState();
  (ids || Object.keys(st.wangluGreen)).forEach((id) => delete st.wangluGreen[id]);
  save();
}

// ---------- SRS Queries ----------
export function getDueReviewWords(limit = 50) {
  const st = getState();
  const ids = getDueWordIds(st.srs, Date.now(), (wid) => {
    const w = getWord(wid);
    return !!(w && w.bookId !== 'oral');
  });
  return ids.slice(0, limit).map((id) => getWord(id)).filter(Boolean);
}

export function getSrsSummary() {
  return getMemorySummary(getState().srs, Date.now());
}

// ---------- Grading & Alias Acceptance ----------
export function evaluateAnswer(word, input) {
  const aliases = (getState().answerAliases[word && word.id] || []);
  return evaluateZhAnswer(word, input, aliases);
}

export function isCorrect(ev) {
  return isZhCorrect(ev, getState().settings.polysemy);
}

export function evaluateEn(word, input, opts = {}) {
  const aliases = (getState().answerEn[word && word.id] || []);
  return evaluateEnAnswer(word, input, aliases, opts);
}

export function getEnAliases(wid) {
  const w = getWord(wid);
  return getEnglishAcceptList(w, getState().answerEn[wid] || []);
}

function undoWrongState(wid, opts = {}) {
  const st = getState();
  const now = Date.now();
  if (opts.errorBookId) {
    const eb = getErrorBook(opts.errorBookId);
    const entry = eb && eb.words[wid];
    if (entry) {
      entry.wrongCount = Math.max(0, (entry.wrongCount || 0) - 1);
      if (!entry.wrongCount) delete eb.words[wid];
    }
  }
  const ws = st.wordStats[wid];
  if (ws) {
    ws.wrongCount = Math.max(0, (ws.wrongCount || 0) - 1);
    if (!ws.wrongCount) delete st.wordStats[wid];
  }
  const fr = st.frequent.words[wid];
  const nowWrong = st.wordStats[wid] ? st.wordStats[wid].wrongCount : 0;
  if (fr && !fr.manual && nowWrong < st.settings.freqThreshold) {
    delete st.frequent.words[wid];
  }
  if (st.settings.autoMaster) st.mastered[wid] = now;
  if (opts.masterInBookId) {
    const parent = getErrorBook(opts.masterInBookId);
    if (parent && parent.words[wid]) parent.words[wid].mastered = true;
  }
  recordReview(st.srs, wid, true, now);
}

export function acceptAnswerAlias(wid, input, opts = {}) {
  const alias = String(input || '').trim();
  if (!wid || !normalizeZh(alias)) return false;
  const st = getState();
  const list = st.answerAliases[wid] || (st.answerAliases[wid] = []);
  if (!list.some((x) => normalizeZh(x) === normalizeZh(alias))) list.push(alias);
  undoWrongState(wid, opts);
  save();
  return true;
}

export function acceptEnAlias(wid, input, opts = {}) {
  const alias = String(input || '').trim();
  if (!wid || !normEn(alias)) return false;
  const st = getState();
  const list = st.answerEn[wid] || (st.answerEn[wid] = []);
  if (!list.some((x) => normEn(x) === normEn(alias))) list.push(alias);
  undoWrongState(wid, opts);
  save();
  return true;
}

// ---------- Test Sessions (Isolated by Mode/Direction!) ----------
export function sessionKey(scope) {
  if (!scope) return '';
  const modeTag = scope.listen ? 'L' : (scope.reverse ? 'R' : 'N');
  if (scope.preset === 'book') return `bk_${scope.bookId}_${scope.unitId || 'all'}_${modeTag}`;
  if (scope.preset === 'error' || scope.preset === 'retest') return `eb_${scope.parentEbId || scope.bookId || 'all'}_${modeTag}`;
  if (scope.preset === 'frequent') return `freq_${modeTag}`;
  if (scope.preset === 'important') return `imp_${modeTag}`;
  if (scope.preset === 'srs') return `srs_${modeTag}`;
  return '';
}

export function saveTestSession(key, scope, answered, progressData) {
  if (!key) return;
  const st = getState();
  const old = st.testSessions[key];
  // Strip verbose evaluation arrays from stored session to keep localStorage tiny
  const compactResults = (progressData && Array.isArray(progressData.results))
    ? progressData.results.map((r) => ({
        wid: r.wid,
        correct: !!r.correct,
        input: r.input || '',
        errorBookId: r.errorBookId || null,
        accepted: !!(r.ev && r.ev.accepted)
      }))
    : [];
  st.testSessions[key] = {
    scope,
    answered: answered || [],
    progress: {
      results: compactResults,
      correct: (progressData && Number(progressData.correct)) || 0,
      wrong: (progressData && Number(progressData.wrong)) || 0
    },
    startedAt: old ? old.startedAt : Date.now(),
    updatedAt: Date.now()
  };
  save();
}

export function getTestSession(key) {
  return (key && getState().testSessions[key]) || null;
}

export function clearTestSession(key) {
  if (key && getState().testSessions[key]) {
    delete getState().testSessions[key];
    save();
  }
}

// ---------- Test Records & Activity ----------
export function addTestRecord(rec) {
  const st = getState();
  const r = Object.assign({ time: Date.now() }, rec || {});
  st.testRecords.unshift(r);
  if (st.testRecords.length > 300) st.testRecords.length = 300;
  save();
  return r;
}

export function getTestRecords() {
  return getState().testRecords || [];
}

export function addActivity(kind, text) {
  const st = getState();
  st.activity.unshift({ time: Date.now(), kind, text });
  if (st.activity.length > 40) st.activity.length = 40;
}

// ---------- Custom Books & Word Editing (Fixed for Built-in Words!) ----------
export function addImportedBook(name, examType, rawWords) {
  const st = getState();
  const bookId = `imp_${Date.now().toString(36)}`;
  const unitDef = { id: `${bookId}_u1`, name: '第1单元', wordIds: [] };
  const wordIds = [];
  rawWords.forEach((rw, i) => {
    const id = `${bookId}_w${i}`;
    const meaning = rw.meaning || '';
    const parts = meaning.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
    const senses = parts.length
      ? parts.map((p) => ({ meaning: p, examples: [] }))
      : [{ meaning, examples: [] }];
    if (rw.examples && rw.examples.length) senses[0].examples = rw.examples;
    st.customWords[id] = {
      id,
      headword: rw.headword,
      phonetic: rw.phonetic || '',
      pos: rw.pos || '',
      examType,
      bookId,
      unit: 0,
      senses,
      collocations: rw.collocations || [],
      tips: rw.tips || [],
      synonyms: rw.synonyms || []
    };
    unitDef.wordIds.push(id);
    wordIds.push(id);
  });
  const book = {
    id: bookId,
    name,
    examType,
    source: 'imported',
    units: [unitDef],
    wordIds,
    createdAt: Date.now()
  };
  st.customBooks.push(book);
  addActivity('import', `导入词库「${name}」：${wordIds.length} 词`);
  save();
  return book;
}

export function deleteBook(bookId) {
  const st = getState();
  const b = st.customBooks.find((x) => x.id === bookId);
  if (!b) return;
  const idSet = new Set(b.wordIds);
  idSet.forEach((id) => {
    delete st.customWords[id];
    delete st.mastered[id];
    delete st.wordStats[id];
    delete st.frequent.words[id];
    delete st.important.words[id];
    delete st.answerAliases[id];
    delete st.answerEn[id];
    delete st.srs[id];
  });
  st.customBooks = st.customBooks.filter((x) => x.id !== bookId);
  st.errorBooks = st.errorBooks.filter((x) => x.bookId !== bookId);
  save();
}

export function updateWord(wid, patch) {
  const st = getState();
  if (st.customWords[wid]) {
    Object.assign(st.customWords[wid], patch);
  } else if (getBuiltinWord(wid)) {
    // Store clean override without touching read-only original built-in dataset!
    st.wordOverrides[wid] = Object.assign({}, st.wordOverrides[wid] || {}, patch);
  } else {
    return false;
  }
  save();
  return true;
}

// ---------- Settings ----------
export function setSettings(patch) {
  const st = getState();
  st.settings = Object.assign(st.settings, patch);
  if (patch.accent) st.settings.ttsLang = patch.accent;
  save();
}

export function setTheme(theme) {
  setSettings({ theme });
}

// ---------- Stats ----------
export function progress(bookId) {
  const b = getBook(bookId);
  if (!b) return { total: 0, learned: 0, pct: 0 };
  const mastered = getState().mastered;
  let learned = 0;
  for (let i = 0; i < b.wordIds.length; i++) {
    if (mastered[b.wordIds[i]]) learned++;
  }
  const total = b.wordIds.length;
  return { total, learned, pct: total ? Math.round((learned / total) * 100) : 0 };
}

export function todayStats() {
  const st = getState();
  const rec = st.dailyLog[dayKey()] || { studied: 0, tested: 0, correct: 0 };
  const totalDone = (rec.studied || 0) + (rec.tested || 0);
  const goal = st.settings.dailyGoal || 30;
  return {
    studied: rec.studied || 0,
    tested: rec.tested || 0,
    correct: rec.correct || 0,
    totalDone,
    goal,
    pct: Math.min(100, Math.round((totalDone / goal) * 100)),
    streak: calcStreak(st.dailyLog)
  };
}

export function overallStats() {
  const st = getState();
  const books = getVisibleBooks();
  const totalWords = books.reduce((sum, b) => sum + b.wordIds.length, 0);
  const mastered = Object.keys(st.mastered).length;
  const errorBooks = st.errorBooks.filter((b) => b.words && Object.keys(b.words).length > 0).length;
  const pendingErrors = st.errorBooks.reduce((sum, b) => sum + getErrorBookCounts(b).active, 0);
  const freqCount = Object.keys(st.frequent.words).length;
  const impCount = Object.keys(st.important.words).length;
  const answered = st.stats.answered || 0;
  const acc = answered ? Math.round(((st.stats.correct || 0) / answered) * 100) : 0;
  const srs = getSrsSummary();
  const today = todayStats();
  return {
    totalWords, mastered, errorBooks, pendingErrors, freqCount, impCount,
    answered, correct: st.stats.correct || 0, acc,
    testsTaken: st.stats.testsTaken || 0,
    srsDue: srs.due,
    streak: today.streak,
    today
  };
}

// ---------- Smart Backup & Field-Level Cloud Merge ----------
export function exportFullBackup(scenePayload = null) {
  return JSON.stringify({
    backupVersion: 3,
    exportedAt: Date.now(),
    main: getState(),
    scene: scenePayload
  }, null, 2);
}

export function importFullBackup(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!parsed || typeof parsed !== 'object') throw new Error('无效的备份文件');
  // Support both new v3 wrapper ({ main, scene }) and legacy v1/v68 raw state ({ words, books, mastered... })
  if (parsed.backupVersion === 3 && parsed.main) {
    state = migrateLegacyState(parsed.main);
    save();
    return { scene: parsed.scene || null };
  }
  if (parsed.mastered || parsed.books || parsed.words || parsed.errorBooks) {
    state = migrateLegacyState(parsed);
    save();
    return { scene: null };
  }
  throw new Error('不是有效的词汇助手备份文件');
}

export function resetAll() {
  state = defaultState();
  save();
}

// Cloud sync payload (backward compatible with syncVersion: 2 + enriched v3 fields!)
export function exportSyncObject(sceneSyncObj = null) {
  const st = getState();
  return {
    syncVersion: 2,
    proVersion: 3,
    mastered: st.mastered,
    errorBooks: st.errorBooks,
    important: st.important,
    frequent: st.frequent,
    wangluGreen: st.wangluGreen,
    wordStats: st.wordStats,
    testSessions: st.testSessions,
    testRecords: st.testRecords,
    answerAliases: st.answerAliases,
    answerEn: st.answerEn,
    wordOverrides: st.wordOverrides,
    customClusters: st.customClusters,
    customBooks: st.customBooks,
    customWords: st.customWords,
    srs: st.srs,
    dailyLog: st.dailyLog,
    stats: st.stats,
    settings: st.settings,
    activity: st.activity,
    scene: sceneSyncObj
  };
}

// Zero-loss field-level smart merge (union + latest timestamp)
export function mergeSyncObject(remote) {
  if (!remote || typeof remote !== 'object') return;
  const st = getState();

  // 1. mastered: union, keep latest timestamp
  if (remote.mastered) {
    for (const wid of Object.keys(remote.mastered)) {
      const rv = Number(remote.mastered[wid]) || 0;
      const lv = Number(st.mastered[wid]) || 0;
      if (rv > lv) st.mastered[wid] = rv;
    }
  }

  // 2. wordStats: keep max wrongCount, earliest firstAt, latest lastAt
  if (remote.wordStats) {
    for (const wid of Object.keys(remote.wordStats)) {
      const r = remote.wordStats[wid];
      const l = st.wordStats[wid];
      if (!r) continue;
      if (!l) {
        st.wordStats[wid] = Object.assign({}, r);
      } else {
        st.wordStats[wid] = {
          wrongCount: Math.max(l.wrongCount || 0, r.wrongCount || 0),
          firstAt: Math.min(l.firstAt || Date.now(), r.firstAt || Date.now()),
          lastAt: Math.max(l.lastAt || 0, r.lastAt || 0)
        };
      }
    }
  }

  // 3. errorBooks: consolidate all legacy rounds into 1 unified error book per bookId
  if (Array.isArray(remote.errorBooks)) {
    const mergedRaw = [...st.errorBooks, ...remote.errorBooks];
    st.errorBooks = consolidateErrorBooks(mergedRaw, getErrorMasterTarget());
  }

  // 4. Union maps: important, frequent, wangluGreen, wordOverrides, customWords
  if (remote.important && remote.important.words) {
    Object.assign(st.important.words, remote.important.words);
  }
  if (remote.frequent && remote.frequent.words) {
    for (const wid of Object.keys(remote.frequent.words)) {
      const r = remote.frequent.words[wid];
      const l = st.frequent.words[wid];
      if (!l || (r.lastAt || 0) > (l.lastAt || 0)) st.frequent.words[wid] = Object.assign({}, r);
    }
  }
  if (remote.wangluGreen) Object.assign(st.wangluGreen, remote.wangluGreen);
  if (remote.wordOverrides) Object.assign(st.wordOverrides, remote.wordOverrides);
  if (Array.isArray(remote.customClusters)) {
    const localList = getCustomClusters();
    const byId = new Map(localList.map((c) => [c.id, c]));
    remote.customClusters.forEach((rc) => {
      if (!rc || !rc.id) return;
      const lc = byId.get(rc.id);
      if (!lc) {
        const copy = {
          id: rc.id,
          title: String(rc.title || ''),
          note: String(rc.note || ''),
          wordIds: Array.from(new Set(rc.wordIds || [])),
          createdAt: Number(rc.createdAt) || Date.now(),
          updatedAt: Number(rc.updatedAt) || Date.now()
        };
        localList.push(copy);
        byId.set(copy.id, copy);
      } else {
        const unionIds = Array.from(new Set([...(lc.wordIds || []), ...(rc.wordIds || [])]));
        if ((rc.updatedAt || 0) >= (lc.updatedAt || 0)) {
          lc.title = String(rc.title || lc.title);
          lc.note = String(rc.note != null ? rc.note : lc.note);
          lc.updatedAt = Number(rc.updatedAt) || lc.updatedAt;
        }
        lc.wordIds = unionIds;
      }
    });
  }
  if (remote.customWords) Object.assign(st.customWords, remote.customWords);
  if (Array.isArray(remote.customBooks)) {
    const have = new Set(st.customBooks.map((b) => b.id));
    remote.customBooks.forEach((b) => { if (b && b.id && !have.has(b.id)) st.customBooks.push(b); });
  }

  // 5. Alias arrays: deduped union
  const mergeAliasMap = (localMap, remoteMap) => {
    if (!remoteMap) return;
    for (const wid of Object.keys(remoteMap)) {
      const arr = Array.from(new Set([...(localMap[wid] || []), ...(remoteMap[wid] || [])]));
      if (arr.length) localMap[wid] = arr;
    }
  };
  mergeAliasMap(st.answerAliases, remote.answerAliases);
  mergeAliasMap(st.answerEn, remote.answerEn);

  // 6. SRS & dailyLog
  if (remote.srs) st.srs = mergeSrsMaps(st.srs, remote.srs);
  if (remote.dailyLog) {
    for (const dk of Object.keys(remote.dailyLog)) {
      const r = remote.dailyLog[dk];
      const l = st.dailyLog[dk] || { studied: 0, tested: 0, correct: 0 };
      st.dailyLog[dk] = {
        studied: Math.max(l.studied || 0, r.studied || 0),
        tested: Math.max(l.tested || 0, r.tested || 0),
        correct: Math.max(l.correct || 0, r.correct || 0)
      };
    }
  }

  // 7. testRecords: dedupe by time + bookId + unitName
  if (Array.isArray(remote.testRecords)) {
    const seen = new Set(st.testRecords.map((r) => `${r.time}|${r.bookId}|${r.unitName}`));
    remote.testRecords.forEach((r) => {
      const k = `${r.time}|${r.bookId}|${r.unitName}`;
      if (!seen.has(k)) {
        seen.add(k);
        st.testRecords.push(r);
      }
    });
    st.testRecords.sort((a, b) => (b.time || 0) - (a.time || 0));
    if (st.testRecords.length > 300) st.testRecords.length = 300;
  }

  // 8. testSessions: keep newer updatedAt per key
  if (remote.testSessions) {
    for (const k of Object.keys(remote.testSessions)) {
      const r = remote.testSessions[k];
      const l = st.testSessions[k];
      if (!l || (r && (r.updatedAt || 0) > (l.updatedAt || 0))) {
        st.testSessions[k] = r;
      }
    }
  }

  // 9. Aggregate stats: take maximums so counts never regress
  if (remote.stats) {
    st.stats.testsTaken = Math.max(st.stats.testsTaken || 0, remote.stats.testsTaken || 0);
    st.stats.answered = Math.max(st.stats.answered || 0, remote.stats.answered || 0);
    st.stats.correct = Math.max(st.stats.correct || 0, remote.stats.correct || 0);
    st.stats.startDate = Math.min(st.stats.startDate || Date.now(), remote.stats.startDate || Date.now());
  }

  saveQuiet();
}

export function setUiStyle(style) {
  const valid = ['minimal', 'paper', 'classic'].includes(style) ? style : 'minimal';
  const st = getState();
  st.settings.uiStyle = valid;
  saveQuiet();
  return valid;
}

export function recordLastStudy(bookId, unitId = '') {
  if (!bookId) return;
  const st = getState();
  st.lastStudy = { bookId, unitId: unitId || '', at: Date.now() };
  saveQuiet();
}

export { saveQuiet };
