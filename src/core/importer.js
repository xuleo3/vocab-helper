// ============================================================
// Vocabulary Importer (TXT / CSV / TSV / Anki / JSON)
// ============================================================

const HEADER_MAP = {
  word: 'headword', headword: 'headword', 单词: 'headword', 单词拼写: 'headword', english: 'headword',
  phonetic: 'phonetic', 音标: 'phonetic', phone: 'phonetic',
  pos: 'pos', 词性: 'pos', partofspeech: 'pos', 类型: 'pos',
  meaning: 'meaning', 意思: 'meaning', 释义: 'meaning', 中文: 'meaning', translation: 'meaning', definition: 'meaning', 中文释义: 'meaning',
  example: 'examples', examples: 'examples', 例句: 'examples', sentence: 'examples', sentences: 'examples',
  phrase: 'collocations', phrases: 'collocations', collocation: 'collocations', collocations: 'collocations', 词组: 'collocations', 搭配: 'collocations',
  tip: 'tips', tips: 'tips', 助记: 'tips', 记忆: 'tips', note: 'tips', 提示: 'tips',
  synonym: 'synonyms', synonyms: 'synonyms', 同义词: 'synonyms', 近义词: 'synonyms'
};

function normArr(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  return String(v).split(/[|；;\n]/).map((s) => s.trim()).filter(Boolean);
}

function splitCsv(line, delim) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseJson(str) {
  const data = JSON.parse(str);
  const arr = Array.isArray(data) ? data : (data.words || data.list || []);
  if (!Array.isArray(arr)) throw new Error('无法识别的 JSON 结构');
  const words = [];
  const warnings = [];
  arr.forEach((it, i) => {
    if (typeof it === 'string') {
      const hw = it.trim();
      if (hw) words.push({ headword: hw, pos: '', meaning: '' });
      return;
    }
    const head = it.headword || it.word || it.name || it.headWord || '';
    if (!head) { warnings.push(`第 ${i + 1} 条缺少单词`); return; }
    words.push({
      headword: String(head).trim(),
      phonetic: it.phonetic || it.phone || it.phoneticSymbol || '',
      pos: it.pos || it.partOfSpeech || '',
      meaning: it.meaning || it.translation || it.definition || it.chinese || '',
      examples: normArr(it.example || it.examples || it.sentences),
      collocations: normArr(it.collocations || it.phrases || it.collocation),
      tips: normArr(it.tips || it.tip || it.memory || it.note),
      synonyms: normArr(it.synonyms || it.synonym)
    });
  });
  if (!words.length) warnings.push('没有解析到任何单词');
  return { words, warnings, format: 'json' };
}

function parseCsv(lines) {
  const first = lines[0];
  const delim = first.includes('\t') ? '\t' : ',';
  const cells = splitCsv(first, delim);
  const lower = cells.map((c) => c.trim().toLowerCase());
  const header = lower.filter((c) => HEADER_MAP[c]).length >= 2 ? cells : null;
  const start = header ? 1 : 0;
  const words = [];
  const warnings = [];

  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const c = splitCsv(line, delim);
    if (!c.length) continue;
    let rec = {};
    if (header) {
      header.forEach((h, idx) => {
        const key = HEADER_MAP[String(h).trim().toLowerCase()];
        if (key && c[idx] != null) {
          const val = c[idx].trim();
          if (val) rec[key] = rec[key] ? `${rec[key]}；${val}` : val;
        }
      });
    } else if (c.length <= 2) {
      rec = { headword: (c[0] || '').trim(), meaning: (c[1] || '').trim() };
    } else if (c.length === 3) {
      const c1 = (c[1] || '').trim();
      const looksPos = /^(v|n|adj|adv|prep|conj|pron|num|art|int|abbr|vt|vi|a|ad)\./i.test(c1);
      rec = looksPos
        ? { headword: (c[0] || '').trim(), pos: c1, meaning: (c[2] || '').trim() }
        : { headword: (c[0] || '').trim(), phonetic: c1, meaning: (c[2] || '').trim() };
    } else {
      rec = {
        headword: (c[0] || '').trim(),
        phonetic: (c[1] || '').trim(),
        pos: (c[2] || '').trim(),
        meaning: (c[3] || '').trim(),
        examples: (c[4] || '').trim(),
        collocations: (c[5] || '').trim(),
        tips: (c[6] || '').trim(),
        synonyms: (c[7] || '').trim()
      };
    }
    if (!rec.headword) { warnings.push(`第 ${i + 1} 行没有单词`); continue; }
    words.push({
      headword: rec.headword,
      phonetic: rec.phonetic || '',
      pos: rec.pos || '',
      meaning: rec.meaning || '',
      examples: normArr(rec.examples),
      collocations: normArr(rec.collocations),
      tips: normArr(rec.tips),
      synonyms: normArr(rec.synonyms)
    });
  }
  if (!words.length && !header) warnings.push('没有解析到单词');
  return { words, warnings, format: 'csv', header: !!header };
}

function parseTxt(lines) {
  const words = [];
  const warnings = [];
  lines.forEach((raw, i) => {
    const line = (raw || '').trim();
    if (!line) return;
    let head = line;
    let meaning = '';
    const m1 = line.match(/^([A-Za-z][A-Za-z'\- ]*?)\s*[-|:：\t]\s*(.+)$/);
    if (m1) {
      head = m1[1].trim();
      meaning = m1[2].trim();
    } else {
      const m2 = line.match(/^([A-Za-z][A-Za-z'\- ]*?)\s+([\u4e00-\u9fff].*)$/);
      if (m2) {
        head = m2[1].trim();
        meaning = m2[2].trim();
      } else if (/^[A-Za-z]/.test(line)) {
        head = line;
      } else {
        warnings.push(`第 ${i + 1} 行无法识别：${line.slice(0, 30)}`);
        return;
      }
    }
    words.push({ headword: head, pos: '', meaning, examples: [], collocations: [], tips: [], synonyms: [] });
  });
  if (!words.length) warnings.push('没有解析到任何单词');
  return { words, warnings, format: 'txt' };
}

export function parseImportContent(content) {
  const cleaned = String(content || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return { words: [], warnings: ['内容为空'], format: 'none' };

  if (cleaned[0] === '[' || cleaned[0] === '{') {
    try { return parseJson(cleaned); }
    catch (e) { return { words: [], warnings: [`JSON 解析失败：${e.message}`], format: 'json' }; }
  }

  const lines = cleaned.split(/\r?\n/);
  const looksCsv = lines.some((l) => /[,\t]/.test(l) && l.split(/[,\t]/).length >= 2);
  if (looksCsv) {
    const res = parseCsv(lines);
    if (res.words.length || res.header) return res;
  }
  return parseTxt(lines);
}
