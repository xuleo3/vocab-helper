// ============================================================
// Vercel Serverless Function (CommonJS)
// Neural TTS endpoint for mobile / GitHub Pages users
// Uses Microsoft Edge Neural Voices via msedge-tts with 30-day CDN caching,
// gracefully falling back to Youdao dictionary audio if Edge WS is blocked.
// ============================================================

const ALLOWED_VOICES = new Set([
  'en-US-AvaNeural',
  'en-US-AndrewNeural',
  'en-US-AriaNeural',
  'en-US-EmmaNeural',
  'en-US-JennyNeural',
  'en-US-GuyNeural',
  'en-US-BrianNeural',
  'en-GB-SoniaNeural',
  'en-GB-RyanNeural',
  'en-GB-HollieNeural',
  'en-GB-OliverNeural'
]);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

function setCors(res) {
  Object.keys(CORS).forEach(function (k) { res.setHeader(k, CORS[k]); });
}

function xmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const ALLOWED_RATES = new Set([
  '-35%', '-30%', '-25%', '-20%', '-15%', '-10%',
  '+0%', '+10%', '+15%', '+20%', '+25%', '+30%'
]);

function normalizeRate(raw) {
  const r = String(raw || '').trim();
  if (r === '0%') return '+0%';
  return ALLOWED_RATES.has(r) ? r : '+0%';
}

function rateToMultiplier(rateStr) {
  const m = /^([+-]?\d+)%$/.exec(rateStr || '+0%');
  if (!m) return 1;
  const pct = parseInt(m[1], 10);
  return Math.max(0.5, Math.min(1.5, 1 + pct / 100));
}

async function synthEdge(text, voice, rate) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 5000, synthesisTimeoutMs: 6000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const mult = rateToMultiplier(rate);
    const { audioStream } = mult !== 1
      ? tts.toStream(xmlEscape(text), { rate: mult })
      : tts.toStream(xmlEscape(text));
    const chunks = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.length < 256) throw new Error('Empty Edge TTS audio');
    return buf;
  } finally {
    try { tts.close(); } catch (e) {}
  }
}

async function fallbackYoudao(text, voice) {
  const type = /^en-GB/i.test(voice) ? 1 : 2;
  const r = await fetch('https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(text) + '&type=' + type);
  if (!r.ok) throw new Error('Youdao HTTP ' + r.status);
  const ab = await r.arrayBuffer();
  return Buffer.from(ab);
}

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  const url = new URL(req.url, 'https://vocab-helper-blond.vercel.app');
  const text = String(url.searchParams.get('text') || '').replace(/\s+/g, ' ').trim().slice(0, 360);
  let voice = String(url.searchParams.get('voice') || 'en-US-AvaNeural').trim();
  if (!ALLOWED_VOICES.has(voice)) voice = 'en-US-AvaNeural';
  const rate = normalizeRate(url.searchParams.get('rate') || '+0%');
  if (!text) {
    res.statusCode = 400;
    res.end('Missing text');
    return;
  }

  let audio = null;
  let source = 'edge-neural';
  try {
    audio = await synthEdge(text, voice, rate);
  } catch (e) {
    source = 'youdao-fallback';
    try {
      audio = await fallbackYoudao(text, voice);
    } catch (e2) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'TTS failed: ' + ((e2 && e2.message) || e2) }));
      return;
    }
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(audio.length));
  res.setHeader('Cache-Control', 'public, s-maxage=2592000, max-age=2592000, immutable');
  res.setHeader('X-TTS-Source', source);
  res.setHeader('X-TTS-Voice', voice);
  res.setHeader('X-TTS-Rate', rate);
  res.end(audio);
};
