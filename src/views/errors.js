// ============================================================
// Error Books Tree, Important Words & Frequent Errors View
// ============================================================

import {
  getState, getVisibleBooks, getWord, getErrorBook, getErrorBookCounts, getErrorMasterTarget,
  graduateErrorWord, reopenErrorWord, unitNameOf, getUnitIdByName, removeErrorWord, clearErrorBook,
  removeFrequent, removeImportant
} from '../core/store.js';
import { esc, shortUnit } from '../core/utils.js';
import { posBadge, speakBtn, meaningPreview, modal, confirmBox, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

export function renderErrors() {
  const st = getState();
  const impCount = Object.keys(st.important.words).length;
  const freqCount = Object.keys(st.frequent.words).length;
  const books = getVisibleBooks().filter((b) => b.kind !== 'oral');

  const target = getErrorMasterTarget();

  let html = `
    <div class="page-head">
      <h1>错题本与重点收藏</h1>
      <p class="muted">每本词库统一维护 1 个错题本，三段毕业机制：<b>待复习 → 巩固中 → 已彻底攻克</b>（默认连续答对 ${target} 次自动移出待测，也支持一键彻底斩词）。</p>
    </div>

    <div class="book-grid">
      <div class="card error-book-card">
        <div class="eb-head">
          <div>
            <span class="eb-name">${uiIcon('star-fill', 15)} 重要单词本（${impCount}）</span>
            <p class="muted small" style="margin:0">学习或测试中点击星标收藏的核心单词。</p>
          </div>
          <div class="eb-actions">
            ${impCount ? `
              <button class="btn btn-sm btn-primary" type="button" data-action="test-important">重测</button>
              <button class="btn btn-sm" type="button" data-action="view-important">查看</button>
            ` : '<span class="muted small">暂无</span>'}
          </div>
        </div>
      </div>

      <div class="card error-book-card">
        <div class="eb-head">
          <div>
            <span class="eb-name">${uiIcon('flame', 15)} 经常错词本（${freqCount}）</span>
            <p class="muted small" style="margin:0">累计答错 ${st.settings.freqThreshold} 次以上自动收录，也可手动添加。</p>
          </div>
          <div class="eb-actions">
            ${freqCount ? `
              <button class="btn btn-sm btn-primary" type="button" data-action="test-frequent">重测</button>
              <button class="btn btn-sm" type="button" data-action="view-frequent">查看</button>
            ` : '<span class="muted small">暂无</span>'}
          </div>
        </div>
      </div>
    </div>
  `;

  books.forEach((book) => {
    const eb = st.errorBooks.find((e) => e.bookId === book.id && e.words && Object.keys(e.words).length > 0);
    html += `<div class="section-title"><h2>${esc(book.name)} · 错题本</h2></div>`;
    if (!eb) {
      html += '<div class="card"><p class="muted" style="margin:0">还没有错题。完成测试后答错的词会自动归入这里。</p></div>';
      return;
    }

    const counts = getErrorBookCounts(eb);
    const pPct = counts.total ? (counts.pending / counts.total) * 100 : 0;
    const cPct = counts.total ? (counts.consolidating / counts.total) * 100 : 0;
    const mPct = counts.total ? (counts.mastered / counts.total) * 100 : 0;
    const unitCounts = {};
    Object.keys(eb.words).forEach((wid) => {
      const w = getWord(wid);
      if (!w) return;
      const un = unitNameOf(w);
      if (un) unitCounts[un] = (unitCounts[un] || 0) + 1;
    });
    const unitNames = Object.keys(unitCounts);

    html += `
      <div class="card error-book-card">
        <div class="eb-head">
          <div>
            <span class="eb-name">${esc(eb.name)}</span>
            <div class="eb-counts">
              <span class="tag tag-red">${uiIcon('clock', 11)} 待复习 ${counts.pending}</span>
              <span class="tag tag-amber">${uiIcon('refresh', 11)} 巩固中 ${counts.consolidating}</span>
              <span class="tag tag-green">${uiIcon('check', 11)} 已攻克 ${counts.mastered}</span>
              <span class="muted small">共 ${counts.total} 词${unitNames.length ? ` · ${unitNames.length} 个单元` : ''}</span>
            </div>
            <div class="eb-stage-bar" role="img" aria-label="待复习 ${counts.pending}，巩固中 ${counts.consolidating}，已攻克 ${counts.mastered}">
              <span class="eb-seg-pending" style="width:${pPct.toFixed(1)}%"></span>
              <span class="eb-seg-consolidating" style="width:${cPct.toFixed(1)}%"></span>
              <span class="eb-seg-mastered" style="width:${mPct.toFixed(1)}%"></span>
            </div>
            ${unitNames.length ? `
              <div class="chips" style="margin-top:8px">
                ${unitNames.map((un) => `
                  <button class="chip chip-sm" type="button" data-action="view-eb-unit" data-eb="${esc(eb.id)}" data-unit="${esc(un)}">
                    ${esc(shortUnit(un))} (${unitCounts[un]})
                  </button>
                `).join('')}
              </div>
            ` : ''}
          </div>
          <div class="eb-actions">
            ${counts.active
              ? `<button class="btn btn-sm btn-primary" type="button" data-action="test-errorbook" data-eb="${esc(eb.id)}">复习待巩固 (${counts.active})</button>`
              : `<span class="mastered-all">${uiIcon('check-circle', 14)} 已全部彻底攻克</span>`}
            <button class="btn btn-sm" type="button" data-action="view-errorbook" data-eb="${esc(eb.id)}">查看错词</button>
            <button class="btn btn-sm btn-danger" type="button" data-action="clear-errorbook" data-eb="${esc(eb.id)}">清空</button>
          </div>
        </div>
      </div>
    `;
  });

  return html;
}

export function openErrorBookModal(ebId, unitFilter = '', statusFilter = 'active') {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  const st = getState();
  const target = getErrorMasterTarget();
  const counts = getErrorBookCounts(eb);
  const entries = Object.keys(eb.words || {});
  const unitCount = new Map();
  const widUnit = new Map();

  entries.forEach((wid) => {
    const w = getWord(wid);
    if (!w) return;
    const un = unitNameOf(w);
    widUnit.set(wid, un);
    if (un) unitCount.set(un, (unitCount.get(un) || 0) + 1);
  });
  const unitNames = Array.from(unitCount.keys());

  const matchesStatus = (e) => {
    if (!e) return false;
    if (statusFilter === 'mastered') return !!e.mastered;
    if (statusFilter === 'pending') return !e.mastered && !(e.correctStreak > 0);
    if (statusFilter === 'consolidating') return !e.mastered && (e.correctStreak || 0) > 0;
    return !e.mastered; // 'active'
  };

  const filtered = entries.filter((wid) => {
    if (unitFilter && widUnit.get(wid) !== unitFilter) return false;
    return matchesStatus(eb.words[wid]);
  });

  let body = `<div class="muted small">共 ${counts.total} 词 · 连续答对 <b>${target}</b> 次自动彻底攻克（错 ${st.settings.freqThreshold} 次自动进经常错词本）</div>`;
  body += `<div class="chip-row" style="margin-bottom:6px">
    <button class="chip chip-sm ${statusFilter === 'active' ? 'chip-active' : ''}" type="button" data-action="filter-eb-status" data-eb="${esc(ebId)}" data-unit="${esc(unitFilter)}" data-status="active">待巩固 (${counts.active})</button>
    <button class="chip chip-sm ${statusFilter === 'pending' ? 'chip-active' : ''}" type="button" data-action="filter-eb-status" data-eb="${esc(ebId)}" data-unit="${esc(unitFilter)}" data-status="pending">待复习 (${counts.pending})</button>
    <button class="chip chip-sm ${statusFilter === 'consolidating' ? 'chip-active' : ''}" type="button" data-action="filter-eb-status" data-eb="${esc(ebId)}" data-unit="${esc(unitFilter)}" data-status="consolidating">巩固中 (${counts.consolidating})</button>
    <button class="chip chip-sm ${statusFilter === 'mastered' ? 'chip-active' : ''}" type="button" data-action="filter-eb-status" data-eb="${esc(ebId)}" data-unit="${esc(unitFilter)}" data-status="mastered">已攻克 (${counts.mastered})</button>
  </div>`;

  if (unitNames.length > 1) {
    body += `<div class="chip-row">
      <button class="chip chip-sm ${!unitFilter ? 'chip-active' : ''}" type="button" data-action="filter-eb-unit" data-eb="${esc(ebId)}" data-unit="" data-status="${esc(statusFilter)}">全部单元</button>
      ${unitNames.map((un) => `
        <button class="chip chip-sm ${unitFilter === un ? 'chip-active' : ''}" type="button" data-action="filter-eb-unit" data-eb="${esc(ebId)}" data-unit="${esc(un)}" data-status="${esc(statusFilter)}">
          ${esc(shortUnit(un))} (${unitCount.get(un)})
        </button>
      `).join('')}
    </div>`;
  }
  if (unitFilter) {
    const uid = getUnitIdByName(eb.bookId, unitFilter);
    body += `<div class="btn-row">
      <button class="btn btn-sm btn-primary" type="button" data-action="retest-eb-unit" data-eb="${esc(ebId)}" data-unit="${esc(unitFilter)}">重测本单元待巩固词</button>
      ${uid ? `<button class="btn btn-sm" type="button" data-action="goto-study-unit" data-book="${esc(eb.bookId)}" data-unit="${esc(uid)}">去「${esc(shortUnit(unitFilter))}」复习</button>` : ''}
    </div>`;
  }

  if (!filtered.length) {
    body += '<p class="muted" style="margin-top:12px">当前筛选下没有单词。</p>';
  } else {
    body += `<div class="word-list" style="margin-top:12px">${filtered.map((wid) => {
      const w = getWord(wid);
      if (!w) return '';
      const e = eb.words[wid];
      const un = widUnit.get(wid) || '';
      const streak = e.mastered ? target : Math.min(target, e.correctStreak || 0);
      const dots = Array.from({ length: target }, (_, i) => {
        const cls = e.mastered ? 'filled-green' : (i < streak ? 'filled-amber' : '');
        return `<span class="streak-dot ${cls}" aria-hidden="true"></span>`;
      }).join('');
      const streakDotsHtml = `<span class="streak-dots" title="巩固进度 ${streak}/${target}">${dots}</span>`;
      const statusBadge = e.mastered
        ? `<span class="tag tag-green">${uiIcon('check', 11)} 已攻克</span>`
        : ((e.correctStreak || 0) > 0
          ? `<span class="tag tag-amber">巩固 ${e.correctStreak}/${target}</span>`
          : `<span class="tag tag-red">错 ${e.wrongCount} 次</span>`);
      return `
        <div class="word-row" data-action="word-detail" data-wid="${esc(w.id)}">
          <div class="word-row-main">
            <span class="word-h">${esc(w.headword)}</span>
            ${posBadge(w.pos)}
            ${un ? `<span class="tag unit-tag">${esc(shortUnit(un))}</span>` : ''}
            <span class="word-mean">${meaningPreview(w)}</span>
          </div>
          <div class="word-row-side">
            ${streakDotsHtml}
            ${statusBadge}
            ${e.mastered
              ? `<button class="btn btn-xs" type="button" data-action="reopen-error-word" data-eb="${esc(ebId)}" data-wid="${esc(w.id)}" data-unit="${esc(unitFilter)}" data-status="${esc(statusFilter)}">重练</button>`
              : `<button class="btn btn-xs btn-soft" type="button" data-action="graduate-error-word" data-eb="${esc(ebId)}" data-wid="${esc(w.id)}" data-unit="${esc(unitFilter)}" data-status="${esc(statusFilter)}">彻底掌握</button>`}
            ${speakBtn(w.id)}
            <button class="icon-btn icon-btn-sm" type="button" title="移出此错题本" data-action="remove-error-word" data-eb="${esc(ebId)}" data-wid="${esc(w.id)}" data-unit="${esc(unitFilter)}" data-status="${esc(statusFilter)}">${uiIcon('trash', 13)}</button>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  modal(`
    <div class="modal-head">
      <h3>${esc(eb.name)}</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">${body}</div>
  `, { size: 'lg' });
}

export function openFrequentModal() {
  const st = getState();
  const ids = Object.keys(st.frequent.words);
  const body = !ids.length
    ? '<p class="muted">暂无经常错词。</p>'
    : `<div class="word-list">${ids.map((wid) => {
        const w = getWord(wid);
        if (!w) return '';
        const e = st.frequent.words[wid];
        return `
          <div class="word-row" data-action="word-detail" data-wid="${esc(w.id)}">
            <div class="word-row-main">
              <span class="word-h">${esc(w.headword)}</span>
              ${posBadge(w.pos)}
              <span class="word-mean">${meaningPreview(w)}</span>
            </div>
            <div class="word-row-side">
              <span class="tag tag-red">错 ${e.wrongCount} 次</span>
              ${speakBtn(w.id)}
              <button class="icon-btn icon-btn-sm" type="button" title="移出" aria-label="移出" data-action="remove-frequent" data-wid="${esc(w.id)}">${uiIcon('trash', 14)}</button>
            </div>
          </div>
        `;
      }).join('')}</div>`;

  modal(`
    <div class="modal-head">
      <h3>${uiIcon('flame', 15)} 经常错词本（${ids.length}）</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">${body}</div>
  `, { size: 'lg' });
}

export function openImportantModal() {
  const st = getState();
  const ids = Object.keys(st.important.words);
  const body = !ids.length
    ? '<p class="muted">暂无重要单词。</p>'
    : `<div class="word-list">${ids.map((wid) => {
        const w = getWord(wid);
        if (!w) return '';
        return `
          <div class="word-row" data-action="word-detail" data-wid="${esc(w.id)}">
            <div class="word-row-main">
              <span class="word-h">${esc(w.headword)}</span>
              ${posBadge(w.pos)}
              <span class="word-mean">${meaningPreview(w)}</span>
            </div>
            <div class="word-row-side">
              ${speakBtn(w.id)}
              <button class="icon-btn icon-btn-sm" type="button" title="移出重要单词本" aria-label="移出重要单词本" data-action="remove-important" data-wid="${esc(w.id)}">${uiIcon('trash', 14)}</button>
            </div>
          </div>
        `;
      }).join('')}</div>`;

  modal(`
    <div class="modal-head">
      <h3>${uiIcon('star-fill', 15)} 重要单词本（${ids.length}）</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">${body}</div>
  `, { size: 'lg' });
}

export function handleClearErrorBook(ebId, rerender) {
  confirmBox('清空错题本', '确定清空这个错题本的所有单词吗？此操作不可撤销。', () => {
    clearErrorBook(ebId);
    toast('错题本已清空');
    rerender();
  }, { yesText: '清空' });
}

export function handleRemoveErrorWord(ebId, wid, rerender, unitFilter = '', statusFilter = 'active') {
  removeErrorWord(ebId, wid);
  toast('已移出');
  openErrorBookModal(ebId, unitFilter, statusFilter);
  rerender();
}

export function handleGraduateErrorWord(ebId, wid, rerender, unitFilter = '', statusFilter = 'active') {
  if (graduateErrorWord(ebId, wid)) {
    toast('已彻底掌握并归档 ✓', 'success');
    openErrorBookModal(ebId, unitFilter, statusFilter);
    rerender();
  }
}

export function handleReopenErrorWord(ebId, wid, rerender, unitFilter = '', statusFilter = 'active') {
  if (reopenErrorWord(ebId, wid)) {
    toast('已移回「待复习」队列');
    openErrorBookModal(ebId, unitFilter, statusFilter);
    rerender();
  }
}

export function handleRemoveFrequent(wid, rerender) {
  removeFrequent(wid);
  toast('已移出经常错词本');
  openFrequentModal();
  rerender();
}

export function handleRemoveImportant(wid, rerender) {
  removeImportant(wid);
  toast('已移出重要单词本');
  openImportantModal();
  rerender();
}
