// ============================================================
// Test View & Engine
// Supports: Book/Unit, ErrorBook, Frequent, Important, Ebbinghaus SRS Due
// Modes: en2zh (看词写意), zh2en (中文写英文), listen (王陆听音写意)
// Fixes v68:
// - Mode-isolated sessionKeys (no cross-mode overwrite!)
// - Clean session restore without bloated localStorage payloads
// - Instant neural audio + preload next 3 quiz words
// - "Accept my answer" cleanly revokes error & updates SRS
// ============================================================

import {
  getState, getVisibleBooks, getBook, getBookWords, getUnitWords, getWord,
  getErrorBook, getErrorBookWords, getErrorBookCounts, ensureErrorBook, getErrorMasterTarget,
  getFrequentWords, getImportantWords, getDueReviewWords,
  evaluateAnswer, isCorrect, evaluateEn, acceptAnswerAlias, acceptEnAlias,
  recordWrongWord, markCorrectWord, graduateErrorWord, bumpWordStats, finishTestStats,
  sessionKey, saveTestSession, getTestSession, clearTestSession,
  addTestRecord, addActivity, unitNameOf
} from '../core/store.js';
import { REVERSE_CAPABLE_BOOKS } from '../core/catalog.js';
import { speakWord, preloadItems } from '../core/speech.js';
import { esc, shuffle } from '../core/utils.js';
import { posBadge, speakBtn, meaningPreview, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

let quiz = null;
let lastSpokenIdx = -2;

export function getActiveQuiz() {
  return quiz;
}

function starBtn(w) {
  const on = !!(getState().important.words && getState().important.words[w.id]);
  return `<button class="star-btn ${on ? 'on' : ''}" type="button" data-action="toggle-important" data-wid="${esc(w.id)}" title="${on ? '移出重要单词本' : '加入重要单词本'}" aria-label="${on ? '移出重要单词本' : '加入重要单词本'}">${uiIcon(on ? 'star-fill' : 'star', 15)}</button>`;
}

export function renderTest(params = {}) {
  if (params.mode === 'quiz' && quiz) return renderQuiz();
  if (params.mode === 'result' && quiz) return renderResult();
  return renderSetup(params);
}

function renderSetup(params) {
  const st = getState();
  const preset = params.preset || 'book';
  const presetBook = params.book || '';
  const books = getVisibleBooks().filter((b) => b.kind !== 'oral');
  const dueCount = getDueReviewWords(999).length;

  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <div>
          <h1>智能测试</h1>
          <p class="muted" id="testDesc">智能语义与近义词判分，答错实时沉淀至分级错题本。</p>
        </div>
        <button class="btn btn-sm" type="button" data-action="nav" data-to="checkin">${uiIcon('calendar', 14)} 打卡记录</button>
      </div>
    </div>

    <div class="section-title"><h2>选择测试范围</h2></div>
    <div class="seg" style="margin-bottom:16px">
      <button class="seg-btn ${preset === 'book' ? 'active' : ''}" type="button" data-action="test-preset" data-preset="book">词库 / 单元</button>
      <button class="seg-btn ${preset === 'srs' ? 'active' : ''}" type="button" data-action="test-preset" data-preset="srs">到期复习 (${dueCount})</button>
      <button class="seg-btn ${preset === 'error' ? 'active' : ''}" type="button" data-action="test-preset" data-preset="error">错题本</button>
      <button class="seg-btn ${preset === 'frequent' ? 'active' : ''}" type="button" data-action="test-preset" data-preset="frequent">经常错词</button>
      <button class="seg-btn ${preset === 'important' ? 'active' : ''}" type="button" data-action="test-preset" data-preset="important">重要单词</button>
    </div>

    <div class="card form-card">
  `;

  if (preset === 'book') {
    html += `
      <div class="form-group">
        <label>选择词库</label>
        <select class="input" id="testBook">
          ${books.map((b) => `<option value="${esc(b.id)}" ${b.id === presetBook ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>选择单元 / 章节</label>
        <select class="input" id="testUnit"><option value="">全部单元</option></select>
      </div>
      <div class="form-group" id="dirModeWrap" style="display:none">
        <label>测试方向</label>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="dirMode" value="en2zh" checked> 看词写意（看英文 → 写中文）</label>
          <label class="radio"><input type="radio" name="dirMode" value="zh2en"> 中文写英文（看中文 → 写英文 / 缩写 / 全称）</label>
        </div>
      </div>
      <div class="form-group" id="listenModeWrap" style="display:none">
        <label>出题方式（王陆语料库）</label>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="listenMode" value="listen" checked> 听音写意（只听发音 → 写中文）</label>
          <label class="radio"><input type="radio" name="listenMode" value="see"> 看词写意（看单词 → 写中文）</label>
        </div>
      </div>
      <p class="muted small" style="margin:2px 0 10px">错词自动统一归入该词库错题本；连续答对 <b>${getErrorMasterTarget()}</b> 次后自动标记「已彻底攻克」并归档。</p>
      <div id="testModeWrap"></div>
    `;
  } else if (preset === 'srs') {
    html += `<p class="muted" style="margin:0">当前共有 <b>${dueCount}</b> 个艾宾浩斯遗忘曲线到期单词，系统会优先抽出遗忘风险最高的词。</p>`;
  } else if (preset === 'error') {
    const pendingBooks = st.errorBooks.filter((eb) => getErrorBookCounts(eb).active > 0);
    if (pendingBooks.length) {
      html += `
        <div class="form-group">
          <label>选择错题本</label>
          <select class="input" id="testErrorBook">
            ${pendingBooks.map((eb) => {
              const c = getErrorBookCounts(eb);
              return `<option value="${esc(eb.id)}">${esc(eb.name)}（待巩固 ${c.active} 词：待复习 ${c.pending} · 巩固中 ${c.consolidating}）</option>`;
            }).join('')}
          </select>
        </div>
        <div id="testModeWrap"></div>
      `;
    } else {
      html += '<p class="muted" style="margin:0">目前没有待巩固的错题，所有错词都已攻克！</p>';
    }
  } else if (preset === 'frequent') {
    html += `<p class="muted" style="margin:0">经常错词本当前有 <b>${Object.keys(st.frequent.words).length}</b> 个单词。</p>`;
  } else if (preset === 'important') {
    html += `<p class="muted" style="margin:0">重要单词本当前有 <b>${Object.keys(st.important.words).length}</b> 个单词。</p>`;
  }

  html += `
    </div>

    <div class="section-title"><h2>出题选项</h2></div>
    <div class="card form-card">
      <div class="form-group"><label class="check"><input type="checkbox" id="optShuffle" checked> 乱序出题</label></div>
      <div class="form-group"><label class="check"><input type="checkbox" id="optShowPhonetic" checked> 显示音标</label></div>
      <div class="form-group">
        <label>本次题量</label>
        <select class="input" id="optCount">
          <option value="all">全部</option>
          <option value="20" ${preset === 'srs' ? 'selected' : ''}>20 词</option>
          <option value="30">30 词</option>
          <option value="50">50 词</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary btn-lg" type="button" data-action="start-test" data-preset="${esc(preset)}">开始测试 ${uiIcon('arrow-right', 15)}</button>
      </div>
    </div>
  `;
  return html;
}

function renderQuiz() {
  const w = quiz.words[quiz.idx];
  const st = getState();
  const qn = quiz.idx + 1;
  const total = quiz.words.length;
  const pct = Math.round((qn / total) * 100);
  const modeTag = quiz.listen
    ? `${uiIcon('headphones', 14)} 听音写意`
    : (quiz.reverse ? `${uiIcon('edit', 14)} 中文写英文` : `${uiIcon('eye', 14)} 看词写意`);

  let html = `
    <div class="quiz-wrap">
      <div style="margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap" class="muted small">
          <span class="inline-meta">${modeTag} · ${esc(quiz.scope.scopeLabel || '')}</span>
          <span class="tabular">第 <b>${qn}</b> / ${total} 题 · 对 <b style="color:var(--green-text)">${quiz.correct}</b> · 错 <b style="color:var(--red-text)">${quiz.wrong}</b></span>
        </div>
        <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
      </div>

      <div class="card quiz-card ${quiz.revealed ? (quiz.lastCorrect ? 'quiz-correct' : 'quiz-wrong') : ''}">
  `;

  if (quiz.listen && !quiz.revealed) {
    html += `
      <div class="quiz-listen-hero">
        <div class="listen-word-hidden">听标准发音，写出中文意思</div>
        <button class="listen-play-btn" type="button" data-action="speak-current">${uiIcon('volume', 17)} 重听发音 (Alt+R)</button>
        <div class="muted small" style="margin-top:10px">新题自动播报，可随时重听</div>
      </div>
    `;
  } else if (quiz.reverse) {
    if (!quiz.revealed) {
      const promptMean = (w.senses || []).map((s) => s.meaning).filter(Boolean).join('；');
      html += `
        <div style="margin-bottom:16px">
          <div class="muted small" style="margin-bottom:6px">根据中文写出英文（缩写 / 全称均可）</div>
          <div class="quiz-word" style="font-size:clamp(22px,3vw,30px)">${esc(promptMean)}</div>
        </div>
      `;
    } else {
      html += `
        <div class="quiz-word-row">
          <div class="quiz-word">${esc(w.headword)}</div>
          ${quiz.showPhonetic && w.phonetic ? `<div class="phonetic">${esc(w.phonetic)}</div>` : ''}
          ${posBadge(w.pos)}${starBtn(w)}${speakBtn(w.id)}
        </div>
        ${w.aliases && w.aliases.length ? `<div class="quiz-note">${uiIcon('file-text', 13)} 全称 / 别名：${esc(w.aliases.join('；'))}</div>` : ''}
      `;
    }
  } else {
    html += `
      <div class="quiz-word-row">
        <div class="quiz-word">${esc(w.headword)}</div>
        ${quiz.showPhonetic && w.phonetic ? `<div class="phonetic">${esc(w.phonetic)}</div>` : ''}
        ${posBadge(w.pos)}${starBtn(w)}${speakBtn(w.id)}
      </div>
    `;
  }

  if (!quiz.revealed) {
    const placeholder = quiz.listen
      ? '听发音，输入中文意思（同义词也算对）'
      : (quiz.reverse ? '输入对应的英文单词 / 短语 / 缩写' : '输入中文意思（可填多个，用分号隔开；近义表达也算对）');
    html += `
      <textarea id="quizInput" class="input quiz-input" rows="3" placeholder="${placeholder}"></textarea>
      <div class="btn-row">
        ${quiz.idx > 0 ? '<button class="btn" type="button" data-action="prev-question">← 上一题</button>' : ''}
        <button class="btn btn-primary btn-lg" type="button" data-action="submit-answer">提交答案 (Enter)</button>
      </div>
      <p class="muted small" style="margin-top:8px">快捷键：<code>Enter</code> 提交，再按 <code>Enter</code> 下一题 · <code>Alt+R</code> 重听发音</p>
    `;
  } else {
    const ok = quiz.lastCorrect;
    const ev = quiz.lastEv;
    if (!quiz.reverse) {
      const verdict = ev && ev.accepted
        ? '已纠正为正确 ✓'
        : (ok ? '答对 ✓' : '答错 ✗') + (ev && ev.matchedCount < ev.total ? `（答出 ${ev.matchedCount} / ${ev.total} 个义项）` : '');
      html += `<div class="quiz-verdict ${ok ? 'ok' : 'no'}">${verdict}</div>`;
      if (quiz.lastInput) html += `<div class="quiz-your-answer">你的回答：${esc(quiz.lastInput)}</div>`;

      html += '<div class="sense-list">';
      (w.senses || []).forEach((s, i) => {
        const hit = ev && ev.matched ? ev.matched[i] : false;
        const cls = hit ? 'sense-hit' : (ok ? 'sense-info' : 'sense-miss');
        const mark = hit ? '✓' : (ok ? '＋' : '✗');
        html += `<div class="sense-item ${cls}"><div class="sense-mean"><span class="sense-mark">${mark}</span>${esc(s.meaning || '')}</div>`;
        if (!hit && !ok && s.examples && s.examples.length) {
          html += `<ul class="examples">${s.examples.map((ex) => `<li>${esc(ex)}</li>`).join('')}</ul>`;
        }
        html += '</div>';
      });
      html += '</div>';

      if (ok && ev && ev.missed && ev.missed.length) {
        html += '<div class="quiz-note">✓ 已通过！标 ＋ 的是其他常见义项，可顺带巩固。</div>';
      }
      if (!ok && quiz.lastInput && quiz.lastInput.trim()) {
        html += `
          <div class="answer-correction">
            <div><b>这个说法其实意思一致？</b><div class="muted small">点击后会撤销本次错题并永久记住你的近义表达。</div></div>
            <button class="btn btn-soft" type="button" data-action="accept-answer">✓ 接受我的答案</button>
          </div>
        `;
      }
      if (ev && ev.accepted) html += '<div class="quiz-note ok">✓ 已记住为可接受说法，下次测试将自动判对。</div>';
    } else {
      html += `<div class="quiz-verdict ${ok ? 'ok' : 'no'}">${ev && ev.accepted ? '已纠正为正确 ✓' : (ok ? '拼写正确 ✓' : '答错 ✗')}</div>`;
      if (quiz.lastInput) html += `<div class="quiz-your-answer">你的回答：${esc(quiz.lastInput)}</div>`;
      if (!ok && quiz.lastInput && quiz.lastInput.trim()) {
        html += `
          <div class="answer-correction">
            <div><b>这个英文写法 / 缩写也算正确？</b><div class="muted small">点击后将记住该写法并撤销本次错题。</div></div>
            <button class="btn btn-soft" type="button" data-action="accept-answer">✓ 接受我的答案</button>
          </div>
        `;
      }
      if (ev && ev.accepted) html += '<div class="quiz-note ok">✓ 已记住该英文写法。</div>';
    }

    if (ok && quiz.lastMasterProgress && quiz.lastMasterProgress.inErrorBook) {
      const mp = quiz.lastMasterProgress;
      if (mp.graduated) {
        html += `<div class="quiz-note ok">✓ 连续答对达标（${mp.streak}/${mp.target}），已彻底攻克并移出错题待测！</div>`;
      } else {
        html += `
          <div class="answer-correction" style="border-color:var(--amber-border);background:var(--amber-soft)">
            <div>
              <b style="color:var(--amber-text)">错词巩固进度 ${mp.streak} / ${mp.target}</b>
              <div class="muted small">再连续答对 ${mp.target - mp.streak} 次即自动彻底攻克并归档；若已完全背熟可直接斩词。</div>
            </div>
            <button class="btn btn-sm btn-soft" type="button" data-action="quiz-graduate-word" data-eb="${esc(mp.ebId || '')}" data-wid="${esc(w.id)}">彻底掌握（移出）</button>
          </div>
        `;
      }
    }

    const inImp = !!(st.important.words && st.important.words[w.id]);
    html += `
      <div class="btn-row">
        <button class="btn btn-sm star-btn ${inImp ? 'on' : ''}" type="button" data-action="toggle-important" data-wid="${esc(w.id)}">
          ${uiIcon(inImp ? 'star-fill' : 'star', 14)} ${inImp ? '已在重要单词本' : '加入重要单词本'}
        </button>
        <button class="btn btn-sm" type="button" data-action="word-detail" data-wid="${esc(w.id)}">查看完整详情</button>
      </div>
    `;

    if (!ok) {
      if (w.collocations && w.collocations.length) {
        html += `<div class="detail-block"><div class="detail-label">${uiIcon('link', 13)} 词组 / 搭配</div><ul class="plain-list">${w.collocations.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`;
      }
      if (w.tips && w.tips.length) {
        html += `<div class="detail-block"><div class="detail-label">${uiIcon('lightbulb', 13)} 助记提示</div><ul class="plain-list">${w.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
      }
    }

    html += `
      <div class="btn-row" style="margin-top:18px">
        ${quiz.idx > 0 ? `<button class="btn" type="button" data-action="prev-question">${uiIcon('arrow-left', 14)} 上一题</button>` : ''}
        ${quiz.idx < total - 1
          ? `<button class="btn btn-primary btn-lg" type="button" data-action="next-question">下一题 (Enter) ${uiIcon('arrow-right', 15)}</button>`
          : `<button class="btn btn-primary btn-lg" type="button" data-action="finish-test">查看测试结果 ${uiIcon('award', 16)}</button>`}
      </div>
    `;
  }

  html += '</div></div>';
  return html;
}

function renderResult() {
  const total = quiz.words.length;
  const acc = total ? Math.round((quiz.correct / total) * 100) : 0;
  const wrongItems = quiz.results.filter((r) => r && !r.correct);

  return `
    <div class="page-head"><h1>${uiIcon('award', 22)} 测试报告</h1></div>
    <div class="card result-hero">
      <div class="result-score">${acc}%</div>
      <div class="result-line">答对 <b>${quiz.correct}</b> / ${total} · 答错 <b>${quiz.wrong}</b> 词</div>
      ${quiz.resultBookName ? `<div class="result-line muted small">错词已实时沉淀到「${esc(quiz.resultBookName)}」并安排艾宾浩斯复习</div>` : ''}
      <div class="btn-row center" style="margin-top:18px">
        <button class="btn btn-primary" type="button" data-action="open-checkin" data-idx="0">${uiIcon('camera', 15)} 生成今日打卡海报</button>
        <button class="btn" type="button" data-action="nav" data-to="errors">${uiIcon('rotate-ccw', 14)} 查看错题本</button>
        <button class="btn" type="button" data-action="nav" data-to="test">再测一轮</button>
      </div>
    </div>

    ${wrongItems.length ? `
      <div class="section-title">
        <h2>错词速览（${wrongItems.length}）</h2>
        <button class="btn btn-sm btn-primary" type="button" data-action="retest-wrong">${uiIcon('repeat', 14)} 立刻重测这 ${wrongItems.length} 词</button>
      </div>
      <div class="word-list">
        ${wrongItems.map((r) => {
          const w = getWord(r.wid);
          if (!w) return '';
          return `
            <div class="word-row" data-action="word-detail" data-wid="${esc(w.id)}">
              <div class="word-row-main">
                <span class="word-h">${esc(w.headword)}</span>
                ${posBadge(w.pos)}
                <span class="word-mean">${meaningPreview(w)}</span>
              </div>
              <div class="word-row-side">${speakBtn(w.id)}</div>
            </div>
          `;
        }).join('')}
      </div>
    ` : `<div class="card empty-state" style="margin-top:16px">${uiIcon('check-circle', 18)} 全部答对，完美通关！</div>`}
  `;
}

// ---------- Test Setup Interactivity & Quiz Lifecycle ----------
export function afterTestRender(params = {}) {
  const bookSel = document.getElementById('testBook');
  if (bookSel) {
    fillUnits(bookSel.value, params.unit || '');
    syncModeSections(bookSel.value, params);
    bookSel.addEventListener('change', () => {
      fillUnits(bookSel.value, '');
      syncModeSections(bookSel.value, params);
    });
  }
  const unitSel = document.getElementById('testUnit');
  if (unitSel) unitSel.addEventListener('change', () => updateResumeSection(params));
  document.querySelectorAll('input[name="dirMode"], input[name="listenMode"]').forEach((r) => {
    r.addEventListener('change', () => updateResumeSection(params));
  });
  const ebSel = document.getElementById('testErrorBook');
  if (ebSel) {
    updateResumeSection(params);
    ebSel.addEventListener('change', () => updateResumeSection(params));
  }

  // Active quiz input focus + Enter submit + auto-speak + preload next 3
  const inp = document.getElementById('quizInput');
  if (inp && quiz && !quiz.revealed) {
    inp.focus();
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (window.__vocabAppSubmitQuiz) window.__vocabAppSubmitQuiz();
      }
    });
  }

  if (params.mode === 'quiz' && quiz && !quiz.revealed && !quiz.finished) {
    if (lastSpokenIdx !== quiz.idx) {
      lastSpokenIdx = quiz.idx;
      const curWord = quiz.words[quiz.idx];
      if (curWord && !quiz.reverse && (quiz.listen || getState().settings.autoSpeak)) {
        setTimeout(() => speakWord(curWord), 100);
      }
      // Preload next 3 quiz words in background!
      preloadItems(quiz.words.slice(quiz.idx + 1, quiz.idx + 4));
    }
  } else {
    lastSpokenIdx = -2;
  }
}

function fillUnits(bookId, presetUnit) {
  const sel = document.getElementById('testUnit');
  if (!sel) return;
  const book = getBook(bookId);
  sel.innerHTML = '<option value="">全部单元</option>';
  if (book) {
    book.units.forEach((u) => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.name} (${u.wordIds.length})`;
      if (u.id === presetUnit) opt.selected = true;
      sel.appendChild(opt);
    });
  }
}

function syncModeSections(bookId, params) {
  const bk = getBook(bookId);
  const isListen = !!(bk && bk.kind === 'listening');
  const canReverse = !!(bk && !isListen && REVERSE_CAPABLE_BOOKS.has(bk.id));

  const listenWrap = document.getElementById('listenModeWrap');
  const dirWrap = document.getElementById('dirModeWrap');
  const desc = document.getElementById('testDesc');

  if (listenWrap) listenWrap.style.display = isListen ? '' : 'none';
  if (dirWrap) dirWrap.style.display = canReverse ? '' : 'none';
  if (desc) {
    desc.textContent = isListen
      ? '王陆听音写意：听标准语音写出中文意思，答错自动归入错题本。'
      : '看词写意 / 中文写英文：智能语义判分，答错实时入错题本并纳入遗忘曲线复习。';
  }
  updateResumeSection(params);
}

function readCurrentSetupScope(preset) {
  if (preset === 'book') {
    const bookId = document.getElementById('testBook')?.value || '';
    const unitId = document.getElementById('testUnit')?.value || '';
    const bk = getBook(bookId);
    const isListen = !!(bk && bk.kind === 'listening');
    const listen = isListen && (document.querySelector('input[name="listenMode"]:checked')?.value !== 'see');
    const reverse = !isListen && REVERSE_CAPABLE_BOOKS.has(bookId) &&
      (document.querySelector('input[name="dirMode"]:checked')?.value === 'zh2en');
    return { preset: 'book', bookId, unitId, kind: 'main', listen, reverse };
  }
  if (preset === 'error') {
    const parentEbId = document.getElementById('testErrorBook')?.value || '';
    const eb = getErrorBook(parentEbId);
    const bk = eb ? getBook(eb.bookId) : null;
    return { preset: 'error', parentEbId, listen: !!(bk && bk.kind === 'listening'), reverse: false };
  }
  return null;
}

function updateResumeSection(params) {
  const wrap = document.getElementById('testModeWrap');
  if (!wrap) return;
  const preset = params.preset || 'book';
  const scope = readCurrentSetupScope(preset);
  if (!scope) { wrap.innerHTML = ''; return; }

  const key = sessionKey(scope);
  const saved = getTestSession(key);
  let total = 0;
  if (preset === 'book' && scope.bookId) {
    total = scope.unitId ? getUnitWords(scope.bookId, scope.unitId).length : getBookWords(scope.bookId).length;
  } else if (preset === 'error' && scope.parentEbId) {
    const eb = getErrorBook(scope.parentEbId);
    total = eb ? getErrorBookCounts(eb).active : 0;
  }
  if (saved && saved.scope && saved.scope.wordIds && saved.scope.wordIds.length) {
    total = saved.scope.wordIds.length;
  }
  const answered = (saved && saved.answered) ? saved.answered.length : 0;
  const remain = Math.max(0, total - answered);

  if (saved && answered > 0 && remain > 0) {
    wrap.innerHTML = `
      <div class="form-group">
        <label>检测到未完成的测试（已测 ${answered} / ${total} 词）</label>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="testMode" value="continue" checked> 继续上次测试（剩余 ${remain} 词）</label>
          <label class="radio"><input type="radio" name="testMode" value="fresh"> 重新开始新一轮</label>
        </div>
      </div>
    `;
  } else {
    wrap.innerHTML = '<p class="muted small" style="margin:6px 0 0">开始新一轮测试；中途离开进度自动保存，下次可随时继续。</p>';
  }
}

export function buildQuiz(words, scope, onNavigate) {
  let list = (words || []).slice();
  const resume = scope.resumeProgress || null;

  if (resume && scope.wordIds && scope.wordIds.length) {
    list = scope.wordIds.map((id) => getWord(id)).filter(Boolean);
    if ((scope.answeredIds || []).length >= list.length) {
      toast('这一轮已全部完成，请选择「重新开始」', 'error');
      return;
    }
  } else {
    if (!list.length) { toast('当前范围没有可测试的单词', 'error'); return; }
    if (scope.shuffle) list = shuffle(list);
    if (scope.count && scope.count !== 'all' && list.length > parseInt(scope.count, 10)) {
      list = list.slice(0, parseInt(scope.count, 10));
    }
    scope.wordIds = list.map((w) => w.id);
  }

  if (!scope.targetEbId) {
    if (scope.preset === 'book') {
      const eb = ensureErrorBook({ bookId: scope.bookId });
      scope.targetEbId = eb.id;
      scope.masterIn = eb.id;
      scope.ebName = eb.name;
    } else if (scope.preset === 'error' || scope.preset === 'retest') {
      const parent = getErrorBook(scope.parentEbId) || (scope.bookId ? ensureErrorBook({ bookId: scope.bookId }) : null);
      if (parent) {
        scope.targetEbId = parent.id;
        scope.masterIn = parent.id;
        scope.ebName = parent.name;
      }
    } else if (scope.preset === 'frequent') {
      scope.ebName = '经常错词本';
    } else if (scope.preset === 'important') {
      scope.ebName = '重要单词本';
    } else if (scope.preset === 'srs') {
      scope.ebName = '艾宾浩斯遗忘复习';
    }
  }

  scope.resultEbId = scope.targetEbId || scope.parentEbId || null;
  if (!scope.sessionKey) scope.sessionKey = sessionKey(scope);
  if (!scope.answeredIds) scope.answeredIds = [];

  const restoredResults = resume && Array.isArray(resume.results)
    ? resume.results.map((r) => {
        const w = getWord(r.wid);
        const ev = w
          ? (scope.reverse ? evaluateEn(w, r.input) : evaluateAnswer(w, r.input))
          : null;
        if (ev && r.accepted) ev.accepted = true;
        return { wid: r.wid, correct: !!r.correct, input: r.input || '', errorBookId: r.errorBookId || null, ev };
      })
    : [];

  const restoredIdx = resume ? Math.min(scope.answeredIds.length, list.length - 1) : 0;

  quiz = {
    words: list,
    idx: restoredIdx,
    results: restoredResults,
    correct: resume ? (Number(resume.correct) || 0) : 0,
    wrong: resume ? (Number(resume.wrong) || 0) : 0,
    revealed: false,
    lastCorrect: false,
    lastEv: null,
    lastInput: '',
    lastMasterProgress: null,
    scope,
    resultBookName: '',
    showPhonetic: scope.showPhonetic !== false,
    listen: !!scope.listen,
    reverse: !!scope.reverse,
    finished: false,
    startTime: Date.now()
  };
  delete scope.resumeProgress;

  if (scope.sessionKey) {
    saveTestSession(scope.sessionKey, scope, scope.answeredIds, {
      results: quiz.results, correct: quiz.correct, wrong: quiz.wrong
    });
  }

  lastSpokenIdx = -2;
  if (onNavigate) onNavigate('test', { mode: 'quiz' });
}

export function startConfiguredTest(preset, onNavigate) {
  const shuffleOn = document.getElementById('optShuffle')?.checked !== false;
  const showPhonetic = document.getElementById('optShowPhonetic')?.checked !== false;
  const count = document.getElementById('optCount')?.value || 'all';

  if (preset === 'book') {
    const base = readCurrentSetupScope('book');
    const bk = getBook(base.bookId);
    if (!bk) return;
    const words = base.unitId ? getUnitWords(base.bookId, base.unitId) : getBookWords(base.bookId);
    const unitName = base.unitId ? ((bk.units.find((u) => u.id === base.unitId) || {}).name || '') : '全部单元';
    const scope = Object.assign({}, base, {
      shuffle: shuffleOn, count, showPhonetic,
      scopeLabel: `${bk.name} · ${unitName}`
    });
    const key = sessionKey(scope);
    const mode = document.querySelector('input[name="testMode"]:checked')?.value || 'fresh';
    const saved = getTestSession(key);
    let list = words;
    if (mode === 'continue' && saved && saved.scope) {
      scope.answeredIds = (saved.answered || []).slice();
      scope.targetEbId = saved.scope.targetEbId;
      scope.masterIn = saved.scope.masterIn;
      scope.ebName = saved.scope.ebName;
      scope.sessionKey = key;
      scope.wordIds = (saved.scope.wordIds || []).slice();
      scope.resumeProgress = saved.progress || { results: [], correct: 0, wrong: 0 };
      if (scope.wordIds.length) list = scope.wordIds.map((id) => getWord(id)).filter(Boolean);
    } else {
      clearTestSession(key);
      scope.answeredIds = [];
    }
    buildQuiz(list, scope, onNavigate);
  } else if (preset === 'srs') {
    const words = getDueReviewWords(count === 'all' ? 60 : parseInt(count, 10));
    if (!words.length) { toast('今天没有到期的遗忘复习词', 'success'); return; }
    buildQuiz(words, {
      preset: 'srs', shuffle: shuffleOn, count, showPhonetic,
      scopeLabel: `艾宾浩斯到期复习（${words.length}词）`
    }, onNavigate);
  } else if (preset === 'error') {
    const base = readCurrentSetupScope('error');
    const eb = getErrorBook(base?.parentEbId);
    if (!eb) { toast('请选择一个待复习的错题本', 'error'); return; }
    const words = getErrorBookWords(eb, true);
    const scope = {
      preset: 'error', bookId: eb.bookId, kind: 'sub', parentEbId: eb.id,
      shuffle: shuffleOn, count, showPhonetic, listen: base.listen, reverse: false,
      scopeLabel: eb.name
    };
    const key = sessionKey(scope);
    const mode = document.querySelector('input[name="testMode"]:checked')?.value || 'fresh';
    const saved = getTestSession(key);
    let list = words;
    if (mode === 'continue' && saved && saved.scope) {
      scope.answeredIds = (saved.answered || []).slice();
      scope.targetEbId = saved.scope.targetEbId;
      scope.masterIn = saved.scope.masterIn;
      scope.ebName = saved.scope.ebName;
      scope.sessionKey = key;
      scope.wordIds = (saved.scope.wordIds || []).slice();
      scope.resumeProgress = saved.progress || { results: [], correct: 0, wrong: 0 };
      if (scope.wordIds.length) list = scope.wordIds.map((id) => getWord(id)).filter(Boolean);
    } else {
      clearTestSession(key);
      scope.answeredIds = [];
    }
    buildQuiz(list, scope, onNavigate);
  } else if (preset === 'frequent') {
    const words = getFrequentWords();
    buildQuiz(words, { preset: 'frequent', shuffle: shuffleOn, count, showPhonetic, scopeLabel: '经常错词本' }, onNavigate);
  } else if (preset === 'important') {
    const words = getImportantWords();
    buildQuiz(words, { preset: 'important', shuffle: shuffleOn, count, showPhonetic, scopeLabel: '重要单词本' }, onNavigate);
  }
}

export function submitQuizAnswer(rerender) {
  if (!quiz || quiz.revealed) return;
  const w = quiz.words[quiz.idx];
  const input = document.getElementById('quizInput')?.value || '';
  const ev = quiz.reverse ? evaluateEn(w, input) : evaluateAnswer(w, input);
  const ok = quiz.reverse ? !!ev.correct : isCorrect(ev);
  const missedSenses = quiz.reverse ? [] : (ev.missed || []);

  const rec = { wid: w.id, correct: ok, ev, input, errorBookId: null };
  quiz.results[quiz.idx] = rec;
  quiz.revealed = true;
  quiz.lastEv = ev;
  quiz.lastInput = input;
  quiz.lastCorrect = ok;
  if (ok) quiz.correct++;
  else quiz.wrong++;

  const sc = quiz.scope;
  quiz.lastMasterProgress = null;
  if (ok) {
    quiz.lastMasterProgress = markCorrectWord(w.id, sc.masterIn || null);
  } else {
    if (sc.preset === 'frequent') {
      bumpWordStats(w.id);
    } else if (sc.preset === 'important' || sc.preset === 'srs') {
      const eb = recordWrongWord({ bookId: w.bookId, wid: w.id, missedSenses });
      rec.errorBookId = eb ? eb.id : null;
    } else {
      const eb = recordWrongWord({
        bookId: sc.bookId, targetEbId: sc.targetEbId, wid: w.id, missedSenses
      });
      rec.errorBookId = eb ? eb.id : null;
    }
  }

  if (sc.sessionKey && sc.answeredIds) {
    if (!sc.answeredIds.includes(w.id)) sc.answeredIds.push(w.id);
    saveTestSession(sc.sessionKey, sc, sc.answeredIds, {
      results: quiz.results, correct: quiz.correct, wrong: quiz.wrong
    });
  }

  // Speak word on reveal in reverse mode so user reinforces pronunciation!
  if (quiz.reverse && getState().settings.autoSpeak) {
    setTimeout(() => speakWord(w), 120);
  }
  rerender();
}

export function acceptQuizAnswer(rerender) {
  if (!quiz || !quiz.revealed || quiz.lastCorrect) return;
  const rec = quiz.results[quiz.idx];
  const w = quiz.words[quiz.idx];
  if (!rec || !w || !rec.input.trim()) { toast('空答案不能设为可接受说法', 'error'); return; }

  const opts = {
    errorBookId: rec.errorBookId || quiz.scope.targetEbId || null,
    masterInBookId: quiz.scope.masterIn || null
  };
  if (quiz.reverse) {
    acceptEnAlias(w.id, rec.input, opts);
    rec.ev = evaluateEn(w, rec.input);
  } else {
    acceptAnswerAlias(w.id, rec.input, opts);
    rec.ev = evaluateAnswer(w, rec.input);
  }
  rec.correct = true;
  rec.ev.accepted = true;
  quiz.correct++;
  quiz.wrong = Math.max(0, quiz.wrong - 1);
  quiz.lastCorrect = true;
  quiz.lastEv = rec.ev;

  if (quiz.scope.sessionKey) {
    saveTestSession(quiz.scope.sessionKey, quiz.scope, quiz.scope.answeredIds, {
      results: quiz.results, correct: quiz.correct, wrong: quiz.wrong
    });
  }
  toast('已记住你的说法，并撤销本次错题 ✓', 'success');
  rerender();
}

export function moveQuizQuestion(delta, rerender) {
  if (!quiz) return;
  const next = quiz.idx + delta;
  if (next < 0 || next >= quiz.words.length) return;
  quiz.idx = next;
  const r = quiz.results[quiz.idx];
  if (r) {
    quiz.revealed = true;
    quiz.lastEv = r.ev;
    quiz.lastInput = r.input;
    quiz.lastCorrect = r.correct;
    quiz.lastMasterProgress = null;
  } else {
    quiz.revealed = false;
    quiz.lastMasterProgress = null;
  }
  rerender();
}

export function graduateCurrentQuizWord(ebId, wid, rerender) {
  if (!ebId || !wid) return;
  if (graduateErrorWord(ebId, wid)) {
    if (quiz && quiz.lastMasterProgress) {
      quiz.lastMasterProgress.graduated = true;
      quiz.lastMasterProgress.streak = quiz.lastMasterProgress.target;
    }
    toast('已彻底掌握并移出错题待测 ✓', 'success');
    if (rerender) rerender();
  }
}

export function finishQuiz(onNavigate) {
  if (!quiz) return;
  const sc = quiz.scope;
  const answeredCount = quiz.results.filter(Boolean).length || quiz.words.length;
  finishTestStats(answeredCount, quiz.correct);
  quiz.resultBookName = sc.ebName || '';

  const bk = sc.bookId ? getBook(sc.bookId) : null;
  const unitName = sc.unitId
    ? (((bk && bk.units) || []).find((u) => u.id === sc.unitId)?.name || '')
    : (sc.preset === 'srs' ? '艾宾浩斯遗忘复习' : '全部单元');

  addTestRecord({
    bookId: sc.bookId || sc.preset || '',
    bookName: (bk && bk.name) || sc.scopeLabel || '专项测试',
    unitName,
    scopeLabel: sc.scopeLabel || '',
    total: quiz.words.length,
    correct: quiz.correct,
    wrong: quiz.wrong,
    kind: sc.kind || '',
    listen: !!quiz.listen,
    reverse: !!quiz.reverse
  });

  addActivity('test', `完成「${sc.scopeLabel}」测试：对 ${quiz.correct} / 错 ${quiz.wrong}`);
  if (sc.sessionKey) clearTestSession(sc.sessionKey);
  quiz.finished = true;
  onNavigate('test', { mode: 'result' });
}

export function retestQuizWrong(onNavigate) {
  if (!quiz) return;
  const wids = quiz.results.filter((r) => r && !r.correct).map((r) => r.wid);
  const words = wids.map((id) => getWord(id)).filter(Boolean);
  if (!words.length) return;
  buildQuiz(words, {
    preset: 'retest',
    bookId: quiz.scope.bookId,
    kind: 'main',
    parentEbId: quiz.scope.parentEbId || quiz.scope.resultEbId,
    shuffle: true,
    count: 'all',
    showPhonetic: true,
    listen: !!quiz.scope.listen,
    reverse: !!quiz.scope.reverse,
    scopeLabel: `错词重测（${words.length}词）`
  }, onNavigate);
}

export function launchErrorBookQuiz(ebId, onNavigate) {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  const words = getErrorBookWords(eb, true);
  if (!words.length) { toast('这个错题本已全部攻克', 'success'); return; }
  const bk = getBook(eb.bookId);
  buildQuiz(words, {
    preset: 'error',
    bookId: eb.bookId,
    kind: 'main',
    parentEbId: eb.id,
    shuffle: true,
    count: 'all',
    showPhonetic: true,
    listen: !!(bk && bk.kind === 'listening'),
    scopeLabel: eb.name
  }, onNavigate);
}

export function launchErrorBookUnitQuiz(ebId, unitName, onNavigate) {
  const eb = getErrorBook(ebId);
  if (!eb) return;
  const words = getErrorBookWords(eb, true).filter((w) => unitNameOf(w) === unitName);
  if (!words.length) { toast('该单元没有待复习错词', 'error'); return; }
  const bk = getBook(eb.bookId);
  buildQuiz(words, {
    preset: 'error',
    bookId: eb.bookId,
    kind: 'main',
    parentEbId: eb.id,
    shuffle: true,
    count: 'all',
    showPhonetic: true,
    listen: !!(bk && bk.kind === 'listening'),
    scopeLabel: `${eb.name} · ${unitName}`
  }, onNavigate);
}

export function launchSrsDueQuiz(onNavigate) {
  const words = getDueReviewWords(40);
  if (!words.length) { toast('今天暂时没有到期的艾宾浩斯复习词', 'success'); return; }
  buildQuiz(words, {
    preset: 'srs',
    shuffle: true,
    count: 'all',
    showPhonetic: true,
    scopeLabel: `艾宾浩斯到期复习（${words.length}词）`
  }, onNavigate);
}
