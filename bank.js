/* 題庫管理頁（網址 #bank，老師登入後使用）
 * 題組＝資料夾：題目可以放在一個或多個題組裡；修改題組的科目／年級／版本等，會整組套用到裡面的題目。
 * 匯入匯出格式與「藝術就是爆炸」「學科卡牌對決」「屎拔拉稀」相同：
 *   JSON：{ version: 2, subjects: [ { name, lessons: [ { name, questions: [ {q, options, answer, explain, img, optImgs} ] } ] } ] }
 *   試算表：題目｜正確答案｜錯誤選項1｜錯誤選項2｜錯誤選項3｜解析
 */
(() => {
'use strict';
const H = window.HUB;
const { $, esc, split, toast } = H;
const SUBJECTS = ['國文', '英文', '數學', '自然', '社會'];
const VERSIONS = ['通用', '翰林', '南一', '康軒'];
const KEEP = '@keep';
const IMG_MAX = 47000;           // 每張圖片的 data URL 上限（字元），試算表單格上限是 5 萬
const PAGE = 50;
const DRAFT_KEY = 'hub_q_draft';

const BK = {
  questions: [], qsets: [], loaded: false, loading: false,
  view: 'folders', folder: null, dirty: false,
  af: { subject: '', grade: '', semester: '', version: '', set: '', q: '', status: 'active' }, page: 0,
  sel: new Set(), pickFor: null, editing: null
};
window.bankDirty = () => BK.dirty;
const setDirty = v => { BK.dirty = v; };
function leaveOK() { if (!BK.dirty) return true; if (!confirm('有尚未儲存的修改，確定要離開這一頁嗎？')) return false; BK.dirty = false; return true; }

/* ============================== 共用 ============================== */
const normT = x => String(x == null ? '' : x).replace(/\s+/g, '').toLowerCase();
function dupKey(question, opts, ans) { const o = opts.map(normT); return normT(question) + '#' + o.slice().sort().join('|') + '#' + (o[ans] || ''); }
const keyOfStored = q => dupKey(q.question, (Array.isArray(q.options) ? q.options : String(q.options || '').split('｜')), Number(q.answer) || 0);
const keyOfIncoming = q => dupKey(q.q, q.options || [], Number(q.answer) || 0);
const optsOf = q => Array.isArray(q.options) ? q.options : String(q.options || '').split('｜');
const gName = g => g ? H.GRADE_SHORT[g] + '年級' : '';
const gradeOpts = [['7', '七年級'], ['8', '八年級'], ['9', '九年級']];
const semOpts = [['上', '上學期'], ['下', '下學期']];
const qsetById = id => BK.qsets.find(s => s.id === id);
const inSet = (q, id) => split(q.sets).includes(id);
const members = id => BK.questions.filter(q => inSet(q, id) && q.status !== 'disabled');
const sel = (name, list, val, blank, attrs) => `<select name="${name}" ${attrs || ''}>${blank != null ? `<option value="">${esc(blank)}</option>` : ''}${list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}" ${String(val || '') === String(v) ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`;
function subjectsPresent() { const s = new Set(SUBJECTS); BK.questions.forEach(q => q.subject && s.add(q.subject)); BK.qsets.forEach(q => q.subject && s.add(q.subject)); return [...s]; }
function attrText(o) { return [o.subject, o.sub, gName(o.grade), o.semester ? o.semester + '學期' : '', o.version, o.unit].filter(Boolean).join('・'); }
function math(el) { if (el && window.renderMathInElement) { try { renderMathInElement(el, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }], throwOnError: false }); } catch (_) {} } }
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/json' })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
async function reload() {
  BK.loading = true;
  try { const j = await H.apiPost('allQuestions'); BK.questions = j.questions || []; BK.qsets = j.qsets || []; BK.loaded = true; }
  finally { BK.loading = false; }
}
function root() { return $('#bankPage'); }

/* ============================== 進入點 ============================== */
window.renderBankPage = async function () {
  const el = root();
  if (H.DEMO) { el.innerHTML = '<h1 class="bk-h1">題庫</h1><p class="note warn">示範模式：請先在 config.js 設定後台網址，才能管理題庫。</p>'; return; }
  if (!BK.loaded) {
    el.innerHTML = '<h1 class="bk-h1">題庫</h1><p class="muted">讀取中…</p>';
    if (BK.loading) return;
    try { await reload(); } catch (err) { el.innerHTML = `<h1 class="bk-h1">題庫</h1><p class="note warn">${esc(err.message)}</p>`; return; }
  }
  draw();
};
function nav(view, extra) { if (!leaveOK()) return; Object.assign(BK, { view }, extra || {}); BK.sel.clear(); draw(); window.scrollTo(0, 0); }

function draw() {
  const el = root();
  const tabs = [['folders', '題組'], ['all', '全部題目'], ['import', '匯入'], ['export', '匯出'], ['tidy', '整理']];
  const tabOf = { folder: 'folders', edit: BK.editing && BK.editing.from === 'all' ? 'all' : 'folders', pick: 'folders' }[BK.view] || BK.view;
  const draft = readDraft();
  el.innerHTML = `<div class="bk-top"><h1 class="bk-h1">題庫</h1>
      <span class="muted small">${BK.questions.filter(q => q.status !== 'disabled').length} 題・${BK.qsets.filter(s => s.status !== 'hidden').length} 個題組</span>
      <span style="flex:1"></span><button class="btn sm" data-bk="refresh">重新整理</button></div>
    <div class="tabs bk-tabs">${tabs.map(([k, n]) => `<button data-bktab="${k}" class="${tabOf === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${draft && BK.view !== 'edit' ? `<div class="note warn bk-draft">有一份尚未儲存的題目草稿（${esc(new Date(draft.at).toLocaleString('zh-TW'))}）。
      <button class="btn sm" data-bk="restore">繼續編輯</button> <button class="btn sm" data-bk="discard">捨棄草稿</button></div>` : ''}
    <div id="bkView"></div>`;
  el.onclick = async e => {
    const b = e.target.closest('[data-bktab],[data-bk]'); if (!b) return;
    if (b.dataset.bktab) return nav(b.dataset.bktab, { folder: b.dataset.bktab === 'folders' ? null : BK.folder, pickFor: null });
    const a = b.dataset.bk;
    if (a === 'refresh') { if (!leaveOK()) return; H.busy(b, true); try { await reload(); draw(); toast('已更新'); } catch (err) { H.busy(b, false); toast(err.message); } }
    if (a === 'restore') { const d = readDraft(); if (d) openEditor(d.data, d.from || 'folders', true); }
    if (a === 'discard') { if (confirm('確定捨棄這份草稿？')) { clearDraft(); draw(); } }
  };
  ({ folders: viewFolders, folder: viewFolder, all: viewAll, pick: viewAll, import: viewImport, export: viewExport, tidy: viewTidy, edit: viewEdit })[BK.view]();
}

/* ============================== 題組列表 ============================== */
function viewFolders() {
  const v = $('#bkView');
  const sets = H.sortSets(BK.qsets);
  const groups = {}; sets.forEach(s => { const k = s.status === 'hidden' ? '已隱藏' : (s.subject || '未指定科目'); (groups[k] = groups[k] || []).push(s); });
  const rank = k => k === '已隱藏' ? 99 : k === '未指定科目' ? 98 : (H.SUBJ_ORDER.indexOf(k) < 0 ? 50 : H.SUBJ_ORDER.indexOf(k));
  const gkeys = Object.keys(groups).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'zh-Hant'));
  const unassigned = BK.questions.filter(q => q.status !== 'disabled' && !split(q.sets).some(id => qsetById(id))).length;
  v.innerHTML = `<p class="muted">題組就像資料夾：打開題組可以新增、挑選、移出題目；修改題組的年級、版本等設定，會整組套用到裡面的題目。到遊戲的「編輯」畫面勾選題組，遊戲就會用這些題目。</p>
    <div class="result-bar"><span>${sets.length} 個題組${unassigned ? `　・　<button class="link" data-f="unassigned">${unassigned} 題沒有放進任何題組</button>` : ''}</span><span style="flex:1"></span><button class="btn primary" data-f="new">＋ 新增題組</button></div>
    ${gkeys.map(k => `<h3 class="bk-group">${esc(k)}</h3><div class="folder-grid">${groups[k].map(s => `
      <button class="folder ${s.status === 'hidden' ? 'off' : ''}" data-open="${esc(s.id)}">
        <b>${esc(s.name)}</b><small>${esc(attrText(s)) || '（未設定屬性）'}</small>
        <span class="fc">${members(s.id).length} 題${(s.games || []).length ? `<span class="fg" title="${esc(s.games.map(g => g.title).join('、'))}">${s.games.length} 個遊戲使用中</span>` : ''}</span></button>`).join('')}</div>`).join('') || '<p class="empty">還沒有題組，按「新增題組」開始。</p>'}`;
  v.onclick = e => {
    const b = e.target.closest('[data-open],[data-f]'); if (!b) return;
    if (b.dataset.open) return nav('folder', { folder: b.dataset.open });
    if (b.dataset.f === 'new') return nav('folder', { folder: '__new' });
    if (b.dataset.f === 'unassigned') { BK.af = { subject: '', grade: '', semester: '', version: '', set: '__none', q: '', status: 'active' }; return nav('all'); }
  };
}

/* ============================== 題組：永久刪除、合併 ============================== */
function openDelSet(s) {
  const mem = BK.questions.filter(q => inSet(q, s.id)), solo = mem.filter(q => split(q.sets).length === 1);
  H.openModal(`<h2>永久刪除題組</h2>
    <p>「${esc(s.name)}」有 ${mem.length} 題${(s.games || []).length ? `，目前被 ${s.games.length} 個遊戲使用（${esc(s.games.map(g => g.title).join('、'))}），刪除後這些遊戲會少一個題組` : ''}。</p>
    <p class="note warn">刪除後無法復原。建議先到「管理 → 備份」下載一份全站備份。</p>
    <div class="stack">
      <button class="btn danger" data-d="all">連同只屬於這個題組的 ${solo.length} 題一起刪除</button>
      <button class="btn" data-d="set">只刪除題組，題目留在題庫${mem.length ? `（${mem.length} 題會變成「未分組」）` : ''}</button>
      <button class="btn" data-d="cancel">取消</button></div>
    ${mem.length - solo.length ? `<p class="muted small">另有 ${mem.length - solo.length} 題同時放在其他題組，這些題目一律只移出，不會被刪掉。</p>` : ''}`);
  $('#modalBody').onclick = async e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    if (b.dataset.d === 'cancel') return H.closeModal();
    H.busy(b, true, '刪除中…');
    try {
      const r = await H.apiPost('deleteQset', { id: s.id, withQuestions: b.dataset.d === 'all' });
      H.closeModal(); setDirty(false); await reload(); H.load();
      toast(`已刪除題組${r.deleted ? `與 ${r.deleted} 題` : ''}`); BK.view = 'folders'; BK.folder = null; draw();
    } catch (err) { H.busy(b, false); toast(err.message); }
  };
}
function openMerge(s) {
  const others = H.sortSets(BK.qsets.filter(x => x.status !== 'hidden' && x.id !== s.id));
  if (!others.length) return toast('沒有其他題組可以合併');
  H.openModal(`<h2>合併題組</h2>
    <p>把「${esc(s.name)}」的 ${members(s.id).length} 題放進另一個題組，然後<b>刪除「${esc(s.name)}」</b>這個題組。用到它的遊戲會改用目標題組。</p>
    <form class="form" id="mgF"><label>合併到<select name="to">${others.map(x => `<option value="${esc(x.id)}">${esc(x.name)}（${members(x.id).length} 題）</option>`).join('')}</select></label>
      <p class="note warn">題目的科目、年級等屬性不會被改動；合併後無法復原。</p>
      <div class="actions"><button class="btn" type="button" id="mgX">取消</button><button class="btn primary" type="submit">合併</button></div></form>`);
  $('#mgX').onclick = H.closeModal;
  $('#mgF').onsubmit = async e => {
    e.preventDefault(); const btn = e.target.querySelector('[type=submit]'), to = e.target.to.value; H.busy(btn, true, '合併中…');
    try { const r = await H.apiPost('mergeQsets', { from: [s.id], to }); H.closeModal(); setDirty(false); await reload(); H.load(); toast(`已合併 ${r.moved} 題`); BK.folder = to; BK.view = 'folder'; draw(); window.scrollTo(0, 0); }
    catch (err) { H.busy(btn, false); toast(err.message); }
  };
}

/* ============================== 單一題組 ============================== */
function folderAttrsForm(s, isNew) {
  return `<form class="form folder-form" id="fF">
    <div class="two"><label>題組名稱 *<span class="hint">學生在遊戲裡看到的「課別」名稱</span><input type="text" name="name" required maxlength="60" value="${esc(s.name || '')}" placeholder="例：七上 1-4 科學記號（翰林）"></label>
      <label>說明<input type="text" name="description" maxlength="300" value="${esc(s.description || '')}"></label></div>
    <div class="six">
      <label>科目${sel('subject', subjectsPresent(), s.subject, '（未指定）')}</label>
      <label>分科${sel('sub', H.SUBS[s.subject] || [], s.sub, '（無）', (H.SUBS[s.subject] ? '' : 'disabled'))}</label>
      <label>年級${sel('grade', gradeOpts, s.grade, '（不指定）')}</label>
      <label>學期${sel('semester', semOpts, s.semester, '（不指定）')}</label>
      <label>版本${sel('version', VERSIONS, s.version, '（不指定）')}</label>
      <label>單元<input type="text" name="unit" maxlength="120" value="${esc(s.unit || '')}" placeholder="例：1-4 指數記法"></label>
    </div>
    <div id="fPick"></div>
    ${isNew ? '' : '<p class="muted small">修改科目、年級、學期、版本、單元後按「儲存」，會詢問是否一併套用到題組裡的題目。</p>'}
    <div class="actions">${isNew ? '<button class="btn" type="button" data-f="cancel">取消</button>' : `<button class="btn danger" type="button" data-f="hide">${s.status === 'hidden' ? '取消隱藏' : '隱藏題組'}</button>${s.status === 'hidden' ? '<button class="btn danger" type="button" data-f="delset">永久刪除題組</button>' : ''}<span style="flex:1"></span>`}
      <button class="btn primary" type="submit">${isNew ? '建立題組' : '儲存題組設定'}</button></div></form>`;
}
function wireFolderForm(f, s, isNew) {
  const subs = () => { const L = H.SUBS[f.subject.value] || []; f.sub.innerHTML = '<option value="">（無）</option>' + L.map(x => `<option ${s.sub === x ? 'selected' : ''}>${x}</option>`).join(''); f.sub.disabled = !L.length; };
  const picker = () => H.curriculumPicker($('#fPick'), f.subject.value, { grade: f.grade.value, sem: f.semester.value, pub: f.version.value }, p => {
    f.grade.value = p.grade; f.semester.value = p.sem; f.version.value = p.pub; f.unit.value = p.unit; setDirty(true);
    if (!f.name.value.trim()) f.name.value = `${H.GRADE_SHORT[p.grade]}${p.sem} ${p.unit}（${p.pub}）`;
  }, { label: '從課本目錄選單元' });
  f.subject.onchange = () => { subs(); picker(); };
  f.oninput = () => setDirty(true);
  picker();
  f.onsubmit = async e => {
    e.preventDefault();
    const val = { id: isNew ? '' : s.id, name: f.name.value.trim(), description: f.description.value.trim(), subject: f.subject.value, sub: f.sub.value,
      grade: f.grade.value, semester: f.semester.value, version: f.version.value, unit: f.unit.value.trim(), status: s.status };
    if (!val.name) return toast('請填寫題組名稱');
    let apply = false;
    if (!isNew) {
      const n = members(s.id).length;
      const changed = [['subject', '科目'], ['sub', '分科'], ['grade', '年級'], ['semester', '學期'], ['version', '版本'], ['unit', '單元']].filter(([k]) => String(val[k] || '') !== String(s[k] || '') && val[k]);
      if (n && changed.length) apply = confirm(`要把題組裡的 ${n} 題也一起改嗎？\n\n${changed.map(([k, t]) => `${t}：${s[k] || '（空白）'} → ${val[k]}`).join('\n')}\n\n按「確定」＝整組題目一起改；按「取消」＝只改題組本身。`);
    }
    const btn = f.querySelector('[type=submit]'); H.busy(btn, true);
    try {
      const r = await H.apiPost('saveQset', { qset: val, apply });
      setDirty(false); await reload(); H.load();
      toast(isNew ? '題組已建立' : r.applied ? `已儲存，並套用到 ${r.applied} 題` : '已儲存');
      BK.folder = r.qset.id; BK.view = 'folder'; draw();
    } catch (err) { H.busy(btn, false); toast(err.message); }
  };
}
function viewFolder() {
  const v = $('#bkView');
  if (BK.folder === '__new') {
    v.innerHTML = `<button class="link" data-f="back">← 所有題組</button><h2 class="bk-h2">新增題組</h2>` + folderAttrsForm({}, true);
    wireFolderForm($('#fF'), {}, true);
    v.onclick = e => { const b = e.target.closest('[data-f]'); if (b && (b.dataset.f === 'back' || b.dataset.f === 'cancel')) nav('folders', { folder: null }); };
    return;
  }
  const s = qsetById(BK.folder);
  if (!s) { BK.view = 'folders'; return draw(); }
  const list = BK.questions.filter(q => inSet(q, s.id));
  v.innerHTML = `<button class="link" data-f="back">← 所有題組</button>
    <h2 class="bk-h2">${esc(s.name)} <small class="muted">${list.filter(q => q.status !== 'disabled').length} 題${(s.games || []).length ? '・使用中：' + s.games.map(g => esc(g.title)).join('、') : ''}</small></h2>
    <details class="folder-set" ${s.subject ? '' : 'open'}><summary>題組設定（科目、年級、版本、單元…）</summary>${folderAttrsForm(s, false)}</details>
    <div class="result-bar bk-actions">
      <button class="btn primary" data-f="add">＋ 新增題目</button>
      <button class="btn" data-f="pick">從題庫挑題加入</button>
      <button class="btn" data-f="import">匯入到這個題組</button>
      <button class="btn" data-f="export">匯出</button>
      <button class="btn" data-f="dup">複製題組</button>
      <button class="btn" data-f="merge">合併到其他題組…</button>
      <span style="flex:1"></span>
      <span class="sel-bar" id="selBar"></span>
    </div>
    ${qTable(list, { remove: true })}`;
  wireFolderForm($('#fF'), s, false);
  wireTable(v, list, { folder: s.id });
  v.onclick = async e => {
    const b = e.target.closest('[data-f]'); if (!b) return tableClick(e, list, { folder: s.id });
    const a = b.dataset.f;
    if (a === 'back') return nav('folders', { folder: null });
    if (a === 'add') return openEditor({ subject: s.subject, sub: s.sub, grade: s.grade, semester: s.semester, version: s.version || '通用', unit: s.unit, sets: s.id }, 'folder');
    if (a === 'pick') { BK.af = { subject: s.subject || '', grade: '', semester: '', version: '', set: '', q: '', status: 'active' }; return nav('pick', { pickFor: s.id }); }
    if (a === 'import') { BK.importTarget = s.id; return nav('import'); }
    if (a === 'export') { BK.exportSel = new Set([s.id]); return nav('export'); }
    if (a === 'delset') return openDelSet(s);
    if (a === 'dup') {
      if (!leaveOK()) return;
      if (!confirm(`複製「${s.name}」？會建立一個新題組，裡面的 ${members(s.id).length} 題也各複製一份（之後修改互不影響）。`)) return;
      H.busy(b, true, '複製中…');
      try { const r = await H.apiPost('duplicateQset', { id: s.id }); await reload(); H.load(); toast(`已複製 ${r.copied} 題`); BK.folder = r.qset.id; draw(); window.scrollTo(0, 0); }
      catch (err) { H.busy(b, false); toast(err.message); }
      return;
    }
    if (a === 'merge') return openMerge(s);
    if (a === 'hide') {
      if (!leaveOK()) return;
      H.busy(b, true);
      try { await H.apiPost('setQsetStatus', { id: s.id, status: s.status === 'hidden' ? 'active' : 'hidden' }); await reload(); H.load(); toast(s.status === 'hidden' ? '已取消隱藏' : '已隱藏（題目仍保留在題庫裡）'); draw(); }
      catch (err) { H.busy(b, false); toast(err.message); }
    }
  };
  math(v.querySelector('.qtable'));
}

/* ============================== 題目表格（題組內／全部／挑題共用） ============================== */
function qTable(list, o) {
  o = o || {};
  if (!list.length) return `<p class="empty">${o.empty || '這個題組還沒有題目。'}</p>`;
  const rows = o.page != null ? list.slice(o.page * PAGE, o.page * PAGE + PAGE) : list;
  const pages = o.page != null ? Math.ceil(list.length / PAGE) : 1;
  return `<table class="qtable"><tr><th class="cb"><input type="checkbox" data-allsel="1" title="全選"></th><th>題目</th><th>正確答案</th><th>${o.showSets ? '題組' : '分類'}</th><th></th></tr>
    ${rows.map(q => {
      const opts = optsOf(q), a = Number(q.answer) || 0, mark = o.pickFor && inSet(q, o.pickFor);
      const imgs = [q.img, q.oimg0, q.oimg1, q.oimg2, q.oimg3].filter(Boolean).length;
      return `<tr class="${q.status === 'disabled' ? 'off' : ''}">
        <td class="cb"><input type="checkbox" data-sel="${esc(q.qid)}" ${BK.sel.has(q.qid) || mark ? 'checked' : ''} ${mark ? 'disabled title="已在題組裡"' : ''}></td>
        <td class="qt">${esc(q.question)}${q.difficulty ? ` <span class="pill dif-${esc(q.difficulty)}">${esc(q.difficulty)}</span>` : ''}${String(q.tags || '').startsWith('待補圖') ? ` <span class="pill qb0" title="${esc(q.tags)}">待補圖</span>` : ''}${imgs ? ` <span class="pill" title="有 ${imgs} 張圖片">🖼 ${imgs}</span>` : ''}</td>
        <td class="qa">${esc(opts[a] || '')}</td>
        <td class="muted small">${o.showSets ? esc(split(q.sets).map(id => (qsetById(id) || {}).name).filter(Boolean).join('、') || '（未分組）') : esc(attrText(q))}</td>
        <td class="acts"><button class="btn sm" data-qedit="${esc(q.qid)}">編輯</button>
          ${o.remove ? `<button class="btn sm" data-qrm="${esc(q.qid)}" title="從這個題組移出（題目仍在題庫）">移出</button>` : ''}
          <button class="btn sm ${q.status === 'disabled' ? '' : 'danger'}" data-qtoggle="${esc(q.qid)}">${q.status === 'disabled' ? '啟用' : '停用'}</button>
          ${q.status === 'disabled' ? `<button class="btn sm danger" data-qdel="${esc(q.qid)}" title="從題庫永久刪除，無法復原">永久刪除</button>` : ''}</td></tr>`;
    }).join('')}</table>
    ${pages > 1 ? `<div class="pager">${Array.from({ length: pages }, (_, i) => `<button class="chip ${i === o.page ? 'on' : ''}" data-qpage="${i}">${i + 1}</button>`).join('')}</div>` : ''}`;
}
function selBarHTML(ctx) {
  const n = BK.sel.size;
  if (ctx.pickFor) { const s = qsetById(ctx.pickFor); return `<button class="btn primary" data-sa="pickadd" ${n ? '' : 'disabled'}>加入「${esc(s ? s.name : '')}」（${n} 題）</button>`; }
  if (!n) return '<span class="muted small">勾選題目可以批次處理</span>';
  const others = H.sortSets(BK.qsets.filter(s => s.status !== 'hidden' && s.id !== ctx.folder));
  const picked = BK.questions.filter(q => BK.sel.has(q.qid)), nOff = picked.filter(q => q.status === 'disabled').length;
  return `<span class="small">已選 ${n} 題：</span>
    <select id="selTo"><option value="">加入到題組…</option>${others.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>
    <select id="selDiff"><option value="">設定難度…</option>${H.DIFFS.map(d => `<option>${d}</option>`).join('')}<option value="__clear">清除難度</option></select>
    ${ctx.folder ? `<select id="selMove"><option value="">移動到題組…</option>${others.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select><button class="btn sm" data-sa="rm">移出這個題組</button>` : ''}
    ${n - nOff ? '<button class="btn sm danger" data-sa="disable">停用</button>' : ''}
    ${nOff ? `<button class="btn sm danger" data-sa="delete">永久刪除已停用的 ${nOff} 題</button>` : ''}`;
}
function wireTable(v, list, ctx) {
  const bar = () => { const el = $('#selBar'); if (el) { el.innerHTML = selBarHTML(ctx); const to = $('#selTo'); if (to) to.onchange = () => batch('add', to.value); const mv = $('#selMove'); if (mv) mv.onchange = () => batch('move', mv.value); const df = $('#selDiff'); if (df) df.onchange = () => batch('diff', df.value); } };
  const batch = async (act, target) => {
    const qids = [...BK.sel]; if (!qids.length || ((act === 'add' || act === 'move' || act === 'diff') && !target)) return;
    try {
      if (act === 'add' || act === 'pickadd') await H.apiPost('setMembership', { qids, add: target || ctx.pickFor });
      if (act === 'diff') {
        const nd = target === '__clear' ? '' : target, rows = BK.questions.filter(q => BK.sel.has(q.qid)).map(q => ({ ...q, difficulty: nd }));
        for (let i = 0; i < rows.length; i += 100) await H.apiPost('saveQuestions', { rows: rows.slice(i, i + 100) });
      }
      if (act === 'move') { await H.apiPost('setMembership', { qids, add: target, remove: ctx.folder }); }
      if (act === 'delete') {
        const off = qids.filter(id => (BK.questions.find(q => q.qid === id) || {}).status === 'disabled');
        if (!confirm(`永久刪除 ${off.length} 題已停用的題目？\n刪除後無法復原。`)) return;
        await H.apiPost('deleteQuestions', { qids: off });
      }
      if (act === 'rm') { if (!confirm(`把 ${qids.length} 題移出這個題組？（題目仍保留在題庫）`)) return; await H.apiPost('setMembership', { qids, remove: ctx.folder }); }
      if (act === 'disable') { if (!confirm(`停用 ${qids.length} 題？停用後遊戲不會再出這些題目。`)) return; await H.apiPost('saveQuestions', { rows: qids.map(id => ({ ...BK.questions.find(q => q.qid === id), status: 'disabled' })) }); }
      await reload(); H.load(); BK.sel.clear();
      toast({ add: '已加入題組', pickadd: '已加入題組', move: '已移動', diff: '已設定難度', rm: '已移出', disable: '已停用', delete: '已永久刪除' }[act]);
      if (act === 'pickadd') { BK.view = 'folder'; BK.folder = ctx.pickFor; BK.pickFor = null; }
      draw();
    } catch (err) { toast(err.message); }
  };
  v.onchange = e => {
    const t = e.target;
    if (t.dataset.sel) { t.checked ? BK.sel.add(t.dataset.sel) : BK.sel.delete(t.dataset.sel); bar(); }
    if (t.dataset.allsel) { v.querySelectorAll('[data-sel]:not(:disabled)').forEach(c => { c.checked = t.checked; t.checked ? BK.sel.add(c.dataset.sel) : BK.sel.delete(c.dataset.sel); }); bar(); }
  };
  v.addEventListener('click', e => { const b = e.target.closest('[data-sa]'); if (b) batch(b.dataset.sa); });
  bar();
}
async function tableClick(e, list, ctx) {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.qpage) { BK.page = +d.qpage; return draw(); }
  if (d.qedit) {
    const q = BK.questions.find(x => x.qid === d.qedit);
    H.busy(b, true, '讀取中…');
    try { const full = (await H.apiPost('getQuestion', { qid: q.qid })).question; openEditor(full, BK.view === 'folder' ? 'folder' : 'all'); }
    catch (err) { H.busy(b, false); toast(err.message); }
  }
  if (d.qrm) {
    try { await H.apiPost('setMembership', { qids: [d.qrm], remove: ctx.folder }); await reload(); H.load(); toast('已移出（題目仍在題庫）'); draw(); } catch (err) { toast(err.message); }
  }
  if (d.qdel) {
    const q = BK.questions.find(x => x.qid === d.qdel);
    if (!q || !confirm('永久刪除這一題？刪除後無法復原。')) return;
    H.busy(b, true);
    try { await H.apiPost('deleteQuestions', { qids: [q.qid] }); await reload(); H.load(); toast('已永久刪除'); draw(); }
    catch (err) { H.busy(b, false); toast(err.message); }
  }
  if (d.qtoggle) {
    const q = BK.questions.find(x => x.qid === d.qtoggle), st = q.status === 'disabled' ? 'active' : 'disabled';
    H.busy(b, true);
    try { await H.apiPost('setQuestionStatus', { qid: q.qid, status: st }); q.status = st; toast(st === 'disabled' ? '已停用（遊戲不會再出這題）' : '已啟用'); draw(); }
    catch (err) { H.busy(b, false); toast(err.message); }
  }
}

/* ============================== 全部題目／挑題 ============================== */
function filteredAll() {
  const f = BK.af, kw = f.q.toLowerCase();
  return BK.questions.filter(q => {
    if (f.status === 'active' && q.status === 'disabled') return false;
    if (f.status === 'disabled' && q.status !== 'disabled') return false;
    if (f.subject && q.subject !== f.subject) return false;
    if (f.grade && String(q.grade) !== f.grade) return false;
    if (f.semester && q.semester !== f.semester) return false;
    if (f.version && (q.version || '通用') !== f.version) return false;
    if (f.set === '__none' && split(q.sets).some(id => qsetById(id))) return false;
    if (f.set && f.set !== '__none' && !inSet(q, f.set)) return false;
    if (f.diff === '__none' && q.difficulty) return false;
    if (f.diff && f.diff !== '__none' && q.difficulty !== f.diff) return false;
    if (f.flag === 'pic' && !String(q.tags || '').startsWith('待補圖')) return false;
    if (kw && ![q.question, q.options, q.explanation, q.unit, q.tags].join(' ').toLowerCase().includes(kw)) return false;
    return true;
  });
}
function viewAll() {
  const v = $('#bkView'), f = BK.af, pick = BK.view === 'pick' ? BK.pickFor : null;
  const L = filteredAll(); BK.page = Math.min(BK.page, Math.max(0, Math.ceil(L.length / PAGE) - 1));
  const target = pick && qsetById(pick);
  v.innerHTML = `${pick ? `<button class="link" data-f="back">← 回題組「${esc(target ? target.name : '')}」</button><h2 class="bk-h2">從題庫挑題加入「${esc(target ? target.name : '')}」</h2>` : ''}
    <form class="bk-filter" id="aF">
      ${sel('subject', subjectsPresent(), f.subject, '全部科目')}${sel('grade', gradeOpts, f.grade, '全部年級')}${sel('semester', semOpts, f.semester, '全部學期')}${sel('version', VERSIONS, f.version, '全部版本')}
      ${sel('set', [['__none', '（未分組）']].concat(H.sortSets(BK.qsets.filter(s => s.status !== 'hidden')).map(s => [s.id, s.name])), f.set, '全部題組')}
      ${sel('diff', [['__none', '（未分難度）']].concat(H.DIFFS.map(d => [d, d])), f.diff, '全部難度')}${sel('flag', [['pic', '待補圖']], f.flag, '全部標記')}
      <input type="search" name="q" placeholder="搜尋題目、選項、單元" value="${esc(f.q)}">
      ${pick ? '' : sel('status', [['active', '啟用中'], ['disabled', '已停用'], ['all', '全部']], f.status)}
    </form>
    <div class="result-bar bk-actions"><span>符合 ${L.length} 題</span>${pick ? '' : '<button class="btn sm" data-f="add">＋ 新增題目</button>'}<span style="flex:1"></span><span class="sel-bar" id="selBar"></span></div>
    ${qTable(L, { page: BK.page, showSets: true, pickFor: pick, empty: '沒有符合的題目。' })}`;
  const form = $('#aF'); let t;
  form.oninput = () => { clearTimeout(t); t = setTimeout(() => { const pos = document.activeElement && document.activeElement.name; Object.assign(BK.af, Object.fromEntries(new FormData(form))); BK.page = 0; draw(); if (pos) { const el = $('#aF') && $('#aF').elements[pos]; if (el) { el.focus(); if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); } } }, 250); };
  form.onsubmit = e => e.preventDefault();
  wireTable(v, L, { pickFor: pick });
  v.onclick = e => {
    const b = e.target.closest('[data-f]');
    if (b && b.dataset.f === 'back') return nav('folder', { folder: pick, pickFor: null });
    if (b && b.dataset.f === 'add') return openEditor({ subject: f.subject || '數學', grade: f.grade, semester: f.semester, version: f.version || '通用', sets: f.set && f.set !== '__none' ? f.set : '' }, 'all');
    tableClick(e, L, {});
  };
  math(v.querySelector('.qtable'));
}

/* ============================== 題目編輯器 ============================== */
const SYMBOLS = [
  ['分數', '$\\dfrac{▢}{▢}$'], ['根號', '$\\sqrt{▢}$'], ['次方', '$x^{▢}$'], ['下標', '$x_{▢}$'], ['×', '$\\times$'], ['÷', '$\\div$'], ['±', '$\\pm$'],
  ['≤', '$\\le$'], ['≥', '$\\ge$'], ['≠', '$\\ne$'], ['≈', '$\\approx$'], ['π', '$\\pi$'], ['°', '$^\\circ$'], ['∠', '$\\angle$'], ['△', '$\\triangle$'],
  ['⊥', '$\\perp$'], ['∥', '$\\parallel$'], ['∞', '$\\infty$'], ['|x|', '$|▢|$'], ['化學式', '$\\ce{▢}$'], ['反應→', '$\\ce{▢ -> ▢}$'], ['⇌', '$\\ce{▢ <=> ▢}$'], ['$…$', '$▢$']
];
let lastField = null;
function readDraft() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (_) { return null; } }
function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (_) {} }
function openEditor(q, from, restoring) {
  if (!restoring && !leaveOK()) return;
  if (!restoring) { const d = readDraft(); if (d && (d.data.qid || '') === (q.qid || '') && confirm('這一題有尚未儲存的草稿，要繼續編輯草稿嗎？\n（按「取消」會捨棄草稿）')) { q = d.data; } else if (d && (d.data.qid || '') === (q.qid || '')) clearDraft(); }
  BK.editing = { q, from };
  BK.view = 'edit'; draw(); window.scrollTo(0, 0);
}
function viewEdit() {
  const v = $('#bkView'), { q, from } = BK.editing, edit = !!q.qid;
  const opts = optsOf(q).slice(0, 4); while (opts.length < 4) opts.push('');
  const oimg = [q.oimg0, q.oimg1, q.oimg2, q.oimg3].map(x => x || '');
  const mySets = new Set(split(q.sets));
  const imgBox = (key, src, small) => (src || !navigator.clipboard || !navigator.clipboard.read ? '' : `<button type="button" class="btn sm pastebtn" data-paste="${key}" title="貼上剛剛截圖或複製的圖片">📋 貼上${small ? '' : '圖片'}</button>`) + `<div class="imgbox ${small ? 'sm' : ''}" data-imgkey="${key}" title="點選上傳、拖曳圖片進來，或在左邊欄位按 Ctrl+V 貼上截圖">
      ${src ? `<img src="${esc(src)}" alt=""><button type="button" class="imgx" data-imgdel="${key}" title="移除圖片">×</button>` : `<span>${small ? '＋圖' : '＋ 加入圖片（點選／拖曳／Ctrl+V 貼上）'}</span>`}</div>`;
  v.innerHTML = `<button class="link" data-e="cancel">← 返回</button>
    <h2 class="bk-h2">${edit ? '編輯題目' : '新增題目'}</h2>
    <form class="form q-editor" id="qE" autocomplete="off">
      <div class="six">
        <label>科目${sel('subject', subjectsPresent(), q.subject || '數學')}</label>
        <label>分科${sel('sub', H.SUBS[q.subject] || [], q.sub, '（無）', H.SUBS[q.subject] ? '' : 'disabled')}</label>
        <label>年級${sel('grade', gradeOpts, q.grade, '（不指定）')}</label>
        <label>學期${sel('semester', semOpts, q.semester, '（不指定）')}</label>
        <label>版本${sel('version', VERSIONS, q.version || '通用')}</label>
        <label>單元<input type="text" name="unit" value="${esc(q.unit || '')}"></label>
      </div>
      <div id="qPick"></div>
      <label>放在哪些題組<span class="hint">可以複選</span>
        <div class="set-chips">${H.sortSets(BK.qsets.filter(s => s.status !== 'hidden' || mySets.has(s.id))).map(s => `<label class="chip-cb"><input type="checkbox" name="set" value="${esc(s.id)}" ${mySets.has(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('') || '<span class="muted">還沒有題組</span>'}</div></label>
      ${String(q.tags || '').startsWith('待補圖') ? `<p class="note warn" id="picNote">📌 ${esc(q.tags)}<br><small>到原檔截圖後，按下面的「貼上圖片」或把圖拖進框裡；儲存時有圖就會自動移除這個標記。</small></p>` : ''}
      <div class="symbar" id="symbar">${SYMBOLS.map(([t, v], i) => `<button type="button" data-sym="${i}" title="${esc(v)}">${esc(t)}</button>`).join('')}<span class="muted small">先點要輸入的欄位，再按符號</span></div>
      <label>題目 *<textarea name="question" data-field="q" rows="3" placeholder="數學式用 $…$ 包起來，例如 $\\dfrac{1}{2}$；化學式 $\\ce{H2O}$">${esc(q.question || '')}</textarea></label>
      <div class="preview-box"><small class="muted">預覽</small><div id="pvQ" class="pv"></div></div>
      ${imgBox('img', q.img)}
      <div class="opt-ed"><div class="muted small">選項（點左邊圓圈標示正確答案；至少 2 個；每個選項也可以放圖片）</div>
        ${opts.map((o, i) => `<div class="oi"><input type="radio" name="answer" value="${i}" ${(Number(q.answer) || 0) === i ? 'checked' : ''} title="正確答案"><b>${'ABCD'[i]}</b>
          <div class="ofield"><input type="text" name="opt${i}" data-field="o${i}" value="${esc(o)}" placeholder="選項 ${'ABCD'[i]}"><div class="pv pvo" id="pvO${i}"></div></div>${imgBox('oimg' + i, oimg[i], true)}</div>`).join('')}
      </div>
      <label>解析<textarea name="explanation" data-field="x" rows="2">${esc(q.explanation || '')}</textarea></label>
      <div class="preview-box"><small class="muted">解析預覽</small><div id="pvX" class="pv"></div></div>
      <div class="two"><label>難度${sel('difficulty', H.DIFFS, q.difficulty, '（不指定）')}</label><label>標籤<input type="text" name="tags" value="${esc(q.tags || '')}" placeholder="逗號分隔"></label></div>
      <div class="actions sticky-actions"><span class="muted small" id="draftNote"></span><span style="flex:1"></span>
        <button class="btn" type="button" data-e="cancel">取消</button>
        ${edit ? '' : '<button class="btn" type="submit" data-again="1">儲存並新增下一題</button>'}
        <button class="btn primary" type="submit">儲存</button></div>
    </form>`;
  const f = $('#qE');
  const imgs = { img: q.img || '', oimg0: oimg[0], oimg1: oimg[1], oimg2: oimg[2], oimg3: oimg[3] };
  const collect = () => ({
    qid: q.qid || '', subject: f.subject.value, sub: f.sub.value, grade: f.grade.value, semester: f.semester.value, version: f.version.value, unit: f.unit.value.trim(),
    sets: [...f.querySelectorAll('[name=set]:checked')].map(x => x.value).join(','),
    question: f.question.value, options: [0, 1, 2, 3].map(i => f['opt' + i].value), answer: Number((f.querySelector('[name=answer]:checked') || {}).value || 0),
    explanation: f.explanation.value, difficulty: f.difficulty.value, status: q.status || 'active', ...imgs,
    tags: Object.values(imgs).some(Boolean) ? f.tags.value.replace(/^待補圖[^,，]*[,，]?\s*/, '') : f.tags.value
  });
  let dT;
  const saveDraft = () => { clearTimeout(dT); dT = setTimeout(() => { if (!document.body.contains(f)) return; try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), from, data: collect() })); $('#draftNote').textContent = '草稿已自動暫存在這台電腦'; } catch (_) { $('#draftNote').textContent = '（圖片太大，草稿無法暫存，請記得儲存）'; } }, 600); };
  let pT;
  const preview = () => { clearTimeout(pT); pT = setTimeout(() => {
    const put = (id, t) => { const el = $('#' + id); if (!el) return; el.textContent = t; math(el); };
    put('pvQ', f.question.value); put('pvX', f.explanation.value);
    if (!document.body.contains(f)) return;
    [0, 1, 2, 3].forEach(i => { const t = f['opt' + i].value; const el = $('#pvO' + i); el.hidden = !/\$|\\/.test(t); put('pvO' + i, t); });
  }, 150); };
  const changed = () => { setDirty(true); saveDraft(); preview(); };
  const subs = () => { const L = H.SUBS[f.subject.value] || []; f.sub.innerHTML = '<option value="">（無）</option>' + L.map(x => `<option ${q.sub === x ? 'selected' : ''}>${x}</option>`).join(''); f.sub.disabled = !L.length; };
  const picker = () => H.curriculumPicker($('#qPick'), f.subject.value, { grade: f.grade.value, sem: f.semester.value, pub: f.version.value }, p => {
    f.unit.value = p.unit; f.grade.value = p.grade; f.semester.value = p.sem; f.version.value = p.pub; changed(); toast('已選：' + p.unit);
  });
  f.subject.onchange = () => { subs(); picker(); changed(); };
  f.oninput = changed; f.onchange = e => { if (e.target.name !== 'subject') changed(); };
  f.addEventListener('focusin', e => { if (e.target.dataset && e.target.dataset.field) lastField = e.target; });
  // 符號列
  $('#symbar').onclick = e => {
    const b = e.target.closest('[data-sym]'); if (!b) return;
    const el = lastField && f.contains(lastField) ? lastField : f.question;
    let ins = SYMBOLS[+b.dataset.sym][1];
    const s0 = el.selectionStart, s1 = el.selectionEnd, selText = el.value.slice(s0, s1);
    const before = el.value.slice(0, s0), inMath = (before.match(/(?<!\\)\$/g) || []).length % 2 === 1;
    if (inMath && ins.startsWith('$') && ins.endsWith('$') && ins.length > 2) ins = ins.slice(1, -1);   // 已在 $…$ 裡就不再加 $
    if (selText) ins = ins.replace('▢', selText);
    const first = ins.indexOf('▢');
    const clean = ins.replace(/▢/g, '');
    el.value = before + clean + el.value.slice(s1);
    el.focus();
    const pos = s0 + (first >= 0 ? first : clean.length);
    el.setSelectionRange(pos, pos);
    changed();
  };
  // 圖片：點選、拖曳、貼上
  const setImg = (key, data) => { imgs[key] = data; const box = f.querySelector(`[data-imgkey="${key}"]`); const small = box.classList.contains('sm'); const pb = f.querySelector(`[data-paste="${key}"]`); if (pb) pb.remove(); box.outerHTML = imgBox(key, data, small); changed(); };
  const handleFile = async (key, file) => {
    if (!file || !/^image\//.test(file.type)) return toast('請選擇圖片檔');
    try { const d = await compressImage(file, key === 'img' ? 1100 : 640); setImg(key, d); toast(`圖片已加入（${Math.round(d.length * 0.75 / 1024)} KB）`); }
    catch (err) { toast(err.message); }
  };
  f.addEventListener('click', async e => {
    const pb = e.target.closest('[data-paste]');
    if (pb) {
      e.preventDefault();
      try {
        const items = await navigator.clipboard.read();
        for (const it of items) { const t = it.types.find(x => /^image\//.test(x)); if (t) { const blob = await it.getType(t); return handleFile(pb.dataset.paste, new File([blob], 'paste.' + t.split('/')[1], { type: t })); } }
        toast('剪貼簿裡沒有圖片。請先截圖或在圖片上按「拷貝」');
      } catch (_) { toast('無法讀取剪貼簿，請允許貼上，或改用點選上傳'); }
      return;
    }
    const del = e.target.closest('[data-imgdel]'); if (del) { e.stopPropagation(); setImg(del.dataset.imgdel, ''); return; }
    const box = e.target.closest('[data-imgkey]'); if (!box) return;
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => handleFile(box.dataset.imgkey, inp.files[0]); inp.click();
  });
  f.addEventListener('dragover', e => { if (e.target.closest('[data-imgkey]')) { e.preventDefault(); e.target.closest('[data-imgkey]').classList.add('over'); } });
  f.addEventListener('dragleave', e => { const b = e.target.closest('[data-imgkey]'); if (b) b.classList.remove('over'); });
  f.addEventListener('drop', e => { const b = e.target.closest('[data-imgkey]'); if (!b) return; e.preventDefault(); b.classList.remove('over'); handleFile(b.dataset.imgkey, e.dataTransfer.files[0]); });
  f.addEventListener('paste', e => {
    const item = [...(e.clipboardData || {}).items || []].find(it => it.kind === 'file' && /^image\//.test(it.type)); if (!item) return;
    e.preventDefault();
    const fld = e.target.dataset && e.target.dataset.field;
    const key = fld && /^o\d$/.test(fld) ? 'oimg' + fld[1] : 'img';
    handleFile(key, item.getAsFile());
  });
  const back = () => { if (from === 'folder' && BK.folder) { BK.view = 'folder'; } else BK.view = from === 'all' ? 'all' : 'folders'; BK.editing = null; draw(); };
  v.addEventListener('click', e => { const b = e.target.closest('[data-e="cancel"]'); if (!b) return; if (!leaveOK()) return; clearDraft(); back(); });
  f.onsubmit = async e => {
    e.preventDefault();
    const again = e.submitter && e.submitter.dataset.again, c = collect();
    const texts = c.options.map(x => x.trim()), oi = [0, 1, 2, 3].map(i => imgs['oimg' + i]);
    if (!texts[c.answer] && !oi[c.answer]) return toast('正確答案的選項不能是空的');
    if (!c.question.trim() && !imgs.img) return toast('請輸入題目或加入題目圖片');
    const keep = [0, 1, 2, 3].filter(i => texts[i] || oi[i]);
    if (keep.length < 2) return toast('至少要有 2 個選項');
    const row = { ...c, question: c.question.trim(), explanation: c.explanation.trim(), tags: split(c.tags).join(','),
      options: keep.map(i => texts[i]), answer: keep.indexOf(c.answer), optImgs: keep.map(i => oi[i] || ''), img: imgs.img };
    delete row.oimg0; delete row.oimg1; delete row.oimg2; delete row.oimg3;
    const btn = e.submitter; H.busy(btn, true, '儲存中…');
    try {
      await H.apiPost('saveQuestions', { rows: [row] });
      setDirty(false); clearDraft(); await reload(); H.load(); toast('已儲存');
      if (again) { BK.editing = { q: { subject: row.subject, sub: row.sub, grade: row.grade, semester: row.semester, version: row.version, unit: row.unit, sets: row.sets, difficulty: row.difficulty, tags: row.tags }, from }; draw(); setTimeout(() => $('#qE') && $('#qE').question.focus(), 50); }
      else back();
    } catch (err) { H.busy(btn, false); toast(err.message); }
  };
  preview();
}

/** 壓縮圖片成 data URL，控制在 IMG_MAX 字元內（試算表單格上限） */
function compressImage(file, maxW) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
      const webp = cv.toDataURL('image/webp').indexOf('data:image/webp') === 0;
      let w = Math.min(maxW, img.naturalWidth), h = Math.round(img.naturalHeight * w / img.naturalWidth);
      for (let tries = 0; tries < 12; tries++) {
        cv.width = w; cv.height = h;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
        for (const qual of [0.86, 0.72, 0.58, 0.45]) {
          const d = cv.toDataURL(webp ? 'image/webp' : 'image/jpeg', qual);
          if (d.length <= IMG_MAX) return ok(d);
        }
        w = Math.round(w * 0.8); h = Math.round(h * 0.8);
        if (w < 120) break;
      }
      no(new Error('圖片太大，壓縮後仍超過上限，請先裁切再上傳'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('無法讀取這張圖片')); };
    img.src = url;
  });
}

/* ============================== 匯入 ============================== */
const DIFF_ALIAS = { '基礎': '基礎', '簡單': '基礎', '容易': '基礎', '基本': '基礎', '一般': '一般', '普通': '一般', '標準': '一般', '中等': '一般', '進階': '進階', '困難': '進階', '難': '進階', '挑戰': '進階' };
const normDiff = v => DIFF_ALIAS[String(v || '').replace(/\s+/g, '')] || '';
function parseBatch(text) {
  const out = []; let skipped = 0, first = true;
  String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(line => {
    if (!line.trim()) return;
    const cols = (line.includes('\t') ? line.split('\t') : line.split('|')).map(c => { c = c.trim(); if (c.length >= 2 && c[0] === '"' && c.slice(-1) === '"') c = c.slice(1, -1).replace(/""/g, '"'); return c; });
    if (first) { first = false; if (cols[0] === '題目') return; }
    const q = cols[0], okA = cols[1], wrong = cols.slice(2, 5).filter(Boolean);
    if (!q || !okA || !wrong.length) { skipped++; return; }
    out.push({ q, options: [okA, ...wrong], answer: 0, explain: cols[5] || '', diff: normDiff(cols[6]), note: (cols[7] || '').slice(0, 150) });
  });
  return { out, skipped };
}
function parseJSONBank(text) {
  let d; try { d = JSON.parse(String(text).replace(/^﻿/, '')); } catch (_) { throw new Error('不是正確的 JSON 格式'); }
  let subjects;
  if (d && Array.isArray(d.subjects)) subjects = d.subjects;
  else if (Array.isArray(d) && d.length && d.every(x => x && typeof x.q === 'string')) subjects = [{ name: '', lessons: [{ name: '', questions: d }] }];
  else if (d && typeof d === 'object') subjects = Object.keys(d).map(s => ({ name: s, lessons: Object.keys(d[s] || {}).map(l => ({ name: l, questions: d[s][l] })) }));
  const lessons = []; let skipped = 0;
  (subjects || []).forEach(s => (Array.isArray(s.lessons) ? s.lessons : [{ name: '', questions: s.questions || [] }]).forEach(l => {
    const qs = [];
    (l.questions || []).forEach(q => {
      const opts = Array.isArray(q && q.options) ? q.options.map(o => String(o == null ? '' : o)) : [];
      const oi = Array.isArray(q && q.optImgs) ? q.optImgs : [];
      if (!q || (!String(q.q || '').trim() && !q.img) || opts.filter((o, i) => o.trim() || oi[i]).length < 2) { skipped++; return; }
      qs.push({ q: String(q.q || ''), options: opts, answer: Number(q.answer) || 0, explain: String(q.explain || ''), img: q.img || '', optImgs: oi });
    });
    lessons.push({ subject: String(s.name || '').trim(), lesson: String(l.name || '').trim(), questions: qs });
  }));
  if (!lessons.some(l => l.questions.length)) throw new Error('檔案裡找不到題目（需為 version 2 題庫格式）');
  return { lessons, skipped };
}
function viewImport() {
  const v = $('#bkView'), tgt = BK.importTarget || '';
  const sets = H.sortSets(BK.qsets.filter(s => s.status !== 'hidden'));
  v.innerHTML = `<p class="muted">格式與「藝術就是爆炸」「學科卡牌對決」「屎拔拉稀」相同，從這些遊戲匯出的檔案可以直接匯入。</p>
    <div class="tabs"><button class="on" data-imode="tsv">試算表貼上</button><button data-imode="json">JSON 檔（version 2）</button></div>
    <form class="form" id="iF">
      <div data-for="tsv">
        <p class="note">從 Excel 或 Google 試算表複製後貼上。欄位順序：<b>題目｜正確答案｜錯誤選項 1｜錯誤選項 2｜錯誤選項 3｜解析｜難度｜圖片備註</b>（錯誤選項至少 1 個；難度與圖片備註可省略；難度填基礎／一般／進階；第一列若是「題目」會自動略過）。數學式可以用 $…$。
          <button type="button" class="link" data-tpl="1">下載空白範本</button></p>
        <textarea name="tsv" rows="7" placeholder="在這裡貼上試算表內容"></textarea>
      </div>
      <div data-for="json" hidden>
        <p class="note">選擇從遊戲匯出的 .json 檔（包含圖片），或直接貼上內容。</p>
        <input type="file" accept=".json,application/json,text/plain" name="file">
        <textarea name="json" rows="5" placeholder='{ "version": 2, "subjects": [ … ] }'></textarea>
      </div>
      <h3 style="margin:6px 0 0">放進哪個題組</h3>
      <div class="two"><label>題組<select name="target">
          <option value="__new" ${tgt ? '' : 'selected'}>建立新題組…</option>
          <option value="__perlesson" data-json="1">依檔案的課別，每個課別建一個新題組</option>
          ${sets.map(s => `<option value="${esc(s.id)}" ${tgt === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          <option value="">不放進題組</option></select></label>
        <label data-newname>新題組名稱<input type="text" name="newName" maxlength="60" placeholder="例：八上 2-2 根式的運算（南一）"></label></div>
      <h3 style="margin:6px 0 0">題目分類 <small class="muted">（選了現有題組會自動帶入它的設定）</small></h3>
      <div class="six">
        <label>科目${sel('subject', SUBJECTS, '', '（依檔案）')}</label>
        <label>分科${sel('sub', [], '', '（無）', 'disabled')}</label>
        <label>年級${sel('grade', gradeOpts, '', '（不指定）')}</label>
        <label>學期${sel('semester', semOpts, '', '（不指定）')}</label>
        <label>版本${sel('version', VERSIONS, '通用')}</label>
        <label>單元<input type="text" name="unit" placeholder="JSON 留空＝用課別名稱"></label>
      </div>
      <div class="two"><label>難度<span class="hint">貼上的表格若有「難度」欄就用表格的；沒填的題目用這裡選的</span>${sel('diff', H.DIFFS, '', '（不指定）')}</label></div>
      <p class="muted small" id="iPrev"></p>
      <div class="actions"><button class="btn primary" type="submit">匯入</button></div>
    </form>`;
  let mode = 'tsv';
  const f = $('#iF');
  const subs = () => { const L = H.SUBS[f.subject.value] || []; f.sub.innerHTML = '<option value="">（無）</option>' + L.map(x => `<option>${x}</option>`).join(''); f.sub.disabled = !L.length; };
  const fromTarget = () => {
    const s = qsetById(f.target.value);
    v.querySelector('[data-newname]').hidden = f.target.value !== '__new';
    if (s) { f.subject.value = s.subject || ''; subs(); f.sub.value = s.sub || ''; f.grade.value = s.grade || ''; f.semester.value = s.semester || ''; f.version.value = s.version || '通用'; f.unit.value = s.unit || ''; }
  };
  const collect = () => {
    let lessons, skipped = 0;
    if (mode === 'tsv') { const r = parseBatch(f.tsv.value); skipped = r.skipped; lessons = [{ subject: '', lesson: '', questions: r.out }]; }
    else { const r = parseJSONBank(f.json.value); skipped = r.skipped; lessons = r.lessons; }
    return { lessons, skipped };
  };
  const preview = () => {
    try {
      const { lessons, skipped } = collect(), n = lessons.reduce((a, l) => a + l.questions.length, 0);
      const noSubj = !f.subject.value && lessons.some(l => l.questions.length && !l.subject);
      const allQ = lessons.flatMap(l => l.questions), nd = {}; allQ.forEach(q => { const d = q.diff || f.diff.value || '未分難度'; nd[d] = (nd[d] || 0) + 1; });
      const nPic = allQ.filter(q => q.note).length;
      $('#iPrev').textContent = n ? `可匯入 ${n} 題（${Object.entries(nd).map(([k, c]) => k + ' ' + c).join('、')}${nPic ? `；${nPic} 題標了要補圖` : ''}）${lessons.length > 1 ? `（${lessons.filter(l => l.questions.length).length} 個課別）` : ''}${skipped ? `；${skipped} 列格式不完整會略過` : ''}${noSubj ? '；⚠ 請選科目' : ''}` : '';
    } catch (err) { $('#iPrev').textContent = err.message; }
  };
  v.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.imode) {
      mode = b.dataset.imode; v.querySelectorAll('[data-imode]').forEach(x => x.classList.toggle('on', x === b));
      f.querySelector('[data-for=tsv]').hidden = mode !== 'tsv'; f.querySelector('[data-for=json]').hidden = mode !== 'json';
      if (mode === 'json' && f.target.value === '__new') f.target.value = '__perlesson';
      if (mode === 'tsv' && f.target.value === '__perlesson') f.target.value = '__new';
      fromTarget(); preview();
    }
    if (b.dataset.tpl) download('題庫匯入範本.tsv', '﻿題目\t正確答案\t錯誤選項1\t錯誤選項2\t錯誤選項3\t解析\t難度\t圖片備註\n', 'text/tab-separated-values');
  };
  f.file.onchange = () => { const file = f.file.files[0]; if (!file) return; const r = new FileReader(); r.onload = () => { f.json.value = r.result; preview(); }; r.readAsText(file); };
  f.oninput = e => { setDirty(true); if (e.target.name === 'target') fromTarget(); if (e.target.name === 'subject') subs(); preview(); };
  fromTarget();
  f.onsubmit = async e => {
    e.preventDefault();
    let data; try { data = collect(); } catch (err) { return toast(err.message); }
    let lessons = data.lessons.filter(l => l.questions.length);
    if (!lessons.length) return toast('沒有可匯入的題目');
    {   // 和題庫裡現有的題目比對，找出重複
      const have = new Set(BK.questions.map(keyOfStored)), total = lessons.reduce((a, l) => a + l.questions.length, 0);
      const fresh = lessons.map(l => ({ ...l, questions: l.questions.filter(q => !have.has(keyOfIncoming(q))) })).filter(l => l.questions.length);
      const freshN = fresh.reduce((a, l) => a + l.questions.length, 0), dup = total - freshN;
      if (dup && confirm(`有 ${dup} 題和題庫裡現有的題目重複（題目和選項都一樣）。\n\n按「確定」＝略過重複的，只匯入 ${freshN} 題\n按「取消」＝全部 ${total} 題都匯入`)) {
        if (!freshN) return toast('這些題目都已經在題庫裡了，沒有匯入');
        lessons = fresh;
      }
    }
    const meta = { subject: f.subject.value, sub: f.sub.value, grade: f.grade.value, semester: f.semester.value, version: f.version.value, unit: f.unit.value.trim() };
    if (lessons.some(l => !meta.subject && !l.subject)) return toast('請選科目');
    const target = f.target.value;
    if (target === '__new' && !f.newName.value.trim()) return toast('請填新題組名稱');
    const btn = f.querySelector('[type=submit]'); H.busy(btn, true, '匯入中…');
    try {
      const setFor = {};   // lesson index → set id
      if (target === '__new') {
        const r = await H.apiPost('saveQset', { qset: { name: f.newName.value.trim(), ...meta, subject: meta.subject || lessons[0].subject } });
        lessons.forEach((_, i) => setFor[i] = r.qset.id);
      } else if (target === '__perlesson') {
        for (let i = 0; i < lessons.length; i++) {
          const l = lessons[i], subj = meta.subject || l.subject;
          const name = (lessons.some(x => x.subject !== l.subject) && l.subject ? l.subject + '｜' : '') + (l.lesson || f.newName.value.trim() || '匯入題組');
          const r = await H.apiPost('saveQset', { qset: { name, ...meta, subject: subj, unit: meta.unit || l.lesson } });
          setFor[i] = r.qset.id;
        }
      } else if (target) lessons.forEach((_, i) => setFor[i] = target);
      const rows = [];
      lessons.forEach((l, i) => l.questions.forEach(q => rows.push({
        ...meta, subject: meta.subject || l.subject, unit: meta.unit || l.lesson || '',
        question: q.q, options: q.options, answer: q.answer, explanation: q.explain, img: q.img || '', optImgs: q.optImgs || [], sets: setFor[i] || '',
        difficulty: q.diff || f.diff.value || '', tags: q.note ? ('待補圖：' + q.note).slice(0, 190) : ''
      })));
      for (let i = 0; i < rows.length; i += 200) { btn.textContent = `匯入中… ${Math.min(i + 200, rows.length)}/${rows.length}`; await H.apiPost('saveQuestions', { rows: rows.slice(i, i + 200) }); }
      setDirty(false); await reload(); H.load();
      toast(`已匯入 ${rows.length} 題`, 3500);
      BK.importTarget = null;
      const ids = [...new Set(Object.values(setFor))];
      if (ids.length === 1) { BK.view = 'folder'; BK.folder = ids[0]; } else BK.view = 'folders';
      draw();
    } catch (err) { H.busy(btn, false); toast(err.message); }
  };
}

/* ============================== 整理：重複題、空題組 ============================== */
function viewTidy() {
  const v = $('#bkView');
  const empty = BK.qsets.filter(s => s.status !== 'hidden' && !members(s.id).length && !(s.games || []).length);
  const emptyUsed = BK.qsets.filter(s => !members(s.id).length && (s.games || []).length);
  const none = BK.questions.filter(q => q.status !== 'disabled' && !split(q.sets).some(id => qsetById(id))).length;
  const off = BK.questions.filter(q => q.status === 'disabled').length;
  const D = BK.dup;
  v.innerHTML = `<p class="muted">定期整理，題庫才不會越來越亂。刪除之前建議先到「管理 → 備份」下載一份全站備份。</p>
    <h3>重複的題目</h3>
    <p class="muted small">題目文字和選項都一樣的，視為重複（忽略空白與大小寫）。刪除重複題時，會先把它所屬的題組加到保留下來的那一題上，所以題組裡不會少題。</p>
    <div class="actions" style="justify-content:flex-start"><button class="btn primary" data-t="scan">${D ? '重新檢查' : '開始檢查'}</button></div>
    <div id="dupBox">${D ? dupHTML(D) : ''}</div>
    <h3>空的題組</h3>
    ${empty.length ? `<p class="muted small">裡面沒有任何題目、也沒有遊戲在用的題組：</p><div class="tidy-list">${empty.map(s => `<div class="ws"><div class="nm"><b>${esc(s.name)}</b><small>${esc(attrText(s))}</small></div><button class="btn sm danger" data-t="delempty" data-id="${esc(s.id)}">刪除</button></div>`).join('')}</div>` : '<p class="muted">沒有。</p>'}
    ${emptyUsed.length ? `<p class="note warn">有 ${emptyUsed.length} 個沒有題目的題組正被遊戲使用（${esc(emptyUsed.map(s => s.name).join('、'))}），請先確認再處理。</p>` : ''}
    <h3>其他</h3>
    <p>${none ? `<button class="link" data-t="none">${none} 題沒有放進任何題組</button>` : '所有題目都有放進題組。'}　${off ? `<button class="link" data-t="off">${off} 題已停用（可以逐題決定要不要永久刪除）</button>` : ''}</p>`;
  v.onclick = async e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    const a = b.dataset.t;
    if (a === 'scan') { BK.dup = scanDup(); return viewTidy(); }
    if (a === 'none') { BK.af = { subject: '', grade: '', semester: '', version: '', set: '__none', q: '', status: 'active' }; return nav('all'); }
    if (a === 'off') { BK.af = { subject: '', grade: '', semester: '', version: '', set: '', q: '', status: 'disabled' }; return nav('all'); }
    if (a === 'delempty') {
      const s = qsetById(b.dataset.id); if (!s || !confirm(`刪除空題組「${s.name}」？`)) return;
      H.busy(b, true);
      try { await H.apiPost('deleteQset', { id: s.id, withQuestions: false }); await reload(); H.load(); toast('已刪除'); viewTidy(); } catch (err) { H.busy(b, false); toast(err.message); }
    }
    if (a === 'dupdel') return deleteDups(b);
  };
  v.onchange = e => {
    const c = e.target.dataset.dk; if (c == null) return;
    e.target.checked ? BK.dup.del.add(c) : BK.dup.del.delete(c);
    const n = $('#dupN'); if (n) n.textContent = BK.dup.del.size;
  };
}
function scanDup() {
  const map = new Map();
  BK.questions.forEach(q => { const k = keyOfStored(q); if (!map.has(k)) map.set(k, []); map.get(k).push(q); });
  const groups = [...map.values()].filter(g => g.length > 1).map(g => g.slice().sort((a, b) => (a.status === 'disabled') - (b.status === 'disabled') || String(a.updatedAt).localeCompare(String(b.updatedAt))));
  const del = new Set(); groups.forEach(g => g.slice(1).forEach(q => del.add(q.qid)));   // 預設每組留第一題
  return { groups, del };
}
function dupHTML(D) {
  if (!D.groups.length) return '<p class="note">沒有找到重複的題目。</p>';
  return `<p class="note">找到 ${D.groups.length} 組重複。勾選的會被刪除，每組預設保留第一題（可以自己調整，但每組至少要留一題）。</p>
    ${D.groups.map((g, gi) => `<div class="dup"><div class="dup-q">${esc(g[0].question)}</div>${g.map(q => `<label class="dup-r"><input type="checkbox" data-dk="${esc(q.qid)}" ${D.del.has(q.qid) ? 'checked' : ''}> 刪除　<span class="muted small">${esc(split(q.sets).map(id => (qsetById(id) || {}).name).filter(Boolean).join('、') || '（未分組）')}${q.status === 'disabled' ? '・已停用' : ''}${attrText(q) ? '・' + esc(attrText(q)) : ''}</span></label>`).join('')}</div>`).join('')}
    <div class="actions" style="justify-content:flex-start"><button class="btn danger" data-t="dupdel">刪除勾選的 <span id="dupN">${D.del.size}</span> 題</button></div>`;
}
async function deleteDups(btn) {
  const D = BK.dup; if (!D || !D.del.size) return toast('沒有勾選要刪除的題目');
  for (const g of D.groups) if (g.every(q => D.del.has(q.qid))) return toast('有一組全部都被勾選了，每組至少要保留一題');
  if (!confirm(`永久刪除 ${D.del.size} 題重複的題目？\n刪除後無法復原。`)) return;
  H.busy(btn, true, '處理中…');
  try {
    for (const g of D.groups) {   // 先把要刪的題目所屬題組，加到保留的那題
      const keep = g.find(q => !D.del.has(q.qid)), have = new Set(split(keep.sets));
      const want = new Set(); g.filter(q => D.del.has(q.qid)).forEach(q => split(q.sets).forEach(id => { if (!have.has(id) && qsetById(id)) want.add(id); }));
      for (const id of want) await H.apiPost('setMembership', { qids: [keep.qid], add: id });
    }
    const r = await H.apiPost('deleteQuestions', { qids: [...D.del] });
    BK.dup = null; await reload(); H.load(); toast(`已刪除 ${r.deleted} 題`); draw();
  } catch (err) { H.busy(btn, false); toast(err.message); }
}

/* ============================== 匯出 ============================== */
function viewExport() {
  const v = $('#bkView');
  BK.exportSel = BK.exportSel || new Set();
  const sets = H.sortSets(BK.qsets.filter(s => s.status !== 'hidden'));
  v.innerHTML = `<p class="muted">匯出的 JSON（含圖片）可以直接匯入「藝術就是爆炸」「學科卡牌對決」「屎拔拉稀」的題庫編輯器，也可以當備份。</p>
    <h3>選擇要匯出的題組</h3>
    <div class="qs-pick">${sets.map(s => `<label><input type="checkbox" data-xs="${esc(s.id)}" ${BK.exportSel.has(s.id) ? 'checked' : ''}> <span>${esc(s.name)} <small class="muted">${members(s.id).length} 題</small></span></label>`).join('') || '<span class="muted">還沒有題組</span>'}</div>
    <div class="actions" style="justify-content:flex-start"><button class="btn sm" data-x="all">全選</button><button class="btn sm" data-x="none">全不選</button></div>
    <div class="actions"><button class="btn" data-x="tsv">下載試算表（.tsv，不含圖片）</button><button class="btn primary" data-x="json">下載 JSON</button></div>`;
  v.onchange = e => { const id = e.target.dataset.xs; if (id) e.target.checked ? BK.exportSel.add(id) : BK.exportSel.delete(id); };
  v.onclick = async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const a = b.dataset.x;
    if (a === 'all') { sets.forEach(s => BK.exportSel.add(s.id)); return viewExport(); }
    if (a === 'none') { BK.exportSel.clear(); return viewExport(); }
    const ids = sets.filter(s => BK.exportSel.has(s.id)).map(s => s.id);
    if (!ids.length) return toast('請先勾選題組');
    const stamp = new Date().toISOString().slice(0, 10);
    if (a === 'tsv') {
      const lines = ['題目\t正確答案\t錯誤選項1\t錯誤選項2\t錯誤選項3\t解析\t科目\t題組'], cell = x => String(x || '').replace(/[\t\r\n]+/g, ' ');
      ids.forEach(id => { const s = qsetById(id); members(id).forEach(q => { const o = optsOf(q), an = Number(q.answer) || 0, w = o.filter((_, i) => i !== an); lines.push([q.question, o[an], w[0], w[1], w[2], q.explanation, q.subject, s.name].map(cell).join('\t')); }); });
      return download(`共用題庫_${stamp}.tsv`, '﻿' + lines.join('\n'), 'text/tab-separated-values');
    }
    H.busy(b, true, '準備中…');
    try {
      const url = window.HUB_CONFIG.API_URL + '?action=bank&qset=' + encodeURIComponent(ids.join(',')) + '&t=' + Date.now();
      const j = await (await fetch(url)).json();
      if (!j.ok) throw new Error(j.error || '匯出失敗');
      j.bank.subjects.forEach(S => S.lessons.forEach(L => { delete L.qset; delete L.sub; L.questions.forEach(q => delete q.id); }));
      download(`共用題庫_${stamp}.json`, JSON.stringify(j.bank, null, 1));
    } catch (err) { toast(err.message); }
    H.busy(b, false);
  };
}
})();
