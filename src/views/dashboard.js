// ============================================================
// Dashboard View: Command Center with Daily Ring, SRS & Cloud Status
// ============================================================

import { overallStats, getVisibleBooks, progress, getSrsSummary } from '../core/store.js';
import { sceneOverallStats } from '../core/sceneStore.js';
import { getSyncPass } from '../core/cloud.js';
import { esc } from '../core/utils.js';
import { examBadge } from '../ui/components.js';

export function renderDashboard() {
  const st = overallStats();
  const srs = getSrsSummary();
  const sc = sceneOverallStats();
  const books = getVisibleBooks();
  const today = st.today;

  const r = 38;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - today.pct / 100);

  const cards = [
    { label: '词库总量', value: st.totalWords.toLocaleString(), icon: '📖' },
    { label: '已掌握', value: st.mastered.toLocaleString(), icon: '✅' },
    { label: '累计正确率', value: st.answered ? `${st.acc}%` : '—', icon: '🎯' },
    { label: '完成测试', value: st.testsTaken, icon: '📝' },
    { label: '待攻克错词', value: st.pendingErrors, icon: '📕' },
    { label: '经常错词', value: st.freqCount, icon: '🔥' }
  ];

  const hasPass = !!getSyncPass();

  return `
    <section class="home-hero">
      <div>
        <span class="eyebrow">VOCAB STUDIO · 今日学习中心</span>
        <h1>把每一次练习，变成真正记住。</h1>
        <p>微软神经网络真人级美音 / 英音 · 智能语义判分 · 艾宾浩斯遗忘复习 · 手机电脑智能合并同步。</p>
        <div class="hero-actions">
          ${st.srsDue > 0
            ? `<button class="btn btn-success btn-lg" type="button" data-action="start-srs-review">🧠 复习到期词 (${st.srsDue})</button>`
            : ''}
          <button class="btn btn-primary btn-lg" type="button" data-action="nav" data-to="test">开始今日测试 →</button>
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
          <div style="font-weight:800;font-size:15px">今日目标 ${today.totalDone} / ${today.goal}</div>
          <div class="small" style="opacity:.8">学 ${today.studied} · 测 ${today.tested}</div>
          <div class="hero-streak">${today.streak > 0 ? `🔥 已连续打卡 ${today.streak} 天` : '✨ 今天开启连打纪录'}</div>
        </div>
      </div>
    </section>

    <div class="stat-grid">
      ${cards.map((c) => `
        <div class="card stat-card">
          <div class="stat-icon">${c.icon}</div>
          <div class="stat-body">
            <div class="stat-value">${c.value}</div>
            <div class="stat-label">${c.label}</div>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="card srs-banner">
      <div>
        <div style="font-weight:800;font-size:16px">🧠 艾宾浩斯记忆曲线复习</div>
        <div class="muted small">根据答对/答错自动按 1天 → 2天 → 4天 → 7天 → 15天 → 30天安排抗遗忘复习，与错题本分级互补。</div>
        <div class="srs-pills">
          <span class="tag tag-amber">待复习 ${srs.due}</span>
          <span class="tag tag-blue">初记 ${srs.learning}</span>
          <span class="tag tag-green">熟悉 ${srs.familiar} · 牢记 ${srs.solid}</span>
        </div>
      </div>
      <div class="btn-row tight">
        <button class="btn btn-primary" type="button" data-action="start-srs-review" ${srs.due ? '' : 'disabled'}>
          ${srs.due ? `立即复习 (${Math.min(srs.due, 40)} 词)` : '今日暂无到期词 ✓'}
        </button>
      </div>
    </div>

    <div class="section-title"><h2>快捷入口</h2></div>
    <div class="action-grid">
      <button class="card action-card" type="button" data-action="nav" data-to="study/wanglu">
        <span class="action-card-title">🎧 王陆连续听写</span>
        <span class="muted small">盲听 · 英美交替 · 标绿强化</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="study/oral">
        <span class="action-card-title">💬 16周出国口语</span>
        <span class="muted small">神经语音跟读 · 遮挡训练</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="scene">
        <span class="action-card-title">🏞️ 生活场景看图</span>
        <span class="muted small">${sc.mastered} / ${sc.total} 词 · 18 场景</span>
      </button>
      <button class="card action-card" type="button" data-action="nav" data-to="errors">
        <span class="action-card-title">📕 攻克错题本</span>
        <span class="muted small">待复习 ${st.pendingErrors} 词 · 星标 ${st.impCount}</span>
      </button>
    </div>

    <div class="section-title">
      <h2>词库进度</h2>
      <button class="btn btn-sm btn-ghost" type="button" data-action="nav" data-to="books">查看全部 →</button>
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

    <div class="section-title"><h2>☁️ 多设备智能云同步</h2></div>
    <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
      <div>
        <div style="font-weight:750">${hasPass ? '同步口令已配置 ✓（支持主词库 + 看图智能合并）' : '尚未设置同步口令'}</div>
        <div class="muted small">手机与电脑填写同一口令即可双向智能合并进度，离线练习互不覆盖。</div>
      </div>
      <div class="btn-row tight">
        <button class="btn btn-sm btn-primary" type="button" data-action="cloud-sync-now">🔄 立即智能同步</button>
        <button class="btn btn-sm" type="button" data-action="nav" data-to="settings">⚙️ 同步与语音设置</button>
      </div>
    </div>
  `;
}
