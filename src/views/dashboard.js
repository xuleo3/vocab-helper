// ============================================================
// Dashboard View: Command Center with Daily Ring, SRS & Cloud Status
// ============================================================

import { getState, getBook, overallStats, getVisibleBooks, progress, getSrsSummary } from '../core/store.js';
import { sceneOverallStats } from '../core/sceneStore.js';
import { getSyncPass } from '../core/cloud.js';
import { esc } from '../core/utils.js';
import { examBadge } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

export function renderDashboard() {
  const appState = getState();
  const st = overallStats();
  const srs = getSrsSummary();
  const sc = sceneOverallStats();
  const books = getVisibleBooks();
  const today = st.today;

  const ls = appState.lastStudy;
  const lastBook = ls && ls.bookId ? getBook(ls.bookId) : null;
  const lastUnit = lastBook && ls.unitId ? lastBook.units.find((u) => u.id === ls.unitId) : null;

  const r = 38;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - today.pct / 100);

  const lstData = (typeof window !== 'undefined' && window.WANGLU_LISTENING_DATA) || null;
  const lstReady = lstData && Array.isArray(lstData.chapters) ? lstData.chapters.filter((c) => c.ready) : [];
  const lstLabel = lstReady.length
    ? `已上线 ${lstReady.map((c) => c.id.toUpperCase()).join('·')} 共 ${lstReady.reduce((a, c) => a + (c.totalWords || 0), 0)} 词 · 乱序美音`
    : '乱序语境精听 · 美音优先';

  const cards = [
    { label: '词库总量', value: st.totalWords.toLocaleString(), icon: 'books' },
    { label: '已掌握', value: st.mastered.toLocaleString(), icon: 'check-circle' },
    { label: '累计正确率', value: st.answered ? `${st.acc}%` : '—', icon: 'target' },
    { label: '完成测试', value: st.testsTaken, icon: 'edit' },
    { label: '待攻克错词', value: st.pendingErrors, icon: 'rotate-ccw' },
    { label: '经常错词', value: st.freqCount, icon: 'flame' }
  ];

  const hasPass = !!getSyncPass();

  return `
    <section class="home-hero">
      <div class="hero-main">
        <span class="eyebrow">VOCAB STUDIO · 今日学习</span>
        <h1>专注每一次记忆，少一点干扰。</h1>
        <p>微软神经网络真人语音 · 智能语义判分 · 艾宾浩斯遗忘复习 · 离线永久可用。</p>
        <div class="hero-actions">
          ${lastBook
            ? `<button class="btn btn-primary btn-lg" type="button" data-action="study-unit" data-book="${esc(lastBook.id)}" data-unit="${esc(lastUnit ? lastUnit.id : '')}">${uiIcon('play', 14)} 继续 ${esc(lastBook.name)}${lastUnit ? ` · ${esc(lastUnit.name)}` : ''}</button>
               <button class="btn btn-ghost-hero btn-lg" type="button" data-action="nav" data-to="test">开始测试</button>`
            : (st.srsDue > 0
              ? `<button class="btn btn-primary btn-lg" type="button" data-action="start-srs-review">${uiIcon('brain', 16)} 复习到期词 (${st.srsDue})</button>
                 <button class="btn btn-ghost-hero btn-lg" type="button" data-action="nav" data-to="test">开始测试</button>`
              : `<button class="btn btn-primary btn-lg" type="button" data-action="nav" data-to="test">开始今日测试 ${uiIcon('arrow-right', 15)}</button>`)}
          <button class="btn btn-ghost-hero btn-lg" type="button" data-action="nav" data-to="books">浏览词库</button>
        </div>
      </div>

      <div class="hero-ring-card">
        <div class="ring-wrap">
          <svg class="ring-svg" viewBox="0 0 92 92" aria-hidden="true">
            <circle class="ring-track" cx="46" cy="46" r="${r}"></circle>
            <circle class="ring-fill" cx="46" cy="46" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
          </svg>
          <div class="ring-center">${today.pct}%</div>
        </div>
        <div>
          <div class="ring-title">今日目标 ${today.totalDone} / ${today.goal}</div>
          <div class="ring-sub">学 ${today.studied} · 测 ${today.tested}</div>
          <div class="hero-streak">${today.streak > 0 ? `${uiIcon('flame', 13)} 已连续 ${today.streak} 天` : '今天开启连打纪录'}</div>
        </div>
      </div>
    </section>

    <div class="stat-grid">
      ${cards.map((c) => `
        <div class="card stat-card">
          <div class="stat-icon">${uiIcon(c.icon, 16)}</div>
          <div class="stat-body">
            <div class="stat-value">${c.value}</div>
            <div class="stat-label">${c.label}</div>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="card srs-banner">
      <div>
        <div class="srs-title">${uiIcon('brain', 16)} 艾宾浩斯记忆曲线复习</div>
        <div class="muted small">按 1天 → 2天 → 4天 → 7天 → 15天 → 30天自动安排抗遗忘复习，与错题本分级互补。</div>
        <div class="srs-pills">
          <span class="tag tag-amber">待复习 ${srs.due}</span>
          <span class="tag tag-blue">初记 ${srs.learning}</span>
          <span class="tag tag-green">熟悉 ${srs.familiar} · 牢记 ${srs.solid}</span>
        </div>
      </div>
      <div class="btn-row tight">
        <button class="btn ${srs.due ? 'btn-primary' : ''}" type="button" data-action="start-srs-review" ${srs.due ? '' : 'disabled'}>
          ${srs.due ? `立即复习 (${Math.min(srs.due, 40)} 词)` : '今日暂无到期词'}
        </button>
      </div>
    </div>

    <div class="section-title"><h2>快捷入口</h2></div>
    <div class="action-grid">
      <button class="card action-card" type="button" data-action="nav" data-to="cet6-wt">
        <span class="action-card-icon">${uiIcon('edit', 17)}</span>
        <span class="action-card-title">六级写译特训</span>
        <span class="muted small">800 真题词 · 整句中英互译</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="cet6-listening">
        <span class="action-card-icon">${uiIcon('target', 17)}</span>
        <span class="action-card-title">六级听力精听</span>
        <span class="muted small">800 极短句 · 400 男女慢速对话</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="listening">
        <span class="action-card-icon">${uiIcon('headphones', 17)}</span>
        <span class="action-card-title">雅思听力填空</span>
        <span class="muted small">5873 词 · 滚雪球 / 选词 / 提示填空</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="errors">
        <span class="action-card-icon">${uiIcon('rotate-ccw', 17)}</span>
        <span class="action-card-title">攻克错题本</span>
        <span class="muted small">待复习 ${st.pendingErrors} 词 · 星标 ${st.impCount}</span>
      </button>
    </div>

    <div class="section-title">
      <h2>词库进度</h2>
      <button class="btn btn-sm btn-ghost" type="button" data-action="nav" data-to="books">查看全部 ${uiIcon('arrow-right', 14)}</button>
    </div>
    <div class="card-list">
      ${books.map((b) => {
        const p = progress(b.id);
        return `
          <div class="card" style="cursor:pointer" data-action="study-book" data-book="${esc(b.id)}">
            <div class="book-progress-top">
              <span style="font-weight:750">${esc(b.name)} ${examBadge(b.examType)}</span>
              <span class="muted small">${p.learned} / ${p.total} (${p.pct}%)</span>
            </div>
            <div class="progress"><div class="progress-bar" style="width:${p.pct}%"></div></div>
          </div>
        `;
      }).join('')}
    </div>

    <div class="section-title"><h2>${uiIcon('cloud', 16)} 多设备智能云同步</h2></div>
    <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
      <div>
        <div style="font-weight:750">${hasPass ? '同步口令已配置（支持主词库 + 看图智能合并）' : '尚未设置同步口令'}</div>
        <div class="muted small">手机与电脑填写同一口令即可双向智能合并进度，离线练习互不覆盖。</div>
      </div>
      <div class="btn-row tight">
        <button class="btn btn-sm btn-primary" type="button" data-action="cloud-sync-now">${uiIcon('refresh', 14)} 立即智能同步</button>
        <button class="btn btn-sm" type="button" data-action="nav" data-to="settings">${uiIcon('settings', 14)} 同步与语音设置</button>
      </div>
    </div>
  `;
}
