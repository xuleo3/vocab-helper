// ============================================================
// Error Books Tree, Important Words & Frequent Errors View
// ============================================================

import {
  getState, getVisibleBooks, getWord, getErrorBook, getErrorBookCounts,
  childrenOf, unitNameOf, getUnitIdByName, removeErrorWord, clearErrorBook,
  removeFrequent, removeImportant
} from '../core/store.js';
import { esc, shortUnit } from '../core/utils.js';
import { posBadge, speakBtn, meaningPreview, modal, confirmBox, toast } from '../ui/components.js';

export function renderErrors() {
  const st = getState();
  const impCount = Object.keys(st.important.words).length;
  const freqCount = Object.keys(st.frequent.words).length;
  const books = getVisibleBooks().filter((b) => b.kind !== 'oral');

  let html = `
    <div class="page-head">
      <h1>📕 错题本与重点收藏</h1>
      <p class="muted">按轮次分级沉淀顽固错词：每次重测仅抽取「待复习」单词，答对即标记「已攻克」，再错自动生成下一轮子册。</p>
    </div>

    <div class="book-grid">
      <div class="card error-book-card">
        <div class="eb-head">
          <div>
            <span class="eb-name">⭐ 重要单词本（${impCount}）</span>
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
            <span class="eb-name">🔥 经常错词本（${freqCount}）</span>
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
    const roots = st.errorBooks.filter((e) => e.bookId === book.id && !e.parentId);
    const hasAny = st.errorBooks.some((e) => e.bookId === book.id && e.words && Object.keys(e.words).length > 0);
    html += `<div class="section-title"><h2>${esc(book.name)} · 错题树</h2></div>`;
    if (!hasAny) {
      html += '<div class="card"><p class="muted" style="margin:0">还没有错题。完成测试后答错的词会自动沉淀到这里。</p></div>';
      return;
    }

    const renderNode = (eb, depth) => {
      const counts = getErrorBookCounts(eb);
      if (!counts.total) return '';
      const unitCounts = {};
      Object.keys(eb.words).forEach((wid) => {
        const w = getWord(wid);
        if (!w) return;
        const un = unitNameOf(w);
        if (un) unitCounts[un] = (unitCounts[un] || 0) + 1;
      });
      const unitNames = Object.keys(unitCounts);

      let nodeHtml = `
        <div class="card error-book-card" style="margin-left:${depth * 18}px">
          <div class="eb-head">
            <div>
              <span class="eb-name">${esc(eb.name)}</span>
              <div class="eb-counts">
                <span class="tag tag-red">待复习 ${counts.pending}</span>
                <span class="tag tag-green">已攻克 ${counts.mastered}</span>
                <span class="muted small">共 ${counts.total} 词 · 第 ${eb.round} 轮${unitNames.length ? ` · ${unitNames.length} 个单元` : ''}</span>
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
              ${counts.pending
                ? `<button class="btn btn-sm btn-primary" type="button" data-action="test-errorbook" data-eb="${esc(eb.id)}">复习待巩固</button>`
                : '<span class="mastered-all">🎉 已全部攻克</span>'}
              <button class="btn btn-sm" type="button" data-action="view-errorbook" data-eb="${esc(eb.id)}">单词</button>
              <button class="btn btn-sm btn-danger" type="button" data-action="clear-errorbook" data-eb="${esc(eb.id)}">清空</button>
            </div>
          </div>
        </div>
      `;
      childrenOf(eb.id).forEach((ch) => { nodeHtml += renderNode(ch, depth + 1); });
      return nodeHtml;
    };

    roots.forEach((r) => { html += renderNode(r, 0); });
  });

  return html;
}

export function openErrorBookModal(ebId, unitFilter = '') {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  const st = getState();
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
  const filtered = entries.filter((wid) => !unitFilter || widUnit.get(wid) === unitFilter);

  let body = `<div class="muted small">共 ${entries.length} 词 · 累计答错 ${st.settings.freqThreshold} 次自动进入经常错词本</div>`;
  if (unitNames.length > 1) {
    body += `<div class="chip-row">
      <button class="chip chip-sm ${!unitFilter ? 'chip-active' : ''}" type="button" data-action="filter-eb-unit" data-eb="${esc(ebId)}" data-unit="">全部</button>
      ${unitNames.map((un) => `
        <button class="chip chip-sm ${unitFilter === un ? 'chip-active' : ''}" type="button" data-action="filter-eb-unit" data-eb="${esc(ebId)}" data-unit="${esc(un)}">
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
    body += '<p class="muted" style="margin-top:12px">当前筛选下没有错词。</p>';
  } else {
    body += `<div class="word-list" style="margin-top:12px">${filtered.map((wid) => {
      const w = getWord(wid);
      if (!w) return '';
      const e = eb.words[wid];
      const un = widUnit.get(wid) || '';
      return `
        <div class="word-row" data-action="word-detail" data-wid="${esc(w.id)}">
          <div class="word-row-main">
            <span class="word-h">${esc(w.headword)}</span>
            ${posBadge(w.pos)}
            ${un ? `<span class="tag unit-tag">${esc(shortUnit(un))}</span>` : ''}
            <span class="word-mean">${meaningPreview(w)}</span>
          </div>
          <div class="word-row-side">
            <span class="tag ${e.mastered ? 'tag-green' : 'tag-red'}">${e.mastered ? '已攻克' : `错 ${e.wrongCount} 次`}</span>
            ${speakBtn(w.id)}
            <button class="icon-btn" type="button" title="移出此错题本" data-action="remove-error-word" data-eb="${esc(ebId)}" data-wid="${esc(w.id)}">🗑</button>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  modal(`
    <div class="modal-head">
      <h3>${esc(eb.name)}</h3>
      <button class="icon-btn" type="button" data-action="modal-close">✕</button>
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
              <button class="icon-btn" type="button" title="移出" data-action="remove-frequent" data-wid="${esc(w.id)}">🗑</button>
            </div>
          </div>
        `;
      }).join('')}</div>`;

  modal(`
    <div class="modal-head">
      <h3>🔥 经常错词本（${ids.length}）</h3>
      <button class="icon-btn" type="button" data-action="modal-close">✕</button>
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
              <button class="icon-btn" type="button" title="移出重要单词本" data-action="remove-important" data-wid="${esc(w.id)}">🗑</button>
            </div>
          </div>
        `;
      }).join('')}</div>`;

  modal(`
    <div class="modal-head">
      <h3>⭐ 重要单词本（${ids.length}）</h3>
      <button class="icon-btn" type="button" data-action="modal-close">✕</button>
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

export function handleRemoveErrorWord(ebId, wid, rerender) {
  removeErrorWord(ebId, wid);
  toast('已移出');
  openErrorBookModal(ebId);
  rerender();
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
