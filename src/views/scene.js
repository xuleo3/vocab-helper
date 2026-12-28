// ============================================================
// Life Scenes View (生活场景 · 看图认词)
// - Independent `vocab_scene_v1` storage + CloudSync integration
// - Neural TTS audio on click & flashcard flip
// - Adds word search in browse mode & "Accept my answer" in quiz!
// ============================================================

import {
  getSceneState, getScenes, getScene, getSceneWord, getSceneWords,
  sceneProgress, sceneOverallStats, getPexelsKey, setPexelsKey,
  sceneChildrenOf, getSceneErrorBook, getSceneErrorWords, getSceneErrorCounts,
  ensureSceneErrorBook, newSceneSubErrorBook, recordSceneWrong, markSceneCorrect,
  bumpSceneWordStats, finishSceneStats, removeSceneErrorWord, clearSceneErrorBook,
  toggleSceneImportant, removeSceneImportant, getSceneImportantWords,
  toggleSceneFrequent, removeSceneFrequent, getSceneFrequentWords, markSceneMastered,
  sceneSessionKey, saveSceneSession, getSceneSession, clearSceneSession,
  evaluateSceneAnswer, acceptSceneAlias
} from '../core/sceneStore.js';
import { speak, preloadItems } from '../core/speech.js';
import { esc, shuffle } from '../core/utils.js';
import { posBadge, modal, confirmBox, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

const viewState = {
  sub: 'home',   // 'home' | 'learn' | 'test' | 'quiz' | 'result' | 'errors'
  params: {},
  card: { index: 0, flipped: false },
  search: ''
};

let quiz = null;

function scenePhoto(src, emoji) {
  const versioned = src ? (src.includes('?') ? src : `${src}?v=301`) : '';
  return `<span class="wiki-img-wrap"><span class="wiki-img-fallback">${emoji}</span><img class="wiki-img" src="${esc(versioned)}" alt="" loading="lazy" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'"></span>`;
}

function wordPhoto(en, emoji) {
  return `<div class="scene-flash-photo"><span class="scene-flash-emoji">${emoji}</span><img class="scene-word-photo" data-pexels="${esc(en)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'"></div>`;
}

function starBtn(w) {
  const on = !!getSceneState().important.words[w.id];
  return `<button class="btn btn-sm star-btn ${on ? 'on' : ''}" type="button" data-scene-action="toggle-important" data-wid="${esc(w.id)}">${uiIcon(on ? 'star-fill' : 'star', 14)} ${on ? '已在重要本' : '加入重要本'}</button>`;
}

export function renderScene() {
  switch (viewState.sub) {
    case 'learn': return renderLearn();
    case 'test': return renderTestSetup();
    case 'quiz': return renderQuiz();
    case 'result': return renderResult();
    case 'errors': return renderErrors();
    default: return renderHome();
  }
}

function renderHome() {
  const scenes = getScenes();
  const st = sceneOverallStats();
  const pk = getPexelsKey();

  return `
    <div class="page-head">
      <div class="page-head-row">
        <div>
          <h1>生活场景 · 看图认词</h1>
          <p class="muted">18 个真实生活场景、${st.total} 个高频实物词。数据独立管理且已接入云同步与备份。</p>
        </div>
        <button class="btn btn-sm btn-primary" type="button" data-scene-action="goto-errors">${uiIcon('rotate-ccw', 14)} 场景错题本 (${st.pendingErrors})</button>
      </div>
    </div>

    <div class="stat-grid">
      ${[
        ['场景数', st.scenes, 'layers'],
        ['总词数', st.total, 'books'],
        ['已掌握', st.mastered, 'check-circle'],
        ['待攻克错词', st.pendingErrors, 'rotate-ccw'],
        ['重要单词', st.important, 'star'],
        ['经常错词', st.frequent, 'flame']
      ].map(([label, val, icon]) => `
        <div class="card stat-card"><div class="stat-icon">${uiIcon(icon, 16)}</div><div><div class="stat-value">${val}</div><div class="stat-label">${label}</div></div></div>
      `).join('')}
    </div>

    <div class="section-title"><h2>选择生活场景</h2></div>
    <div class="scene-grid">
      ${scenes.map((sc) => {
        const p = sceneProgress(sc.id);
        return `
          <div class="card scene-card">
            <button class="scene-card-photo" type="button" data-scene-action="learn" data-scene="${esc(sc.id)}">${scenePhoto(sc.photo, sc.icon)}</button>
            <div class="scene-card-body">
              <button class="scene-card-title" type="button" data-scene-action="learn" data-scene="${esc(sc.id)}">${esc(sc.name)}</button>
              <div class="muted small">${p.learned} / ${p.total} 词 · 已掌握 ${p.pct}%</div>
              <div class="progress"><div class="progress-bar" style="width:${p.pct}%"></div></div>
              <div class="book-card-actions">
                <button class="btn btn-sm btn-primary" type="button" data-scene-action="learn" data-scene="${esc(sc.id)}">看图学习</button>
                <button class="btn btn-sm" type="button" data-scene-action="test" data-scene="${esc(sc.id)}">拼写测试</button>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>

    <div class="section-title"><h2>单词真实配图（Pexels API）</h2></div>
    <div class="card form-card">
      <p class="muted small" style="margin-top:0">选填：填入自己的 Pexels API Key 后，卡片学习自动加载高清实物照片（仅保存在本机浏览器，不上传）；不填时自动用 Wikipedia 缩略图兜底。</p>
      <div class="btn-row tight">
        <input class="input" style="flex:1" id="scenePexelsKey" type="password" value="${esc(pk)}" placeholder="粘贴你的 Pexels API Key">
        <button class="btn btn-primary" type="button" data-scene-action="save-pexels">保存 Key</button>
      </div>
    </div>
  `;
}

function renderLearn() {
  const sceneId = viewState.params.scene || '';
  const mode = viewState.params.mode || 'browse';
  const sc = getScene(sceneId);
  if (!sc) return renderHome();
  const words = getSceneWords(sceneId);

  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <h1>${sc.icon} ${esc(sc.name)}</h1>
        <div class="btn-row tight">
          <button class="btn btn-sm" type="button" data-scene-action="home">← 返回场景</button>
          <div class="seg">
            <button class="seg-btn ${mode === 'browse' ? 'active' : ''}" type="button" data-scene-action="mode" data-scene="${esc(sceneId)}" data-mode="browse">列表浏览</button>
            <button class="seg-btn ${mode === 'card' ? 'active' : ''}" type="button" data-scene-action="mode" data-scene="${esc(sceneId)}" data-mode="card">卡片看图</button>
          </div>
          <button class="btn btn-sm btn-primary" type="button" data-scene-action="test" data-scene="${esc(sceneId)}">${uiIcon('edit', 14)} 测试本场景</button>
        </div>
      </div>
      <div class="scene-banner">${scenePhoto(sc.photo, sc.icon)}</div>
    </div>
  `;

  if (mode === 'card') {
    if (!words.length) return `${html}<div class="card empty-state">暂无单词</div>`;
    if (viewState.card.index >= words.length) viewState.card.index = 0;
    const w = words[viewState.card.index];
    const st = getSceneState();
    const mastered = !!st.mastered[w.id];
    const inFreq = !!st.frequent.words[w.id];

    return html + `
      <div class="card-study">
        <div class="muted small center">${viewState.card.index + 1} / ${words.length}</div>
        <div class="flashcard ${viewState.card.flipped ? 'flipped' : ''}" data-scene-action="card-flip">
          <div class="flash-inner">
            <div class="flash-front">
              ${wordPhoto(w.en, w.emoji)}
              <div class="muted small">看图片想英文 · 点击翻面并自动发音</div>
            </div>
            <div class="flash-back" style="align-items:center;justify-content:center;text-align:center">
              <div class="flash-word">${esc(w.en)}</div>
              <div>${posBadge(w.pos)}</div>
              <div style="font-size:18px;font-weight:700;margin:6px 0">${esc(w.zh)}</div>
              <div class="btn-row center">
                <button class="btn btn-sm btn-soft" type="button" data-scene-action="speak" data-en="${esc(w.en)}">${uiIcon('volume', 14)} 朗读发音</button>
                ${starBtn(w)}
              </div>
            </div>
          </div>
        </div>
        <div class="btn-row center">
          <button class="btn" type="button" data-scene-action="card-prev">←</button>
          <button class="btn btn-primary" type="button" data-scene-action="card-flip">翻面</button>
          <button class="btn" type="button" data-scene-action="card-next">→</button>
        </div>
        <div class="btn-row center">
          <button class="btn btn-success ${mastered ? 'on' : ''}" type="button" data-scene-action="card-know">认识 ✓</button>
          <button class="btn btn-danger ${inFreq ? 'on' : ''}" type="button" data-scene-action="card-unknown">不认识 ✗</button>
        </div>
      </div>
    `;
  }

  const st = getSceneState();
  const kw = viewState.search.trim().toLowerCase();
  const filtered = kw ? words.filter((w) => (`${w.en} ${w.zh}`).toLowerCase().includes(kw)) : words;

  return html + `
    <div class="study-toolbar">
      <input type="search" id="sceneSearch" class="input search-input" placeholder="搜索本场景英文或中文…" value="${esc(viewState.search)}">
      <span class="muted small">${filtered.length} / ${words.length} 词</span>
    </div>
    <div class="word-list">
      ${filtered.map((w) => {
        const mastered = !!st.mastered[w.id];
        const imp = !!st.important.words[w.id];
        return `
          <div class="word-row" data-scene-action="speak" data-en="${esc(w.en)}">
            <div class="scene-word-emoji">${w.emoji}</div>
            <div class="word-row-main">
              <span class="word-h">${esc(w.en)}</span>
              ${posBadge(w.pos)}
              <span class="word-mean">${esc(w.zh)}</span>
            </div>
            <div class="word-row-side">
              ${mastered ? '<span class="tag tag-green">已掌握</span>' : ''}
              <button class="star-btn ${imp ? 'on' : ''}" type="button" data-scene-action="toggle-important" data-wid="${esc(w.id)}" aria-label="${imp ? '移出重要本' : '加入重要本'}">${uiIcon(imp ? 'star-fill' : 'star', 15)}</button>
              <button class="icon-btn icon-btn-sm ${mastered ? 'btn-mastered-on' : ''}" type="button" data-scene-action="toggle-mastered" data-wid="${esc(w.id)}" title="标记掌握" aria-label="标记掌握">${uiIcon(mastered ? 'check-square' : 'square', 15)}</button>
              <button class="speak-btn" type="button" data-scene-action="speak" data-en="${esc(w.en)}" aria-label="朗读发音">${uiIcon('volume', 15)}</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderTestSetup() {
  const pre = viewState.params.scene || '';
  const scenes = getScenes();
  return `
    <div class="page-head">
      <div class="page-head-row">
        <h1>${uiIcon('image', 20)} 看图认词 · 测试</h1>
        <button class="btn btn-sm" type="button" data-scene-action="home">← 返回场景</button>
      </div>
      <p class="muted">看图片写英文单词（5字母以上容忍1字母小拼写误差），支持「接受我的答案」记录同义拼写。</p>
    </div>
    <div class="card form-card">
      <div class="form-group">
        <label>选择场景</label>
        <select class="input" id="sceneTestScene">
          <option value="">请选择场景</option>
          ${scenes.map((sc) => `<option value="${esc(sc.id)}" ${sc.id === pre ? 'selected' : ''}>${sc.icon} ${esc(sc.name)} (${sc.wordIds.length}词)</option>`).join('')}
        </select>
      </div>
      <p class="muted small" style="margin:2px 0 10px">答错的场景词会自动归入该场景的统一错题本。</p>
      <div id="sceneTestModeWrap"></div>
      <div class="form-group" style="margin-top:12px"><label class="check"><input type="checkbox" id="sceneOptShuffle" checked> 乱序出题</label></div>
      <div class="form-group">
        <label>测试词数</label>
        <select class="input" id="sceneOptCount"><option value="all">全部</option><option value="20">20</option><option value="30">30</option><option value="50">50</option></select>
      </div>
      <div class="btn-row"><button class="btn btn-primary btn-lg" type="button" data-scene-action="start-test">开始看图测试 ${uiIcon('arrow-right', 15)}</button></div>
    </div>
  `;
}

function renderQuiz() {
  if (!quiz) return '<div class="card empty-state">没有进行中的看图测试。</div>';
  const w = quiz.words[quiz.idx];
  const qn = quiz.idx + 1;
  const total = quiz.words.length;
  return `
    <div class="quiz-wrap">
      <div style="margin-bottom:12px">
        <div class="muted small" style="display:flex;justify-content:space-between">
          <span class="inline-meta">${uiIcon('image', 13)} 看图认词 · ${esc(quiz.scope.scopeLabel || '')}</span>
          <span>第 ${qn} / ${total} 题 · 对 ${quiz.correct} · 错 ${quiz.wrong}</span>
        </div>
        <div class="progress"><div class="progress-bar" style="width:${Math.round((qn / total) * 100)}%"></div></div>
      </div>

      <div class="card quiz-card scene-quiz-card ${quiz.revealed ? (quiz.lastCorrect ? 'quiz-correct' : 'quiz-wrong') : ''}">
        <div class="scene-quiz-emoji">${w.emoji}</div>
        ${!quiz.revealed ? `
          ${quiz.hint ? `<div class="muted small" style="margin-bottom:8px">提示：首字母 <b>${esc(w.en[0].toUpperCase())}</b>，共 ${w.en.length} 个字母（${esc(w.zh)}）</div>` : ''}
          <input id="sceneQuizInput" class="input quiz-input" placeholder="看图写出英文单词，回车提交" autocomplete="off" spellcheck="false">
          <div class="btn-row">
            ${quiz.idx > 0 ? '<button class="btn" type="button" data-scene-action="prev">← 上一题</button>' : ''}
            <button class="btn" type="button" data-scene-action="hint">${uiIcon('lightbulb', 14)} 提示</button>
            <button class="btn btn-primary btn-lg" type="button" data-scene-action="submit">提交答案</button>
          </div>
        ` : `
          <div class="quiz-verdict ${quiz.lastCorrect ? 'ok' : 'no'}">${quiz.lastAccepted ? '已纠正为正确 ✓' : (quiz.lastCorrect ? '答对 ✓' : '答错 ✗')}</div>
          ${quiz.lastInput ? `<div class="quiz-your-answer">你的回答：${esc(quiz.lastInput)}</div>` : ''}
          <div class="sense-list">
            <div class="sense-item ${quiz.lastCorrect ? 'sense-hit' : 'sense-miss'}">
              <div class="sense-mean"><span class="sense-mark">${quiz.lastCorrect ? '✓' : '✗'}</span><b>${esc(w.en)}</b> ${posBadge(w.pos)}</div>
              <div class="muted small">${esc(w.zh)}</div>
            </div>
          </div>
          ${!quiz.lastCorrect && quiz.lastInput.trim() ? `
            <div class="answer-correction">
              <div><b>这个英文同义词也对？</b><div class="muted small">点击后会撤销错题并记住该同义写法。</div></div>
              <button class="btn btn-soft" type="button" data-scene-action="accept-answer">✓ 接受我的答案</button>
            </div>
          ` : ''}
          <div class="btn-row">
            <button class="btn btn-sm btn-soft" type="button" data-scene-action="speak" data-en="${esc(w.en)}">${uiIcon('volume', 14)} 发音</button>
            ${starBtn(w)}
          </div>
          <div class="btn-row" style="margin-top:16px">
            ${quiz.idx > 0 ? `<button class="btn" type="button" data-scene-action="prev">${uiIcon('arrow-left', 14)} 上一题</button>` : ''}
            ${quiz.idx < total - 1
              ? `<button class="btn btn-primary btn-lg" type="button" data-scene-action="next">下一题 (Enter) ${uiIcon('arrow-right', 15)}</button>`
              : `<button class="btn btn-primary btn-lg" type="button" data-scene-action="finish">查看结果 ${uiIcon('award', 15)}</button>`}
          </div>
        `}
      </div>
    </div>
  `;
}

function renderResult() {
  if (!quiz) return renderHome();
  const total = quiz.words.length;
  const acc = total ? Math.round((quiz.correct / total) * 100) : 0;
  const wrongItems = quiz.results.filter((r) => r && !r.correct);
  return `
    <div class="page-head"><h1>${uiIcon('award', 22)} 看图测试结果</h1></div>
    <div class="card result-hero">
      <div class="result-score">${acc}%</div>
      <div class="result-line">答对 <b>${quiz.correct}</b> / ${total} · 答错 <b>${quiz.wrong}</b> 词</div>
      <div class="result-line muted small">错词已自动加入「${esc(quiz.resultBookName)}」</div>
      <div class="btn-row center" style="margin-top:16px">
        ${wrongItems.length ? `<button class="btn btn-primary" type="button" data-scene-action="retest-wrong">${uiIcon('repeat', 14)} 重测这 ${wrongItems.length} 词</button>` : ''}
        <button class="btn" type="button" data-scene-action="goto-errors">${uiIcon('rotate-ccw', 14)} 场景错题本</button>
        <button class="btn" type="button" data-scene-action="home">返回场景</button>
      </div>
    </div>
    ${wrongItems.length ? `
      <div class="section-title"><h2>错词复习</h2></div>
      <div class="word-list">${wrongItems.map((r) => {
        const w = getSceneWord(r.wid);
        if (!w) return '';
        return `<div class="word-row"><div class="scene-word-emoji">${w.emoji}</div><div class="word-row-main"><span class="word-h">${esc(w.en)}</span><span class="word-mean">${esc(w.zh)}</span></div><div class="word-row-side"><button class="speak-btn" type="button" data-scene-action="speak" data-en="${esc(w.en)}" aria-label="朗读">${uiIcon('volume', 15)}</button></div></div>`;
      }).join('')}</div>
    ` : ''}
  `;
}

function renderErrors() {
  const st = getSceneState();
  const impCount = Object.keys(st.important.words).length;
  const freqCount = Object.keys(st.frequent.words).length;
  let html = `
    <div class="page-head">
      <div class="page-head-row">
        <h1>${uiIcon('rotate-ccw', 20)} 生活场景错题本</h1>
        <button class="btn btn-sm" type="button" data-scene-action="home">${uiIcon('arrow-left', 14)} 返回场景</button>
      </div>
      <p class="muted">重测仅抽待复习词，答对自动标记已攻克。</p>
    </div>
    <div class="book-grid">
      <div class="card error-book-card"><div class="eb-head"><div><span class="eb-name">${uiIcon('star-fill', 15)} 场景重要本（${impCount}）</span></div><div class="eb-actions">${impCount ? '<button class="btn btn-sm btn-primary" type="button" data-scene-action="test-important">重测</button><button class="btn btn-sm" type="button" data-scene-action="view-important">查看</button>' : '<span class="muted small">暂无</span>'}</div></div></div>
      <div class="card error-book-card"><div class="eb-head"><div><span class="eb-name">${uiIcon('flame', 15)} 场景常错本（${freqCount}）</span></div><div class="eb-actions">${freqCount ? '<button class="btn btn-sm btn-primary" type="button" data-scene-action="test-frequent">重测</button><button class="btn btn-sm" type="button" data-scene-action="view-frequent">查看</button>' : '<span class="muted small">暂无</span>'}</div></div></div>
    </div>
  `;

  getScenes().forEach((sc) => {
    const roots = st.errorBooks.filter((e) => e.sceneId === sc.id && !e.parentId);
    const hasAny = st.errorBooks.some((e) => e.sceneId === sc.id && e.words && Object.keys(e.words).length > 0);
    if (!hasAny) return;
    html += `<div class="section-title"><h2>${sc.icon} ${esc(sc.name)}</h2></div>`;
    const renderNode = (eb, depth) => {
      const c = getSceneErrorCounts(eb);
      if (!c.total) return '';
      let h = `
        <div class="card error-book-card" style="margin-left:${depth * 18}px">
          <div class="eb-head">
            <div>
              <span class="eb-name">${esc(eb.name)}</span>
              <div class="eb-counts">
                <span class="tag tag-red">待复习 ${c.pending}</span>
                <span class="tag tag-green">已攻克 ${c.mastered}</span>
                <span class="muted small">共 ${c.total} 词 · 第 ${eb.round} 轮</span>
              </div>
            </div>
            <div class="eb-actions">
              ${c.pending ? `<button class="btn btn-sm btn-primary" type="button" data-scene-action="test-eb" data-eb="${esc(eb.id)}">复习待巩固</button>` : `<span class="mastered-all">${uiIcon('check-circle', 14)} 已攻克</span>`}
              <button class="btn btn-sm" type="button" data-scene-action="view-eb" data-eb="${esc(eb.id)}">单词</button>
              <button class="btn btn-sm btn-danger" type="button" data-scene-action="clear-eb" data-eb="${esc(eb.id)}">清空</button>
            </div>
          </div>
        </div>
      `;
      sceneChildrenOf(eb.id).forEach((ch) => { h += renderNode(ch, depth + 1); });
      return h;
    };
    roots.forEach((r) => { html += renderNode(r, 0); });
  });

  if (!st.errorBooks.some((e) => e.words && Object.keys(e.words).length > 0)) {
    html += `<div class="card empty-state" style="margin-top:16px">${uiIcon('check-circle', 16)} 各场景目前还没有错题</div>`;
  }
  return html;
}

// ---------- Scene Photo Loader & Event Wiring ----------
function loadWordPhotos() {
  const imgs = document.querySelectorAll('img.scene-word-photo[data-pexels]');
  if (!imgs.length || typeof fetch !== 'function') return;
  const key = getPexelsKey();
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem('scene_pexels_cache') || '{}'); } catch (e) {}

  imgs.forEach((img) => {
    const q = img.getAttribute('data-pexels');
    if (!q) return;
    const show = (src) => {
      cache[q] = src;
      try { localStorage.setItem('scene_pexels_cache', JSON.stringify(cache)); } catch (e) {}
      img.onload = () => {
        img.style.display = '';
        if (img.previousElementSibling) img.previousElementSibling.style.display = 'none';
      };
      img.src = src;
    };
    if (cache[q]) { show(cache[q]); return; }
    if (key) {
      fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=1&orientation=square`, {
        headers: { Authorization: key }
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.photos?.[0]?.src?.medium) show(j.photos[0].src.medium); })
        .catch(() => {});
    } else {
      fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.thumbnail?.source) show(j.thumbnail.source); })
        .catch(() => {});
    }
  });
}

function updateSceneResumeWrap() {
  const wrap = document.getElementById('sceneTestModeWrap');
  if (!wrap) return;
  const sceneId = document.getElementById('sceneTestScene')?.value || '';
  if (!sceneId) { wrap.innerHTML = ''; return; }
  const kind = document.querySelector('input[name="sceneRoundKind"]:checked')?.value || 'r1';
  const key = sceneSessionKey({ preset: 'scene', sceneId, kind });
  const saved = getSceneSession(key);
  let total = getSceneWords(sceneId).length;
  if (saved?.scope?.wordIds?.length) total = saved.scope.wordIds.length;
  const answered = saved?.answered?.length || 0;
  const remain = Math.max(0, total - answered);

  if (saved && answered > 0 && remain > 0) {
    wrap.innerHTML = `
      <div class="form-group">
        <label>检测到未完成的测试（已测 ${answered} / ${total} 词）</label>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="sceneTestMode" value="continue" checked> 继续上次（剩余 ${remain} 词）</label>
          <label class="radio"><input type="radio" name="sceneTestMode" value="fresh"> 重新开始</label>
        </div>
      </div>
    `;
  } else {
    wrap.innerHTML = '';
  }
}

export function afterSceneRender(rerender) {
  loadWordPhotos();
  updateSceneResumeWrap();

  const search = document.getElementById('sceneSearch');
  if (search) {
    search.addEventListener('input', () => {
      viewState.search = search.value;
      rerender();
      const next = document.getElementById('sceneSearch');
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
    });
  }

  const sel = document.getElementById('sceneTestScene');
  if (sel) sel.addEventListener('change', updateSceneResumeWrap);
  document.querySelectorAll('input[name="sceneRoundKind"]').forEach((r) => r.addEventListener('change', updateSceneResumeWrap));

  const inp = document.getElementById('sceneQuizInput');
  if (inp && viewState.sub === 'quiz' && quiz && !quiz.revealed) {
    inp.focus();
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submitSceneQuiz(rerender); }
    });
  }

  if (viewState.sub === 'learn' && viewState.params.mode === 'card') {
    const words = getSceneWords(viewState.params.scene);
    preloadItems(words.slice(viewState.card.index, viewState.card.index + 3));
  }
}

function startSceneQuiz(words, scope, rerender) {
  let list = (words || []).slice();
  const resume = scope.resumeProgress || null;
  if (resume && scope.wordIds && scope.wordIds.length) {
    list = scope.wordIds.map((id) => getSceneWord(id)).filter(Boolean);
    if ((scope.answeredIds || []).length >= list.length) { toast('该轮已全部完成，请重新开始', 'error'); return; }
  } else {
    if (!list.length) { toast('没有可测试的单词', 'error'); return; }
    if (scope.shuffle) list = shuffle(list);
    if (scope.count && scope.count !== 'all' && list.length > parseInt(scope.count, 10)) list = list.slice(0, parseInt(scope.count, 10));
    scope.wordIds = list.map((w) => w.id);
  }
  if (!scope.targetEbId) {
    if (scope.preset === 'scene') {
      const eb = ensureSceneErrorBook({ sceneId: scope.sceneId, kind: scope.kind });
      scope.targetEbId = eb.id; scope.masterIn = null; scope.ebName = eb.name;
    } else if (scope.preset === 'error' || scope.preset === 'retest') {
      const parent = getSceneErrorBook(scope.parentEbId);
      if (parent) { const child = newSceneSubErrorBook(parent.id); scope.targetEbId = child.id; scope.masterIn = parent.id; scope.ebName = child.name; }
    } else if (scope.preset === 'frequent') scope.ebName = '场景常错本';
    else if (scope.preset === 'important') scope.ebName = '场景重要本';
  }
  scope.resultEbId = scope.targetEbId || scope.parentEbId || null;
  if (!scope.sessionKey) scope.sessionKey = sceneSessionKey(scope);
  if (!scope.answeredIds) scope.answeredIds = [];

  quiz = {
    words: list,
    idx: resume ? Math.min(scope.answeredIds.length, list.length - 1) : 0,
    results: resume && Array.isArray(resume.results) ? resume.results : [],
    correct: resume ? (Number(resume.correct) || 0) : 0,
    wrong: resume ? (Number(resume.wrong) || 0) : 0,
    revealed: false,
    lastCorrect: false,
    lastAccepted: false,
    lastInput: '',
    hint: false,
    scope,
    resultBookName: '',
    finished: false
  };
  delete scope.resumeProgress;
  saveSceneSession(scope.sessionKey, scope, scope.answeredIds, { results: quiz.results, correct: quiz.correct, wrong: quiz.wrong });
  viewState.sub = 'quiz';
  rerender();
}

function submitSceneQuiz(rerender) {
  if (!quiz || quiz.revealed) return;
  const w = quiz.words[quiz.idx];
  const val = document.getElementById('sceneQuizInput')?.value || '';
  const ev = evaluateSceneAnswer(w, val);
  const rec = { wid: w.id, correct: ev.correct, input: ev.input, errorBookId: null };
  quiz.results[quiz.idx] = rec;
  quiz.revealed = true;
  quiz.lastCorrect = ev.correct;
  quiz.lastAccepted = false;
  quiz.lastInput = ev.input;
  if (ev.correct) quiz.correct++;
  else quiz.wrong++;

  const sc = quiz.scope;
  if (ev.correct) markSceneCorrect(w.id, sc.masterIn || null);
  else if (sc.preset === 'frequent') bumpSceneWordStats(w.id);
  else if (sc.preset === 'important') {
    const eb = recordSceneWrong({ sceneId: w.sceneId, kind: 'r1', wid: w.id });
    rec.errorBookId = eb ? eb.id : null;
  } else {
    const eb = recordSceneWrong({ sceneId: sc.sceneId, kind: sc.kind, targetEbId: sc.targetEbId, wid: w.id });
    rec.errorBookId = eb ? eb.id : null;
  }

  if (sc.sessionKey) {
    if (!sc.answeredIds.includes(w.id)) sc.answeredIds.push(w.id);
    saveSceneSession(sc.sessionKey, sc, sc.answeredIds, { results: quiz.results, correct: quiz.correct, wrong: quiz.wrong });
  }
  speak(w.en);
  rerender();
}

function openSceneListModal(title, words, mode, ebId) {
  modal(`
    <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button></div>
    <div class="modal-body">
      ${!words.length ? '<p class="muted">暂无单词。</p>' : `<div class="word-list">${words.map((w) => {
        const rm = mode === 'eb'
          ? `<button class="btn btn-xs btn-danger" type="button" data-scene-action="rm-eb-word" data-eb="${esc(ebId)}" data-wid="${esc(w.id)}">移除</button>`
          : (mode === 'imp'
            ? `<button class="btn btn-xs btn-danger" type="button" data-scene-action="rm-imp" data-wid="${esc(w.id)}">移除</button>`
            : `<button class="btn btn-xs btn-danger" type="button" data-scene-action="rm-freq" data-wid="${esc(w.id)}">移除</button>`);
        return `<div class="word-row"><div class="scene-word-emoji">${w.emoji}</div><div class="word-row-main"><span class="word-h">${esc(w.en)}</span><span class="word-mean">${esc(w.zh)}</span></div><div class="word-row-side"><button class="speak-btn" type="button" data-scene-action="speak" data-en="${esc(w.en)}" aria-label="朗读">${uiIcon('volume', 15)}</button>${rm}</div></div>`;
      }).join('')}</div>`}
    </div>
  `, { size: 'lg' });
}

export function handleSceneAction(el, rerender) {
  const act = el.dataset.sceneAction;
  switch (act) {
    case 'home':
      viewState.sub = 'home'; viewState.search = ''; viewState.card = { index: 0, flipped: false }; rerender(); break;
    case 'learn':
      viewState.sub = 'learn'; viewState.params = { scene: el.dataset.scene, mode: 'browse' }; viewState.search = ''; viewState.card = { index: 0, flipped: false }; rerender(); break;
    case 'mode':
      viewState.sub = 'learn'; viewState.params = { scene: el.dataset.scene, mode: el.dataset.mode }; viewState.card = { index: 0, flipped: false }; rerender(); break;
    case 'test':
      viewState.sub = 'test'; viewState.params = { scene: el.dataset.scene || '' }; rerender(); break;
    case 'goto-errors':
      viewState.sub = 'errors'; rerender(); break;
    case 'save-pexels':
      setPexelsKey(document.getElementById('scenePexelsKey')?.value || '');
      toast('Pexels Key 已保存 ✓', 'success');
      break;
    case 'speak':
      speak(el.dataset.en); break;
    case 'toggle-important': {
      const on = toggleSceneImportant(el.dataset.wid);
      toast(on ? '已加入场景重要本' : '已移出场景重要本');
      rerender();
      break;
    }
    case 'toggle-mastered': {
      const on = !getSceneState().mastered[el.dataset.wid];
      markSceneMastered(el.dataset.wid, on);
      toast(on ? '已标记掌握' : '已取消掌握');
      rerender();
      break;
    }
    case 'card-flip': {
      viewState.card.flipped = !viewState.card.flipped;
      if (viewState.card.flipped) {
        const w = getSceneWords(viewState.params.scene)[viewState.card.index];
        if (w) speak(w.en);
      }
      rerender();
      break;
    }
    case 'card-prev':
    case 'card-next': {
      const words = getSceneWords(viewState.params.scene);
      const next = viewState.card.index + (act === 'card-next' ? 1 : -1);
      if (next < 0 || next >= words.length) { toast(next < 0 ? '已经是第一张' : '已经是最后一张'); return; }
      viewState.card.index = next; viewState.card.flipped = false; rerender(); break;
    }
    case 'card-know':
    case 'card-unknown': {
      const words = getSceneWords(viewState.params.scene);
      const w = words[viewState.card.index];
      if (!w) return;
      if (act === 'card-know') {
        markSceneMastered(w.id, true);
        toast('已标记掌握 ✓', 'success');
        if (viewState.card.index < words.length - 1) { viewState.card.index++; viewState.card.flipped = false; }
      } else {
        toggleSceneFrequent(w.id, true);
        toast('已加入场景常错本');
      }
      rerender();
      break;
    }
    case 'start-test': {
      const sceneId = document.getElementById('sceneTestScene')?.value || '';
      const sc = getScene(sceneId);
      if (!sc) { toast('请先选择一个场景', 'error'); return; }
      const kind = document.querySelector('input[name="sceneRoundKind"]:checked')?.value || 'r1';
      const scope = {
        preset: 'scene', sceneId, kind,
        shuffle: document.getElementById('sceneOptShuffle')?.checked !== false,
        count: document.getElementById('sceneOptCount')?.value || 'all',
        scopeLabel: `${sc.icon} ${sc.name}`
      };
      const key = sceneSessionKey(scope);
      const mode = document.querySelector('input[name="sceneTestMode"]:checked')?.value || 'fresh';
      const saved = getSceneSession(key);
      let words = getSceneWords(sceneId);
      if (mode === 'continue' && saved?.scope) {
        scope.answeredIds = (saved.answered || []).slice();
        scope.targetEbId = saved.scope.targetEbId;
        scope.masterIn = saved.scope.masterIn;
        scope.ebName = saved.scope.ebName;
        scope.sessionKey = key;
        scope.wordIds = (saved.scope.wordIds || []).slice();
        scope.resumeProgress = saved.progress || { results: [], correct: 0, wrong: 0 };
        if (scope.wordIds.length) words = scope.wordIds.map((id) => getSceneWord(id)).filter(Boolean);
      } else {
        clearSceneSession(key);
        scope.answeredIds = [];
      }
      startSceneQuiz(words, scope, rerender);
      break;
    }
    case 'submit': submitSceneQuiz(rerender); break;
    case 'hint': if (quiz && !quiz.revealed) { quiz.hint = true; rerender(); } break;
    case 'accept-answer': {
      if (!quiz || !quiz.revealed || quiz.lastCorrect) return;
      const rec = quiz.results[quiz.idx];
      const w = quiz.words[quiz.idx];
      if (!rec || !w || !rec.input.trim()) return;
      acceptSceneAlias(w.id, rec.input, { errorBookId: rec.errorBookId || quiz.scope.targetEbId, masterInBookId: quiz.scope.masterIn });
      rec.correct = true;
      quiz.correct++;
      quiz.wrong = Math.max(0, quiz.wrong - 1);
      quiz.lastCorrect = true;
      quiz.lastAccepted = true;
      saveSceneSession(quiz.scope.sessionKey, quiz.scope, quiz.scope.answeredIds, { results: quiz.results, correct: quiz.correct, wrong: quiz.wrong });
      toast('已记住该同义英文写法 ✓', 'success');
      rerender();
      break;
    }
    case 'next':
    case 'prev': {
      if (!quiz) return;
      const next = quiz.idx + (act === 'next' ? 1 : -1);
      if (next < 0 || next >= quiz.words.length) return;
      quiz.idx = next;
      const r = quiz.results[next];
      if (r) { quiz.revealed = true; quiz.lastCorrect = r.correct; quiz.lastInput = r.input; }
      else { quiz.revealed = false; quiz.hint = false; }
      rerender();
      break;
    }
    case 'finish': {
      if (!quiz) return;
      finishSceneStats(quiz.words.length, quiz.correct);
      quiz.resultBookName = quiz.scope.ebName || '';
      clearSceneSession(quiz.scope.sessionKey);
      quiz.finished = true;
      viewState.sub = 'result';
      rerender();
      break;
    }
    case 'retest-wrong': {
      if (!quiz) return;
      const words = quiz.results.filter((r) => r && !r.correct).map((r) => getSceneWord(r.wid)).filter(Boolean);
      if (!words.length) return;
      startSceneQuiz(words, { preset: 'retest', sceneId: quiz.scope.sceneId, kind: 'sub', parentEbId: quiz.scope.parentEbId || quiz.scope.resultEbId, shuffle: true, count: 'all', scopeLabel: `错词重测（${words.length}词）` }, rerender);
      break;
    }
    case 'test-eb': {
      const eb = getSceneErrorBook(el.dataset.eb);
      if (!eb) return;
      const words = getSceneErrorWords(eb, true);
      if (!words.length) { toast('已全部攻克', 'success'); return; }
      startSceneQuiz(words, { preset: 'error', sceneId: eb.sceneId, kind: 'sub', parentEbId: eb.id, shuffle: true, count: 'all', scopeLabel: eb.name }, rerender);
      break;
    }
    case 'test-important':
      startSceneQuiz(getSceneImportantWords(), { preset: 'important', shuffle: true, count: 'all', scopeLabel: '场景重要本' }, rerender); break;
    case 'test-frequent':
      startSceneQuiz(getSceneFrequentWords(), { preset: 'frequent', shuffle: true, count: 'all', scopeLabel: '场景常错本' }, rerender); break;
    case 'view-eb': {
      const eb = getSceneErrorBook(el.dataset.eb);
      if (eb) openSceneListModal(eb.name, getSceneErrorWords(eb), 'eb', eb.id);
      break;
    }
    case 'view-important': openSceneListModal('场景重要本', getSceneImportantWords(), 'imp'); break;
    case 'view-frequent': openSceneListModal('场景常错本', getSceneFrequentWords(), 'freq'); break;
    case 'clear-eb':
      confirmBox('清空场景错题本', '确定清空这个场景错题本吗？', () => { clearSceneErrorBook(el.dataset.eb); toast('已清空'); rerender(); }, { yesText: '清空' });
      break;
    case 'rm-eb-word':
      removeSceneErrorWord(el.dataset.eb, el.dataset.wid);
      openSceneListModal(getSceneErrorBook(el.dataset.eb)?.name || '', getSceneErrorWords(getSceneErrorBook(el.dataset.eb)), 'eb', el.dataset.eb);
      rerender();
      break;
    case 'rm-imp':
      removeSceneImportant(el.dataset.wid); openSceneListModal('场景重要本', getSceneImportantWords(), 'imp'); rerender(); break;
    case 'rm-freq':
      removeSceneFrequent(el.dataset.wid); openSceneListModal('场景常错本', getSceneFrequentWords(), 'freq'); rerender(); break;
  }
}

export function handleSceneEnterKey(rerender) {
  if (viewState.sub !== 'quiz' || !quiz || !quiz.revealed || quiz.finished) return false;
  if (quiz.idx < quiz.words.length - 1) {
    handleSceneAction({ dataset: { sceneAction: 'next' } }, rerender);
  } else {
    handleSceneAction({ dataset: { sceneAction: 'finish' } }, rerender);
  }
  return true;
}
