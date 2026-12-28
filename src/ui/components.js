// ============================================================
// Reusable UI Components: Toast, Modal, Confirm, Badges, Word Detail
// ============================================================

import { esc } from '../core/utils.js';
import { uiIcon } from './icons.js';

export function toast(msg, type = 'info', duration = 2600) {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  }, duration);
}

let lastFocusedEl = null;

function getFocusable(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export function modal(html, opts = {}) {
  const root = document.getElementById('modalRoot');
  if (!root) return null;
  if (!root.querySelector('.modal-overlay')) {
    lastFocusedEl = document.activeElement && typeof document.activeElement.focus === 'function'
      ? document.activeElement
      : null;
  }
  root.innerHTML = '';
  const overlay = document.createElement('div');
  overlay.className = `modal-overlay${opts.sheet ? ' sheet-overlay' : ''}`;
  const sheetCls = opts.sheet ? ' modal-sheet' : '';
  overlay.innerHTML = `<div class="modal ${opts.size || ''}${sheetCls}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  root.appendChild(overlay);
  const dialog = overlay.querySelector('.modal');

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && !opts.noDismiss) closeModal();
  });

  // Trap Tab / Shift+Tab focus inside dialog
  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = getFocusable(dialog);
    if (!focusables.length) {
      e.preventDefault();
      if (dialog) dialog.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || document.activeElement === dialog) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  requestAnimationFrame(() => {
    if (!dialog || !dialog.isConnected) return;
    const firstInput = dialog.querySelector('input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])');
    const firstBtn = dialog.querySelector('button:not([disabled])');
    const target = firstInput || firstBtn || dialog;
    try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
  });

  return overlay;
}

export function closeModal() {
  const root = document.getElementById('modalRoot');
  if (root) root.innerHTML = '';
  const prev = lastFocusedEl;
  lastFocusedEl = null;
  if (prev && prev.isConnected && typeof prev.focus === 'function') {
    requestAnimationFrame(() => {
      try { prev.focus({ preventScroll: true }); } catch (e) {}
    });
  }
}

export function confirmBox(title, message, onYes, opts = {}) {
  const html = `
    <div class="modal-head">
      <h3>${esc(title)}</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body"><p class="muted">${esc(message)}</p></div>
    <div class="modal-foot">
      <button class="btn" type="button" data-action="modal-close">取消</button>
      <button class="btn ${opts.danger === false ? 'btn-primary' : 'btn-danger'}" type="button" id="confirmYesBtn">${esc(opts.yesText || '确定')}</button>
    </div>
  `;
  const ov = modal(html, opts);
  if (ov) {
    ov.querySelector('#confirmYesBtn').addEventListener('click', () => {
      closeModal();
      if (onYes) onYes();
    });
  }
  return ov;
}

export function posBadge(pos) {
  if (!pos) return '';
  const p = pos.toLowerCase();
  let cls = 'badge-other';
  if (p.startsWith('n')) cls = 'badge-n';
  else if (p.startsWith('v')) cls = 'badge-v';
  else if (p.startsWith('adj') || p.startsWith('a.')) cls = 'badge-adj';
  else if (p.startsWith('adv')) cls = 'badge-adv';
  return `<span class="badge ${cls}">${esc(pos)}</span>`;
}

export function examBadge(examType) {
  const map = {
    cet6: ['badge-cet6', '六级'],
    ielts: ['badge-ielts', '雅思'],
    gaokao: ['badge-gaokao', '高考'],
    cet4: ['badge-cet4', '四级'],
    shipping: ['badge-shipping', '船用'],
    oral: ['badge-oral', '口语']
  };
  const [cls, label] = map[examType] || ['badge-other', '通用'];
  return `<span class="badge ${cls}">${label}</span>`;
}

export function speakBtn(wid, extraCls = '', title = '朗读发音') {
  return `<button class="speak-btn ${extraCls}" type="button" data-action="speak" data-wid="${esc(wid)}" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('volume', 15)}</button>`;
}

export function speakTextBtn(text, extraCls = '', title = '朗读') {
  return `<button class="speak-btn ${extraCls}" type="button" data-action="speak-text" data-text="${esc(text)}" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('volume', 14)}</button>`;
}

export function meaningPreview(w, maxLen = 48) {
  if (!w || !w.senses || !w.senses.length) return '';
  const s = w.senses.map((x) => x.meaning).filter(Boolean).join('；');
  return esc(s.length > maxLen ? `${s.slice(0, maxLen)}…` : s);
}

export function renderWordDetails(w) {
  if (!w) return '';
  let h = '';
  const senses = w.senses || [];
  if (w.aliases && w.aliases.length) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('type', 14)} 全称 / 别名</div><div class="chips">${w.aliases.map((a) => `<span class="chip chip-sm">${esc(a)}</span>`).join('')}</div></div>`;
  }
  if (senses.length) {
    h += '<div class="sense-list">';
    senses.forEach((s, i) => {
      h += '<div class="sense-item">';
      h += `<div class="sense-mean">${senses.length > 1 ? `<span class="sense-no">${i + 1}</span>` : ''}${esc(s.meaning || '')}</div>`;
      if (s.examples && s.examples.length) {
        h += `<ul class="examples">${s.examples.map((ex) => `<li><div class="example-row"><span>${esc(ex)}</span>${speakTextBtn(ex, 'btn-xs', '朗读例句')}</div></li>`).join('')}</ul>`;
      }
      h += '</div>';
    });
    h += '</div>';
  }
  if (w.collocations && w.collocations.length) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('link', 14)} 词组 / 搭配</div><ul class="plain-list">${w.collocations.map((c) => {
      const m = String(c).match(/^([a-zA-Z0-9'\-\s\.\/~]+)/);
      const enPart = m && m[1] ? m[1].replace(/~/g, w.headword || '').trim() : '';
      const btn = enPart && /[a-zA-Z]{2,}/.test(enPart) ? speakTextBtn(enPart, 'btn-xs', '朗读词组') : '';
      return `<li><div class="example-row"><span>${esc(c)}</span>${btn}</div></li>`;
    }).join('')}</ul></div>`;
  }
  const cleanTips = (w.tips || []).filter((t) => String(t || '').trim().length >= 3);
  if (cleanTips.length) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('lightbulb', 14)} 词根 / 助记注释</div><ul class="plain-list">${cleanTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
  }
  if (w.family && w.family.length) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('layers', 14)} 同根词 / 派生词族</div><div class="chips">${w.family.map((item) => `<span class="chip chip-sm">${esc(item)}</span>`).join('')}</div></div>`;
  }
  if (w.exchange) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('type', 14)} 词形变化</div><div class="muted small">${esc(w.exchange)}</div></div>`;
  }
  if (w.synonyms && w.synonyms.length) {
    h += `<div class="detail-block"><div class="detail-label">${uiIcon('repeat', 14)} 同义词</div><div class="chips">${w.synonyms.map((sy) => `<span class="chip chip-sm">${esc(sy)}</span>`).join('')}</div></div>`;
  }
  return h;
}
