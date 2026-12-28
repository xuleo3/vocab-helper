// ============================================================
// Check-in View & Interactive Multi-Theme Poster Modal
// ============================================================

import { getState, getTestRecords, getVisibleBooks, setSettings, todayStats } from '../core/store.js';
import { esc, fmtTime } from '../core/utils.js';
import { modal, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';
import { POSTER_THEMES, renderCheckinPreviewHtml, saveCheckinPng } from '../ui/poster.js';

let activeRecord = null;

export function renderCheckin() {
  const list = getTestRecords();
  const books = getVisibleBooks().filter((b) => b.kind !== 'oral');
  const currentTheme = getState().settings.posterTheme || 'indigo';

  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <div>
          <h1>学习打卡海报</h1>
          <p class="muted">每次完成测试后自动按单元汇总，支持切换 3 套配色并导出高清 PNG。</p>
        </div>
        <div class="seg" aria-label="默认海报配色">
          ${POSTER_THEMES.map((t) => `
            <button class="seg-btn ${currentTheme === t.id ? 'active' : ''}" type="button" data-action="poster-theme" data-theme="${t.id}">
              ${esc(t.name)}
            </button>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  if (list.length) {
    const unitMap = new Map();
    list.forEach((r, idx) => {
      const key = `${r.bookName || ''}||${r.unitName || ''}`;
      if (!unitMap.has(key)) unitMap.set(key, { latest: r, latestIdx: idx, count: 0 });
      unitMap.get(key).count++;
    });
    const units = Array.from(unitMap.values()).sort((a, b) => (b.latest.time || 0) - (a.latest.time || 0));

    html += `<div class="section-title"><h2>按单元汇总（${units.length} 个单元）</h2></div>`;
    html += `<div class="book-grid">${units.map((u) => {
      const r = u.latest;
      const acc = r.total ? Math.round((r.correct / r.total) * 100) : 0;
      return `
        <div class="card">
          <div class="eb-head">
            <span class="eb-name">${esc(r.bookName || '')} · ${esc(r.unitName || '全部单元')}</span>
            <span class="muted small">${fmtTime(r.time)}</span>
          </div>
          <div class="muted small">最近成绩：答对 ${r.correct} / ${r.total} · 正确率 <b class="checkin-rec-acc">${acc}%</b> · 共测 ${u.count} 次</div>
          <div class="btn-row">
            <button class="btn btn-sm btn-primary" type="button" data-action="checkin-preview" data-idx="${u.latestIdx}">预览海报</button>
            <button class="btn btn-sm" type="button" data-action="checkin-image" data-idx="${u.latestIdx}">${uiIcon('download', 14)} 保存 PNG</button>
          </div>
        </div>
      `;
    }).join('')}</div>`;

    html += `<div class="section-title"><h2>全部测试记录（${list.length}）</h2></div>`;
    html += `<div class="card-list">${list.slice(0, 60).map((r, i) => {
      const acc = r.total ? Math.round((r.correct / r.total) * 100) : 0;
      return `
        <div class="card">
          <div class="eb-head">
            <div>
              <span class="eb-name" style="margin-bottom:2px">${esc(r.bookName || '')} · ${esc(r.unitName || r.scopeLabel || '')}</span>
              <span class="muted small">答对 ${r.correct} / ${r.total} · 正确率 <b class="checkin-rec-acc">${acc}%</b> · ${fmtTime(r.time)}</span>
            </div>
            <div class="btn-row tight">
              <button class="btn btn-sm btn-primary" type="button" data-action="checkin-preview" data-idx="${i}">预览</button>
              <button class="btn btn-sm" type="button" data-action="checkin-image" data-idx="${i}">${uiIcon('download', 13)} PNG</button>
            </div>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  } else {
    html += '<div class="card empty-state">还没有测试记录——完成任意一次测试后，这里会自动生成对应单元的打卡海报。</div>';
  }

  html += `
    <details class="card" style="margin-top:20px">
      <summary class="muted" style="cursor:pointer;font-weight:700">手动补录旧成绩（生成打卡图）</summary>
      <div class="form-card" style="margin-top:14px">
        <div class="form-group">
          <label>词库</label>
          <select class="input" id="ckBook">${books.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>
        </div>
        <div class="form-group">
          <label>单元 / 章节名称</label>
          <input class="input" id="ckUnit" placeholder="例如：Chapter 3 · Test Paper 1">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>总题数</label>
            <input class="input" id="ckTotal" type="number" min="1" placeholder="例如 100">
          </div>
          <div class="form-group">
            <label>答错数</label>
            <input class="input" id="ckWrong" type="number" min="0" placeholder="例如 12">
          </div>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-action="checkin-manual">${uiIcon('image', 15)} 生成打卡海报</button>
        </div>
      </div>
    </details>
  `;

  return html;
}

export function resolveCheckinRecord(idxOrObj) {
  if (idxOrObj && typeof idxOrObj === 'object' && typeof idxOrObj.total === 'number') return idxOrObj;
  if (idxOrObj === 'active') return activeRecord;
  const list = getTestRecords();
  const n = Number(idxOrObj);
  return (Number.isFinite(n) ? list[n] : list[0]) || null;
}

export function openCheckinModal(idxOrObj) {
  const rec = resolveCheckinRecord(idxOrObj);
  if (!rec) { toast('还没有测试记录，先完成一次测试吧', 'error'); return; }
  activeRecord = rec;
  const streak = todayStats().streak;
  let themeId = getState().settings.posterTheme || 'indigo';

  const renderBody = () => `
    <div class="modal-head">
      <h3>${uiIcon('camera', 16)} 打卡海报预览</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="seg" style="margin-bottom:14px">
        ${POSTER_THEMES.map((t) => `
          <button class="seg-btn ${themeId === t.id ? 'active' : ''}" type="button" data-poster-pick="${t.id}">${esc(t.name)}</button>
        `).join('')}
      </div>
      <div id="posterPreviewSlot">${renderCheckinPreviewHtml(rec, themeId, streak)}</div>
      <div class="btn-row center" style="margin-top:16px">
        <button class="btn btn-primary btn-lg" type="button" id="posterDownloadBtn">${uiIcon('download', 15)} 保存高清 PNG</button>
        <button class="btn" type="button" data-action="modal-close">关闭</button>
      </div>
      <p class="muted small center" style="margin-top:10px">提示：也可直接手机截图保存。</p>
    </div>
  `;

  const ov = modal(renderBody(), { size: 'lg' });
  if (!ov) return;

  ov.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-poster-pick]');
    if (pick) {
      themeId = pick.dataset.posterPick;
      setSettings({ posterTheme: themeId });
      ov.querySelectorAll('[data-poster-pick]').forEach((b) => b.classList.toggle('active', b.dataset.posterPick === themeId));
      const slot = ov.querySelector('#posterPreviewSlot');
      if (slot) slot.innerHTML = renderCheckinPreviewHtml(rec, themeId, streak);
      return;
    }
    if (e.target.closest('#posterDownloadBtn')) {
      saveCheckinPng(rec, themeId, streak)
        .then(() => toast('高清打卡海报已保存', 'success'))
        .catch((err) => toast(err.message, 'error'));
    }
  });
}

export function downloadCheckinByIdx(idxOrObj) {
  const rec = resolveCheckinRecord(idxOrObj);
  if (!rec) { toast('还没有测试记录', 'error'); return; }
  const themeId = getState().settings.posterTheme || 'indigo';
  const streak = todayStats().streak;
  saveCheckinPng(rec, themeId, streak)
    .then(() => toast('高清打卡海报已保存', 'success'))
    .catch((err) => toast(err.message, 'error'));
}
