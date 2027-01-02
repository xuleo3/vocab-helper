// ============================================================
// Settings View:
// - Studio Voice Center (Neural US/UK voice picker + live audition + cache stats)
// - Smart Grading & Ebbinghaus SRS Goal
// - Theme & Cloud Sync (Smart Merge across Main + Scene)
// - Full JSON Backup / Restore (v3 + backward-compatible v68)
// ============================================================

import {
  getState, setSettings, exportFullBackup, importFullBackup, resetAll
} from '../core/store.js';
import { exportSceneSyncObject, mergeSceneSyncObject } from '../core/sceneStore.js';
import {
  NEURAL_VOICES, getVoiceStatus, speak, getClientAudioCacheCount, clearClientAudioCache,
  resetCloudProbe, probeCapabilities, importVoicePackFile, refreshClientAudioStatus
} from '../core/speech.js';
import {
  getSyncPass, setSyncPass, getAutoSync, setAutoSync, cloudPush, cloudPull, cloudSync
} from '../core/cloud.js';
import {
  AI_PRESETS, getAiConfig, saveAiConfig, clearAiKey, getAiStatus, testAiConnection, probeLocalAi
} from '../core/ai.js';
import {
  APP_VERSION, PERM_PWA_URL, getEnvFlags, getOfflineReadiness, warmOfflineCache, promptPwaInstall,
  checkForNewVersion, forceUpdateToLatest
} from '../core/pwa.js';
import { esc, downloadBlob, formatBytes } from '../core/utils.js';
import { confirmBox, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

export function renderSettings() {
  const st = getState();
  const s = st.settings;
  const vStatus = getVoiceStatus();
  const usVoices = NEURAL_VOICES.filter((v) => v.accent === 'en-US');
  const ukVoices = NEURAL_VOICES.filter((v) => v.accent === 'en-GB');
  const pass = getSyncPass();
  const env = getEnvFlags();
  const aiCfg = getAiConfig();
  const aiStatus = getAiStatus();

  return `
    <div class="page-head">
      <h1>设置中心 <span class="tag tag-blue">v${esc(APP_VERSION)}</span></h1>
      <p class="muted">管理外观昼夜模式、离线 PWA、微软神经网络语音、判分规则与云同步。</p>
    </div>

    <div class="section-title"><h2>${uiIcon('sun', 16)} 外观模式</h2></div>
    <div class="card form-card appearance-card">
      <div>
        <div class="appearance-title">Apple Liquid Glass 液态玻璃</div>
        <div class="muted small">全新 Apple Liquid Glass 晶透液态玻璃视觉体系 · 珠光晨雾与曜石极光昼夜自适应。</div>
      </div>
      <div class="seg" role="group" aria-label="外观明暗模式">
        <button class="seg-btn ${s.theme !== 'dark' ? 'active' : ''}" type="button" data-action="set-theme" data-theme="light">${uiIcon('sun', 14)} 浅色模式</button>
        <button class="seg-btn ${s.theme === 'dark' ? 'active' : ''}" type="button" data-action="set-theme" data-theme="dark">${uiIcon('moon', 14)} 深色模式</button>
      </div>
    </div>

    <div class="section-title"><h2>${uiIcon('smartphone', 16)} 手机永久离线使用（免 VPN · 免电脑）</h2></div>
    <div class="card form-card" id="pwaOfflineCard">
      ${env.isInsecureLan ? `
        <div class="quiz-note bad" style="margin-bottom:12px">
          <div class="inline-meta" style="font-weight:750;margin-bottom:4px">${uiIcon('alert-triangle', 14)} 当前是局域网临时地址（${esc(env.origin)}）——关电脑或离开家用 Wi-Fi 就会打不开！</div>
          <div class="small">手机 Chrome / 自带浏览器出于安全限制，也禁止对 <code>http://局域网IP</code> 开启离线缓存与桌面安装。要做到<b>没电脑、没 VPN 也随时能进</b>，请用手机系统浏览器打开永久离线网址并添加到手机桌面，再导入一次 <code>.vpack</code> 语音包即可。</div>
        </div>
      ` : ''}
      ${env.isWeChat ? `
        <div class="quiz-note bad" style="margin-bottom:12px">
          <div class="inline-meta" style="font-weight:750;margin-bottom:4px">${uiIcon('alert-triangle', 14)} 检测到微信内置浏览器</div>
          <div class="small">微信内无法安装到桌面，关闭后缓存也可能被回收。请点击右上角 <b>···</b> → 选择 <b>「在浏览器打开」</b>（Chrome / 手机自带浏览器），再点击下方一键缓存和安装。</div>
        </div>
      ` : ''}

      <div id="pwaStatusBox" class="small muted" style="margin-bottom:8px">正在检测离线缓存与桌面安装状态…</div>
      <div id="pwaVersionLine" class="small" style="margin-bottom:12px;color:var(--text-secondary)">当前版本 <b>v${esc(APP_VERSION)}</b> · 刷新只会更新界面与题库，不会清空进度、错题、AI Key 或离线语音包。</div>

      <div class="btn-row" style="margin-bottom:10px">
        <button class="btn btn-sm btn-primary" type="button" data-action="pwa-force-update">${uiIcon('refresh', 14)} 刷新到最新版本</button>
        <button class="btn btn-sm" type="button" data-action="pwa-warm-cache" ${env.isInsecureLan ? 'disabled' : ''}>${uiIcon('download', 14)} 一键补齐并验证离线缓存</button>
        <button class="btn btn-sm" type="button" data-action="pwa-install" ${env.isInsecureLan ? 'disabled' : ''}>${uiIcon('smartphone', 14)} 安装到手机桌面</button>
        <button class="btn btn-sm" type="button" data-action="copy-perm-url">${uiIcon('copy', 14)} 复制永久离线网址</button>
      </div>
      <div class="muted small" id="pwaActionProg">
        永久免 VPN 离线网址：<code>${esc(PERM_PWA_URL)}</code>（安卓首次联网打开一次并缓存完成后，关掉电脑、开飞行模式都能像本地 App 一样秒开；<code>.vpack</code> 语音包需在该永久网址下导入一次）。
      </div>
    </div>

    <div class="section-title"><h2>${uiIcon('volume', 16)} 高清语音中心（Studio Voice）</h2></div>
    <div class="card form-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <div>
          <span class="tag ${vStatus.localTtsAvailable || vStatus.offlineReady ? 'tag-green' : 'tag-blue'}">${esc(vStatus.label)}</span>
          <div class="muted small" style="margin-top:4px">
            ${vStatus.localTtsAvailable
              ? `本地 Python 微软神经网络引擎已连接，已磁盘缓存 ${vStatus.localCacheStats.files} 条音频（${formatBytes(vStatus.localCacheStats.bytes)}），二次播放 0ms 且断网可用。`
              : (vStatus.clientCacheCount > 0
                ? `已从离线语音包 / 本地缓存加载 ${vStatus.clientCacheCount} 条微软神经网络语音，出门免 VPN 与断网均可直接播报。`
                : '纯静态部署模式：自动使用云端神经语音 + 有道词典真人原声 + 浏览器高分神经语音兜底。')}
          </div>
        </div>
        <button class="btn btn-sm btn-primary" type="button" data-action="test-current-voice">${uiIcon('play', 13)} 试听当前标准音色</button>
      </div>

      <div class="form-group">
        <label>语音引擎策略</label>
        <select class="input" id="setVoiceEngine">
          <option value="auto" ${s.voiceEngine === 'auto' ? 'selected' : ''}>智能优先（推荐）：微软神经语音 → 词典真人原声 → 浏览器神经语音</option>
          <option value="dict" ${s.voiceEngine === 'dict' ? 'selected' : ''}>单词优先词典原声 + 长句/口语用微软神经语音</option>
          <option value="browser" ${s.voiceEngine === 'browser' ? 'selected' : ''}>仅使用本机浏览器优选语音（完全离线，自动屏蔽机械音）</option>
        </select>
      </div>

      <div class="form-group">
        <label>全局口音策略</label>
        <select class="input" id="setAccent">
          <option value="en-US" ${s.accent === 'en-US' ? 'selected' : ''}>全部词库默认标准美音 en-US（当前默认）</option>
          <option value="en-GB" ${s.accent === 'en-GB' ? 'selected' : ''}>全部词库默认标准英音 en-GB</option>
          <option value="auto-exam" ${s.accent === 'auto-exam' ? 'selected' : ''}>按考试自动切换（雅思/王陆用英音，其余用美音）</option>
        </select>
      </div>

      <div class="form-group">
        <label>美音主播（en-US 神经网络真人级）</label>
        <div class="voice-grid">
          ${usVoices.map((v) => `
            <div class="voice-option ${s.voiceId === v.id ? 'selected' : ''}" data-action="pick-voice" data-accent="en-US" data-voice="${esc(v.id)}">
              <div>
                <div class="voice-option-name">${esc(v.label.split(' · ')[0])} · ${v.gender}声</div>
                <div class="voice-option-meta">${esc(v.label.split(' · ')[1] || '')}</div>
              </div>
              <button class="btn btn-xs btn-soft" type="button" data-action="audition-voice" data-voice="${esc(v.id)}" data-accent="en-US">试听</button>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="form-group">
        <label>英音主播（en-GB，用于英音模式或王陆英美交替）</label>
        <div class="voice-grid">
          ${ukVoices.map((v) => `
            <div class="voice-option ${s.ukVoiceId === v.id ? 'selected' : ''}" data-action="pick-voice" data-accent="en-GB" data-voice="${esc(v.id)}">
              <div>
                <div class="voice-option-name">${esc(v.label.split(' · ')[0])} · ${v.gender}声</div>
                <div class="voice-option-meta">${esc(v.label.split(' · ')[1] || '')}</div>
              </div>
              <button class="btn btn-xs btn-soft" type="button" data-action="audition-voice" data-voice="${esc(v.id)}" data-accent="en-GB">试听</button>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="form-group">
        <label>全局朗读语速：<b id="rateVal">${s.ttsRate}</b>x（变速不变调）</label>
        <input type="range" id="setTtsRate" min="0.6" max="1.5" step="0.05" value="${s.ttsRate}" style="width:100%;accent-color:var(--primary)">
      </div>

      <div class="form-group">
        <label class="check"><input type="checkbox" id="setAutoSpeak" ${s.autoSpeak ? 'checked' : ''}> 自动朗读（测试出题、卡片翻面与切换时自动发音）</label>
      </div>

      <div class="btn-row">
        <span class="muted small" id="audioCacheInfo">正在统计浏览器离线语音缓存…</span>
        <label class="btn btn-xs btn-primary file-btn">
          ${uiIcon('package', 13)} 导入离线语音包 (.vpack)
          <input type="file" id="vpackFileInput" multiple aria-label="选择离线语音包 (.vpack)">
        </label>
        <button class="btn btn-xs" type="button" data-action="clear-audio-cache">${uiIcon('trash', 13)} 清理语音缓存</button>
      </div>
      <div class="muted small" id="vpackImportProg" style="margin-top:6px">
        零 VPN 方案：电脑双击「一键预合成整本语音.bat」生成 <code>.vpack</code> 语音包传到手机，点此选择文件即可把整本微软神经美音存进手机永久离线听（支持一次多选）。
      </div>

      ${vStatus.lanUrls && vStatus.lanUrls.length ? `
        <div class="quiz-note ok" style="margin-top:14px">
          <div class="inline-meta" style="font-weight:750;margin-bottom:4px">${uiIcon('wifi', 14)} 家里同 Wi-Fi 临时直连（需电脑开机）</div>
          <div class="small" style="margin-bottom:8px">适合在家连着同一个 Wi-Fi 时临时同步本机最新语音缓存；出门或关电脑后请改用上方 <b>永久离线网址</b>（<code>${esc(PERM_PWA_URL)}</code>）：</div>
          ${vStatus.lanUrls.map((u) => `
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px">
              <code>${esc(u)}</code>
              <button class="btn btn-xs btn-primary" type="button" data-action="copy-lan-url" data-url="${esc(u)}">${uiIcon('copy', 12)} 复制链接</button>
            </div>
          `).join('')}
          <div class="muted small" style="margin-top:6px">提示：如手机首次打不开，请在 Windows 防火墙中允许 Python 或放行该端口。</div>
        </div>
      ` : ''}
    </div>

    <div class="section-title"><h2>${uiIcon('sparkles', 16)} AI 写译批改引擎（DeepSeek / 兼容接口）</h2></div>
    <div class="card form-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <div>
          <span class="tag ${aiStatus.ready ? 'tag-green' : 'tag-amber'}">${esc(aiStatus.label)}</span>
          <div class="muted small" style="margin-top:4px">
            ${aiStatus.hasClientKey
              ? '手机与电脑均直接连接 HTTPS 官方接口（国内免 VPN，无需电脑开机），API Key 仅保存在本机浏览器。'
              : (aiStatus.localReady
                ? '当前已自动接入电脑本地代理 <code>/api/ai-grade</code>（无需在网页里填写 Key）；若在手机或 GitHub Pages 上使用，在下方粘贴一次 Key 即可免 VPN 直连。'
                : '用于「六级写译特训」的整句逐句批改、六级估分与追问教学。API Key 仅保存在本机浏览器 localStorage，绝不上传 GitHub 或云同步备份。')}
          </div>
        </div>
        <button class="btn btn-sm" type="button" data-action="ai-test-conn">${uiIcon('activity', 13)} 测试连接</button>
      </div>

      <div class="form-group">
        <label>AI 服务商预设</label>
        <select class="input" id="setAiProvider">
          ${AI_PRESETS.map((p) => `<option value="${esc(p.id)}" ${aiCfg.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
        </select>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="form-group">
          <label>API Base URL</label>
          <input class="input" id="setAiBaseUrl" type="url" value="${esc(aiCfg.baseUrl)}" placeholder="https://api.deepseek.com">
        </div>
        <div class="form-group">
          <label>模型名称</label>
          <input class="input" id="setAiModel" type="text" value="${esc(aiCfg.model)}" placeholder="deepseek-chat">
        </div>
      </div>
      <div class="form-group">
        <label>API Key（仅保存在本机浏览器，不进 GitHub / 备份）</label>
        <input class="input" id="setAiKey" type="password" value="${esc(aiCfg.apiKey)}" placeholder="${aiStatus.localReady ? '本地电脑已自动就绪，手机使用请在此粘贴 sk-…' : '输入 sk-…（例如 DeepSeek API Key）'}">
      </div>
      <div class="form-group">
        <label class="check"><input type="checkbox" id="setAiAutoGrade" ${aiCfg.autoGrade ? 'checked' : ''}> 整句写译提交后自动调用 AI 老师逐句批改</label>
      </div>
      <div class="btn-row tight">
        <button class="btn btn-sm btn-primary" type="button" data-action="ai-save-cfg">${uiIcon('check', 13)} 保存 AI 配置</button>
        <button class="btn btn-sm" type="button" data-action="ai-clear-key">${uiIcon('trash', 13)} 清空本机 Key</button>
      </div>
      <div class="muted small" id="aiTestStatus" style="margin-top:8px"></div>
    </div>

    <div class="section-title"><h2>${uiIcon('sliders', 16)} 判分与学习目标</h2></div>
    <div class="card form-card">
      <div class="form-group">
        <label>多义词判定模式</label>
        <select class="input" id="setPolysemy">
          <option value="lenient" ${s.polysemy === 'lenient' ? 'selected' : ''}>宽松（推荐）：答出任意一个核心意思或近义词即判对</option>
          <option value="strict" ${s.polysemy === 'strict' ? 'selected' : ''}>严格：需答出全部义项才判对</option>
        </select>
        <p class="muted small" style="margin:6px 0 0">新版语义引擎已内置 110+ 同义词群、括号释义提取（如「货运代理（货代）」答「货代」判对）、OCR 词性前缀清洗与反义词防误判。</p>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="form-group">
          <label>经常错词收录阈值</label>
          <select class="input" id="setFreqThreshold">
            ${[2, 3, 4, 5].map((n) => `<option value="${n}" ${s.freqThreshold === n ? 'selected' : ''}>累计答错 ${n} 次</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>每日学习/测试目标</label>
          <select class="input" id="setDailyGoal">
            ${[15, 20, 30, 50, 80, 100].map((n) => `<option value="${n}" ${s.dailyGoal === n ? 'selected' : ''}>每天 ${n} 词</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>错词彻底攻克条件（防假会）</label>
        <select class="input" id="setErrorMasterStreak">
          <option value="1" ${(Number(s.errorMasterStreak) || 2) === 1 ? 'selected' : ''}>连续答对 1 次（快速消词）</option>
          <option value="2" ${(Number(s.errorMasterStreak) || 2) === 2 ? 'selected' : ''}>连续答对 2 次（推荐，防止蒙对假会）</option>
          <option value="3" ${(Number(s.errorMasterStreak) || 2) === 3 ? 'selected' : ''}>连续答对 3 次（深度巩固）</option>
        </select>
      </div>
      <div class="form-group">
        <label class="check"><input type="checkbox" id="setAutoMaster" ${s.autoMaster ? 'checked' : ''}> 测试答对的单词自动标记为「已掌握」并推进记忆曲线</label>
      </div>
    </div>

    <div class="section-title"><h2>${uiIcon('cloud', 16)} 多设备智能云同步（手机 ↔ 电脑）</h2></div>
    <div class="card form-card">
      <p class="muted small" style="margin-top:0">
        沿用现有 Vercel Blob 云端存储与同步口令，<b>升级为字段级智能合并</b>：手机背六级、电脑背王陆/看图，同步时自动取并集合并，绝不互相覆盖！且已同步「生活场景看图」进度。
      </p>
      <div class="form-group">
        <label>同步口令（仅保存在本机浏览器）</label>
        <div class="btn-row tight">
          <input class="input" style="flex:1" id="clPass" type="password" value="${esc(pass)}" placeholder="输入同步口令（至少 4 位）">
          <button class="btn btn-primary" type="button" data-action="cloud-save-pass">保存口令</button>
        </div>
      </div>
      <div class="form-group">
        <label class="check"><input type="checkbox" id="clAuto" ${getAutoSync() ? 'checked' : ''}> 开启自动同步（打开页面 &amp; 学习变更时自动智能合并）</label>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" type="button" data-action="cloud-sync-now">${uiIcon('refresh', 14)} 智能双向合并同步</button>
        <button class="btn" type="button" data-action="cloud-push">${uiIcon('upload', 14)} 强制上传本机</button>
        <button class="btn" type="button" data-action="cloud-pull">${uiIcon('download', 14)} 下载并合并到本机</button>
      </div>
      <p class="muted small" id="cloudStatus" style="margin-top:10px">
        ${pass ? '同步口令已就绪' : '未设置同步口令。'}
      </p>

      <div class="form-group" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
        <label class="inline-meta">${uiIcon('globe', 14)} 自定义云端域名（选填：绑自己域名实现 4G/5G 全免 VPN）</label>
        <div class="btn-row tight">
          <input class="input" style="flex:1" id="clOrigin" type="url" value="${esc(s.cloudOrigin || '')}" placeholder="默认 https://vocab-helper-blond.vercel.app">
          <button class="btn" type="button" data-action="cloud-save-origin">保存域名</button>
        </div>
        <div class="muted small" style="margin-top:4px">如果后续在 Vercel 绑定了自己的独立域名（如 <code>https://vocab.yourdomain.xyz</code>），填在这里保存即可同时让云同步和云端神经语音免 VPN 直连；留空恢复默认。</div>
      </div>
    </div>

    <div class="section-title"><h2>${uiIcon('download', 16)} 数据备份与重置</h2></div>
    <div class="card form-card">
      <div class="btn-row tight" style="margin-bottom:14px">
        <button class="btn" type="button" data-action="export-data">${uiIcon('download', 14)} 导出全量备份（含看图）</button>
        <label class="btn file-btn">
          ${uiIcon('upload', 14)} 导入备份（兼容旧版 v68）
          <input type="file" id="backupFileInput" accept=".json,application/json" aria-label="选择 JSON 备份文件">
        </label>
      </div>
      <div style="border-top:1px solid var(--border);padding-top:12px">
        <button class="btn btn-sm btn-danger" type="button" data-action="reset-data">${uiIcon('trash', 14)} 清空全部学习进度</button>
      </div>
    </div>
  `;
}

function formatPwaStatusHtml(r) {
  if (!r || !r.swSupported) {
    return `<span class="tag">当前环境不支持离线 PWA</span> <span class="muted">请改用 HTTPS 永久网址在手机浏览器打开</span>`;
  }
  const coreTag = r.ready
    ? `<span class="tag tag-green">${uiIcon('check-circle', 12)} 整站核心已完整离线缓存 (${r.cachedCore}/${r.totalCore})</span>`
    : `<span class="tag tag-blue">${uiIcon('clock', 12)} 核心缓存进度 ${r.cachedCore}/${r.totalCore}</span>`;
  const optText = `配图与图标 ${r.cachedOptional}/${r.totalOptional}`;
  const persistText = r.persisted ? '持久化防清理：已锁定 ✓' : '持久化防清理：点左侧按钮可申请';
  const appText = r.isStandalone ? '已作为桌面 App 打开 ✓' : (r.canPromptInstall ? '可直接一键安装到桌面' : '可在浏览器菜单点「添加到主屏幕」');
  return `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
      ${coreTag}
      <span class="tag">${r.swControlled ? '离线引擎已接管' : (r.swRegistered ? '离线引擎已注册' : '待注册')}</span>
    </div>
    <div class="muted small">${optText} · ${persistText} · ${appText}</div>
  `;
}

export function afterSettingsRender(rerender) {
  const bind = (id, evt, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(evt, () => fn(el));
  };

  bind('setVoiceEngine', 'change', (el) => { setSettings({ voiceEngine: el.value }); toast('已更新语音引擎策略', 'success'); rerender(); });
  bind('setAccent', 'change', (el) => { setSettings({ accent: el.value }); toast('已更新默认口音', 'success'); });
  bind('setTtsRate', 'input', (el) => {
    const val = parseFloat(el.value);
    setSettings({ ttsRate: val });
    const rv = document.getElementById('rateVal');
    if (rv) rv.textContent = String(val);
  });
  bind('setAutoSpeak', 'change', (el) => { setSettings({ autoSpeak: el.checked }); toast('已保存'); });
  bind('setPolysemy', 'change', (el) => { setSettings({ polysemy: el.value }); toast('已保存'); });
  bind('setFreqThreshold', 'change', (el) => { setSettings({ freqThreshold: parseInt(el.value, 10) }); toast('已保存'); });
  bind('setErrorMasterStreak', 'change', (el) => { setSettings({ errorMasterStreak: parseInt(el.value, 10) || 2 }); toast('错词攻克条件已更新', 'success'); });
  bind('setDailyGoal', 'change', (el) => { setSettings({ dailyGoal: parseInt(el.value, 10) }); toast('每日目标已更新'); });
  bind('setAutoMaster', 'change', (el) => { setSettings({ autoMaster: el.checked }); toast('已保存'); });
  bind('clAuto', 'change', (el) => { setAutoSync(el.checked); toast(el.checked ? '已开启自动同步' : '已关闭自动同步'); });
  bind('setAiProvider', 'change', (el) => {
    const preset = AI_PRESETS.find((p) => p.id === el.value);
    if (preset && preset.id !== 'custom') {
      const u = document.getElementById('setAiBaseUrl');
      const m = document.getElementById('setAiModel');
      if (u) u.value = preset.baseUrl;
      if (m) m.value = preset.model;
    }
  });
  bind('setAiAutoGrade', 'change', (el) => {
    saveAiConfig({ autoGrade: el.checked });
    toast(el.checked ? '已开启提交后自动 AI 批改' : '已改为手动点击 AI 批改');
  });
  probeLocalAi().then((ready) => {
    const curBadge = document.querySelector('#aiTestStatus');
    if (ready && curBadge && !curBadge.textContent) {
      curBadge.textContent = '本地电脑检测：/api/ai-grade 已就绪。';
    }
  });

  getClientAudioCacheCount().then((cnt) => {
    const info = document.getElementById('audioCacheInfo');
    if (info) info.textContent = `浏览器已离线缓存 ${cnt} 条高清语音片段`;
  });

  // Direct DOM-mounted file inputs for 100% reliable mobile PWA / Safari / Android OEM file picking
  const vpackInput = document.getElementById('vpackFileInput');
  if (vpackInput) {
    vpackInput.addEventListener('change', async () => {
      const files = Array.from(vpackInput.files || []);
      vpackInput.value = '';
      if (!files.length) return;
      const progEl = document.getElementById('vpackImportProg');
      let totalImported = 0;
      let lastVoice = '';
      try {
        for (let idx = 0; idx < files.length; idx++) {
          const f = files[idx];
          const prefix = files.length > 1 ? `[${idx + 1}/${files.length}] ` : '';
          if (progEl) progEl.textContent = `${prefix}正在解析「${f.name}」…`;
          if (idx === 0) toast('正在导入离线语音包…');
          const res = await importVoicePackFile(f, (p) => {
            const elProg = document.getElementById('vpackImportProg');
            if (elProg) elProg.textContent = `${prefix}正在写入手机离线存储：${p.done} / ${p.total} 条…`;
          });
          totalImported += res.imported || 0;
          lastVoice = res.voice || lastVoice;
          if (NEURAL_VOICES.some((v) => v.id === res.voice)) {
            if (res.voice.startsWith('en-GB')) setSettings({ ukVoiceId: res.voice });
            else setSettings({ voiceId: res.voice });
          }
        }
        await refreshClientAudioStatus();
        toast(`已导入 ${totalImported} 条微软神经语音${lastVoice ? `（${lastVoice}）` : ''}，出门免 VPN 离线可听`, 'success', 4500);
        rerender();
      } catch (e) {
        const elProg = document.getElementById('vpackImportProg');
        if (elProg) elProg.textContent = `导入失败：${e.message}`;
        toast(`导入失败：${e.message}`, 'error', 4200);
      }
    });
  }

  const backupInput = document.getElementById('backupFileInput');
  if (backupInput) {
    backupInput.addEventListener('change', () => {
      const f = backupInput.files && backupInput.files[0];
      backupInput.value = '';
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const { scene } = importFullBackup(String(reader.result || ''));
          if (scene) mergeSceneSyncObject(scene);
          toast('备份导入成功 ✓', 'success');
          rerender();
        } catch (e) {
          toast(`导入失败：${e.message}`, 'error');
        }
      };
      reader.readAsText(f, 'utf-8');
    });
  }

  getOfflineReadiness().then((r) => {
    const box = document.getElementById('pwaStatusBox');
    if (box) box.innerHTML = formatPwaStatusHtml(r);
  });

  checkForNewVersion().then((info) => {
    const vl = document.getElementById('pwaVersionLine');
    if (!vl) return;
    if (!info.online) {
      vl.innerHTML = `当前版本 <b>v${esc(APP_VERSION)}</b> · 当前离线（联网后可检测并刷新最新版）`;
    } else if (info.hasUpdate) {
      vl.innerHTML = `<span class="tag tag-amber">发现新版本 v${esc(info.remoteVersion)}</span> 点击「刷新到最新版本」即可一键拉取（不会清空进度、AI Key 或离线语音包）。`;
    } else {
      vl.innerHTML = `当前版本 <b>v${esc(APP_VERSION)}</b> · <b>已是最新版本 ✓</b>（刷新不会清空进度、AI Key 或离线语音包）`;
    }
  });
}

export function handleSettingsAction(action, el, rerender) {
  switch (action) {
    case 'copy-perm-url': {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(PERM_PWA_URL)
          .then(() => toast('永久离线网址已复制，请在手机系统浏览器打开', 'success', 3800))
          .catch(() => toast(`请复制网址：${PERM_PWA_URL}`));
      } else {
        toast(`请复制网址：${PERM_PWA_URL}`);
      }
      return true;
    }
    case 'pwa-force-update': {
      const prog = document.getElementById('pwaActionProg');
      if (prog) prog.textContent = '正在准备刷新到最新版本…';
      toast('正在检测并拉取最新版本…');
      forceUpdateToLatest((msg) => {
        const elP = document.getElementById('pwaActionProg');
        if (elP) elP.textContent = msg;
      }).catch((e) => {
        const elP = document.getElementById('pwaActionProg');
        if (elP) elP.textContent = e.message;
        toast(e.message, 'error', 4200);
      });
      return true;
    }
    case 'pwa-warm-cache': {
      const prog = document.getElementById('pwaActionProg');
      if (prog) prog.textContent = '正在校验并缓存整站离线资源…';
      toast('开始补齐整站离线缓存…');
      warmOfflineCache((p) => {
        const elP = document.getElementById('pwaActionProg');
        if (elP) elP.textContent = `正在离线缓存整站文件：${p.done} / ${p.total}（失败 ${p.failed}）…`;
      }).then((res) => {
        const box = document.getElementById('pwaStatusBox');
        if (box) box.innerHTML = formatPwaStatusHtml(res.readiness);
        const elP = document.getElementById('pwaActionProg');
        const msg = res.readiness.ready
          ? `已完成离线校验（核心 ${res.readiness.cachedCore}/${res.readiness.totalCore}、配图 ${res.readiness.cachedOptional}/${res.readiness.totalOptional}），断网/关电脑均可正常进入！`
          : `缓存完成 ${res.done}/${res.total}（失败 ${res.failed}），请刷新页面后再试一次。`;
        if (elP) elP.textContent = msg;
        toast(res.readiness.ready ? '整站已完全离线缓存' : '部分资源缓存未完成', res.readiness.ready ? 'success' : 'error', 4200);
      }).catch((e) => {
        const elP = document.getElementById('pwaActionProg');
        if (elP) elP.textContent = `离线缓存失败：${e.message}`;
        toast(e.message, 'error', 4200);
      });
      return true;
    }
    case 'pwa-install': {
      promptPwaInstall().then((res) => {
        if (res.supported && res.outcome === 'accepted') {
          toast('已添加到手机桌面，以后直接点桌面图标免电脑秒开', 'success', 4500);
          rerender();
        } else if (res.supported) {
          toast('已取消桌面安装');
        } else {
          const env = getEnvFlags();
          if (env.isStandalone) toast('当前已是从桌面 App 模式打开 ✓', 'success');
          else toast('请点浏览器右上角菜单（⋮）→「添加到主屏幕 / 安装应用」', 'success', 4500);
        }
      });
      return true;
    }
    case 'pick-voice': {
      const voiceId = el.dataset.voice;
      const accent = el.dataset.accent;
      if (accent === 'en-GB') setSettings({ ukVoiceId: voiceId });
      else setSettings({ voiceId });
      toast('已切换默认主播音色 ✓', 'success');
      rerender();
      return true;
    }
    case 'audition-voice': {
      const voiceId = el.dataset.voice;
      const accent = el.dataset.accent;
      const sample = accent === 'en-GB'
        ? 'Brilliant! Clear British pronunciation makes listening effortless.'
        : 'Welcome! Clear American pronunciation helps you remember every word naturally.';
      speak(sample, { voiceId, accent });
      return true;
    }
    case 'test-current-voice': {
      speak('Vocabulary mastery starts with clear, natural pronunciation. Abandon, phenomenon, freight forwarder.');
      return true;
    }
    case 'clear-audio-cache': {
      clearClientAudioCache().then(() => {
        toast('语音缓存已清理');
        rerender();
      });
      return true;
    }
    case 'import-voice-pack': {
      const elInput = document.getElementById('vpackFileInput');
      if (elInput) elInput.click();
      return true;
    }
    case 'copy-lan-url': {
      const url = el.dataset.url || '';
      if (!url) return true;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url)
          .then(() => toast('手机直连网址已复制', 'success'))
          .catch(() => toast(`请手动复制：${url}`));
      } else {
        toast(`手机打开：${url}`);
      }
      return true;
    }
    case 'cloud-save-origin': {
      const raw = (document.getElementById('clOrigin')?.value || '').trim().replace(/\/+$/, '');
      if (raw && !/^https?:\/\/[^/]+$/i.test(raw)) {
        toast('请输入完整域名，例如 https://vocab.example.xyz（或留空恢复默认）', 'error');
        return true;
      }
      setSettings({ cloudOrigin: raw });
      resetCloudProbe();
      probeCapabilities();
      toast(raw ? `已切换到自定义云端域名：${raw}` : '已恢复默认云端域名', 'success');
      rerender();
      return true;
    }
    case 'cloud-save-pass': {
      const v = (document.getElementById('clPass')?.value || '').trim();
      if (v.length < 4) { toast('同步口令至少需要 4 位', 'error'); return true; }
      setSyncPass(v);
      toast('同步口令已保存 ✓', 'success');
      rerender();
      return true;
    }
    case 'cloud-sync-now': {
      toast('正在智能合并同步…');
      cloudSync().then((res) => {
        if (res === 'pulled') toast('已合并云端最新进度', 'success');
        else if (res === 'merged-pushed') toast('已双向合并并上传到云端', 'success');
        else if (res === 'pushed') toast('已上传进度到云端', 'success');
        else if (res === 'noop') toast('云端暂无进度：请先在有进度的设备上点击上传', 'error');
        else toast('双端进度已是最新 ✓', 'success');
        rerender();
      }).catch((e) => toast(`同步失败：${e.message}`, 'error', 4200));
      return true;
    }
    case 'cloud-push': {
      toast('正在上传进度…');
      cloudPush().then((t) => toast(`已上传到云端 ${new Date(t).toLocaleTimeString()}`, 'success'))
        .catch((e) => toast(`上传失败：${e.message}`, 'error', 4200));
      return true;
    }
    case 'cloud-pull': {
      toast('正在下载并合并…');
      cloudPull().then((res) => {
        if (res === 'merged') { toast('已下载并智能合并云端进度', 'success'); rerender(); }
        else toast('云端还没有数据，可先上传本机进度');
      }).catch((e) => toast(`下载失败：${e.message}`, 'error', 4200));
      return true;
    }
    case 'ai-save-cfg': {
      const provider = (document.getElementById('setAiProvider')?.value || 'deepseek').trim();
      const baseUrl = (document.getElementById('setAiBaseUrl')?.value || '').trim().replace(/\/+$/, '');
      const model = (document.getElementById('setAiModel')?.value || '').trim();
      const apiKey = (document.getElementById('setAiKey')?.value || '').trim();
      const autoGrade = !!document.getElementById('setAiAutoGrade')?.checked;
      if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
        toast('API Base URL 必须以 https:// 开头', 'error');
        return true;
      }
      saveAiConfig({ provider, baseUrl, model, apiKey, autoGrade });
      toast('AI 配置已保存（仅保存在本机浏览器）', 'success');
      rerender();
      return true;
    }
    case 'ai-clear-key': {
      clearAiKey();
      toast('已清空本机保存的 API Key');
      rerender();
      return true;
    }
    case 'ai-test-conn': {
      const provider = (document.getElementById('setAiProvider')?.value || 'deepseek').trim();
      const baseUrl = (document.getElementById('setAiBaseUrl')?.value || '').trim().replace(/\/+$/, '');
      const model = (document.getElementById('setAiModel')?.value || '').trim();
      const apiKey = (document.getElementById('setAiKey')?.value || '').trim();
      const autoGrade = !!document.getElementById('setAiAutoGrade')?.checked;
      if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
        toast('API Base URL 必须以 https:// 开头', 'error');
        return true;
      }
      saveAiConfig({ provider, baseUrl, model, apiKey, autoGrade });
      const statusEl = document.getElementById('aiTestStatus');
      if (statusEl) statusEl.textContent = '正在测试 AI 接口连接…';
      toast('正在测试 AI 连接…');
      testAiConnection().then((res) => {
        const msg = `连接成功 ✓（${res.ms} ms，回复：${res.reply}）`;
        const elS = document.getElementById('aiTestStatus');
        if (elS) elS.textContent = msg;
        toast(msg, 'success', 3800);
      }).catch((err) => {
        const msg = `连接失败：${err.message}`;
        const elS = document.getElementById('aiTestStatus');
        if (elS) elS.textContent = msg;
        toast(msg, 'error', 4500);
      });
      return true;
    }
    case 'export-data': {
      const json = exportFullBackup(exportSceneSyncObject());
      const blob = new Blob([json], { type: 'application/json' });
      downloadBlob(blob, `vocab-pro-backup-${new Date().toISOString().slice(0, 10)}.json`);
      toast('全量备份已导出（包含主词库 + 生活场景）', 'success');
      return true;
    }
    case 'import-data': {
      const elInput = document.getElementById('backupFileInput');
      if (elInput) elInput.click();
      return true;
    }
    case 'reset-data': {
      confirmBox('清空全部学习进度', '将清除所有掌握记录、错题本、艾宾浩斯曲线与导入词库（内置词库会保留）。确定吗？', () => {
        resetAll();
        toast('已重置全部数据');
        rerender();
      }, { yesText: '确认清空' });
      return true;
    }
  }
  return false;
}
