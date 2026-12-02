/* 教學遊戲整合網站 — 前端 */
(() => {
'use strict';

/* ============================== 常數 ============================== */
const CFG = window.HUB_CONFIG || {};
const API = (CFG.API_URL || '').trim();
const DEMO = !API;
const CATS = [
  { id: '學科', subjects: ['國文', '英文', '數學', '自然', '社會'] },
  { id: '特需領域', subjects: ['生活管理', '社會技巧', '職業教育', '學習策略'] },
  { id: '休閒', subjects: ['休閒遊戲'] }
];
const SUBS = { 自然: ['生物', '理化'], 社會: ['地理', '歷史', '公民'] };
const GRADE_NAME = { '7': '七年級', '8': '八年級', '9': '九年級' };
const GRADE_SHORT = { '7': '七', '8': '八', '9': '九' };
const DIFFS = ['基礎', '一般', '進階'];
const VERSION_SUBJECTS = ['國文', '英文', '數學'];
const LS = { cache: 'hub_cache_v1', favs: 'hub_favs', pass: 'hub_pass', sgrade: 'hub_student_grade' };
const params = new URLSearchParams(location.search);
const STUDENT = params.get('mode') === 'student';

/* ============================== 狀態 ============================== */
let DB = { games: [], worksheets: [], settings: {}, qsets: [] };
let loadedAt = null, loadError = '';
let PASS = sessionStorage.getItem(LS.pass) || localStorage.getItem(LS.pass) || '';
let FAVS = new Set(readJSON(LS.favs, []));
let SGRADE = STUDENT ? (params.get('grade') || localStorage.getItem(LS.sgrade) || '') : '';
const F = {
  cat: params.get('cat') || 'all', subject: params.get('subject') || '', sub: params.get('sub') || '',
  grades: new Set((params.get('grade') && !STUDENT ? params.get('grade').split(',') : [])),
  tags: new Set(params.get('tag') ? params.get('tag').split(',') : []),
  q: params.get('q') || '', fav: false, sort: 'default'
};
let pendingCount = 0;
let SHOW_TAGS = localStorage.getItem('hub_show_tags') === '1';

/* ============================== 工具 ============================== */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function readJSON(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } }
function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
const split = s => String(s || '').split(/[,，、]/).map(x => x.trim()).filter(Boolean);
const isTeacher = () => !!PASS;
const catOf = subj => (CATS.find(c => c.subjects.includes(subj)) || {}).id || '';
const subjColor = s => `var(--c-${s}, #9ca3af)`;
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
function platformOf(url) {
  if (/claude\.ai/.test(url)) return 'Claude';
  if (/gemini\.google|g\.co\/gemini/.test(url)) return 'Gemini';
  if (/netlify\.app/.test(url)) return 'Netlify';
  if (/^games\//.test(url)) return '本站';
  return '';
}
function normGame(g) {
  return { ...g, _qsets: split(g.qsets), studentVisible: !(g.studentVisible === false || String(g.studentVisible).toUpperCase() === 'FALSE'), _grades: split(g.grades), _tags: split(g.tags) };
}
function qsetNames(g) { return g._qsets.map(id => (DB.qsets.find(s => s.id === id) || { name: '（已移除的題組）' }).name).join('、'); }
function launchURL(g) { return g._qsets.length && /^games\//.test(g.url) ? g.url + (g.url.includes('?') ? '&' : '?') + 'gid=' + encodeURIComponent(g.id) : g.url; }
function driveView(id) { return `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`; }
function driveDownload(id) { return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`; }
function fmtSize(n) { n = Number(n) || 0; return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n ? Math.ceil(n / 1024) + ' KB' : ''; }

/* ============================== 後台連線 ============================== */
async function apiGet(q) {
  const u = API + (API.includes('?') ? '&' : '?') + new URLSearchParams(q).toString();
  const r = await fetch(u, { redirect: 'follow' });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || '讀取失敗');
  return j;
}
async function apiPost(action, data = {}) {
  if (DEMO) throw new Error('示範模式：尚未在 config.js 設定後台網址，無法儲存');
  // 用 text/plain 傳送，避免瀏覽器先送 CORS 預檢（Apps Script 不支援）
  const r = await fetch(API, { method: 'POST', body: JSON.stringify({ action, pass: PASS, ...data }), redirect: 'follow' });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || '操作失敗');
  return j;
}

async function load(force) {
  const cache = readJSON(LS.cache, null);
  if (cache && !force) { setDB(cache.data, cache.at); render(); }
  if (DEMO) {
    setDB({ games: (window.SEED_GAMES || []).map((g, i) => ({ ...g, id: 'demo' + i, status: 'published', createdAt: '2026-11-26T00:00:00Z' })), worksheets: [], settings: {} }, new Date().toISOString());
    render(); return;
  }
  try {
    const j = await apiGet({ action: 'list', t: Date.now() });
    const data = { games: j.games, worksheets: j.worksheets, settings: j.settings, qsets: j.qsets || [] };
    const at = new Date().toISOString();
    writeJSON(LS.cache, { data, at });
    loadError = ''; setDB(data, at);
  } catch (err) {
    loadError = cache ? '無法連線後台，顯示上次的資料' : '無法連線後台：' + err.message;
  }
  render();
  if (isTeacher()) refreshPendingCount();
}
function setDB(data, at) {
  DB = { games: (data.games || []).map(normGame), worksheets: data.worksheets || [], settings: data.settings || {}, qsets: data.qsets || [] };
  loadedAt = at;
}

/* ============================== 篩選 ============================== */
function baseList() {
  return DB.games.filter(g => {
    if (STUDENT) {
      if (!g.studentVisible) return false;
      if (SGRADE && g._grades.length && !g._grades.includes(SGRADE)) return false;
    }
    return true;
  });
}
function matchText(g, q) {
  if (!q) return true;
  const hay = [g.title, g.subject, g.sub, g.unit, g.tags, g.description, g.author].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
function filtered(skipTags) {
  let L = baseList().filter(g => {
    if (F.cat !== 'all' && (g.category || catOf(g.subject)) !== F.cat) return false;
    if (F.subject && g.subject !== F.subject) return false;
    if (F.sub && g.sub !== F.sub) return false;
    if (F.grades.size) {
      const none = F.grades.has('none') && !g._grades.length;
      if (!none && !g._grades.some(x => F.grades.has(x))) return false;
    }
    if (!skipTags && F.tags.size && ![...F.tags].every(t => g._tags.includes(t))) return false;
    if (F.fav && !FAVS.has(g.id)) return false;
    return matchText(g, F.q);
  });
  if (F.sort === 'title') L = L.slice().sort((a, b) => a.title.localeCompare(b.title, 'zh-Hant'));
  if (F.sort === 'new') L = L.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return L;
}
function syncURL() {
  const p = new URLSearchParams();
  if (STUDENT) { p.set('mode', 'student'); if (SGRADE) p.set('grade', SGRADE); }
  if (F.cat !== 'all') p.set('cat', F.cat);
  if (F.subject) p.set('subject', F.subject);
  if (F.sub) p.set('sub', F.sub);
  if (!STUDENT && F.grades.size) p.set('grade', [...F.grades].join(','));
  if (F.tags.size) p.set('tag', [...F.tags].join(','));
  if (F.q) p.set('q', F.q);
  const s = p.toString();
  history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + (location.hash === '#bank' ? '#bank' : ''));
}

/* ============================== 畫面 ============================== */
function render() {
  $('#siteName').textContent = CFG.SITE_NAME || '教學遊戲整合網站';
  document.title = (CFG.SITE_NAME || '教學遊戲整合網站') + (STUDENT ? '｜學生版' : '');
  const badge = $('#modeBadge');
  badge.hidden = !(STUDENT || DEMO || isTeacher());
  badge.textContent = STUDENT ? `學生版${SGRADE ? '・' + GRADE_NAME[SGRADE] : ''}` : DEMO ? '示範模式' : '老師模式';
  renderTop();
  const needGrade = STUDENT && !SGRADE, bank = onBank();
  $('#gradePick').hidden = !needGrade || bank;
  $('#hub').hidden = needGrade || bank;
  $('#bankPage').hidden = !bank;
  if (bank) { if (window.renderBankPage) window.renderBankPage(); }
  else if (!needGrade) { renderCats(); renderFilters(); renderGrid(); }
  $('#foot').innerHTML = [
    DEMO ? '示範模式：資料為內建清單，尚未連接 Google 試算表' : '',
    loadError ? esc(loadError) : '',
    loadedAt && !DEMO ? '資料更新：' + new Date(loadedAt).toLocaleString('zh-TW') : ''
  ].filter(Boolean).join('　・　');
  syncURL();
}

function renderTop() {
  const a = [];
  a.push(`<button class="btn ${F.fav ? 'primary' : ''}" data-act="fav">★ 收藏${FAVS.size ? ' ' + FAVS.size : ''}</button>`);
  if (STUDENT) {
    if (SGRADE) a.push(`<button class="btn" data-act="regrade">切換年級</button>`);
  } else {
    a.push(`<button class="btn" data-act="add">＋ ${isTeacher() ? '新增遊戲' : '投稿遊戲'}</button>`);
    a.push(`<button class="btn" data-act="studentLink">學生版連結</button>`);
    if (isTeacher()) {
      a.push(onBank() ? `<a class="btn primary" href="#">← 遊戲列表</a>` : `<button class="btn" data-act="bank">題庫</button>`);
      a.push(`<button class="btn" data-act="admin">管理${pendingCount ? ` <span class="dot-badge">${pendingCount}</span>` : ''}</button>`);
      a.push(`<button class="btn" data-act="logout">登出</button>`);
    } else a.push(`<button class="btn primary" data-act="login">老師登入</button>`);
  }
  $('#topActions').innerHTML = a.join('');
}

function renderCats() {
  const counts = {}; baseList().forEach(g => { const c = g.category || catOf(g.subject); counts[c] = (counts[c] || 0) + 1; });
  const items = [['all', '全部']].concat(CATS.map(c => [c.id, c.id]));
  $('#cats').innerHTML = items.map(([id, nm]) => `<button data-cat="${esc(id)}" class="${F.cat === id ? 'on' : ''}">${esc(nm)}${id !== 'all' ? ` <small class="muted">${counts[id] || 0}</small>` : ''}</button>`).join('');
}

function renderFilters() {
  const cat = CATS.find(c => c.id === F.cat);
  const subjects = cat ? cat.subjects : CATS.flatMap(c => c.subjects);
  const present = new Set(baseList().map(g => g.subject));
  const subjList = subjects.filter(s => present.has(s));
  $('#subjRow').innerHTML = subjList.length > 1 ? `<span class="lbl">科目</span>` + chip('', '全部', !F.subject, 'subject') + subjList.map(s => chip(s, s, F.subject === s, 'subject')).join('') : '';
  const subs = SUBS[F.subject];
  $('#subRow').innerHTML = subs ? `<span class="lbl">分科</span>` + chip('', '全部', !F.sub, 'sub') + subs.map(s => chip(s, s, F.sub === s, 'sub')).join('') : '';
  $('#gradeRow').innerHTML = STUDENT ? '' : `<span class="lbl">年級</span>` + ['7', '8', '9'].map(g => chip(g, GRADE_NAME[g], F.grades.has(g), 'grade')).join('') + chip('none', '不分年級', F.grades.has('none'), 'grade');
  $('#tagRow').innerHTML = '';   // 標籤不再顯示（資料保留給搜尋用）
  const hasF = F.cat !== 'all' || F.subject || F.sub || F.grades.size || F.tags.size || F.q || F.fav;
  $('#clearF').hidden = !hasF;
  $('#q').value = F.q;
}
function chip(val, label, on, kind) { return `<button class="chip ${on ? 'on' : ''}" data-${kind}="${esc(val)}">${esc(label)}</button>`; }

function renderGrid() {
  const L = filtered();
  $('#count').textContent = `共 ${L.length} 個遊戲`;
  $('#empty').hidden = L.length > 0;
  const wsCount = {}; DB.worksheets.forEach(w => wsCount[w.gameId] = (wsCount[w.gameId] || 0) + 1);
  $('#grid').innerHTML = L.map(g => {
    const grades = g._grades.length ? g._grades.map(x => GRADE_SHORT[x] || x).join('、') + '年級' : '不分年級';
    const plat = platformOf(g.url);
    const nWs = wsCount[g.id] || 0;
    return `<article class="card" style="--sc:${subjColor(g.subject)}">
      <div class="bar"></div>
      ${g.thumbnail ? `<div class="thumb" style="background-image:url('${esc(g.thumbnail)}')"></div>` : ''}
      <button class="fav ${FAVS.has(g.id) ? 'on' : ''}" data-favid="${esc(g.id)}" aria-label="收藏">${FAVS.has(g.id) ? '★' : '☆'}</button>
      <div class="body">
        <h3>${esc(g.title)}</h3>
        <div class="meta">
          <span class="pill subj">${esc(g.subject)}${g.sub ? '・' + esc(g.sub) : ''}</span>
          <span class="pill">${esc(grades)}</span>
          ${g.difficulty ? `<span class="pill">${esc(g.difficulty)}</span>` : ''}
          ${!STUDENT && plat ? `<span class="pill">${esc(plat)}</span>` : ''}
          ${!STUDENT && g._qsets.length ? `<span class="pill qb" title="${esc(qsetNames(g))}">題庫 ${g._qsets.length} 組</span>` : ''}
          ${!STUDENT && isTeacher() && !g.studentVisible ? `<span class="pill off">學生不可見</span>` : ''}
        </div>
        ${g.unit ? `<div class="unit">${esc(g.unit)}</div>` : ''}
        ${g.description ? `<p class="desc">${esc(g.description)}</p>` : ''}
        
        ${!STUDENT && g.author ? `<div class="desc">製作：${esc(g.author)}</div>` : ''}
      </div>
      <div class="foot">
        ${g.url ? `<a class="btn primary" href="${esc(launchURL(g))}" target="_blank" rel="noopener">開始遊戲</a>` : `<span class="pill warn">連結待補</span>`}
        <span class="grow"></span>
        ${!STUDENT && (nWs || isTeacher()) ? `<button class="btn sm" data-ws="${esc(g.id)}">學習單${nWs ? ' ' + nWs : ''}</button>` : ''}
        ${!STUDENT && isTeacher() ? `<button class="btn sm" data-edit="${esc(g.id)}">編輯</button>` : ''}
      </div>
    </article>`;
  }).join('');
}

/* ============================== 事件 ============================== */
document.addEventListener('click', e => {
  const t = e.target.closest('button,[data-act]');
  if (!t) return;
  const d = t.dataset;
  if (d.act) return action(d.act, t);
  if (t.closest('#gradePick') && d.g) { SGRADE = d.g; localStorage.setItem(LS.sgrade, SGRADE); return render(); }
  if (d.cat != null && t.closest('#cats')) { F.cat = d.cat; F.subject = ''; F.sub = ''; return rerender(); }
  if (d.subject != null && t.closest('#subjRow')) { F.subject = d.subject; F.sub = ''; return rerender(); }
  if (d.sub != null && t.closest('#subRow')) { F.sub = d.sub; return rerender(); }
  if (d.grade != null && t.closest('#gradeRow')) { F.grades.has(d.grade) ? F.grades.delete(d.grade) : F.grades.add(d.grade); return rerender(); }
  if (d.tag != null && (t.closest('#tagRow') || t.closest('#grid'))) { F.tags.has(d.tag) ? F.tags.delete(d.tag) : F.tags.add(d.tag); return rerender(); }
  if (d.favid) { FAVS.has(d.favid) ? FAVS.delete(d.favid) : FAVS.add(d.favid); writeJSON(LS.favs, [...FAVS]); return rerender(); }
  if (d.ws) return openWorksheets(d.ws);
  if (d.edit) return openGameForm(DB.games.find(g => g.id === d.edit));
});
function rerender() { renderTop(); renderCats(); renderFilters(); renderGrid(); syncURL(); }
let qT;
$('#q').addEventListener('input', e => { clearTimeout(qT); qT = setTimeout(() => { F.q = e.target.value.trim(); renderFilters(); renderGrid(); syncURL(); }, 150); });
$('#sort').addEventListener('change', e => { F.sort = e.target.value; renderGrid(); });
$('#clearF').addEventListener('click', () => { F.cat = 'all'; F.subject = ''; F.sub = ''; F.grades.clear(); F.tags.clear(); F.q = ''; F.fav = false; rerender(); });
// 對話框：點外面不會關閉；有修改時，按 × 或 Esc 會先確認
let modalDirty = false;
$('#modalBody').addEventListener('input', () => { modalDirty = true; });
function tryCloseModal() { if (modalDirty && !confirm('有尚未儲存的內容，確定要關閉嗎？')) return; closeModal(); }
$('#modalX').addEventListener('click', tryCloseModal);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) tryCloseModal(); });
window.addEventListener('beforeunload', e => { if ((modalDirty && !$('#modal').hidden) || (window.bankDirty && window.bankDirty())) { e.preventDefault(); e.returnValue = ''; } });
// 題庫頁（#bank）
const onBank = () => location.hash === '#bank' && isTeacher() && !STUDENT;
let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  if (lastHash === '#bank' && location.hash !== '#bank' && window.bankDirty && window.bankDirty() && !confirm('題庫有尚未儲存的修改，確定要離開嗎？')) { history.pushState(null, '', '#bank'); return; }
  lastHash = location.hash; render(); window.scrollTo(0, 0);
});

function action(act) {
  switch (act) {
    case 'fav': F.fav = !F.fav; return rerender();
    case 'regrade': SGRADE = ''; localStorage.removeItem(LS.sgrade); return render();
    case 'tags': SHOW_TAGS = !SHOW_TAGS; localStorage.setItem('hub_show_tags', SHOW_TAGS ? '1' : ''); return rerender();
    case 'moreTags': $('#tagRow').dataset.all = $('#tagRow').dataset.all === '1' ? '' : '1'; return renderFilters();
    case 'add': return openGameForm(null);
    case 'login': return openLogin();
    case 'logout': if (window.bankDirty && window.bankDirty() && !confirm('題庫有尚未儲存的修改，確定要登出嗎？')) return; if (location.hash === '#bank') history.replaceState(null, '', location.pathname + location.search); PASS = ''; sessionStorage.removeItem(LS.pass); localStorage.removeItem(LS.pass); pendingCount = 0; toast('已登出'); return render();
    case 'admin': return openAdmin();
    case 'bank': location.hash = 'bank'; return;
    case 'studentLink': return openStudentLink();
  }
}

/* ============================== 對話框 ============================== */
function openModal(html, wide) { modalDirty = false; $('#modalBody').onclick = null; $('#modalBody').innerHTML = html; $('.sheet').classList.toggle('wide', !!wide); $('#modal').hidden = false; const f = $('#modalBody').querySelector('input,select,textarea'); if (f) setTimeout(() => f.focus(), 30); }
function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; modalDirty = false; }
function busy(btn, on, label) { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || '處理中…'; } else if (btn.dataset.l) btn.textContent = btn.dataset.l; }

/* ---------- 登入 ---------- */
function openLogin() {
  openModal(`<h2>老師登入</h2><p class="muted">輸入共用通行碼後，可以直接發布、編輯遊戲、審核投稿與管理題庫。</p>
    <form class="form" id="loginF">
      <label>通行碼<input type="password" name="p" required autocomplete="current-password"></label>
      <div class="checks"><label><input type="checkbox" name="remember"> 在這台裝置記住我</label></div>
      ${DEMO ? '<p class="note warn">示範模式：輸入任何文字即可預覽老師介面，但無法儲存。</p>' : ''}
      <div class="actions"><button class="btn primary" type="submit">登入</button></div>
    </form>`);
  $('#loginF').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('[type=submit]'), p = f.p.value.trim();
    busy(btn, true, '驗證中…');
    try {
      if (!DEMO) { PASS = p; await apiPost('verify'); }
      PASS = p;
      sessionStorage.setItem(LS.pass, p);
      if (f.remember.checked) localStorage.setItem(LS.pass, p);
      closeModal(); toast('已登入老師模式'); render(); refreshPendingCount();
    } catch (err) { PASS = ''; busy(btn, false); toast(err.message); }
  };
}

/* ---------- 學生版連結 ---------- */
function openStudentLink() {
  const base = location.origin + location.pathname;
  const row = (label, url) => `<div class="ws"><div class="nm"><b>${esc(label)}</b><small>${esc(url)}</small></div><button class="btn sm" data-copy="${esc(url)}">複製</button><a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">開啟</a></div>`;
  openModal(`<h2>學生版連結</h2><p class="muted">學生版只會看到開放給學生的遊戲，沒有學習單、投稿與管理功能。</p>
    <div class="ws-list">${row('學生自選年級', base + '?mode=student')}${['7', '8', '9'].map(g => row(GRADE_NAME[g] + '專用', base + '?mode=student&grade=' + g)).join('')}</div>`);
  $('#modalBody').onclick = e => { const b = e.target.closest('[data-copy]'); if (b) navigator.clipboard.writeText(b.dataset.copy).then(() => toast('已複製'), () => toast('複製失敗，請手動選取')); };
}

/* ---------- 新增／編輯遊戲 ---------- */
function openGameForm(g) {
  const edit = !!g;
  g = g || { category: F.cat !== 'all' ? F.cat : '學科', subject: F.subject || '', grades: '', _grades: [], studentVisible: true };
  const allTags = {}; DB.games.forEach(x => x._tags.forEach(t => allTags[t] = (allTags[t] || 0) + 1));
  const topTags = Object.entries(allTags).sort((a, b) => b[1] - a[1]).slice(0, 30).map(x => x[0]);
  openModal(`<h2>${edit ? '編輯遊戲' : isTeacher() ? '新增遊戲' : '投稿遊戲'}</h2>
    ${!edit && !isTeacher() ? '<p class="note">投稿後會先進入待審核，老師通過後才會顯示在網站上。</p>' : ''}
    <form class="form" id="gameF">
      <label>遊戲名稱 *<input type="text" name="title" required maxlength="80" value="${esc(g.title || '')}"></label>
      <label>遊戲連結 *<span class="hint">claude.ai、Gemini、Netlify 等的分享網址；放在本站的遊戲填 games/檔名.html</span>
        <input type="text" name="url" required value="${esc(g.url || '')}" placeholder="https://"></label>
      <div class="two">
        <label>類別<select name="category">${CATS.map(c => `<option ${(g.category || catOf(g.subject)) === c.id ? 'selected' : ''}>${c.id}</option>`).join('')}</select></label>
        <label>科目／領域<select name="subject"></select></label>
      </div>
      <div class="two">
        <label>分科<select name="sub"></select></label>
        <label>難度<select name="difficulty"><option value="">（不指定）</option>${DIFFS.map(d => `<option ${g.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      </div>
      <label>年級<span class="hint">都不勾＝不分年級</span>
        <div class="checks">${['7', '8', '9'].map(x => `<label><input type="checkbox" name="grade" value="${x}" ${g._grades.includes(x) ? 'checked' : ''}> ${GRADE_NAME[x]}</label>`).join('')}</div></label>
      <div class="two">
        <label>學期<select name="semester"><option value="">（不分）</option>${['上', '下'].map(s => `<option ${g.semester === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label>單元<input type="text" name="unit" maxlength="120" value="${esc(g.unit || '')}" placeholder="例：七上 1-4 指數記法與科學記號（翰林）"></label>
      </div>
      <div id="pickerBox"></div>
      <label>簡介<textarea name="description" maxlength="600">${esc(g.description || '')}</textarea></label>
      <div class="two">
        <label>製作者<input type="text" name="author" maxlength="40" value="${esc(g.author || '')}"></label>
        <label>縮圖網址<span class="hint">可留空</span><input type="text" name="thumbnail" value="${esc(g.thumbnail || '')}"></label>
      </div>
      ${isTeacher() ? `<label>使用的題庫（題組）<span class="hint">遊戲要先改造成可讀共用題庫，勾選才有作用；學生在遊戲裡可以自己選要練哪幾組</span>
        <div class="qs-pick" id="qsPick">${DB.qsets.length ? DB.qsets.slice().sort((a, b) => String(a.subject).localeCompare(String(b.subject), 'zh-Hant') || String(a.name).localeCompare(String(b.name), 'zh-Hant')).map(s => `<label data-qsubj="${esc(s.subject)}" data-qsub="${esc(s.sub || '')}"><input type="checkbox" name="qset" value="${esc(s.id)}" ${g._qsets && g._qsets.includes(s.id) ? 'checked' : ''}> <span>${esc(s.name)} <small class="muted">${esc([s.subject, s.sub].filter(Boolean).join('・'))}・${s.count} 題</small></span></label>`).join('') : '<span class="muted">還沒有題組，可在「題庫」建立。</span>'}</div>
        <div class="checks"><label><input type="checkbox" id="qsAll"> 顯示所有科目的題組</label></div></label>` : ''}
      ${isTeacher() ? `<div class="checks"><label><input type="checkbox" name="studentVisible" ${g.studentVisible ? 'checked' : ''}> 學生版可以看到這個遊戲</label></div>` : ''}
      <div class="actions">
        ${edit ? '<button class="btn danger" type="button" id="hideG">隱藏這個遊戲</button><span style="flex:1"></span>' : ''}
        <button class="btn" type="button" id="cancelG">取消</button>
        <button class="btn primary" type="submit">${edit ? '儲存' : isTeacher() ? '新增' : '送出投稿'}</button>
      </div>
    </form>`);
  const f = $('#gameF');
  const fillSubjects = () => {
    const cat = CATS.find(c => c.id === f.category.value);
    f.subject.innerHTML = cat.subjects.map(s => `<option ${g.subject === s ? 'selected' : ''}>${s}</option>`).join('');
    fillSubs();
  };
  const fillSubs = () => {
    const subs = SUBS[f.subject.value] || [];
    f.sub.innerHTML = '<option value="">（無）</option>' + subs.map(s => `<option ${g.sub === s ? 'selected' : ''}>${s}</option>`).join('');
    f.sub.disabled = !subs.length;
    renderPicker();
  };
  const renderPicker = () => {
    const subj = f.subject.value, box = $('#pickerBox');
    const C = (window.CURRICULUM || {})[subj];
    if (!C) { box.innerHTML = ''; return; }
    const grades = () => [...f.querySelectorAll('[name=grade]:checked')].map(x => x.value);
    curriculumPicker(box, subj, { grade: grades()[0], sem: f.semester.value }, p => {
      const label = `${GRADE_SHORT[p.grade]}${p.sem} ${p.unit}（${p.pub}）`;
      f.unit.value = f.unit.value.trim() ? f.unit.value.trim() + '；' + label : label;
      f.semester.value = p.sem;
      const gb = f.querySelector(`[name=grade][value="${p.grade}"]`); if (gb) gb.checked = true;
      toast('已加入單元：' + label);
    });
  };
  const filterQs = () => {
    const all = $('#qsAll'); if (!all) return;
    const subj = f.subject.value, sub = f.sub.value, known = ['國文', '英文', '數學', '自然', '社會'].includes(subj);
    document.querySelectorAll('#qsPick label[data-qsubj]').forEach(l => {
      const ok = all.checked || !known || (l.dataset.qsubj === subj && (!sub || !l.dataset.qsub || l.dataset.qsub === sub)) || l.querySelector('input').checked;
      l.hidden = !ok;
    });
  };
  if ($('#qsAll')) { $('#qsAll').onchange = filterQs; f.sub.addEventListener('change', filterQs); }
  f.category.onchange = () => { g.subject = ''; fillSubjects(); filterQs(); };
  f.subject.onchange = () => { g.sub = ''; fillSubs(); filterQs(); };
  fillSubjects(); filterQs();
  $('#cancelG').onclick = closeModal;
  if (edit) $('#hideG').onclick = async e => {
    if (!confirm(`確定要隱藏「${g.title}」？之後可以在「管理 → 已隱藏」還原。`)) return;
    busy(e.target, true);
    try { await apiPost('setGameStatus', { id: g.id, status: 'hidden' }); closeModal(); toast('已隱藏'); load(true); }
    catch (err) { busy(e.target, false); toast(err.message); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    const game = {
      id: edit ? g.id : '', title: f.title.value.trim(), url: f.url.value.trim(),
      category: f.category.value, subject: f.subject.value, sub: f.sub.value,
      grades: [...f.querySelectorAll('[name=grade]:checked')].map(x => x.value).join(','),
      semester: f.semester.value, unit: f.unit.value.trim(), difficulty: f.difficulty.value,
      tags: g.tags || '', description: f.description.value.trim(),
      author: f.author.value.trim(), thumbnail: f.thumbnail.value.trim(),
      studentVisible: f.studentVisible ? f.studentVisible.checked : true,
      status: edit ? g.status : '',
      qsets: [...f.querySelectorAll('[name=qset]:checked')].map(x => x.value).join(',')
    };
    if (!isTeacher()) delete game.qsets;
    if (!/^(https:\/\/|games\/)/.test(game.url)) return toast('遊戲連結需以 https:// 開頭');
    busy(btn, true);
    try {
      const r = await apiPost('saveGame', { game });
      closeModal();
      toast(r.pending ? '已送出投稿，等待老師審核' : edit ? '已儲存' : '已新增');
      load(true);
    } catch (err) { busy(btn, false); toast(err.message); }
  };
}

/** 課本目錄選單：收合時顯示一個連結，展開後依版本／年級／學期點選單元，onPick({pub, grade, sem, unit, code}) */
function curriculumPicker(box, subj, init, onPick, opts) {
  opts = opts || {};
  const C = (window.CURRICULUM || {})[subj];
  if (!C) { box.innerHTML = ''; return; }
  const pubs = Object.keys(C), cur = (DB.settings.versions || {})[subj] || {};
  const st = { grade: init.grade || '7', sem: init.sem || '上', pub: init.pub || '' };
  if (!st.pub || !C[st.pub]) st.pub = cur[st.grade] && C[cur[st.grade]] ? cur[st.grade] : pubs[0];
  const closed = () => { box.innerHTML = `<button type="button" class="link" data-popen="1">${esc(opts.label || '從課本目錄選單元')}（${esc(subj)}）</button>`; };
  const draw = () => {
    const chs = ((C[st.pub] || {})[st.grade] || {})[st.sem] || [];
    box.innerHTML = `<div class="picker">
      <div class="row">${pubs.map(p => `<button type="button" class="chip ${st.pub === p ? 'on' : ''}" data-pp="${p}">${p}${cur[st.grade] === p ? '（使用中）' : ''}</button>`).join('')}</div>
      <div class="row">${['7', '8', '9'].map(g => `<button type="button" class="chip ${st.grade === g ? 'on' : ''}" data-pg="${g}">${GRADE_NAME[g]}</button>`).join('')}
        ${['上', '下'].map(s => `<button type="button" class="chip ${st.sem === s ? 'on' : ''}" data-ps="${s}">${s}學期</button>`).join('')}</div>
      ${chs.length ? chs.map(([ch, us]) => `<div><div class="ch">${esc(ch)}</div><div class="units">${us.map(u => `<button type="button" class="chip" data-pu="${esc(u)}">${esc(u)}</button>`).join('')}</div></div>`).join('') : '<p class="muted">這一冊還沒有目錄資料。</p>'}
      <button type="button" class="link" data-pclose="1">收起</button></div>`;
  };
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.popen) return draw();
    if (d.pclose) return closed();
    if (d.pp) st.pub = d.pp;
    if (d.pg) { st.grade = d.pg; if (cur[st.grade] && C[cur[st.grade]]) st.pub = cur[st.grade]; }
    if (d.ps) st.sem = d.ps;
    if (d.pu) { onPick({ pub: st.pub, grade: st.grade, sem: st.sem, unit: d.pu, code: d.pu.split(' ')[0] }); return; }
    draw();
  };
  opts.open ? draw() : closed();
}

/* ---------- 學習單 ---------- */
function openWorksheets(gameId) {
  const g = DB.games.find(x => x.id === gameId); if (!g) return;
  const list = DB.worksheets.filter(w => w.gameId === gameId);
  const maxMB = CFG.MAX_FILE_MB || 10;
  openModal(`<h2>學習單｜${esc(g.title)}</h2>
    <div class="ws-list">${list.length ? list.map(w => `<div class="ws" data-wid="${esc(w.id)}">
        <div class="ic">${esc(extOf(w))}</div>
        <div class="nm"><b>${esc(w.title)}</b><small>${[w.uploader ? '提供：' + w.uploader : '', fmtSize(w.size), String(w.createdAt || '').slice(0, 10)].filter(Boolean).map(esc).join('・')}</small></div>
        <button class="btn sm" data-prev="${esc(w.fileId)}">預覽</button>
        <a class="btn sm" href="${driveDownload(w.fileId)}" target="_blank" rel="noopener">下載</a>
        ${isTeacher() ? `<button class="btn sm danger" data-hidews="${esc(w.id)}">移除</button>` : ''}
      </div>`).join('') : '<p class="muted">這個遊戲還沒有學習單。</p>'}</div>
    <iframe class="preview" id="wsPrev" hidden title="學習單預覽" allow="autoplay"></iframe>
    ${isTeacher() ? `<h3>上傳學習單</h3>
    <div class="tabs"><button class="on" data-wt="file">上傳檔案</button><button data-wt="link">貼雲端硬碟連結</button></div>
    <form class="form" id="wsF">
      <label>學習單名稱<input type="text" name="title" maxlength="80" placeholder="例：科學記號練習卷 A"></label>
      <label data-for="file">檔案<span class="hint">PDF、Word、ODT、PPTX、JPG、PNG，${maxMB}MB 以內</span><input type="file" name="file" accept=".pdf,.doc,.docx,.odt,.pptx,.jpg,.jpeg,.png"></label>
      <label data-for="link" hidden>雲端硬碟分享連結<span class="hint">請先把檔案設為「知道連結的任何人都能檢視」</span><input type="text" name="link" placeholder="https://drive.google.com/file/d/…"></label>
      <label>提供者<input type="text" name="uploader" maxlength="40" placeholder="可留空"></label>
      <div class="actions"><button class="btn primary" type="submit">送出</button></div>
    </form>` : ''}`, true);
  let mode = 'file';
  const body = $('#modalBody');
  body.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.prev) { const fr = $('#wsPrev'); fr.hidden = false; fr.src = driveView(b.dataset.prev); fr.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    if (b.dataset.wt) {
      mode = b.dataset.wt;
      body.querySelectorAll('[data-wt]').forEach(x => x.classList.toggle('on', x === b));
      body.querySelector('[data-for=file]').hidden = mode !== 'file';
      body.querySelector('[data-for=link]').hidden = mode !== 'link';
    }
    if (b.dataset.hidews) {
      if (!confirm('確定要移除這份學習單？（檔案仍保留在雲端硬碟）')) return;
      busy(b, true);
      try { await apiPost('setWorksheetStatus', { id: b.dataset.hidews, status: 'hidden' }); toast('已移除'); await load(true); openWorksheets(gameId); }
      catch (err) { busy(b, false); toast(err.message); }
    }
  };
  if ($('#wsF')) $('#wsF').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('[type=submit]');
    try {
      let r;
      if (mode === 'file') {
        const file = f.file.files[0];
        if (!file) return toast('請選擇檔案');
        if (file.size > maxMB * 1048576) return toast(`檔案超過 ${maxMB}MB`);
        busy(btn, true, '上傳中…');
        const data = await toBase64(file);
        r = await apiPost('uploadWorksheet', { gameId, title: f.title.value.trim() || file.name.replace(/\.[^.]+$/, ''), fileName: file.name, mime: file.type || mimeFromName(file.name), data, uploader: f.uploader.value.trim() });
      } else {
        if (!f.link.value.trim()) return toast('請貼上連結');
        busy(btn, true);
        r = await apiPost('addWorksheetLink', { gameId, title: f.title.value.trim(), link: f.link.value.trim(), uploader: f.uploader.value.trim() });
      }
      if (r.warn) alert(r.warn);
      toast(r.pending ? '已送出，等待老師審核' : '已加入學習單');
      await load(true);
      openWorksheets(gameId);
    } catch (err) { busy(btn, false); toast(err.message); }
  };
}
function extOf(w) { if (w.mime === 'link') return '連結'; const m = String(w.fileName || '').match(/\.(\w+)$/); return m ? m[1].toUpperCase().slice(0, 4) : 'FILE'; }
function mimeFromName(n) { const e = (n.split('.').pop() || '').toLowerCase(); return { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', odt: 'application/vnd.oasis.opendocument.text', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[e] || ''; }
function toBase64(file) { return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(new Error('讀取檔案失敗')); r.readAsDataURL(file); }); }

/* ---------- 管理 ---------- */
async function refreshPendingCount() {
  if (DEMO || !isTeacher()) return;
  try {
    const j = await apiPost('adminList');
    pendingCount = j.games.filter(g => g.status === 'pending').length + j.worksheets.filter(w => w.status === 'pending').length;
    renderTop();
  } catch (_) {}
}
async function openAdmin(tab) {
  tab = tab || 'pending';
  openModal('<h2>管理</h2><p class="muted">讀取中…</p>', true);
  let A;
  try { A = DEMO ? { games: DB.games, worksheets: [], settings: DB.settings, log: [] } : await apiPost('adminList'); }
  catch (err) { $('#modalBody').innerHTML = `<h2>管理</h2><p class="note warn">${esc(err.message)}</p>`; return; }
  const gName = id => (A.games.find(g => g.id === id) || {}).title || id;
  const pG = A.games.filter(g => g.status === 'pending'), pW = A.worksheets.filter(w => w.status === 'pending');
  const hG = A.games.filter(g => g.status === 'hidden');
  pendingCount = pG.length + pW.length; renderTop();
  const versions = A.settings.versions || {}, pubs = A.settings.publishers || ['翰林', '南一', '康軒'];
  const tabs = [['pending', `待審核（${pendingCount}）`], ['hidden', `已隱藏（${hG.length}）`], ['versions', '版本設定'], ['log', '操作紀錄']];
  let html = `<h2>管理</h2><div class="tabs">${tabs.map(([k, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  if (tab === 'pending') {
    html += `<h3>投稿的遊戲</h3>` + (pG.length ? `<table><tr><th>名稱</th><th>科目</th><th>連結</th><th></th></tr>${pG.map(g => `<tr><td>${esc(g.title)}<br><small class="muted">${esc(g.description || '')}</small></td><td>${esc(g.subject)}</td><td><a href="${esc(g.url)}" target="_blank" rel="noopener">開啟</a></td>
      <td style="white-space:nowrap"><button class="btn sm accent" data-gs="${esc(g.id)}" data-st="published">通過</button> <button class="btn sm danger" data-gs="${esc(g.id)}" data-st="hidden">退回</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有待審核的遊戲。</p>');
    html += `<h3>投稿的學習單</h3>` + (pW.length ? `<table><tr><th>名稱</th><th>遊戲</th><th>檔案</th><th></th></tr>${pW.map(w => `<tr><td>${esc(w.title)}<br><small class="muted">${esc(w.uploader || '')}</small></td><td>${esc(gName(w.gameId))}</td><td><a href="${driveView(w.fileId)}" target="_blank" rel="noopener">預覽</a></td>
      <td style="white-space:nowrap"><button class="btn sm accent" data-wsid="${esc(w.id)}" data-st="active">通過</button> <button class="btn sm danger" data-wsid="${esc(w.id)}" data-st="hidden">退回</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有待審核的學習單。</p>');
  } else if (tab === 'hidden') {
    html += hG.length ? `<table><tr><th>名稱</th><th>科目</th><th></th></tr>${hG.map(g => `<tr><td>${esc(g.title)}</td><td>${esc(g.subject)}</td><td><button class="btn sm" data-gs="${esc(g.id)}" data-st="published">還原</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有隱藏的遊戲。</p>';
    html += '<p class="note">要永久刪除，請直接到 Google 試算表的 games 工作表刪除該列。</p>';
  } else if (tab === 'versions') {
    html += `<p class="muted">設定各年級目前使用的教材版本。學生版與題庫會依這裡的設定，預設顯示對應版本的單元。</p>
      <table><tr><th>科目</th>${['7', '8', '9'].map(g => `<th>${GRADE_NAME[g]}</th>`).join('')}</tr>
      ${VERSION_SUBJECTS.map(s => `<tr><td>${s}</td>${['7', '8', '9'].map(g => `<td><select data-vs="${s}" data-vg="${g}">${pubs.map(p => `<option ${(versions[s] || {})[g] === p ? 'selected' : ''}>${p}</option>`).join('')}</select></td>`).join('')}</tr>`).join('')}</table>
      <div class="actions"><button class="btn primary" id="saveVer">儲存版本設定</button></div>`;
  } else {
    html += A.log && A.log.length ? `<table><tr><th>時間</th><th>動作</th><th>內容</th><th>老師</th></tr>${A.log.slice().reverse().map(l => `<tr><td>${esc(new Date(l.time).toLocaleString('zh-TW'))}</td><td>${esc(l.action)}</td><td>${esc(l.detail)}</td><td>${l.byTeacher ? '✓' : ''}</td></tr>`).join('')}</table>` : '<p class="muted">沒有紀錄。</p>';
  }
  $('#modalBody').innerHTML = html;
  $('#modalBody').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) return openAdmin(b.dataset.tab);
    try {
      if (b.dataset.gs) { busy(b, true); await apiPost('setGameStatus', { id: b.dataset.gs, status: b.dataset.st }); toast('已更新'); load(true); return openAdmin(tab); }
      if (b.dataset.wsid) { busy(b, true); await apiPost('setWorksheetStatus', { id: b.dataset.wsid, status: b.dataset.st }); toast('已更新'); load(true); return openAdmin(tab); }
      if (b.id === 'saveVer') {
        const v = {};
        $('#modalBody').querySelectorAll('[data-vs]').forEach(s => { (v[s.dataset.vs] = v[s.dataset.vs] || {})[s.dataset.vg] = s.value; });
        busy(b, true); await apiPost('setSetting', { key: 'versions', value: v }); toast('版本設定已儲存'); load(true); busy(b, false);
      }
    } catch (err) { busy(b, false); toast(err.message); }
  };
}

/* ============================== 提供給 bank.js ============================== */
window.HUB = { SUBS, render, $, esc, split, toast, apiPost, openModal, closeModal, busy, curriculumPicker, isTeacher, load: () => load(true),
  get DB() { return DB; }, DEMO, CATS, GRADE_NAME, GRADE_SHORT, DIFFS };

/* ============================== 啟動 ============================== */
if (STUDENT && params.get('grade')) localStorage.setItem(LS.sgrade, params.get('grade'));
render();
load();
})();
