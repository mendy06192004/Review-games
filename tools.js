/* 工具箱與公布欄（網址 #tools）
 * 小工具：老師放常用連結（例如題庫轉換的 GEM）。公布欄：說明文章，文章裡用 ``` 包起來的段落會變成可一鍵複製的區塊（例如 AI 提示詞）。
 * 所有人都看得到；只有老師（有通行碼）能新增、編輯、刪除、調整順序。 */
(() => {
'use strict';
const H = window.HUB;
const { $, esc, toast } = H;

const num = x => (x === '' || x == null || isNaN(Number(x))) ? Infinity : Number(x);
const byOrder = (a, b) => (num(a.order) - num(b.order)) || String(a.createdAt).localeCompare(String(b.createdAt));
const notes = kind => H.DB.notes.filter(n => n.kind === kind).sort(byOrder);
const linkify = t => t.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

/** 內文：``` 包起來的段落＝程式碼／提示詞區塊（附複製鈕），其餘是一般文字 */
function renderBody(body) {
  return String(body || '').split('```').map((p, i) => i % 2
    ? `<div class="code"><button class="btn sm" data-copycode="${esc(p.replace(/^\n/, '').replace(/\n$/, ''))}">複製</button><pre>${esc(p.replace(/^\n/, '').replace(/\n$/, ''))}</pre></div>`
    : (p.trim() ? `<div class="txt">${linkify(esc(p.trim())).replace(/\n/g, '<br>')}</div>` : '')).join('');
}

window.renderToolsPage = function () {
  const el = $('#toolsPage'), T = H.isTeacher();
  const tools = notes('tool'), posts = notes('post');
  const ctl = (n, i, L) => T ? `<span class="nctl"><button class="btn sm" data-nmv="-1" data-id="${esc(n.id)}" ${i === 0 ? 'disabled' : ''} title="往前">↑</button><button class="btn sm" data-nmv="1" data-id="${esc(n.id)}" ${i === L.length - 1 ? 'disabled' : ''} title="往後">↓</button><button class="btn sm" data-nedit="${esc(n.id)}">編輯</button></span>` : '';
  el.innerHTML = `<div class="bk-top"><h1 class="bk-h1">工具箱與公布欄</h1><span style="flex:1"></span>
      ${T ? '<button class="btn" data-nadd="tool">＋ 新增工具</button><button class="btn" data-nadd="post">＋ 新增文章</button>' : ''}</div>
    <h2 class="bk-h2">小工具</h2>
    ${tools.length ? `<div class="tool-grid">${tools.map((n, i) => `<div class="tool-card"><div class="tc-h"><b>${esc(n.title)}</b>${ctl(n, i, tools)}</div>
        ${n.body ? `<div class="tc-b">${renderBody(n.body)}</div>` : ''}
        <div class="tc-f">${n.url ? `<a class="btn primary sm" href="${esc(/^games\//.test(n.url) ? n.url : n.url)}" target="_blank" rel="noopener">開啟</a><button class="btn sm" data-copyurl="${esc(n.url)}">複製連結</button>` : ''}</div></div>`).join('')}</div>`
      : `<p class="empty">還沒有工具。${T ? '按「＋ 新增工具」，把常用的連結（例如題庫轉換的 GEM）放在這裡。' : ''}</p>`}
    <h2 class="bk-h2">公布欄</h2>
    ${posts.length ? posts.map((n, i) => `<details class="post"><summary><b>${esc(n.title)}</b><small class="muted">${esc(String(n.updatedAt || n.createdAt || '').slice(0, 10))}</small>${ctl(n, i, posts)}</summary><div class="post-b">${renderBody(n.body)}${n.url ? `<p><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.url)}</a></p>` : ''}</div></details>`).join('')
      : `<p class="empty">還沒有文章。</p>`}`;
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.copycode != null) return copy(d.copycode);
    if (d.copyurl) return copy(d.copyurl, '已複製連結');
    if (d.nadd) return openNote({ kind: d.nadd });
    if (d.nedit) return openNote(H.DB.notes.find(x => x.id === d.nedit));
    if (d.nmv) return move(d.id, Number(d.nmv));
  };
  // 在 <summary> 裡按編輯／排序，不要展開或收合文章
  el.querySelectorAll('summary .nctl').forEach(c => c.addEventListener('click', e => e.preventDefault()));
};

function copy(text, msg) { navigator.clipboard.writeText(text).then(() => toast(msg || '已複製'), () => toast('複製失敗，請手動選取')); }

async function move(id, dir) {
  const n = H.DB.notes.find(x => x.id === id); if (!n) return;
  const L = notes(n.kind), i = L.findIndex(x => x.id === id), j = i + dir;
  if (j < 0 || j >= L.length) return;
  [L[i], L[j]] = [L[j], L[i]];
  const orders = L.map((x, k) => ({ id: x.id, order: (k + 1) * 10 }));
  orders.forEach(o => { const m = H.DB.notes.find(x => x.id === o.id); m.order = String(o.order); });
  window.renderToolsPage();
  try { await H.apiPost('setOrders', { sheet: 'notes', orders }); } catch (err) { toast(err.message); H.load(); }
}

function openNote(n) {
  const edit = !!n.id, tool = n.kind === 'tool';
  H.openModal(`<h2>${edit ? '編輯' : '新增'}${tool ? '工具' : '文章'}</h2>
    <form class="form" id="noteF">
      <label>標題 *<input type="text" name="title" required maxlength="80" value="${esc(n.title || '')}" placeholder="${tool ? '例：題庫匯出匯入轉換 GEM' : '例：怎麼製作可共用題庫的遊戲'}"></label>
      ${tool ? `<label>連結<span class="hint">https:// 開頭，例如 Gemini GEM 的分享連結</span><input type="text" name="url" value="${esc(n.url || '')}" placeholder="https://"></label>` : ''}
      <label>${tool ? '說明' : '內文'}<span class="hint">用三個反引號 \`\`\` 把一段文字包起來，會變成附「複製」鈕的區塊（適合放 AI 提示詞）；網址會自動變成連結</span>
        <textarea name="body" rows="${tool ? 5 : 14}" maxlength="20000">${esc(n.body || '')}</textarea></label>
      <div class="actions">${edit ? '<button class="btn danger" type="button" id="delN">刪除</button><span style="flex:1"></span>' : ''}
        <button class="btn" type="button" id="cancelN">取消</button><button class="btn primary" type="submit">${edit ? '儲存' : '新增'}</button></div>
    </form>`, true);
  const f = $('#noteF');
  $('#cancelN').onclick = H.closeModal;
  if (edit) $('#delN').onclick = async e => {
    if (!confirm(`確定要刪除「${n.title}」嗎？刪除後無法復原。`)) return;
    H.busy(e.target, true);
    try { await H.apiPost('deleteNote', { id: n.id }); H.closeModal(); toast('已刪除'); await H.load(); } catch (err) { H.busy(e.target, false); toast(err.message); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]'); H.busy(btn, true);
    try {
      await H.apiPost('saveNote', { note: { id: n.id || '', kind: n.kind, title: f.title.value.trim(), body: f.body.value, url: f.url ? f.url.value.trim() : '', order: edit ? n.order : '' } });
      H.closeModal(); toast(edit ? '已儲存' : '已新增'); await H.load();
    } catch (err) { H.busy(btn, false); toast(err.message); }
  };
}
})();
