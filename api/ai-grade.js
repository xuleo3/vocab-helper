// Vercel Serverless Function (CommonJS) — Optional OpenAI-compatible AI grading proxy
// Reads API key from request body or process.env.DEEPSEEK_API_KEY (NEVER hardcoded!)
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; }
  }
  body = body || {};

  const apiKey = String(body.apiKey || process.env.DEEPSEEK_API_KEY || '').trim();
  if (!apiKey) {
    res.status(400).json({ ok: false, error: '未配置 AI API Key，请在设置中心填写 DeepSeek Key' });
    return;
  }

  let baseUrl = String(body.baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(baseUrl)) {
    res.status(400).json({ ok: false, error: '接口地址必须为 HTTPS' });
    return;
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const payload = {
    model: String(body.model || 'deepseek-chat').trim() || 'deepseek-chat',
    messages: Array.isArray(body.messages) ? body.messages : [],
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
    max_tokens: typeof body.max_tokens === 'number' ? body.max_tokens : 900
  };
  if (body.response_format && typeof body.response_format === 'object') {
    payload.response_format = body.response_format;
  }

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });
    const text = await upstream.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!upstream.ok) {
      const msg = (json && json.error && (json.error.message || json.error)) || `上游接口返回 HTTP ${upstream.status}`;
      res.status(upstream.status).json({ ok: false, error: String(msg) });
      return;
    }
    res.status(200).json(json || { raw: text });
  } catch (err) {
    res.status(502).json({ ok: false, error: `AI 请求失败：${err.message || String(err)}` });
  }
};
