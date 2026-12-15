// ============================================================
// Ebbinghaus / SM-2 Spaced Repetition Engine (Pure Functions)
// Works alongside the user's round-based Error Books without
// interfering with existing workflows.
// Stages 0..6 -> intervals: 0d, 1d, 2d, 4d, 7d, 15d, 30d
// ============================================================

const DAY_MS = 24 * 60 * 60 * 1000;
export const SRS_INTERVALS = [0, 1, 2, 4, 7, 15, 30];

export function stageLabel(stage) {
  if (stage <= 0) return '新词 / 重学';
  if (stage <= 2) return '初记';
  if (stage <= 4) return '熟悉';
  return '牢记';
}

export function recordReview(srsMap, wid, correct, now = Date.now()) {
  const cur = srsMap[wid] || { stage: 0, nextDue: now, lastAt: 0, streak: 0, lapses: 0 };
  let next;
  if (correct) {
    const nextStage = Math.min(SRS_INTERVALS.length - 1, (cur.stage || 0) + 1);
    const days = SRS_INTERVALS[nextStage];
    next = {
      stage: nextStage,
      nextDue: now + days * DAY_MS,
      lastAt: now,
      streak: (cur.streak || 0) + 1,
      lapses: cur.lapses || 0
    };
  } else {
    next = {
      stage: 0,
      nextDue: now,
      lastAt: now,
      streak: 0,
      lapses: (cur.lapses || 0) + 1
    };
  }
  srsMap[wid] = next;
  return next;
}

export function getDueWordIds(srsMap = {}, now = Date.now(), filterFn = null) {
  const list = [];
  const keys = Object.keys(srsMap);
  for (let i = 0; i < keys.length; i++) {
    const wid = keys[i];
    const rec = srsMap[wid];
    if (!rec) continue;
    if ((rec.nextDue || 0) <= now) {
      if (!filterFn || filterFn(wid, rec)) {
        list.push({ wid, nextDue: rec.nextDue || 0, lapses: rec.lapses || 0, stage: rec.stage || 0 });
      }
    }
  }
  // Prioritize words with more lapses & most overdue
  list.sort((a, b) => (b.lapses - a.lapses) || (a.nextDue - b.nextDue));
  return list.map((x) => x.wid);
}

export function getMemorySummary(srsMap = {}, now = Date.now()) {
  let due = 0;
  let learning = 0;
  let familiar = 0;
  let solid = 0;
  const keys = Object.keys(srsMap);
  for (let i = 0; i < keys.length; i++) {
    const rec = srsMap[keys[i]];
    if (!rec) continue;
    if ((rec.nextDue || 0) <= now) due++;
    const st = rec.stage || 0;
    if (st <= 2) learning++;
    else if (st <= 4) familiar++;
    else solid++;
  }
  return { totalTracked: keys.length, due, learning, familiar, solid };
}

export function mergeSrsMaps(localMap = {}, remoteMap = {}) {
  const merged = Object.assign({}, localMap);
  for (const wid of Object.keys(remoteMap || {})) {
    const r = remoteMap[wid];
    const l = merged[wid];
    if (!r) continue;
    if (!l || (r.lastAt || 0) > (l.lastAt || 0)) {
      merged[wid] = Object.assign({}, r);
    }
  }
  return merged;
}
