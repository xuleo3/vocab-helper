// ============================================================
// Vocab Helper Pro v3.0 — Main Application Shell & Hash Router
// ============================================================

import {
  initStore, getState, getWord, getBook, setSettings, setTheme, recordLastStudy,
  markMastered, toggleFrequent, toggleImportant, getFrequentWords, getImportantWords
} from './core/store.js';
import { initSceneStore } from './core/sceneStore.js';
import {
  probeCapabilities, onVoiceStatus, onSpeakingChange, speak, speakWord
} from './core/speech.js';
import { initAutoSync } from './core/cloud.js';
import { probeLocalAi } from './core/ai.js';
import { initPwa, APP_VERSION, checkForNewVersion, getLatestVersionInfo } from './core/pwa.js';
import { isTypingTarget } from './core/utils.js';
import { closeModal, modal, toast } from './ui/components.js';
import { uiIcon } from './ui/icons.js';

import { renderDashboard } from './views/dashboard.js';
import { renderBooks, openImportModal, confirmDeleteBook } from './views/books.js';
import {
  renderStudy, afterStudyRender, resetStudyCard, stopContinuousPlayer,
  startContinuousPlayer, pauseContinuousPlayer, toggleContinuousPlayer, stepContinuousPlayer,
  startPlayerFromIndex, jumpContinuousPlayer, locateCurrentPlayerRow, openJumpRangeModal,
  setFloatingDockMode,
  setClusterTab, setClusterPage, startClusterCards, startClusterQuiz,
  openCreateClusterModal, openEditClusterModal, openDeleteClusterConfirm, openAddToClusterModal,
  toggleWangluGreenInPlace, clearUnitWangluGreen, setBrowsePage,
  startUnitAudioCache, cancelUnitAudioCache,
  checkDictationRow, moveActiveRow, cardFlip, cardMove, cardMark,
  setCardPracticeDir, checkCardPractice, speakCurrentCard,
  openWordModal, openEditWordModal
} from './views/study.js';
import {
  renderTest, afterTestRender, getActiveQuiz, buildQuiz,
  startConfiguredTest, submitQuizAnswer, acceptQuizAnswer, graduateCurrentQuizWord,
  moveQuizQuestion, finishQuiz, retestQuizWrong,
  launchErrorBookQuiz, launchErrorBookUnitQuiz, launchSrsDueQuiz
} from './views/test.js';
import {
  renderErrors, openErrorBookModal, openFrequentModal, openImportantModal,
  handleClearErrorBook, handleRemoveErrorWord, handleGraduateErrorWord, handleReopenErrorWord,
  handleRemoveFrequent, handleRemoveImportant
} from './views/errors.js';
import {
  renderScene, afterSceneRender, handleSceneAction, handleSceneEnterKey
} from './views/scene.js';
import {
  renderCheckin, openCheckinModal, downloadCheckinByIdx
} from './views/checkin.js';
import {
  renderSettings, afterSettingsRender, handleSettingsAction
} from './views/settings.js';
import {
  renderListening, afterListeningRender, handleListeningAction, stopListeningPlayer, handleListeningKey
} from './views/listening.js';
import {
  renderCet6Listening, afterCet6ListeningRender, handleCet6ListeningAction, stopCet6ListeningPlayer, handleCet6ListeningKey
} from './views/cet6Listening.js';
import {
  renderCet6Wt, afterCet6WtRender, handleCet6WtAction, stopCet6WtPlayer, handleCet6WtKey
} from './views/cet6Wt.js';

let currentRoute = { view: 'dashboard', params: {} };
let updateBannerDismissed = false;

function renderUpdateBannerHtml() {
  if (updateBannerDismissed) return '';
  const info = getLatestVersionInfo();
  if (!info || !info.hasUpdate) return '';
  return `
    <div class="update-banner" role="status">
      <span class="update-banner-text">${uiIcon('sparkles', 14)} 发现新版本 <b>v${info.remoteVersion}</b>（当前 v${APP_VERSION}）</span>
      <div class="update-banner-ops">
        <button class="btn btn-xs btn-primary" type="button" data-action="pwa-force-update">${uiIcon('refresh', 12)} 一键更新</button>
        <button class="btn btn-xs" type="button" data-action="dismiss-update-banner" aria-label="稍后提醒">${uiIcon('x', 12)}</button>
      </div>
    </div>
  `;
}

// ---------- URL Hash Router ----------
function parseHash() {
  const raw = (location.hash || '#/dashboard').replace(/^#\/?/, '');
  const [pathPart, qsPart] = raw.split('?');
  const segs = (pathPart || 'dashboard').split('/').filter(Boolean);
  const view = segs[0] || 'dashboard';
  const params = {};
  if (segs[1]) params.book = decodeURIComponent(segs[1]);
  if (qsPart) {
    const usp = new URLSearchParams(qsPart);
    for (const [k, v] of usp.entries()) params[k] = v;
  }
  return { view, params };
}

function buildHash(view, params = {}) {
  let path = `#/${view}`;
  const rest = Object.assign({}, params);
  if (view === 'study' && rest.book) {
    path += `/${encodeURIComponent(rest.book)}`;
    delete rest.book;
  }
  const usp = new URLSearchParams();
  Object.keys(rest).forEach((k) => {
    if (rest[k] !== undefined && rest[k] !== null && rest[k] !== '') usp.set(k, String(rest[k]));
  });
  const qs = usp.toString();
  return qs ? `${path}?${qs}` : path;
}

function scrollToTopInstant() {
  try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
  catch (e) { window.scrollTo(0, 0); }
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export function navigate(view, params = {}) {
  if (view !== 'study') stopContinuousPlayer();
  if (view !== 'listening') stopListeningPlayer();
  if (view !== 'cet6-listening') stopCet6ListeningPlayer();
  if (view !== 'cet6-wt') stopCet6WtPlayer();
  if (view === 'study' && params && params.book) {
    recordLastStudy(params.book, params.unit || '');
  }
  const targetHash = buildHash(view, params);
  if (location.hash === targetHash) {
    currentRoute = { view, params };
    render();
  } else {
    location.hash = targetHash;
  }
  scrollToTopInstant();
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  if (currentRoute.view !== 'study') {
    stopContinuousPlayer();
    const fl = document.getElementById('floatingRoot');
    if (fl) fl.innerHTML = '';
  }

  let html = '';
  switch (currentRoute.view) {
    case 'books': html = renderBooks(); break;
    case 'study': html = renderStudy(currentRoute.params); break;
    case 'listening': html = renderListening(currentRoute.params); break;
    case 'cet6-listening': html = renderCet6Listening(currentRoute.params); break;
    case 'cet6-wt': html = renderCet6Wt(currentRoute.params); break;
    case 'test': html = renderTest(currentRoute.params); break;
    case 'errors': html = renderErrors(); break;
    case 'scene': html = renderScene(); break;
    case 'checkin': html = renderCheckin(); break;
    case 'settings': html = renderSettings(); break;
    default:
      currentRoute.view = 'dashboard';
      html = renderDashboard();
  }

  app.innerHTML = renderUpdateBannerHtml() + html;
  syncNavHighlight();
  afterRender();
}

const MORE_ROUTES = ['cet6-wt', 'cet6-listening', 'listening', 'books', 'scene', 'checkin', 'settings'];

function syncNavHighlight() {
  document.querySelectorAll('#navTabs .tab').forEach((tab) => {
    const active = tab.dataset.route === currentRoute.view;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  const isMore = MORE_ROUTES.includes(currentRoute.view);
  document.querySelectorAll('#mobileDock .dock-item').forEach((item) => {
    const r = item.dataset.route;
    const active = r === 'more' ? isMore : r === currentRoute.view;
    item.classList.toggle('active', active);
    if (active && r !== 'more') item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  const themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    const dark = getState().settings.theme === 'dark';
    themeBtn.innerHTML = uiIcon(dark ? 'sun' : 'moon', 16);
  }
}

function openMoreDrawer() {
  const dark = getState().settings.theme === 'dark';
  const voiceText = document.getElementById('voicePillText')?.textContent || '语音就绪';
  const items = [
    { route: 'cet6-wt', icon: 'edit', title: '六级写译特训', desc: '800 真题写译词 · 整句互译' },
    { route: 'cet6-listening', icon: 'target', title: '六级听力精听', desc: '800 短句 · 400 男女慢速对话' },
    { route: 'listening', icon: 'headphones', title: '雅思听力精听', desc: '5873 词 · 滚雪球 / 选词 / 提示填空' },
    { route: 'books', icon: 'books', title: '词库中心', desc: '浏览与导入词库' },
    { route: 'scene', icon: 'image', title: '生活场景看图', desc: '18 个真实生活场景' },
    { route: 'checkin', icon: 'calendar', title: '打卡海报', desc: '成绩汇总与 PNG 导出' },
    { route: 'settings', icon: 'settings', title: '设置中心', desc: '语音、离线与云同步' }
  ];
  modal(`
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="modal-head">
      <h3>更多功能</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="sheet-grid">
        ${items.map((it) => `
          <button class="sheet-tile ${currentRoute.view === it.route ? 'active' : ''}" type="button" data-action="drawer-nav" data-to="${it.route}">
            <span class="sheet-tile-icon">${uiIcon(it.icon, 20)}</span>
            <span class="sheet-tile-title">${it.title}</span>
            <span class="muted small">${it.desc}</span>
          </button>
        `).join('')}
      </div>
      <div class="sheet-footer">
        <button class="sheet-meta-btn" type="button" data-action="drawer-nav" data-to="settings">
          <span class="voice-dot ready-dot" aria-hidden="true"></span>
          <span>${voiceText}</span>
        </button>
        <div class="sheet-footer-ops">
          <button class="btn btn-sm btn-primary" type="button" data-action="pwa-force-update">${uiIcon('refresh', 13)} 刷新最新版</button>
          <button class="btn btn-sm" type="button" data-action="toggle-theme">${uiIcon(dark ? 'sun' : 'moon', 14)} ${dark ? '浅色' : '深色'}</button>
        </div>
      </div>
    </div>
  `, { sheet: true });
}

function afterRender() {
  switch (currentRoute.view) {
    case 'study': afterStudyRender(render); break;
    case 'listening': afterListeningRender(render); break;
    case 'cet6-listening': afterCet6ListeningRender(render); break;
    case 'cet6-wt': afterCet6WtRender(render); break;
    case 'test': afterTestRender(currentRoute.params); break;
    case 'scene': afterSceneRender(render); break;
    case 'settings': afterSettingsRender(render); break;
  }
}

function applyAppearance() {
  const s = getState().settings || {};
  const theme = s.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.removeAttribute('data-ui');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#06070b' : '#ecebf2');
  }
  syncNavHighlight();
}

function toggleTheme() {
  const next = getState().settings.theme === 'dark' ? 'light' : 'dark';
  setTheme(next);
  applyAppearance();
  if (document.querySelector('#modalRoot .modal-sheet')) {
    openMoreDrawer();
  }
  if (currentRoute.view === 'settings') render();
}

// ---------- Centralized Action Dispatch ----------
function dispatchAction(action, el) {
  // Check settings & standalone listening actions first
  if (handleSettingsAction(action, el, render)) return;
  if (handleListeningAction(action, el, render, navigate)) return;
  if (handleCet6ListeningAction(action, el, render, navigate)) return;
  if (handleCet6WtAction(action, el, render, navigate)) return;

  switch (action) {
    case 'nav': {
      const to = el.dataset.to || 'dashboard';
      const [v, sub] = to.split('/');
      navigate(v, sub ? { book: sub } : {});
      break;
    }
    case 'open-more-drawer':
      openMoreDrawer(); break;
    case 'drawer-nav': {
      closeModal();
      const to = el.dataset.to || 'dashboard';
      const [v, sub] = to.split('/');
      navigate(v, sub ? { book: sub } : {});
      break;
    }
    case 'modal-close':
      closeModal(); break;
    case 'dismiss-update-banner':
      updateBannerDismissed = true;
      render(); break;
    case 'toggle-theme':
      toggleTheme(); break;
    case 'set-theme': {
      const nextTheme = el.dataset.theme === 'dark' ? 'dark' : 'light';
      setTheme(nextTheme);
      applyAppearance();
      if (currentRoute.view === 'settings') render();
      break;
    }

    // Speech
    case 'speak': {
      const w = getWord(el.dataset.wid);
      if (w) speakWord(w);
      break;
    }
    case 'speak-text':
      if (el.dataset.text) speak(el.dataset.text);
      break;
    case 'speak-current': {
      const q = getActiveQuiz();
      if (q && q.words[q.idx]) speakWord(q.words[q.idx]);
      break;
    }

    // Books & Import
    case 'open-import':
      openImportModal(() => navigate('books')); break;
    case 'delete-book':
      confirmDeleteBook(el.dataset.book, render); break;

    // Study navigation & modes
    case 'study-book':
      resetStudyCard();
      navigate('study', { book: el.dataset.book });
      break;
    case 'browse-book':
      resetStudyCard();
      navigate('study', { book: el.dataset.book, mode: 'browse' });
      break;
    case 'study-mode':
      resetStudyCard();
      navigate('study', { book: el.dataset.book, unit: el.dataset.unit || '', mode: el.dataset.mode || 'browse' });
      break;
    case 'study-unit':
      resetStudyCard();
      navigate('study', { book: el.dataset.book, unit: el.dataset.unit || '', mode: currentRoute.params.mode || 'browse' });
      break;
    case 'study-unit-group': {
      const gid = el.dataset.gid || '';
      const bid = el.dataset.book || currentRoute.params.book || '';
      if (gid === '__all__') {
        resetStudyCard();
        navigate('study', { book: bid, unit: '', mode: currentRoute.params.mode || 'browse' });
      } else if (el.dataset.firstUnit) {
        resetStudyCard();
        navigate('study', { book: bid, unit: el.dataset.firstUnit, mode: currentRoute.params.mode || 'browse' });
      }
      break;
    }
    case 'study-unit-step': {
      const bid = el.dataset.book || currentRoute.params.book || '';
      const bk = getBook(bid);
      if (!bk || !bk.units.length) break;
      const curU = currentRoute.params.unit || '';
      const curIdx = curU ? bk.units.findIndex((u) => u.id === curU) : -1;
      const delta = Number(el.dataset.delta) || 0;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : bk.units.length - 1)
        : Math.max(0, Math.min(bk.units.length - 1, curIdx + delta));
      const targetU = bk.units[nextIdx];
      if (targetU) {
        resetStudyCard();
        navigate('study', { book: bid, unit: targetU.id, mode: currentRoute.params.mode || 'browse' });
      }
      break;
    }
    case 'study-page':
      setBrowsePage(el.dataset.page);
      render();
      window.scrollTo(0, 120);
      break;
    case 'set-list-mode':
      setSettings({ studyListMode: el.dataset.lmode || 'browse' });
      render();
      break;
    case 'typing-check':
      checkDictationRow(el.dataset.wid);
      break;

    // Flashcards
    case 'card-flip': cardFlip(render); break;
    case 'card-prev': cardMove(-1, render); break;
    case 'card-next': cardMove(1, render); break;
    case 'card-know': cardMark(true, render); break;
    case 'card-unknown': cardMark(false, render); break;
    case 'card-pdir': setCardPracticeDir(el.dataset.dir, render); break;
    case 'card-practice-check': checkCardPractice(); break;
    case 'card-speak-timing': {
      const t = el.dataset.timing || 'before';
      setSettings({ cardSpeakTiming: t, autoSpeak: t !== 'manual' });
      const labels = {
        before: '出卡先读发音',
        after: '翻面 / 点认识 / 下一张时再发音',
        manual: '仅手动点喇叭或按 R 发音'
      };
      toast(`已切换：${labels[t] || t}`, 'success');
      render();
      break;
    }

    // Similarity / Contrast Clusters
    case 'cluster-tab':
      setClusterTab(el.dataset.tab || 'lookalike');
      render();
      break;
    case 'cluster-page':
      setClusterPage(el.dataset.page);
      render();
      window.scrollTo(0, 120);
      break;
    case 'cluster-cards':
      startClusterCards(el.dataset.cid, el.dataset.ctype, navigate);
      break;
    case 'cluster-quiz':
      startClusterQuiz(el.dataset.cid, el.dataset.ctype, buildQuiz, navigate);
      break;
    case 'cluster-create':
      openCreateClusterModal([], render);
      break;
    case 'cluster-edit':
      openEditClusterModal(el.dataset.cid, render);
      break;
    case 'cluster-delete':
      openDeleteClusterConfirm(el.dataset.cid, render);
      break;
    case 'add-to-cluster':
      openAddToClusterModal(el.dataset.wid, render);
      break;

    // Wanglu & Oral Continuous Studio Player
    case 'studio-play': startContinuousPlayer(el.dataset.studio || 'wanglu'); break;
    case 'studio-play-from': startPlayerFromIndex(el.dataset.idx); break;
    case 'studio-home': startPlayerFromIndex(0); locateCurrentPlayerRow(render); break;
    case 'studio-back20': jumpContinuousPlayer(-20); locateCurrentPlayerRow(render); break;
    case 'studio-jump-modal': openJumpRangeModal(render); break;
    case 'studio-locate': locateCurrentPlayerRow(render); break;
    case 'studio-pause': pauseContinuousPlayer(); break;
    case 'studio-stop': stopContinuousPlayer(); break;
    case 'studio-toggle': toggleContinuousPlayer(); break;
    case 'studio-prev': stepContinuousPlayer(-1); break;
    case 'studio-next': stepContinuousPlayer(1); break;
    case 'studio-dock-mode': setFloatingDockMode(el.dataset.mode); break;
    case 'wanglu-play-green': startContinuousPlayer('wanglu', { greenOnly: true }); break;
    case 'wanglu-green': toggleWangluGreenInPlace(el.dataset.wid); break;
    case 'wanglu-green-clear': clearUnitWangluGreen(render); break;
    case 'cache-unit-audio': startUnitAudioCache(render); break;
    case 'cancel-unit-audio': cancelUnitAudioCache(render); break;

    // Word detail, editing & inline toggles
    case 'word-detail':
      openWordModal(el.dataset.wid, render); break;
    case 'edit-word':
      openEditWordModal(el.dataset.wid, render); break;
    case 'toggle-mastered-inline': {
      const wid = el.dataset.wid;
      const next = !getState().mastered[wid];
      markMastered(wid, next);
      toast(next ? '已标记掌握 ✓' : '已取消掌握');
      render();
      break;
    }
    case 'modal-toggle-mastered': {
      const wid = el.dataset.wid;
      const next = !getState().mastered[wid];
      markMastered(wid, next);
      toast(next ? '已标记掌握 ✓' : '已取消掌握');
      openWordModal(wid, render);
      render();
      break;
    }
    case 'modal-toggle-frequent': {
      const wid = el.dataset.wid;
      const next = !getState().frequent.words[wid];
      toggleFrequent(wid, next);
      toast(next ? '已加入经常错词本' : '已移出经常错词本');
      openWordModal(wid, render);
      render();
      break;
    }
    case 'modal-toggle-important': {
      const wid = el.dataset.wid;
      const on = toggleImportant(wid);
      toast(on ? '已加入重要单词本' : '已移出重要单词本');
      openWordModal(wid, render);
      render();
      break;
    }
    case 'toggle-important': {
      const wid = el.dataset.wid;
      const on = toggleImportant(wid);
      toast(on ? '已加入重要单词本' : '已移出重要单词本');
      if (el.textContent.includes('重要')) {
        el.innerHTML = `${uiIcon(on ? 'star-fill' : 'star', 14)} ${on ? '已在重要单词本' : '加入重要单词本'}`;
      } else {
        el.innerHTML = uiIcon(on ? 'star-fill' : 'star', 15);
      }
      el.classList.toggle('on', on);
      break;
    }

    // Test triggers & quiz actions
    case 'start-srs-review':
      launchSrsDueQuiz(navigate); break;
    case 'test-book':
      navigate('test', { preset: 'book', book: el.dataset.book }); break;
    case 'test-book-unit':
      navigate('test', { preset: 'book', book: el.dataset.book, unit: el.dataset.unit || '' }); break;
    case 'test-preset':
      navigate('test', { preset: el.dataset.preset }); break;
    case 'start-test':
      startConfiguredTest(el.dataset.preset, navigate); break;
    case 'submit-answer':
      submitQuizAnswer(render); break;
    case 'accept-answer':
      acceptQuizAnswer(render); break;
    case 'quiz-graduate-word':
      graduateCurrentQuizWord(el.dataset.eb, el.dataset.wid, render); break;
    case 'prev-question':
      moveQuizQuestion(-1, render); break;
    case 'next-question':
      moveQuizQuestion(1, render); break;
    case 'finish-test':
      finishQuiz(navigate); break;
    case 'retest-wrong':
      retestQuizWrong(navigate); break;

    // Error Books
    case 'test-errorbook':
      launchErrorBookQuiz(el.dataset.eb, navigate); break;
    case 'view-errorbook':
      openErrorBookModal(el.dataset.eb, '', 'active'); break;
    case 'view-eb-unit':
    case 'filter-eb-unit':
      openErrorBookModal(el.dataset.eb, el.dataset.unit || '', el.dataset.status || 'active'); break;
    case 'filter-eb-status':
      openErrorBookModal(el.dataset.eb, el.dataset.unit || '', el.dataset.status || 'active'); break;
    case 'retest-eb-unit':
      closeModal();
      launchErrorBookUnitQuiz(el.dataset.eb, el.dataset.unit || '', navigate);
      break;
    case 'goto-study-unit':
      closeModal();
      resetStudyCard();
      navigate('study', { book: el.dataset.book, unit: el.dataset.unit || '', mode: 'browse' });
      break;
    case 'clear-errorbook':
      handleClearErrorBook(el.dataset.eb, render); break;
    case 'remove-error-word':
      handleRemoveErrorWord(el.dataset.eb, el.dataset.wid, render, el.dataset.unit || '', el.dataset.status || 'active'); break;
    case 'graduate-error-word':
      handleGraduateErrorWord(el.dataset.eb, el.dataset.wid, render, el.dataset.unit || '', el.dataset.status || 'active'); break;
    case 'reopen-error-word':
      handleReopenErrorWord(el.dataset.eb, el.dataset.wid, render, el.dataset.unit || '', el.dataset.status || 'active'); break;
    case 'test-frequent':
      buildQuiz(getFrequentWords(), { preset: 'frequent', shuffle: true, count: 'all', showPhonetic: true, scopeLabel: '经常错词本' }, navigate); break;
    case 'view-frequent':
      openFrequentModal(); break;
    case 'remove-frequent':
      handleRemoveFrequent(el.dataset.wid, render); break;
    case 'test-important':
      buildQuiz(getImportantWords(), { preset: 'important', shuffle: true, count: 'all', showPhonetic: true, scopeLabel: '重要单词本' }, navigate); break;
    case 'view-important':
      openImportantModal(); break;
    case 'remove-important':
      handleRemoveImportant(el.dataset.wid, render); break;

    // Check-in Posters
    case 'poster-theme':
      setSettings({ posterTheme: el.dataset.theme });
      render();
      break;
    case 'open-checkin':
    case 'checkin-preview':
      openCheckinModal(el.dataset.idx != null ? el.dataset.idx : 0);
      break;
    case 'checkin-image':
      downloadCheckinByIdx(el.dataset.idx != null ? el.dataset.idx : 0);
      break;
    case 'checkin-manual': {
      const bid = document.getElementById('ckBook')?.value || '';
      const bk = getBook(bid) || {};
      const unit = (document.getElementById('ckUnit')?.value || '').trim();
      const total = parseInt(document.getElementById('ckTotal')?.value || '0', 10);
      const wrong = parseInt(document.getElementById('ckWrong')?.value || '0', 10);
      if (!total || total < 1) { toast('请填写总题数', 'error'); return; }
      if (Number.isNaN(wrong) || wrong < 0 || wrong > total) { toast('答错数必须在 0 到总题数之间', 'error'); return; }
      openCheckinModal({
        time: Date.now(), bookId: bid, bookName: bk.name || '英语学习',
        unitName: unit || '全部单元', total, wrong, correct: total - wrong
      });
      break;
    }
  }
}

// ---------- Global Event & Keyboard Binding ----------
function bindGlobalEvents() {
  window.__vocabAppSubmitQuiz = () => submitQuizAnswer(render);

  document.getElementById('themeToggle')?.addEventListener('click', toggleTheme);
  document.getElementById('voiceStatusPill')?.addEventListener('click', () => navigate('settings'));

  // Unified click delegation (inner buttons win cleanly without triggering parent row)
  document.addEventListener('click', (e) => {
    const sceneBtn = e.target.closest('[data-scene-action]');
    if (sceneBtn) {
      e.preventDefault();
      e.stopPropagation();
      handleSceneAction(sceneBtn, render);
      return;
    }
    const actBtn = e.target.closest('[data-action]');
    if (actBtn) {
      // Never intercept native file inputs or <label> file buttons
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.closest('label[for]') || e.target.closest('.file-btn')) return;
      e.preventDefault();
      dispatchAction(actBtn.dataset.action, actBtn);
    }
  });

  // Unified keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    // Esc closes modal
    if (e.key === 'Escape' && document.querySelector('#modalRoot .modal-overlay')) {
      closeModal();
      return;
    }

    // Alt+R replays audio in quiz or flashcard
    if (e.altKey && (e.key === 'r' || e.key === 'R')) {
      const q = getActiveQuiz();
      if (currentRoute.view === 'test' && q && q.words[q.idx]) {
        e.preventDefault();
        speakWord(q.words[q.idx]);
        return;
      }
      if (currentRoute.view === 'study' && document.getElementById('flashcard')) {
        e.preventDefault();
        speakCurrentCard();
        return;
      }
    }

    const typing = isTypingTarget(e.target);

    // Standalone Listening Gap-Fill shortcuts
    if (currentRoute.view === 'listening') {
      if (handleListeningKey(e, render)) return;
    }
    if (currentRoute.view === 'cet6-listening') {
      if (handleCet6ListeningKey(e, render)) return;
    }
    if (currentRoute.view === 'cet6-wt') {
      if (handleCet6WtKey(e, render)) return;
    }

    // Study List keyboard controls
    if (currentRoute.view === 'study' && document.getElementById('wordList')) {
      if ((e.key === ' ' || e.code === 'Space') && !typing && document.getElementById('studioProgress')) {
        if (e.target.tagName === 'BUTTON') e.target.blur();
        e.preventDefault();
        toggleContinuousPlayer();
        return;
      }
      if (!typing && (e.key === 'g' || e.key === 'G') && document.getElementById('wangluGreenPlayBtn')) {
        e.preventDefault();
        toggleWangluGreenInPlace();
        return;
      }
      if (!typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && document.getElementById('studioProgress')) {
        e.preventDefault();
        stepContinuousPlayer(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const isRowInput = e.target.classList?.contains('row-type-in') || e.target.classList?.contains('typing-in');
        if (!typing || isRowInput) {
          e.preventDefault();
          moveActiveRow(e.key === 'ArrowDown' ? 1 : -1, true);
          return;
        }
      }
      if (!typing && e.key === 'Enter') {
        const row = document.querySelector('#wordList .word-row.row-active') || document.querySelector('#wordList .word-row');
        const inp = row && row.querySelector('.row-type-in, .typing-in');
        if (inp) { e.preventDefault(); inp.focus(); return; }
      }
    }

    // Flashcard shortcuts
    if (currentRoute.view === 'study' && document.getElementById('flashcard') && !typing) {
      if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); cardFlip(render); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); cardMove(-1, render); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); cardMove(1, render); return; }
      if (e.key === 'r' || e.key === 'R') { e.preventDefault(); speakCurrentCard(); return; }
      if (e.key === '1') { e.preventDefault(); cardMark(true, render); return; }
      if (e.key === '2') { e.preventDefault(); cardMark(false, render); return; }
    }

    // Quiz Enter to advance after reveal
    if (!typing && e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
      if (currentRoute.view === 'test') {
        const q = getActiveQuiz();
        if (q && q.revealed && !q.finished) {
          e.preventDefault();
          if (q.idx < q.words.length - 1) moveQuizQuestion(1, render);
          else finishQuiz(navigate);
          return;
        }
      }
      if (currentRoute.view === 'scene') {
        if (handleSceneEnterKey(render)) {
          e.preventDefault();
          return;
        }
      }
    }
  });

  // Hash navigation listener
  window.addEventListener('hashchange', () => {
    const next = parseHash();
    if (next.view !== 'study') stopContinuousPlayer();
    if (next.view !== 'listening') stopListeningPlayer();
    if (next.view !== 'cet6-listening') stopCet6ListeningPlayer();
    if (next.view !== 'cet6-wt') stopCet6WtPlayer();
    currentRoute = next;
    render();
    scrollToTopInstant();
    requestAnimationFrame(scrollToTopInstant);
  });

  // Live Voice Status Pill
  onVoiceStatus((info) => {
    const pill = document.getElementById('voiceStatusPill');
    const txt = document.getElementById('voicePillText');
    if (!pill) return;
    const clean = String(info.label || '').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+\s*/, '').trim() || '语音就绪';
    if (txt) txt.textContent = clean;
    else pill.textContent = clean;
    pill.classList.toggle('ready', !!(info.localTtsAvailable || info.offlineReady));
  });

  // Live Speaking Animation on 🔊 Buttons
  onSpeakingChange((wid, active) => {
    document.querySelectorAll('.speak-btn.speaking').forEach((b) => b.classList.remove('speaking'));
    if (active && wid) {
      document.querySelectorAll(`.speak-btn[data-wid="${CSS.escape(wid)}"]`).forEach((b) => b.classList.add('speaking'));
    }
  });
}

// ---------- App Bootstrap ----------
function bootstrap() {
  initStore();
  initSceneStore();
  initPwa();
  applyAppearance();
  bindGlobalEvents();

  currentRoute = parseHash();
  if (currentRoute.view === 'study' && currentRoute.params && currentRoute.params.book) {
    recordLastStudy(currentRoute.params.book, currentRoute.params.unit || '');
  }
  render();

  probeCapabilities();
  probeLocalAi().then((ready) => {
    if (ready && (currentRoute.view === 'cet6-wt' || currentRoute.view === 'settings')) {
      render();
    }
  });
  setTimeout(() => {
    checkForNewVersion().then((info) => {
      if (info && info.hasUpdate && !updateBannerDismissed) {
        render();
      }
    });
  }, 2200);
  initAutoSync((res) => {
    if (res === 'pulled' || res === 'merged-pushed') {
      toast('已从云端智能合并最新进度', 'success');
      render();
    } else if (res === 'pushed') {
      toast('已自动同步进度到云端');
    }
  });
}

document.addEventListener('DOMContentLoaded', bootstrap);
