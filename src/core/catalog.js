// ============================================================
// Built-in Catalog Registry (Read-Only)
// Keeps all 23,000+ built-in words in fast O(1) memory maps so
// localStorage only persists lightweight user progress.
// Strictly preserves original word order, IDs, meanings & units.
// ============================================================

export const REVERSE_CAPABLE_BOOKS = new Set(['cet6', 'cet6_listening', 'ship', 'ielts', 'cet4', 'gaokao']);

export const ORAL_PLAN = [
  { week: 1, unit: 'oral_u1', title: '问候与打招呼', focus: '见面、寒暄、道别' },
  { week: 2, unit: 'oral_u3', title: '感谢与道歉', focus: '道谢、致歉、回应' },
  { week: 3, unit: 'oral_u4', title: '请求与帮助', focus: '请人帮忙、确认信息' },
  { week: 4, unit: 'oral_u5', title: '时间与天气', focus: '时间、日期、天气' },
  { week: 5, unit: 'oral_u6', title: '问路与出行', focus: '问路、坐车、买票' },
  { week: 6, unit: 'oral_u7', title: '购物与价格', focus: '价格、退换、付款' },
  { week: 7, unit: 'oral_u8', title: '餐厅与饮食', focus: '点餐、结账、打包' },
  { week: 8, unit: 'oral_u9', title: '电话与约会', focus: '打电话、约时间' },
  { week: 9, unit: 'oral_u10', title: '情绪与工作学习', focus: '表达感受、学习工作' },
  { week: 10, unit: 'oral_u2', title: '介绍与寒暄', focus: '自我介绍、找人聊天' },
  { week: 11, unit: 'oral_u11', title: '机场出发与登机', focus: '值机、安检、登机' },
  { week: 12, unit: 'oral_u12', title: '入境、海关与取行李', focus: '入境问答、取行李' },
  { week: 13, unit: 'oral_u13', title: '酒店入住与市内交通', focus: '入住、打车、坐地铁' },
  { week: 14, unit: 'oral_u14', title: '看病买药与紧急求助', focus: '就医、买药、报警' },
  { week: 15, unit: 'oral_u15', title: '银行、手机卡与租房', focus: '开户、办卡、租房' },
  { week: 16, unit: 'oral_u16', title: '社交邀约与日常表达', focus: '交友、约人、日常聊天' }
];

const builtinBooks = [];
const builtinBookMap = new Map();
const builtinWords = Object.create(null);

function registerBook(def, extraKind) {
  if (!def || !def.id) return;
  const wordIds = [];
  const units = (def.units || []).map((u) => {
    const ids = (u.wordIds || []).slice();
    for (let i = 0; i < ids.length; i++) wordIds.push(ids[i]);
    return { id: u.id, name: u.name, wordIds: ids };
  });
  const book = {
    id: def.id,
    name: def.name,
    examType: def.examType || 'general',
    source: 'builtin',
    kind: def.kind || extraKind || '',
    units,
    wordIds
  };
  builtinBooks.push(book);
  builtinBookMap.set(book.id, book);
}

function registerWordMap(mapObj) {
  if (!mapObj || typeof mapObj !== 'object') return;
  const keys = Object.keys(mapObj);
  for (let i = 0; i < keys.length; i++) {
    builtinWords[keys[i]] = mapObj[keys[i]];
  }
}

export function initCatalog() {
  if (builtinBooks.length) return;

  if (typeof window !== 'undefined') {
    if (window.BUILTIN && Array.isArray(window.BUILTIN.books)) {
      window.BUILTIN.books.forEach((b) => registerBook(b));
      registerWordMap(window.BUILTIN.words);
    }
    if (window.CET6_LISTEN_BOOK) {
      registerBook(window.CET6_LISTEN_BOOK);
    }
    if (window.WANGLU_BOOK) {
      registerBook(window.WANGLU_BOOK, 'listening');
      registerWordMap(window.WANGLU_WORDS);
    }
    if (window.SHIP_BOOK) {
      registerBook(window.SHIP_BOOK, 'shipping');
      registerWordMap(window.SHIP_WORDS);
    }
    if (window.ORAL_BOOK) {
      registerBook(window.ORAL_BOOK, 'oral');
      registerWordMap(window.ORAL_WORDS);
    }
  }
}

export function getBuiltinBooks() {
  initCatalog();
  return builtinBooks;
}

export function getBuiltinBook(bookId) {
  initCatalog();
  return builtinBookMap.get(bookId) || null;
}

export function getBuiltinWord(wid) {
  initCatalog();
  return builtinWords[wid] || null;
}

export function getBookCategory(book) {
  if (!book) return 'exam';
  if (book.kind === 'listening') return 'listening';
  if (book.kind === 'oral') return 'oral';
  if (book.kind === 'shipping' || book.examType === 'shipping') return 'career';
  if (book.source === 'imported') return 'custom';
  return 'exam';
}

export function getBookDescription(book) {
  if (!book) return '';
  switch (book.id) {
    case 'cet6': return '按纸质书高/中/低频与 Word List 编排，支持正反向测试';
    case 'ielts': return '按生活与学术场景词群编排，保留原书权威释义';
    case 'gaokao': return '高考核心 3500+ 词汇，39 单元系统进阶';
    case 'cet4': return '四级核心高频词，27 单元循序渐进';
    case 'wanglu': return '王陆听力专项：听音写意、连续盲听、英美交替与标绿强化';
    case 'ship': return '航运/货代/船代核心词与商务邮件短语，支持缩写与全称互判';
    case 'oral': return '16 周出国实用口语计划，支持跟读、盲听与遮挡练习';
    default: return book.source === 'imported' ? '用户自定义导入词库' : '英语学习词库';
  }
}
