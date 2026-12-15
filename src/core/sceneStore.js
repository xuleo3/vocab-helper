// ============================================================
// Scene Store (生活场景 · 看图认词)
// - Strictly preserves independent storage key `vocab_scene_v1`
// - Does NOT serialize built-in scene catalog into localStorage
// - Adds user English aliases (`answerEn`) for "Accept my answer"
// - Participates in CloudSync & JSON Backup!
// ============================================================

import { evaluateEnAnswer, normEn } from './grader.js';
import { uid } from './utils.js';

const LS_KEY = 'vocab_scene_v1';
const FREQ_THRESHOLD = 2;

let state = null;
let sceneBooks = [];
let sceneWords = Object.create(null);
const saveListeners = new Set();

function initSceneCatalog() {
  if (sceneBooks.length) return;
  const raw = (typeof window !== 'undefined' && Array.isArray(window.SCENE_BOOKS)) ? window.SCENE_BOOKS : [];
  sceneBooks = [];
  sceneWords = Object.create(null);
  raw.forEach((sc) => {
    const wordIds = [];
    (sc.words || []).forEach((w, wi) => {
      const wid = `${sc.id}_${wi}`;
      sceneWords[wid] = {
        id: wid,
        en: w[0],
        headword: w[0],
        zh: w[1],
        emoji: w[2],
        pos: w[3] || '',
        sceneId: sc.id,
        sceneName: sc.name
      };
      wordIds.push(wid);
    });
    sceneBooks.push({ id: sc.id, name: sc.name, icon: sc.icon, photo: sc.photo || '', wordIds });
  });
}

function defaultState() {
  return {
    errorBooks: [],
    important: { words: {} },
    frequent: { words: {} },
    mastered: {},
    wordStats: {},
    testSessions: {},
    answerEn: {},
    stats: { testsTaken: 0, answered: 0, correct: 0 },
    pexelsKey: ''
  };
}

function persist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
}

function save() {
  persist();
  saveListeners.forEach((fn) => { try { fn(); } catch (e) {} });
}

export function onSceneSave(fn) {
  saveListeners.add(fn);
  return () => saveListeners.delete(fn);
}

export function initSceneStore() {
  initSceneCatalog();
  try {
    const raw = localStorage.getItem(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const d = defaultState();
    state = Object.assign(d, {
      errorBooks: Array.isArray(parsed.errorBooks) ? parsed.errorBooks : [],
      important: parsed.important && parsed.important.words ? parsed.important : { words: {} },
      frequent: parsed.frequent && parsed.frequent.words ? parsed.frequent : { words: {} },
      mastered: Object.assign({}, parsed.mastered || {}),
      wordStats: Object.assign({}, parsed.wordStats || {}),
      testSessions: Object.assign({}, parsed.testSessions || {}),
      answerEn: Object.assign({}, parsed.answerEn || {}),
      stats: Object.assign(d.stats, parsed.stats || {}),
      pexelsKey: parsed.pexelsKey || ''
    });
  } catch (e) {
    state = defaultState();
  }
  return state;
}

export function getSceneState() {
  if (!state) initSceneStore();
  return state;
}

export function getScenes() { initSceneCatalog(); return sceneBooks; }
export function getScene(id) { initSceneCatalog(); return sceneBooks.find((b) => b.id === id) || null; }
export function getSceneWord(id) { initSceneCatalog(); return sceneWords[id] || null; }
export function getSceneWords(sceneId) {
  const sc = getScene(sceneId);
  return sc ? sc.wordIds.map((id) => sceneWords[id]).filter(Boolean) : [];
}

export function getPexelsKey() { return getSceneState().pexelsKey || ''; }
export function setPexelsKey(k) { getSceneState().pexelsKey = String(k || '').trim(); save(); }

export function sceneProgress(sceneId) {
  const sc = getScene(sceneId);
  if (!sc) return { total: 0, learned: 0, pct: 0 };
  const mastered = getSceneState().mastered;
  let learned = 0;
  for (let i = 0; i < sc.wordIds.length; i++) if (mastered[sc.wordIds[i]]) learned++;
  return { total: sc.wordIds.length, learned, pct: sc.wordIds.length ? Math.round((learned / sc.wordIds.length) * 100) : 0 };
}

export function sceneOverallStats() {
  initSceneCatalog();
  const st = getSceneState();
  const total = sceneBooks.reduce((s, b) => s + b.wordIds.length, 0);
  const pendingErrors = st.errorBooks.reduce((s, b) => s + getSceneErrorCounts(b).pending, 0);
  return {
    scenes: sceneBooks.length,
    total,
    mastered: Object.keys(st.mastered).length,
    errorBooks: st.errorBooks.filter((b) => b.words && Object.keys(b.words).length > 0).length,
    pendingErrors,
    frequent: Object.keys(st.frequent.words).length,
    important: Object.keys(st.important.words).length,
    answered: st.stats.answered || 0,
    correct: st.stats.correct || 0,
    acc: st.stats.answered ? Math.round((st.stats.correct / st.stats.answered) * 100) : 0,
    testsTaken: st.stats.testsTaken || 0
  };
}

export function sceneChildrenOf(ebId) { return getSceneState().errorBooks.filter((b) => b.parentId === ebId); }
export function getSceneErrorBook(id) { return getSceneState().errorBooks.find((b) => b.id === id) || null; }
export function getSceneErrorWords(eb, pendingOnly = false) {
  if (!eb || !eb.words) return [];
  return Object.keys(eb.words)
    .filter((id) => !pendingOnly || !eb.words[id].mastered)
    .map((id) => getSceneWord(id))
    .filter(Boolean);
}
export function getSceneErrorCounts(eb) {
  const entries = eb && eb.words ? Object.values(eb.words) : [];
  const mastered = entries.filter((e) => !!e.mastered).length;
  return { total: entries.length, mastered, pending: entries.length - mastered };
}

function childRound(parent) {
  const base = ((parent && parent.round) || 0) + 1;
  const existing = sceneChildrenOf(parent.id).reduce((m, c) => Math.max(m, c.round || 1), 0) + 1;
  return Math.max(base, existing);
}

export function ensureSceneErrorBook({ sceneId, kind, parentId = null }) {
  const st = getSceneState();
  let eb = st.errorBooks.find((b) => b.sceneId === sceneId && b.kind === kind && (b.parentId || null) === (parentId || null));
  if (!eb) {
    const sc = getScene(sceneId);
    const parent = parentId ? getSceneErrorBook(parentId) : null;
    const nm = sc ? sc.name : '生活场景';
    const name = kind === 'r1' ? `${nm} · 第1次错题本`
      : kind === 'r2' ? `${nm} · 第2次错题本`
      : (kind === 'sub' && parent ? `${parent.name} · 第${childRound(parent)}轮` : `${nm} · 错题本`);
    eb = {
      id: uid('sc'),
      sceneId,
      parentId: parentId || null,
      kind,
      name,
      round: kind === 'sub' ? (parent ? childRound(parent) : 1) : (kind === 'r1' ? 1 : 2),
      words: {},
      createdAt: Date.now()
    };
    st.errorBooks.push(eb);
    save();
  }
  return eb;
}

export function newSceneSubErrorBook(parentId) {
  const st = getSceneState();
  const parent = getSceneErrorBook(parentId);
  const round = parent ? childRound(parent) : 1;
  const eb = {
    id: uid('sc'),
    sceneId: parent ? parent.sceneId : null,
    parentId: parentId || null,
    kind: 'sub',
    name: `${parent ? parent.name : '错题本'} · 第${round}轮`,
    round,
    words: {},
    createdAt: Date.now()
  };
  st.errorBooks.push(eb);
  save();
  return eb;
}

export function recordSceneWrong({ wid, sceneId, kind, parentId, targetEbId }) {
  const w = getSceneWord(wid);
  if (!w) return null;
  const st = getSceneState();
  const eb = targetEbId
    ? getSceneErrorBook(targetEbId)
    : ensureSceneErrorBook({ sceneId: sceneId || w.sceneId, kind: kind || 'r1', parentId: parentId || null });
  const now = Date.now();
  if (eb) {
    const e = eb.words[wid] || (eb.words[wid] = { wrongCount: 0, firstAt: now, lastAt: now, mastered: false });
    e.wrongCount++;
    e.lastAt = now;
    e.mastered = false;
  }
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: now, lastAt: now });
  ws.wrongCount++;
  ws.lastAt = now;
  if (ws.wrongCount >= FREQ_THRESHOLD && !st.frequent.words[wid]) {
    st.frequent.words[wid] = { wrongCount: ws.wrongCount, firstAt: ws.firstAt, lastAt: ws.lastAt, manual: false };
  }
  delete st.mastered[wid];
  save();
  return eb;
}

export function markSceneCorrect(wid, masterInEbId = null) {
  const st = getSceneState();
  st.mastered[wid] = Date.now();
  if (masterInEbId) {
    const p = getSceneErrorBook(masterInEbId);
    if (p && p.words[wid]) p.words[wid].mastered = true;
  }
  save();
}

export function bumpSceneWordStats(wid) {
  const st = getSceneState();
  const now = Date.now();
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: now, lastAt: now });
  ws.wrongCount++;
  ws.lastAt = now;
  delete st.mastered[wid];
  save();
}

export function finishSceneStats(answered, correct) {
  const st = getSceneState();
  st.stats.testsTaken++;
  st.stats.answered += answered;
  st.stats.correct += correct;
  save();
}

export function removeSceneErrorWord(ebId, wid) { const eb = getSceneErrorBook(ebId); if (eb) { delete eb.words[wid]; save(); } }
export function clearSceneErrorBook(ebId) { const eb = getSceneErrorBook(ebId); if (eb) { eb.words = {}; save(); } }

export function toggleSceneImportant(wid, on) {
  const st = getSceneState();
  const next = typeof on === 'boolean' ? on : !st.important.words[wid];
  if (next) st.important.words[wid] = { addedAt: Date.now() };
  else delete st.important.words[wid];
  save();
  return next;
}
export function removeSceneImportant(wid) { delete getSceneState().important.words[wid]; save(); }
export function getSceneImportantWords() { return Object.keys(getSceneState().important.words).map((id) => getSceneWord(id)).filter(Boolean); }

export function toggleSceneFrequent(wid, on) {
  const st = getSceneState();
  const ws = st.wordStats[wid] || (st.wordStats[wid] = { wrongCount: 0, firstAt: Date.now(), lastAt: Date.now() });
  if (on) st.frequent.words[wid] = { wrongCount: ws.wrongCount, firstAt: ws.firstAt, lastAt: ws.lastAt, manual: true };
  else delete st.frequent.words[wid];
  save();
}
export function removeSceneFrequent(wid) { delete getSceneState().frequent.words[wid]; save(); }
export function getSceneFrequentWords() { return Object.keys(getSceneState().frequent.words).map((id) => getSceneWord(id)).filter(Boolean); }

export function markSceneMastered(wid, on) {
  const st = getSceneState();
  if (on) st.mastered[wid] = Date.now();
  else delete st.mastered[wid];
  save();
}

export function sceneSessionKey(scope) {
  if (!scope) return '';
  if (scope.preset === 'scene') return `sc_${scope.sceneId}_${scope.kind || 'r1'}`;
  if (scope.preset === 'error' || scope.preset === 'retest') return `sceb_${scope.parentEbId}`;
  if (scope.preset === 'frequent') return 'scfreq';
  if (scope.preset === 'important') return 'scimp';
  return '';
}

export function saveSceneSession(key, scope, answered, progressData) {
  if (!key) return;
  const st = getSceneState();
  const old = st.testSessions[key];
  st.testSessions[key] = {
    scope,
    answered: answered || [],
    progress: progressData || (old && old.progress) || null,
    startedAt: old ? old.startedAt : Date.now(),
    updatedAt: Date.now()
  };
  save();
}

export function getSceneSession(key) { return (key && getSceneState().testSessions[key]) || null; }
export function clearSceneSession(key) { if (key && getSceneState().testSessions[key]) { delete getSceneState().testSessions[key]; save(); } }

export function evaluateSceneAnswer(w, input) {
  const aliases = getSceneState().answerEn[w && w.id] || [];
  return evaluateEnAnswer(w, input, aliases, { allowOneTypo: true });
}

export function acceptSceneAlias(wid, input, opts = {}) {
  const alias = String(input || '').trim();
  if (!wid || !normEn(alias)) return false;
  const st = getSceneState();
  const list = st.answerEn[wid] || (st.answerEn[wid] = []);
  if (!list.some((x) => normEn(x) === normEn(alias))) list.push(alias);
  if (opts.errorBookId) {
    const eb = getSceneErrorBook(opts.errorBookId);
    const e = eb && eb.words[wid];
    if (e) { e.wrongCount = Math.max(0, (e.wrongCount || 0) - 1); if (!e.wrongCount) delete eb.words[wid]; }
  }
  const ws = st.wordStats[wid];
  if (ws) { ws.wrongCount = Math.max(0, (ws.wrongCount || 0) - 1); if (!ws.wrongCount) delete st.wordStats[wid]; }
  const fr = st.frequent.words[wid];
  const nowWrong = st.wordStats[wid] ? st.wordStats[wid].wrongCount : 0;
  if (fr && !fr.manual && nowWrong < FREQ_THRESHOLD) delete st.frequent.words[wid];
  st.mastered[wid] = Date.now();
  if (opts.masterInBookId) {
    const p = getSceneErrorBook(opts.masterInBookId);
    if (p && p.words[wid]) p.words[wid].mastered = true;
  }
  save();
  return true;
}

export function hasSceneProgress() {
  const st = getSceneState();
  return !!(
    Object.keys(st.mastered).length ||
    Object.keys(st.wordStats).length ||
    Object.keys(st.important.words).length ||
    Object.keys(st.frequent.words).length ||
    st.errorBooks.some((b) => b.words && Object.keys(b.words).length)
  );
}

export function exportSceneSyncObject() {
  const st = getSceneState();
  return {
    mastered: st.mastered,
    errorBooks: st.errorBooks,
    important: st.important,
    frequent: st.frequent,
    wordStats: st.wordStats,
    testSessions: st.testSessions,
    answerEn: st.answerEn,
    stats: st.stats
  };
}

export function mergeSceneSyncObject(remote) {
  if (!remote || typeof remote !== 'object') return;
  const st = getSceneState();
  if (remote.mastered) {
    for (const wid of Object.keys(remote.mastered)) {
      const rv = Number(remote.mastered[wid]) || 0;
      const lv = Number(st.mastered[wid]) || 0;
      if (rv > lv) st.mastered[wid] = rv;
    }
  }
  if (remote.wordStats) {
    for (const wid of Object.keys(remote.wordStats)) {
      const r = remote.wordStats[wid];
      const l = st.wordStats[wid];
      if (!l) st.wordStats[wid] = Object.assign({}, r);
      else st.wordStats[wid] = {
        wrongCount: Math.max(l.wrongCount || 0, r.wrongCount || 0),
        firstAt: Math.min(l.firstAt || Date.now(), r.firstAt || Date.now()),
        lastAt: Math.max(l.lastAt || 0, r.lastAt || 0)
      };
    }
  }
  if (Array.isArray(remote.errorBooks)) {
    const byId = new Map(st.errorBooks.map((b) => [b.id, b]));
    remote.errorBooks.forEach((reb) => {
      if (!reb || !reb.id) return;
      let target = byId.get(reb.id) || st.errorBooks.find(
        (b) => b.sceneId === reb.sceneId && b.kind === reb.kind && b.round === reb.round
      );
      if (!target) {
        target = JSON.parse(JSON.stringify(reb));
        st.errorBooks.push(target);
        byId.set(target.id, target);
      } else if (reb.words) {
        target.words = target.words || {};
        for (const wid of Object.keys(reb.words)) {
          const rw = reb.words[wid];
          const lw = target.words[wid];
          if (!lw || (rw.lastAt || 0) >= (lw.lastAt || 0)) {
            target.words[wid] = Object.assign({}, lw || {}, rw, {
              wrongCount: Math.max((lw && lw.wrongCount) || 0, rw.wrongCount || 0)
            });
          }
        }
      }
    });
  }
  if (remote.important && remote.important.words) Object.assign(st.important.words, remote.important.words);
  if (remote.frequent && remote.frequent.words) Object.assign(st.frequent.words, remote.frequent.words);
  if (remote.answerEn) {
    for (const wid of Object.keys(remote.answerEn)) {
      st.answerEn[wid] = Array.from(new Set([...(st.answerEn[wid] || []), ...(remote.answerEn[wid] || [])]));
    }
  }
  if (remote.testSessions) {
    for (const k of Object.keys(remote.testSessions)) {
      const r = remote.testSessions[k];
      const l = st.testSessions[k];
      if (!l || (r && (r.updatedAt || 0) > (l.updatedAt || 0))) st.testSessions[k] = r;
    }
  }
  if (remote.stats) {
    st.stats.testsTaken = Math.max(st.stats.testsTaken || 0, remote.stats.testsTaken || 0);
    st.stats.answered = Math.max(st.stats.answered || 0, remote.stats.answered || 0);
    st.stats.correct = Math.max(st.stats.correct || 0, remote.stats.correct || 0);
  }
  persist();
}
