// ============================================================
// High-DPI Check-in Poster Generator (3 Curated Visual Themes)
// Renders crisp 1080x1380 shareable PNG cards with accuracy ring & streak
// ============================================================

import { esc, fmtFullDate, downloadBlob } from '../core/utils.js';

export const POSTER_THEMES = [
  {
    id: 'indigo',
    name: '靛蓝极光',
    grad: ['#1e1b4b', '#4338ca', '#0d9488'],
    ring: '#34d399',
    accentText: '#c7d2fe'
  },
  {
    id: 'emerald',
    name: '翡翠森氧',
    grad: ['#064e3b', '#059669', '#0284c7'],
    ring: '#fde047',
    accentText: '#a7f3d0'
  },
  {
    id: 'midnight',
    name: '黑金典藏',
    grad: ['#090d16', '#1e293b', '#312e81'],
    ring: '#fbbf24',
    accentText: '#fde68a'
  }
];

function getThemeConfig(id) {
  return POSTER_THEMES.find((t) => t.id === id) || POSTER_THEMES[0];
}

export function renderCheckinPreviewHtml(rec, themeId = 'indigo', streak = 0) {
  const acc = rec.total ? Math.round((rec.correct / rec.total) * 100) : 0;
  return `
    <div class="checkin-card theme-${esc(themeId)}">
      <div class="checkin-brand">VOCAB PRO · 今日学习打卡</div>
      <div class="checkin-book">${esc(rec.bookName || '英语学习')}</div>
      <div class="checkin-unit">${esc(rec.unitName || rec.scopeLabel || '全部单元')}</div>
      <div class="checkin-acc">${acc}%</div>
      <div class="small" style="opacity:.82">测试正确率${streak > 0 ? ` · 🔥 已连打 ${streak} 天` : ''}</div>
      <div class="checkin-stats">
        <div class="checkin-stat-box"><b>${rec.correct}</b><span>答对</span></div>
        <div class="checkin-stat-box"><b>${rec.wrong}</b><span>答错</span></div>
        <div class="checkin-stat-box"><b>${rec.total}</b><span>总词数</span></div>
      </div>
      <div class="checkin-date">${esc(fmtFullDate(rec.time))}</div>
      <div class="small" style="opacity:.68;margin-top:6px">把每一次练习，变成真正记住</div>
    </div>
  `;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawCheckinCanvas(rec, themeId = 'indigo', streak = 0) {
  const W = 1080;
  const H = 1380;
  const theme = getThemeConfig(themeId);
  const acc = rec.total ? Math.round((rec.correct / rec.total) * 100) : 0;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Rich diagonal gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, theme.grad[0]);
  bg.addColorStop(0.55, theme.grad[1]);
  bg.addColorStop(1, theme.grad[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Decorative translucent circles
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 48;
  ctx.beginPath();
  ctx.arc(W - 80, 120, 240, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(100, H - 100, 180, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Frosted inner glass card
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 68, 72, W - 136, H - 144, 48);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const font = '"Microsoft YaHei", "PingFang SC", -apple-system, sans-serif';
  ctx.textAlign = 'center';

  // Eyebrow brand
  ctx.fillStyle = theme.accentText;
  ctx.font = `800 32px ${font}`;
  ctx.fillText('VOCAB HELPER PRO · 今日学习打卡', W / 2, 185);

  // Book & unit title
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 56px ${font}`;
  ctx.fillText(String(rec.bookName || '英语学习').slice(0, 22), W / 2, 285);

  ctx.fillStyle = 'rgba(255,255,255,0.84)';
  ctx.font = `600 38px ${font}`;
  ctx.fillText(String(rec.unitName || rec.scopeLabel || '全部单元').slice(0, 32), W / 2, 355);

  // Accuracy progress ring
  const cx = W / 2;
  const cy = 620;
  const radius = 178;
  ctx.save();
  ctx.lineWidth = 26;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = theme.ring;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * acc) / 100);
  ctx.stroke();
  ctx.restore();

  // Percentage inside ring
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 128px ${font}`;
  ctx.fillText(`${acc}%`, cx, cy + 36);

  ctx.fillStyle = 'rgba(255,255,255,0.80)';
  ctx.font = `600 34px ${font}`;
  ctx.fillText('测试正确率', cx, cy + 94);

  if (streak > 0) {
    ctx.fillStyle = '#fde68a';
    ctx.font = `800 36px ${font}`;
    ctx.fillText(`🔥 连续学习 ${streak} 天`, cx, 878);
  }

  // Stat boxes
  const items = [
    ['答对', rec.correct],
    ['答错', rec.wrong],
    ['总词数', rec.total]
  ];
  items.forEach(([label, val], idx) => {
    const bx = 132 + idx * 282;
    const by = 940;
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    drawRoundedRect(ctx, bx, by, 250, 175, 28);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 68px ${font}`;
    ctx.fillText(String(val), bx + 125, by + 95);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = `600 32px ${font}`;
    ctx.fillText(label, bx + 125, by + 148);
  });

  // Footer date & motto
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = `600 34px ${font}`;
  ctx.fillText(fmtFullDate(rec.time), W / 2, 1205);

  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = `500 30px ${font}`;
  ctx.fillText('把每一次练习，变成真正记住', W / 2, 1265);

  return canvas;
}

export function saveCheckinPng(rec, themeId = 'indigo', streak = 0) {
  const canvas = drawCheckinCanvas(rec, themeId, streak);
  const safeName = String(rec.unitName || rec.bookName || '英语').replace(/[\\/:*?"<>|\s]+/g, '');
  const filename = `打卡-${safeName}-${new Date(rec.time || Date.now()).toISOString().slice(0, 10)}.png`;
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) { reject(new Error('生成图片失败')); return; }
        downloadBlob(blob, filename);
        resolve(filename);
      }, 'image/png');
    } else {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      resolve(filename);
    }
  });
}
