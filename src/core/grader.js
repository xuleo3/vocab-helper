// ============================================================
// Smart Semantic Grader (Chinese & English)
// Fixes v68 critical flaws WITHOUT modifying built-in datasets:
// 1. Parses OCR/dictionary POS prefixes & plural notes (e.g. "pl.phenomena）现象")
// 2. Properly extracts parenthetical alternatives (e.g. "货运代理（货代）" -> both!)
// 3. Guards against antonym / negation false-positives (e.g. "无意义" != "有意义")
// 4. Expanded 110+ Chinese synonym clusters for CET6 / IELTS / Shipping
// 5. Clean English spelling/alias/full-form matching
// ============================================================

export function normalizeZh(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\u3000，。、；;：:,.!！?？()（）\[\]{}【】《》"'“”‘’\-—~·\/\\|]+/g, '')
    .trim();
}

export function normEn(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function lev(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const aa = [];
  const bb = [];
  for (let i = 0; i < a.length - 1; i++) aa.push(a.slice(i, i + 2));
  for (let j = 0; j < b.length - 1; j++) bb.push(b.slice(j, j + 2));
  let hit = 0;
  const copy = bb.slice();
  for (let i = 0; i < aa.length; i++) {
    const k = copy.indexOf(aa[i]);
    if (k >= 0) {
      hit++;
      copy.splice(k, 1);
    }
  }
  return (2 * hit) / (aa.length + bb.length);
}

// Negation & antonym polarity guards (prevent lev<=1 from accepting opposites!)
const NEG_PREFIX_RE = /^(不|非|无|未|反|没|没有|勿|别|莫|难|不可|不能|不再|未能)/;
const ANTONYM_PAIRS = [
  ['有', '无'], ['大', '小'], ['高', '低'], ['多', '少'], ['长', '短'],
  ['快', '慢'], ['增', '减'], ['升', '降'], ['内', '外'], ['前', '后'],
  ['左', '右'], ['上', '下'], ['正', '反'], ['开', '关'], ['进', '出'],
  ['买', '卖'], ['真', '假'], ['善', '恶'], ['好', '坏'], ['新', '旧'],
  ['强', '弱'], ['轻', '重'], ['冷', '热'], ['明', '暗'], ['早', '晚'],
  ['生', '死'], ['胜', '败'], ['成', '败'], ['公', '私'], ['主', '次'],
  ['男', '女'], ['远', '近'], ['宽', '窄'], ['深', '浅'], ['粗', '细'],
  ['干', '湿'], ['爱', '恨'], ['黑', '白'], ['满', '空'], ['紧', '松'],
  ['硬', '软'], ['甜', '苦'], ['贵', '贱'], ['富', '穷'], ['动', '静'],
  ['同', '异'], ['合', '分'], ['得', '失'], ['利', '弊'], ['优', '劣'],
  ['易', '难'], ['美', '丑'], ['喜', '怒'], ['哭', '笑'], ['来', '去'],
  ['借', '还'], ['收', '发'], ['加', '减'], ['乘', '除'], ['盈', '亏']
];

const ANTONYM_MAP = new Map();
for (const [x, y] of ANTONYM_PAIRS) {
  if (!ANTONYM_MAP.has(x)) ANTONYM_MAP.set(x, new Set());
  if (!ANTONYM_MAP.has(y)) ANTONYM_MAP.set(y, new Set());
  ANTONYM_MAP.get(x).add(y);
  ANTONYM_MAP.get(y).add(x);
}

function hasPolarityConflict(a, b) {
  const negA = NEG_PREFIX_RE.test(a);
  const negB = NEG_PREFIX_RE.test(b);
  if (negA !== negB) return true;

  // Check if strings of equal length differ at a known antonym character pair
  if (a.length === b.length) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        const opp = ANTONYM_MAP.get(a[i]);
        if (opp && opp.has(b[i])) return true;
      }
    }
  }
  return false;
}

// Curated Chinese semantic equivalence clusters (CET6 / IELTS / Gaokao / Shipping)
const SYNONYM_CLUSTERS = [
  ['放弃', '抛弃', '舍弃', '摒弃', '遗弃'],
  ['获得', '得到', '取得', '获取', '赢得', '博得'],
  ['购买', '买', '采购', '购置', '收购'],
  ['开始', '起始', '着手', '启动', '开端', '发起'],
  ['结束', '终止', '完毕', '停止', '完结', '终结'],
  ['帮助', '协助', '援助', '帮忙', '资助', '扶持', '辅助'],
  ['选择', '挑选', '选取', '抉择', '遴选'],
  ['改变', '改动', '转变', '变更', '更改', '变换', '修改'],
  ['提高', '提升', '增强', '增进', '改善', '改进'],
  ['减少', '降低', '削减', '缩减', '减轻', '减小', '下降'],
  ['增加', '增长', '增多', '加大', '扩充', '增添'],
  ['说明', '解释', '阐明', '讲明', '阐述', '诠释'],
  ['证明', '证实', '验证', '印证', '佐证'],
  ['认为', '觉得', '以为', '认定', '视作', '看作'],
  ['允许', '许可', '准许', '容许', '批准', '核准'],
  ['禁止', '严禁', '不准', '阻止', '遏止'],
  ['需要', '需求', '需', '要求', '必需'],
  ['理解', '明白', '懂', '懂得', '领悟', '领会', '体会'],
  ['重要', '关键', '要紧', '核心', '首要', '至关重要'],
  ['困难', '艰难', '难', '棘手', '艰巨', '困境'],
  ['容易', '简单', '轻易', '轻松'],
  ['快速', '迅速', '很快', '飞快', '敏捷', '急速'],
  ['缓慢', '慢慢', '迟缓', '慢'],
  ['可能', '也许', '或许', '大概', '有可能'],
  ['必然', '必定', '一定', '肯定', '势必'],
  ['保持', '维持', '保留', '维系', '持续', '延续'],
  ['建立', '创建', '创立', '设立', '组建', '构建', '成立'],
  ['破坏', '毁坏', '摧毁', '损毁', '损坏', '毁灭'],
  ['包含', '包括', '含有', '涵盖', '涉及'],
  ['显示', '展示', '表明', '呈现', '体现', '揭示', '反映'],
  ['隐藏', '隐瞒', '遮掩', '躲藏', '潜藏'],
  ['拒绝', '回绝', '谢绝', '抵制', '排斥'],
  ['接受', '接纳', '收下', '采纳', '认可'],
  ['承认', '认可', '认同', '供认'],
  ['否认', '否定', '拒绝承认'],
  ['错误', '过错', '差错', '失误', '毛病', '谬误'],
  ['正确', '准确', '精确', '精准', '无误'],
  ['立即', '立刻', '马上', '即刻', '当即', '瞬间'],
  ['尤其', '特别', '格外', '尤为', '特别是'],
  ['通常', '一般', '往往', '常常', '惯常', '普遍'],
  ['罕见', '稀少', '少见', '稀有', '珍稀'],
  ['丰富', '充裕', '充足', '丰沛', '大量', '富足'],
  ['缺乏', '缺少', '短缺', '匮乏', '不足', '欠缺'],
  ['同意', '赞成', '赞同', '支持', '认可'],
  ['反对', '抵制', '抗议', '排斥'],
  ['影响', '作用', '冲击', '波及', '感染'],
  ['导致', '引起', '造成', '引发', '致使', '招致'],
  ['产生', '生成', '形成', '带来', '衍生'],
  ['解决', '处理', '应对', '化解', '克服', '攻克'],
  ['调查', '审查', '检查', '勘查', '调研', '查明'],
  ['观察', '观测', '注视', '察看', '留意'],
  ['预测', '预言', '预报', '预估', '预计', '预期'],
  ['估计', '评估', '评价', '估量', '衡量', '测算'],
  ['保护', '守护', '捍卫', '维护', '保全', '庇护'],
  ['威胁', '危及', '恐吓', '危害'],
  ['鼓励', '激励', '鼓舞', '促进', '推动', '刺激'],
  ['阻止', '阻挠', '妨碍', '阻碍', '抑制', '遏制', '防止'],
  ['依赖', '依靠', '依托', '仰赖', '指望'],
  ['独立', '自主', '单独', '自立'],
  ['相似', '类似', '相像', '接近', '相近'],
  ['不同', '差异', '区别', '差别', '相异', '各异'],
  ['明显', '显著', '显而易见', '突出', '鲜明', '清晰'],
  ['模糊', '含糊', '朦胧', '不清楚', '晦涩'],
  ['严重', '严峻', '剧烈', '沉重', '惨重'],
  ['轻微', '细微', '微小', '微弱', '淡淡'],
  ['巨大', '庞大', '宏大', '浩大', '极大', '巨型'],
  ['微小', '极小', '细小', '袖珍', '微型'],
  ['古老', '古代', '陈旧', '老旧', '过时'],
  ['现代', '当代', '当今', '近代', '新型'],
  ['永久', '永恒', '永远', '长久', '持久', '长期'],
  ['暂时', '临时', '短暂', '短期', '暂且'],
  ['突然', '忽然', '骤然', '猛然', '意外'],
  ['逐渐', '逐步', '渐渐', '日益', '慢慢'],
  ['完全', '彻底', '全然', '十足', '全部', '完整'],
  ['部分', '局部', '一部分', '片面'],
  ['主要', '首要', '核心', '主打', '基本'],
  ['次要', '附属', '辅助', '从属'],
  ['公平', '公正', '平等', '公道'],
  ['偏见', '成见', '歧视', '偏颇'],
  ['合适', '适当', '恰当', '适宜', '得当', '妥当'],
  ['危险', '风险', '隐患', '危急', '险恶'],
  ['安全', '平安', '可靠', '稳妥', '保障'],
  ['快乐', '高兴', '开心', '愉快', '喜悦', '欢喜'],
  ['悲伤', '难过', '伤心', '哀伤', '痛苦', '忧伤'],
  ['愤怒', '生气', '恼怒', '气愤', '暴怒'],
  ['害怕', '恐惧', '畏惧', '惊恐', '担忧', '焦虑'],
  ['惊讶', '吃惊', '震惊', '诧异', '惊奇', '惊愕'],
  ['聪明', '聪慧', '智慧', '机智', '明智', '精明'],
  ['愚蠢', '笨', '蠢', '傻', '愚昧', '荒谬'],
  ['诚实', '坦诚', '真诚', '正直', '老实'],
  ['欺骗', '哄骗', '诈骗', '蒙骗', '诓骗'],
  ['竞争', '角逐', '比拼', '抗衡', '竞赛'],
  ['合作', '协作', '配合', '协同', '联手'],
  ['沟通', '交流', '交谈', '联络', '联系'],
  ['讨论', '探讨', '商讨', '商议', '辩论', '议论'],
  ['决定', '决策', '决断', '判定', '裁决', '确定'],
  ['计划', '规划', '方案', '打算', '筹划', '安排'],
  ['目标', '目的', '宗旨', '意向', '靶子'],
  ['原因', '缘由', '理由', '根源', '诱因', '起因'],
  ['结果', '后果', '结局', '成效', '成果', '效应'],
  ['方法', '方式', '办法', '手段', '途径', '措施'],
  ['机会', '机遇', '时机', '契机', '良机'],
  ['优势', '优点', '长处', '强项', '利处'],
  ['缺点', '缺陷', '不足', '短处', '劣势', '弊端', '毛病'],
  ['责任', '职责', '义务', '担当', '任务'],
  ['权利', '权力', '权限', '权益', '特权'],
  ['利润', '盈利', '收益', '红利', '回报'],
  ['费用', '花费', '开支', '成本', '支出', '运费'],
  ['货物', '商品', '货品', '船货', '物资'],
  ['运输', '运送', '货运', '托运', '装运', '海运', '航运'],
  ['确认', '核实', '核对', '证实', '敲定'],
  ['取消', '撤销', '废除', '作废', '撤回'],
  ['延期', '推迟', '延误', '拖延', '耽搁', '顺延'],
  ['按时', '准时', '如期', '及时'],
  ['合同', '合约', '契约', '协议']
];

// Build inverted index: term -> array of cluster IDs for O(1) lookup
const SYN_INDEX = new Map();
SYNONYM_CLUSTERS.forEach((group, gid) => {
  group.forEach((word) => {
    const k = normalizeZh(word);
    if (!k) return;
    if (!SYN_INDEX.has(k)) SYN_INDEX.set(k, []);
    SYN_INDEX.get(k).push(gid);
  });
});

function areSynonyms(a, b) {
  const ga = SYN_INDEX.get(a);
  const gb = SYN_INDEX.get(b);
  if (!ga || !gb) return false;
  for (let i = 0; i < ga.length; i++) {
    if (gb.includes(ga[i])) return true;
  }
  return false;
}

function phraseCore(s) {
  let out = normalizeZh(s);
  out = out.replace(/^(使|让|把|将|被|给|进行|加以|予以|做|搞|感到|变得)/, '');
  if (out.length >= 3) out = out.replace(/[的地了着过吗呢吧呀]$/g, '');
  if (out.length >= 3) out = out.replace(/(性的|化的|者的|上的|中的|里的)$/, '');
  return out;
}

/**
 * Cleans a raw dictionary meaning string and extracts ALL valid canonical tokens.
 * Handles:
 *  - "pl.phenomena）现象" -> ["现象"]
 *  - "a更好的；优良的；（在重要性上）更高级的" -> ["更好的", "优良的", "更高级的"]
 *  - "地位低下的n（中学或大学）三年级学生" -> ["地位低下的", "三年级学生"]
 *  - "货运代理（货代）" -> ["货运代理", "货代"]
 *  - "分散（注意力）" -> ["分散注意力", "分散"]
 */
export function extractMeaningTokens(rawMeaning) {
  let str = String(rawMeaning || '').trim();
  if (!str) return [];

  // 1. Strip malformed leading inflection notes like "pl.phenomena）" or "pt.went）"
  str = str.replace(/^(?:pl|pt|pp|p|sing|comp|sup|abbr|fig|lit|infml|fml|esp|usu|sth|sb)\.[^）)\u4e00-\u9fff]*[）)]?\s*/gi, '');
  // 2. Replace embedded POS transitions before Chinese / parens with a separator
  //    e.g., "地位低下的n（中学或大学）三年级学生" or "一桶（的量）vi高速行进"
  str = str.replace(/(?:^|[\u4e00-\u9fff）)\s])(?:adj|adv|prep|conj|pron|num|art|int|abbr|vt|vi|aux|pl|n|v|a|ad)\.?\s*(?=[\u4e00-\u9fff（(])/gi, (m) => {
    const first = m[0];
    return /[\u4e00-\u9fff）)]/.test(first) ? `${first}；` : '；';
  });
  // 3. Remove bracketed domain tags like [计], [医], [航], [口]
  str = str.replace(/[\[【][^\]】]{1,8}[\]】]/g, ' ');

  const rawParts = str.split(/[，,、；;\/\n]|(?:或者|或是|也就是|即)/);
  const tokenSet = new Set();

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // Extract inner parenthetical text as potential alternate meaning (e.g. "（货代）" -> "货代")
    const parensRe = /[（(]([^）)]+)[）)]/g;
    let m;
    while ((m = parensRe.exec(trimmed)) !== null) {
      const inner = m[1].trim();
      // Only treat short non-modifier parentheticals as alternate meanings
      // (skip "(指人)", "(在...上)", "(官方的)", "(尤指...)", "(的量)")
      if (inner && !/^(指|尤指|用于|在|对|与|关于|比喻|多指|常指|的|某|一)/.test(inner) && !/[的之上中里]$/.test(inner)) {
        const innerParts = inner.split(/[，,、；;\/]/);
        for (const ip of innerParts) {
          const n = normalizeZh(ip);
          if (n.length >= 2) tokenSet.add(n);
        }
      }
    }

    // Version with parenthetical notes stripped (e.g. "分散（注意力）" -> "分散", "（音乐的）韵味" -> "韵味")
    const withoutParens = trimmed.replace(/[（(][^）)]*[）)]/g, '').trim();
    const nWithout = normalizeZh(withoutParens);
    if (nWithout) tokenSet.add(nWithout);

    // Version with parentheses removed but content kept (e.g. "分散（注意力）" -> "分散注意力")
    const nFull = normalizeZh(trimmed);
    if (nFull) tokenSet.add(nFull);
  }

  return Array.from(tokenSet);
}

export function splitUserAnswer(input) {
  const parts = String(input || '')
    .split(/[\n，,、；;\/]|(?:或者|或是|也就是|即)/)
    .map(normalizeZh)
    .filter(Boolean);
  const whole = normalizeZh(input);
  if (whole && !parts.includes(whole)) parts.push(whole);
  return parts;
}

export function fuzzyMatchZh(input, token) {
  if (!input || !token) return false;
  if (input === token) return true;

  const ai = phraseCore(input);
  const at = phraseCore(token);
  if (!ai || !at) return false;
  if (ai === at) return true;
  if (areSynonyms(ai, at) || areSynonyms(input, token)) return true;

  // Polarity/antonym protection before any substring/edit-distance matching
  if (hasPolarityConflict(input, token) || hasPolarityConflict(ai, at)) return false;

  const minLen = Math.min(ai.length, at.length);
  const maxLen = Math.max(ai.length, at.length);

  // Containment for 3+ char phrases (e.g., "货运代理" vs "货运代理人", not "大" vs "重大")
  if (minLen >= 3 && (ai.includes(at) || at.includes(ai)) && maxLen <= minLen + 4) {
    return true;
  }

  // Edit distance / bigram Dice for 3+ char phrases (with stricter threshold on 3-char words)
  if (minLen >= 4) {
    if (lev(ai, at) <= 1 || bigramDice(ai, at) >= 0.72) return true;
  } else if (minLen === 3 && maxLen === 3) {
    // Only allow 1-char diff on 3-char words if 2 chars match in order (e.g. typo/variant)
    if (lev(ai, at) <= 1 && bigramDice(ai, at) >= 0.5) return true;
  }

  return false;
}

export function evaluateZhAnswer(word, input, userAliases = []) {
  const inputNorm = normalizeZh(input);
  const parts = splitUserAnswer(input);
  const senses = word && Array.isArray(word.senses) ? word.senses : [];
  const total = senses.length || 1;

  const matched = senses.map((sense) => {
    if (!sense || !parts.length) return false;
    const tokens = extractMeaningTokens(sense.meaning);
    for (const part of parts) {
      for (const tok of tokens) {
        if (fuzzyMatchZh(part, tok)) return true;
      }
    }
    return false;
  });

  const cleanAliases = (userAliases || []).map(normalizeZh).filter(Boolean);
  const aliasAccepted = parts.some((part) => cleanAliases.some((a) => fuzzyMatchZh(part, a)));
  if (aliasAccepted && matched.length && !matched.some(Boolean)) {
    matched[0] = true;
  }

  const hasMeaning = senses.some((s) => String(s.meaning || '').trim().length > 0);
  const matchedCount = matched.filter(Boolean).length;
  const any = hasMeaning ? matchedCount > 0 : true;
  const all = hasMeaning ? (aliasAccepted || matchedCount === total) : true;
  const missed = senses.map((_, i) => i).filter((i) => !matched[i]);

  return {
    matched,
    matchedCount,
    total,
    any,
    all,
    missed,
    inputNorm,
    parts,
    aliasAccepted
  };
}

export function isZhCorrect(ev, polysemy = 'lenient') {
  if (!ev) return false;
  return polysemy === 'strict' ? ev.all : ev.any;
}

export function getEnglishAcceptList(word, userEnAliases = []) {
  const out = [];
  const seen = new Set();
  const push = (val) => {
    const v = String(val || '').trim();
    const n = normEn(v);
    if (v && n && !seen.has(n)) {
      seen.add(n);
      out.push(v);
    }
  };
  if (word) {
    push(word.headword || word.en);
    // If headword has parenthetical like "RA(research assistant)", accept both RA and full form!
    const hw = String(word.headword || word.en || '');
    const m = hw.match(/^([^(（]+)[(（]([^)）]+)[)）]$/);
    if (m) {
      push(m[1]);
      push(m[2]);
    }
    (word.aliases || []).forEach(push);
  }
  (userEnAliases || []).forEach(push);
  return out;
}

export function evaluateEnAnswer(word, input, userEnAliases = [], opts = {}) {
  const expected = getEnglishAcceptList(word, userEnAliases);
  const typed = normEn(input);
  let correct = false;
  let nearMatch = false;

  if (typed) {
    for (const candidate of expected) {
      const nc = normEn(candidate);
      if (typed === nc) {
        correct = true;
        break;
      }
      if (opts.allowOneTypo && nc.length >= 5 && lev(typed, nc) <= 1) {
        correct = true;
        nearMatch = true;
        break;
      }
    }
  }

  return {
    correct,
    nearMatch,
    expected,
    input: String(input || '').trim(),
    inputNorm: typed
  };
}
