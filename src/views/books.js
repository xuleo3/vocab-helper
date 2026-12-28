// ============================================================
// Books Library View + Import Wordbook Modal
// ============================================================

import { getState, getVisibleBooks, progress, getErrorBookCounts, addImportedBook, deleteBook } from '../core/store.js';
import { getBookCategory, getBookDescription } from '../core/catalog.js';
import { parseImportContent } from '../core/importer.js';
import { esc } from '../core/utils.js';
import { examBadge, modal, closeModal, confirmBox, toast } from '../ui/components.js';
import { uiIcon } from '../ui/icons.js';

function renderBookCard(b, errorBooks) {
  const p = progress(b.id);
  const errPending = errorBooks
    .filter((e) => e.bookId === b.id)
    .reduce((sum, e) => sum + getErrorBookCounts(e).active, 0);

  const kindTag = b.kind === 'listening'
    ? '<span class="tag tag-blue">听音写意 · 连续朗读</span>'
    : (b.kind === 'oral' ? '<span class="badge badge-oral">16周口语 · 跟读</span>' : '');

  return `
    <div class="card book-card">
      <div>
        <div class="book-title">${esc(b.name)}</div>
        <div class="chips" style="margin:6px 0">
          ${examBadge(b.examType)}
          ${kindTag}
          <span class="badge badge-other">${b.source === 'builtin' ? '内置' : '导入'}</span>
        </div>
        <p class="muted small" style="margin:4px 0 8px">${esc(getBookDescription(b))}</p>
      </div>
      <div>
        <div class="progress"><div class="progress-bar" style="width:${p.pct}%"></div></div>
        <div class="muted small">
          ${b.wordIds.length} ${b.kind === 'oral' ? '句' : '词'} · ${b.units.length} 单元 · 已掌握 ${p.learned} (${p.pct}%)${b.kind !== 'oral' ? ` · 待复习错词 ${errPending}` : ''}
        </div>
      </div>
      <div class="book-card-actions">
        <button class="btn btn-sm btn-primary" type="button" data-action="study-book" data-book="${esc(b.id)}">
          ${b.kind === 'oral' ? `${uiIcon('message', 14)} 进入跟读` : `${uiIcon('book', 14)} 开始学习`}
        </button>
        ${b.kind !== 'oral' ? `
          <button class="btn btn-sm" type="button" data-action="test-book" data-book="${esc(b.id)}">
            ${b.kind === 'listening' ? `${uiIcon('headphones', 14)} 听音写意` : `${uiIcon('check', 14)} 测试`}
          </button>
        ` : ''}
        <button class="btn btn-sm btn-ghost" type="button" data-action="browse-book" data-book="${esc(b.id)}">词表</button>
        ${b.source === 'imported' ? `<button class="btn btn-sm btn-danger" type="button" data-action="delete-book" data-book="${esc(b.id)}">删除</button>` : ''}
      </div>
    </div>
  `;
}

export function renderBooks() {
  const st = getState();
  const books = getVisibleBooks();
  const groups = [
    { key: 'exam', title: '考试核心词库', icon: 'books', list: books.filter((b) => getBookCategory(b) === 'exam') },
    { key: 'listening', title: '听力与职业专项', icon: 'headphones', list: books.filter((b) => ['listening', 'career'].includes(getBookCategory(b))) },
    { key: 'oral', title: '日常口语与自定义词库', icon: 'message', list: books.filter((b) => ['oral', 'custom'].includes(getBookCategory(b))) }
  ].filter((g) => g.list.length > 0);

  return `
    <div class="page-head">
      <div class="page-head-row">
        <div>
          <h1>词库中心</h1>
          <p class="muted">保留纸质书原序与释义，同时支持导入 TXT / CSV / Anki / JSON 单词本。</p>
        </div>
        <button class="btn btn-primary" type="button" data-action="open-import">${uiIcon('plus', 15)} 导入单词本</button>
      </div>
    </div>

    ${groups.map((g) => `
      <div class="section-title"><h2>${uiIcon(g.icon, 16)} ${g.title}</h2></div>
      <div class="book-grid">
        ${g.list.map((b) => renderBookCard(b, st.errorBooks)).join('')}
      </div>
    `).join('')}

    <div class="section-title"><h2>导入格式说明</h2></div>
    <div class="card">
      <ul class="help-list">
        <li><b>TXT 文本</b>：每行一个单词，支持 <code>abandon 放弃</code> 或 <code>abandon - 放弃；抛弃</code></li>
        <li><b>CSV / Excel / Anki 导出</b>：自动识别表头（单词/音标/词性/意思/例句/词组/助记/同义词）或双列 <code>单词&lt;TAB&gt;释义</code></li>
        <li><b>JSON</b>：数组或含 <code>words</code> 字段的对象</li>
      </ul>
    </div>
  `;
}

export function openImportModal(onSuccess) {
  const html = `
    <div class="modal-head">
      <h3>${uiIcon('plus', 16)} 导入自定义单词本</h3>
      <button class="icon-btn" type="button" data-action="modal-close" aria-label="关闭">${uiIcon('x', 15)}</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label>词库名称</label>
        <input class="input" id="impName" placeholder="例如：我的外刊生词本">
      </div>
      <div class="form-group">
        <label>考试 / 分类标签</label>
        <select class="input" id="impExam">
          <option value="cet6">六级</option>
          <option value="ielts">雅思</option>
          <option value="shipping">船用/职场</option>
          <option value="general">通用 / 其他</option>
        </select>
      </div>
      <div class="form-group">
        <label>选择文件（.txt / .csv / .tsv / .json）</label>
        <input type="file" class="input" id="impFile" accept=".txt,.csv,.json,.tsv">
      </div>
      <div class="form-group">
        <label>或直接粘贴文本（每行一个单词）</label>
        <textarea class="input" id="impText" rows="6" placeholder="abandon 放弃；抛弃&#10;abundant 丰富的；充裕的"></textarea>
      </div>
      <div class="preview-box" id="impPreview">选择文件或粘贴内容后，这里会实时显示解析预览。</div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-action="modal-close">取消</button>
      <button class="btn btn-primary" type="button" id="impSubmitBtn">确认导入</button>
    </div>
  `;

  const ov = modal(html, { size: 'lg' });
  if (!ov) return;

  const fileEl = ov.querySelector('#impFile');
  const textEl = ov.querySelector('#impText');
  const nameEl = ov.querySelector('#impName');
  const examEl = ov.querySelector('#impExam');
  const previewEl = ov.querySelector('#impPreview');
  let cachedFileContent = '';

  const updatePreview = (content) => {
    if (!content.trim()) {
      previewEl.textContent = '选择文件或粘贴内容后，这里会实时显示解析预览。';
      return;
    }
    const res = parseImportContent(content);
    const sample = res.words.slice(0, 4).map((w) => `${w.headword} (${w.meaning || '无释义'})`).join(' · ');
    previewEl.innerHTML = `识别格式：<b>${esc(res.format.toUpperCase())}</b> · 解析到 <b>${res.words.length}</b> 词` +
      (sample ? `<div class="small" style="margin-top:4px">示例：${esc(sample)}</div>` : '') +
      (res.warnings.length ? `<div class="small" style="color:var(--amber-text);margin-top:4px">提示：${esc(res.warnings.slice(0, 3).join('；'))}</div>` : '');
  };

  fileEl.addEventListener('change', () => {
    const f = fileEl.files && fileEl.files[0];
    if (!f) return;
    if (!nameEl.value.trim()) nameEl.value = f.name.replace(/\.[^.]+$/, '');
    const reader = new FileReader();
    reader.onload = () => {
      cachedFileContent = String(reader.result || '');
      updatePreview(cachedFileContent);
    };
    reader.readAsText(f, 'utf-8');
  });

  textEl.addEventListener('input', () => {
    cachedFileContent = '';
    updatePreview(textEl.value);
  });

  ov.querySelector('#impSubmitBtn').addEventListener('click', () => {
    const content = cachedFileContent || textEl.value;
    const name = nameEl.value.trim();
    if (!content.trim()) { toast('请先选择文件或粘贴单词文本', 'error'); return; }
    if (!name) { toast('请填写词库名称', 'error'); nameEl.focus(); return; }
    const res = parseImportContent(content);
    if (!res.words.length) { toast(`没有解析到单词：${res.warnings.join('；')}`, 'error'); return; }
    addImportedBook(name, examEl.value, res.words);
    closeModal();
    toast(`导入成功：${res.words.length} 词`, 'success');
    if (onSuccess) onSuccess();
  });
}

export function confirmDeleteBook(bookId, onDeleted) {
  const b = getVisibleBooks().find((x) => x.id === bookId);
  if (!b) return;
  confirmBox('删除自定义词库', `确定删除「${b.name}」吗？该词库及其对应错题本数据也会一并删除。`, () => {
    deleteBook(bookId);
    toast('词库已删除');
    if (onDeleted) onDeleted();
  }, { yesText: '删除' });
}
