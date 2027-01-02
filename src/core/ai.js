// ============================================================
// AI Writing & Translation Grading Engine (v5.5.0)
// - Defaults to DeepSeek (deepseek-chat, VPN-free in China, CORS-enabled)
// - Also supports SiliconFlow & any OpenAI-compatible HTTPS API
// - Local dev: auto-uses server.py `/api/ai-grade` proxy when `.ai_local_key` exists
// - Mobile / GitHub Pages: calls API directly with key stored ONLY in localStorage
// - NEVER written into git repo, backups, or cloud sync!
// ============================================================

const AI_CFG_KEY = 'vocab_pro_ai_cfg_v1';

export const AI_PRESETS = [
  {
    id: 'deepseek',
    label: 'DeepSeek（推荐 · 国内免 VPN 直连）',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat'
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow（国内免 VPN）',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct'
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    baseUrl: '',
    model: ''
  }
];

let _localAiReady = false;
let _probePromise = null;

export function getAiConfig() {
  const def = {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    apiKey: '',
    autoGrade: true
  };
  try {
    const raw = JSON.parse(localStorage.getItem(AI_CFG_KEY) || '{}');
    if (raw && typeof raw === 'object') {
      return {
        provider: raw.provider || def.provider,
        baseUrl: typeof raw.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl.trim() : def.baseUrl,
        model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : def.model,
        apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
        autoGrade: raw.autoGrade !== false
      };
    }
  } catch (e) {}
  return def;
}

export function saveAiConfig(patch = {}) {
  const cur = getAiConfig();
  const next = {
    provider: patch.provider !== undefined ? String(patch.provider) : cur.provider,
    baseUrl: patch.baseUrl !== undefined ? String(patch.baseUrl).trim().replace(/\/+$/, '') : cur.baseUrl,
    model: patch.model !== undefined ? String(patch.model).trim() : cur.model,
    apiKey: patch.apiKey !== undefined ? String(patch.apiKey).trim() : cur.apiKey,
    autoGrade: patch.autoGrade !== undefined ? !!patch.autoGrade : cur.autoGrade
  };
  if (!next.baseUrl && next.provider === 'deepseek') next.baseUrl = 'https://api.deepseek.com';
  if (!next.model && next.provider === 'deepseek') next.model = 'deepseek-chat';
  try { localStorage.setItem(AI_CFG_KEY, JSON.stringify(next)); } catch (e) {}
  return next;
}

export function clearAiKey() {
  return saveAiConfig({ apiKey: '' });
}

export async function probeLocalAi(force = false) {
  if (_probePromise && !force) return _probePromise;
  _probePromise = (async () => {
    try {
      const host = (typeof location !== 'undefined' && location.hostname) || '';
      const isLocal = host === '127.0.0.1' || host === 'localhost' || /^192\.168\.|^10\.|^172\./.test(host);
      if (!isLocal) {
        _localAiReady = false;
        return false;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      const res = await fetch('/api/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) { _localAiReady = false; return false; }
      const data = await res.json();
      _localAiReady = !!(data && data.aiReady);
      return _localAiReady;
    } catch (e) {
      _localAiReady = false;
      return false;
    }
  })();
  return _probePromise;
}

export function getAiStatus() {
  const cfg = getAiConfig();
  const hasClientKey = !!(cfg.apiKey && cfg.apiKey.length >= 10);
  const ready = hasClientKey || _localAiReady;
  let label = '未配置 Key';
  if (hasClientKey) label = `已配置本机 Key · 免 VPN 直连 (${cfg.model})`;
  else if (_localAiReady) label = `本地 DeepSeek 引擎已就绪 (${cfg.model})`;
  return {
    ready,
    localReady: _localAiReady,
    hasClientKey,
    provider: cfg.provider,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    autoGrade: cfg.autoGrade,
    label
  };
}

function buildEndpoint(baseUrl) {
  const clean = String(baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

async function fetchJsonWithTimeout(url, options, timeoutMs = 45000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok) {
      const msg = (json && json.error && (json.error.message || json.error)) || `请求失败（HTTP ${res.status}）`;
      throw new Error(String(msg));
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function callAiChat(messages, opts = {}) {
  const cfg = getAiConfig();
  const jsonMode = !!opts.jsonMode;
  const temperature = typeof opts.temperature === 'number' ? opts.temperature : 0.2;
  const maxTokens = typeof opts.maxTokens === 'number' ? opts.maxTokens : 900;
  const hasClientKey = !!(cfg.apiKey && cfg.apiKey.length >= 10);

  if (!hasClientKey && !_localAiReady) {
    await probeLocalAi(true);
  }

  const basePayload = {
    model: cfg.model || 'deepseek-chat',
    messages,
    temperature,
    max_tokens: maxTokens
  };
  if (jsonMode) {
    basePayload.response_format = { type: 'json_object' };
  }

  // Path 1: Client-side key -> direct HTTPS call (works VPN-free on GitHub Pages / mobile!)
  if (hasClientKey) {
    const endpoint = buildEndpoint(cfg.baseUrl);
    try {
      const data = await fetchJsonWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify(basePayload)
      });
      return extractAssistantContent(data);
    } catch (directErr) {
      // If local server proxy is alive, fall back seamlessly (avoids restrictive WebView CORS issues)
      if (_localAiReady) {
        const data = await fetchJsonWithTimeout('/api/ai-grade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...basePayload, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey })
        });
        return extractAssistantContent(data);
      }
      throw directErr;
    }
  }

  // Path 2: Local server proxy using `.ai_local_key` (never exposed to browser)
  if (_localAiReady) {
    const data = await fetchJsonWithTimeout('/api/ai-grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...basePayload, baseUrl: cfg.baseUrl })
    });
    return extractAssistantContent(data);
  }

  throw new Error('请先在「设置中心」填写 DeepSeek API Key 开启 AI 批改');
}

function extractAssistantContent(data) {
  const txt = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!txt || typeof txt !== 'string') throw new Error('AI 未返回有效文本内容，请重试');
  return txt.trim();
}

function parseJsonSafe(raw) {
  const s = String(raw || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  try {
    return JSON.parse(candidate);
  } catch (e) {
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(candidate.slice(first, last + 1));
    }
    throw new Error('AI 返回格式解析失败，请点击重试');
  }
}

export async function testAiConnection() {
  const t0 = Date.now();
  const reply = await callAiChat([
    { role: 'user', content: '请只回复两个字：连接成功' }
  ], { temperature: 0, maxTokens: 20 });
  return { ok: true, ms: Date.now() - t0, reply: reply.slice(0, 40) };
}

export async function gradeTranslation({ dir, zh, en, userText, targetWord = '', refNote = '' }) {
  const isZh2En = dir !== 'en2zh';
  const sysPrompt = isZh2En
    ? `你是一位经验丰富的大学英语六级（CET-6）阅卷专家兼英语写作私教。请批改学生的整句【汉译英】作答。
核心原则：
1. 绝不死扣参考范文！学生的译法可能与参考范文用词或句式完全不同，只要语义准确、语法正确、自然通顺，就必须判为 "correct"（译法不同但正确地道）。
2. 如果意思基本准确，但存在小瑕疵、中式英语（Chinglish）、不够地道的搭配或轻微语法错误，判为 "partial"。
3. 如果存在核心语义误译/漏译或严重语法硬伤，判为 "wrong"。
4. 教学必须紧扣学生实际写出的原句，讲清“错在哪里、这个知识点原本该怎么用”，再给出“基于学生原句最小改动的提分版”。

请严格只输出如下 JSON（不要任何多余解释文字）：
{
  "verdict": "correct" | "partial" | "wrong",
  "verdictLabel": "如：译法不同但正确地道 / 基本正确但有扣分点 / 存在关键错误",
  "score": 0到15之间的整数（按六级翻译15分制单句估分）,
  "summary": "一句简洁精准的总评（20-60字，明确回答学生的译法算不算对、主要亮点或问题）",
  "issues": [
    {
      "type": "语法错误" | "搭配不当" | "漏译/误译" | "翻译腔" | "拼写/词形" | "表达可升级",
      "excerpt": "学生原句中的问题片段（如整体很棒也可留空字符串）",
      "fix": "建议改成什么",
      "rule": "讲透背后知识点（为什么这么改、平时怎么记，20-70字）"
    }
  ],
  "polished": "基于学生原句最小改动的六级高分版本（如果学生已非常地道，可微调或保持）",
  "whyBetter": "简要说明改动带来的提升（15-45字）"
}
注意：issues 最多 4 条，不要照抄参考范文敷衍。`
    : `你是一位经验丰富的英汉翻译专家兼大学英语六级（CET-6）教师。请批改学生的整句【英译汉】作答。
核心原则：
1. 绝不死扣参考译文！同一句英文可以有多种地道中文表达，只要准确传达原意、符合汉语习惯、没有翻译腔，就必须判为 "correct"。
2. 如果意思大致对，但有明显翻译腔（逐字硬译、欧化长定语）、用词生硬或漏掉细微逻辑，判为 "partial"。
3. 如果理解错核心意思、逻辑反转、严重漏译或错译关键术语，判为 "wrong"。
4. 教学必须紧扣学生实际写出的译文，讲清原文结构和翻译技巧（拆句、转词性、无灵转有灵、增减词等），再给出“基于学生译文最小润色的地道版”。

请严格只输出如下 JSON（不要任何多余解释文字）：
{
  "verdict": "correct" | "partial" | "wrong",
  "verdictLabel": "如：译法不同但地道流畅 / 意思对但略带翻译腔 / 存在理解偏差",
  "score": 0到15之间的整数（按15分制单句估分）,
  "summary": "一句简洁精准的总评（20-60字）",
  "issues": [
    {
      "type": "漏译/误译" | "翻译腔" | "搭配不当" | "语法错误" | "表达可升级",
      "excerpt": "学生译文中的问题片段",
      "fix": "建议改成什么",
      "rule": "讲透原文语法/逻辑与地道汉译技巧（20-70字）"
    }
  ],
  "polished": "基于学生译文最小润色的地道中文版本",
  "whyBetter": "简要说明润色后的流畅度或准确度提升（15-45字）"
}
注意：issues 最多 4 条。`;

  const userPrompt = [
    `【题型】${isZh2En ? '整句汉译英' : '整句英译汉'}`,
    isZh2En ? `【原中文句】${zh}` : `【原英文句】${en}`,
    isZh2En ? `【参考英文范句（仅作语义基准，不要求一致）】${en}` : `【参考中文译文（仅作语义基准，不要求一致）】${zh}`,
    targetWord ? `【本句考察目标词】${targetWord}` : '',
    refNote ? `【原题核心考点】${refNote}` : '',
    `【学生的实际作答】${userText}`
  ].filter(Boolean).join('\n');

  const raw = await callAiChat([
    { role: 'system', content: sysPrompt },
    { role: 'user', content: userPrompt }
  ], { jsonMode: true, temperature: 0.2, maxTokens: 900 });

  const parsed = parseJsonSafe(raw);
  const verdict = ['correct', 'partial', 'wrong'].includes(parsed.verdict) ? parsed.verdict : 'partial';
  const score = Math.max(0, Math.min(15, Math.round(Number(parsed.score) || (verdict === 'correct' ? 13 : (verdict === 'partial' ? 9 : 5)))));

  return {
    verdict,
    verdictLabel: String(parsed.verdictLabel || (verdict === 'correct' ? '译法正确地道' : (verdict === 'partial' ? '基本正确但有瑕疵' : '存在关键错误'))),
    score,
    summary: String(parsed.summary || ''),
    issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 4).map((x) => ({
      type: String(x.type || '表达可升级'),
      excerpt: String(x.excerpt || ''),
      fix: String(x.fix || ''),
      rule: String(x.rule || '')
    })) : [],
    polished: String(parsed.polished || ''),
    whyBetter: String(parsed.whyBetter || '')
  };
}

export async function askAiFollowup({ dir, zh, en, userText, gradeResult, history = [], question }) {
  const isZh2En = dir !== 'en2zh';
  const sysPrompt = `你是一位耐心、专业、善于举一反三的大学英语六级（CET-6）写作与翻译老师。
学生刚完成一道${isZh2En ? '汉译英' : '英译汉'}单句练习，现在正在针对这句题目和自己的作答向你追问。
回答要求：
- 直接切入问题，清晰通俗，有理有据（必要时给 1 个简洁对比示例）；
- 控制在 80–220 字之间，排版简洁，不要寒暄废话。`;

  const contextMsg = [
    `【原题】${isZh2En ? zh : en}`,
    `【参考译文】${isZh2En ? en : zh}`,
    userText ? `【学生原作答】${userText}` : '',
    gradeResult ? `【先前批改结论】${gradeResult.verdictLabel}（${gradeResult.score}/15分）：${gradeResult.summary}` : ''
  ].filter(Boolean).join('\n');

  const messages = [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: `这是当前练习题的上下文：\n${contextMsg}` },
    { role: 'assistant', content: '明白，请直接提问。' }
  ];

  const recent = Array.isArray(history) ? history.slice(-6) : [];
  for (const h of recent) {
    if (h && (h.role === 'user' || h.role === 'assistant') && h.text) {
      messages.push({ role: h.role, content: h.text });
    }
  }
  messages.push({ role: 'user', content: String(question || '').trim() });

  return await callAiChat(messages, { jsonMode: false, temperature: 0.35, maxTokens: 600 });
}
