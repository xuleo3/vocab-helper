// ============================================================
// CloudSync (Vercel Blob + Field-Level Smart Merge)
// - 100% compatible with existing passphrase & Vercel Blob store
// - Syncs BOTH main progress AND Life Scenes (`vocab_scene_v1`)
// - Smart Merge: merges offline progress from phone & PC instead of overwriting!
// - Empty-device protection prevents blank device from wiping cloud data
// ============================================================

import { getState, exportSyncObject, mergeSyncObject, saveQuiet, onSave } from './store.js';
import { exportSceneSyncObject, mergeSceneSyncObject, hasSceneProgress, onSceneSave } from './sceneStore.js';

const DEFAULT_CLOUD_ORIGIN = 'https://vocab-helper-blond.vercel.app';
const LS_PASS = 'vocab_sync_pass';
const LS_AUTO = 'vocab_cloud_auto';

function getSyncApiUrl() {
  const custom = (getState().settings && getState().settings.cloudOrigin) || '';
  const base = (custom.trim() || DEFAULT_CLOUD_ORIGIN).replace(/\/+$/, '');
  return `${base}/api/sync`;
}

let lastAutoAt = 0;
let busy = false;

export function getSyncPass() {
  try { return localStorage.getItem(LS_PASS) || ''; } catch (e) { return ''; }
}

export function setSyncPass(val) {
  try { localStorage.setItem(LS_PASS, String(val || '').trim()); } catch (e) {}
}

export function getAutoSync() {
  try { return localStorage.getItem(LS_AUTO) === '1'; } catch (e) { return false; }
}

export function setAutoSync(on) {
  try { localStorage.setItem(LS_AUTO, on ? '1' : '0'); } catch (e) {}
}

async function parseRes(res) {
  let j = null;
  try { j = await res.json(); } catch (e) { j = null; }
  if (!res.ok) throw new Error((j && j.error) || `云同步服务出错 (${res.status})`);
  return j || {};
}

async function apiGet(pass) {
  let res;
  try {
    res = await fetch(`${getSyncApiUrl()}?pass=${encodeURIComponent(pass)}`, { method: 'GET' });
  } catch (e) {
    throw new Error('无法连接云同步服务器（网络不通）——如在国内网络请开启代理后重试，或使用「导出备份」手动同步');
  }
  return parseRes(res);
}

async function apiPost(pass, dataStr, savedAt) {
  let res;
  try {
    res = await fetch(getSyncApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pass, data: dataStr, savedAt })
    });
  } catch (e) {
    throw new Error('无法连接云同步服务器（网络不通）——如在国内网络请开启代理后重试，或使用「导出备份」手动同步');
  }
  return parseRes(res);
}

function payloadMeaningful(dataStr) {
  try {
    const p = typeof dataStr === 'string' ? JSON.parse(dataStr) : dataStr;
    if (!p || typeof p !== 'object') return false;
    if (p.mastered && Object.keys(p.mastered).length) return true;
    if (p.wordStats && Object.keys(p.wordStats).length) return true;
    if (Array.isArray(p.errorBooks) && p.errorBooks.some((b) => b && b.words && Object.keys(b.words).length)) return true;
    if (p.important && p.important.words && Object.keys(p.important.words).length) return true;
    if (p.frequent && p.frequent.words && Object.keys(p.frequent.words).length) return true;
    if (p.wangluGreen && Object.keys(p.wangluGreen).length) return true;
    if (p.testRecords && p.testRecords.length) return true;
    if (p.stats && ((p.stats.answered || 0) > 0 || (p.stats.testsTaken || 0) > 0)) return true;
    if (p.scene && (
      (p.scene.mastered && Object.keys(p.scene.mastered).length) ||
      (Array.isArray(p.scene.errorBooks) && p.scene.errorBooks.some((b) => b && b.words && Object.keys(b.words).length))
    )) return true;
    return false;
  } catch (e) {
    return false;
  }
}

function buildPayloadString() {
  return JSON.stringify(exportSyncObject(exportSceneSyncObject()));
}

function localMeaningful() {
  return payloadMeaningful(exportSyncObject(null)) || hasSceneProgress();
}

function setLocalSavedAt(t) {
  const st = getState();
  st.sync = st.sync || { lastSavedAt: 0, localChangedAt: 0, dirty: false };
  st.sync.lastSavedAt = t;
  st.sync.localChangedAt = t;
  st.sync.dirty = false;
  saveQuiet();
}

export async function cloudPush() {
  const pass = getSyncPass();
  if (!pass) throw new Error('请先在「设置」里填写同步口令');
  if (!localMeaningful()) throw new Error('本机还没有学习进度，已阻止上传空数据');
  const savedAt = Date.now();
  await apiPost(pass, buildPayloadString(), savedAt);
  setLocalSavedAt(savedAt);
  return savedAt;
}

export async function cloudPull() {
  const pass = getSyncPass();
  if (!pass) throw new Error('请先在「设置」里填写同步口令');
  const j = await apiGet(pass);
  if (!j || j.empty || !j.data || !payloadMeaningful(j.data)) return 'empty';
  const parsed = JSON.parse(j.data);
  mergeSyncObject(parsed);
  if (parsed.scene) mergeSceneSyncObject(parsed.scene);
  const cloudAt = Number(j.savedAt) || Date.now();
  setLocalSavedAt(cloudAt);
  return 'merged';
}

/**
 * Zero-loss Smart Two-Way Sync:
 * 1. Fetch cloud snapshot
 * 2. If cloud has data -> field-level merge cloud into local (preserving BOTH devices' work!)
 * 3. If local had new changes or cloud was empty -> push the merged snapshot back up
 */
export async function cloudSync() {
  const pass = getSyncPass();
  if (!pass) throw new Error('请先在「设置」里填写同步口令');
  const st = getState();
  const localDirty = !!(st.sync && st.sync.dirty);
  const localAt = (st.sync && st.sync.lastSavedAt) || 0;
  const localHasData = localMeaningful();

  const j = await apiGet(pass);
  const cloudHasData = !!(j && !j.empty && j.data && payloadMeaningful(j.data));

  if (!cloudHasData) {
    if (localHasData) {
      await cloudPush();
      return 'pushed';
    }
    return 'noop';
  }

  const cloudAt = Number(j.savedAt) || 0;
  const parsed = JSON.parse(j.data);

  if (cloudAt > localAt || localDirty || !localHasData) {
    mergeSyncObject(parsed);
    if (parsed.scene) mergeSceneSyncObject(parsed.scene);

    if (localDirty && localHasData) {
      const savedAt = Date.now();
      await apiPost(pass, buildPayloadString(), savedAt);
      setLocalSavedAt(savedAt);
      return 'merged-pushed';
    }
    setLocalSavedAt(cloudAt);
    return 'pulled';
  }

  if (cloudAt < localAt && localHasData) {
    await cloudPush();
    return 'pushed';
  }

  return 'same';
}

export function initAutoSync(onSyncedCallback) {
  const triggerAutoSave = () => {
    if (!getAutoSync() || !getSyncPass()) return;
    const st = getState();
    if (!((st.sync && st.sync.lastSavedAt) > 0)) return;
    const now = Date.now();
    if (now - lastAutoAt < 30000 || busy) return;
    lastAutoAt = now;
    busy = true;
    cloudSync().catch(() => {}).finally(() => { busy = false; });
  };

  onSave(triggerAutoSave);
  onSceneSave(triggerAutoSave);

  // Initial pull/merge on app boot if previously synced
  setTimeout(async () => {
    if (!getAutoSync() || !getSyncPass()) return;
    const st = getState();
    if (!((st.sync && st.sync.lastSavedAt) > 0)) return;
    busy = true;
    try {
      const res = await cloudSync();
      if (onSyncedCallback) onSyncedCallback(res);
    } catch (e) {
      // Silent on boot unless user triggers manually
    } finally {
      busy = false;
    }
  }, 800);
}
