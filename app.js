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
const SUBJ_ORDER = ['國文', '英文', '數學', '自然', '社會'];   // 一律照這個順序排列
const NEW_DAYS = 14;                                           // 幾天內新增的遊戲標示「新」
const GRADE_NAME = { '7': '七年級', '8': '八年級', '9': '九年級' };
const GRADE_SHORT = { '7': '七', '8': '八', '9': '九' };
const DIFFS = ['基礎', '一般', '進階'];
const VERSION_SUBJECTS = ['國文', '英文', '數學'];
const LS = { cache: 'hub_cache_v1', favs: 'hub_favs', pass: 'hub_pass', sgrade: 'hub_student_grade' };
const params = new URLSearchParams(location.search);
const STUDENT = params.get('mode') === 'student';

/* ============================== 狀態 ============================== */
let DB = { games: [], worksheets: [], settings: {}, qsets: [], notes: [] };
let REORDER = false;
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
const gCat = g => g.category || catOf(g._subjects[0]) || (g._all ? '學科' : '');
const subjMatch = (g, s) => g._subjects.includes(s) || (g._all && SUBJ_ORDER.includes(s));
const isNewGame = g => g.createdAt && Date.now() - new Date(g.createdAt).getTime() < NEW_DAYS * 86400000;
/* 題組排序：科目（國英數自社）→ 分科 → 年級 → 學期 → 課次（數字） → 版本 → 名稱 */
const cn = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function cnNum(t) { t = String(t); if (t === '十') return 10; if (t.length === 2 && t[0] === '十') return 10 + cn[t[1]]; if (t.length === 2 && t[1] === '十') return cn[t[0]] * 10; if (t.length === 3) return cn[t[0]] * 10 + cn[t[2]]; return cn[t] || 0; }
function unitKey(s) {
  s = String(s || '').replace(/第([一二三四五六七八九十]+)/g, (_, c) => '第' + cnNum(c));
  const m = s.match(/(\d+)\s*[-－–.]\s*(\d+)/) || s.match(/(\d+)/);
  return m ? [Number(m[1]), Number(m[2] || 0)] : [9999, 0];
}
const subjRank = x => { const i = SUBJ_ORDER.indexOf(x); return i < 0 ? 50 : i; };
function qsetCmp(a, b) {
  const sb = x => (SUBS[x.subject] || []).indexOf(x.sub);
  const ua = unitKey(a.unit || a.name), ub = unitKey(b.unit || b.name);
  return ((a.status === 'hidden') - (b.status === 'hidden')) || subjRank(a.subject) - subjRank(b.subject) || String(a.subject || '').localeCompare(String(b.subject || ''), 'zh-Hant')
    || (sb(a) < 0 ? 99 : sb(a)) - (sb(b) < 0 ? 99 : sb(b)) || (Number(a.grade) || 99) - (Number(b.grade) || 99)
    || ({ 上: 1, 下: 2 }[a.semester] || 9) - ({ 上: 1, 下: 2 }[b.semester] || 9) || ua[0] - ub[0] || ua[1] - ub[1]
    || String(a.version || '').localeCompare(String(b.version || ''), 'zh-Hant') || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant', { numeric: true });
}
const sortSets = list => list.slice().sort(qsetCmp);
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
  const subs = split(g.subject), qs = split(g.qsets), o = g.order === '' || g.order == null ? NaN : Number(g.order);
  return { ...g, _qsets: qs, studentVisible: !(g.studentVisible === false || String(g.studentVisible).toUpperCase() === 'FALSE'), _grades: split(g.grades), _tags: split(g.tags),
    _subjects: subs, _all: subs.includes('全科'), _bank: String(g.bank).toUpperCase() === 'TRUE' || qs.length > 0, _order: isNaN(o) ? Infinity : o };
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
    setDB({ games: (window.SEED_GAMES || []).map((g, i) => ({ ...g, id: 'demo' + i, status: 'published', createdAt: '2026-11-26T00:00:00Z' })), worksheets: [], settings: {}, notes: [] }, new Date().toISOString());
    render(); return;
  }
  try {
    const j = await apiGet({ action: 'list', t: Date.now() });
    const data = { games: j.games, worksheets: j.worksheets, settings: j.settings, qsets: j.qsets || [], notes: j.notes || [] };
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
  DB = { games: (data.games || []).map(normGame), worksheets: data.worksheets || [], settings: data.settings || {}, qsets: data.qsets || [], notes: data.notes || [] };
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
  const hay = [g.title, g.subject, g._all ? '全科 國文 英文 數學 自然 社會' : '', g.sub, g.unit, g.tags, g.description, g.author].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
function filtered(skipTags) {
  let L = baseList().filter(g => {
    if (F.cat !== 'all' && gCat(g) !== F.cat) return false;
    if (F.subject && !subjMatch(g, F.subject)) return false;
    if (F.sub && !(g.sub === F.sub || (!g.sub && (g._all || g._subjects.length > 1)))) return false;
    if (F.grades.size) {
      const none = F.grades.has('none') && !g._grades.length;
      if (!none && !g._grades.some(x => F.grades.has(x))) return false;
    }
    if (!skipTags && F.tags.size && ![...F.tags].every(t => g._tags.includes(t))) return false;
    if (F.fav && !FAVS.has(g.id)) return false;
    return matchText(g, F.q);
  });
  if (F.sort === 'default') L = L.map((g, i) => [g, i]).sort((a, b) => (a[0]._order - b[0]._order) || (a[1] - b[1])).map(x => x[0]);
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
  history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + (location.hash === '#bank' || location.hash === '#tools' ? location.hash : ''));
}

/* ============================== 畫面 ============================== */
/* ---------- 學生版首頁公告 ---------- */
const annKey = a => 'ann-closed:' + a.id + ':' + a.text.length + ':' + a.text.slice(0, 8);
function todayStr() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function activeAnns() {
  return (DB.settings.announcements || []).filter(a => a && a.on !== false && a.text && (!a.until || a.until >= todayStr()) &&
    (!(a.grades || []).length || (SGRADE && a.grades.includes(SGRADE))));
}
function renderAnn(hide) {
  const box = $('#annBox'); if (!box) return;
  let list = (STUDENT && !hide) ? activeAnns() : [];
  list = list.filter(a => { try { return !localStorage.getItem(annKey(a)); } catch (_) { return true; } });
  box.innerHTML = list.map(a => `<div class="ann" role="note"><span class="ann-i" aria-hidden="true">📢</span><div class="ann-t">${esc(a.text)}</div><button class="ann-x" data-annx="${esc(a.id)}" aria-label="關閉公告">✕</button></div>`).join('');
  box.onclick = e => { const b = e.target.closest('[data-annx]'); if (!b) return; const a = list.find(x => x.id === b.dataset.annx); try { if (a) localStorage.setItem(annKey(a), '1'); } catch (_) {} renderAnn(hide); };
}
function render() {
  $('#siteName').textContent = CFG.SITE_NAME || '教學遊戲整合網站';
  document.title = (CFG.SITE_NAME || '教學遊戲整合網站') + (STUDENT ? '｜學生版' : '');
  const badge = $('#modeBadge');
  badge.hidden = !(STUDENT || DEMO || isTeacher());
  badge.textContent = STUDENT ? `學生版${SGRADE ? '・' + GRADE_NAME[SGRADE] : ''}` : DEMO ? '示範模式' : '老師模式';
  renderTop();
  if (STUDENT && window.pwaSet) window.pwaSet(SGRADE);
  const needGrade = STUDENT && !SGRADE, bank = onBank(), tools = onTools();
  $('#gradePick').hidden = !needGrade || bank || tools;
  $('#hub').hidden = needGrade || bank || tools;
  $('#bankPage').hidden = !bank;
  $('#toolsPage').hidden = !tools;
  renderAnn(bank || tools);
  if (bank) { if (window.renderBankPage) window.renderBankPage(); }
  else if (tools) { if (window.renderToolsPage) window.renderToolsPage(); }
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
    a.push(onTools() ? `<a class="btn primary" href="#">← 遊戲列表</a>` : `<button class="btn" data-act="tools">工具箱</button>`);
    if (isTeacher()) {
      a.push(onBank() ? `<a class="btn primary" href="#">← 遊戲列表</a>` : `<button class="btn" data-act="bank">題庫</button>`);
      a.push(`<button class="btn" data-act="admin">管理${pendingCount ? ` <span class="dot-badge">${pendingCount}</span>` : ''}</button>`);
      a.push(`<button class="btn" data-act="logout">登出</button>`);
    } else a.push(`<button class="btn primary" data-act="login">老師登入</button>`);
  }
  $('#topActions').innerHTML = a.join('');
}

function renderCats() {
  const counts = {}; baseList().forEach(g => { const c = gCat(g); counts[c] = (counts[c] || 0) + 1; });
  const items = [['all', '全部']].concat(CATS.map(c => [c.id, c.id]));
  $('#cats').innerHTML = items.map(([id, nm]) => `<button data-cat="${esc(id)}" class="${F.cat === id ? 'on' : ''}">${esc(nm)}${id !== 'all' ? ` <small class="muted">${counts[id] || 0}</small>` : ''}</button>`).join('');
}

function renderFilters() {
  const cat = CATS.find(c => c.id === F.cat);
  const subjects = cat ? cat.subjects : CATS.flatMap(c => c.subjects);
  const present = new Set(); baseList().forEach(g => { g._subjects.forEach(x => present.add(x)); if (g._all) SUBJ_ORDER.forEach(x => present.add(x)); });
  const subjList = subjects.filter(s => present.has(s));
  $('#subjRow').innerHTML = subjList.length > 1 ? `<span class="lbl">科目</span>` + chip('', '全部', !F.subject, 'subject') + subjList.map(s => chip(s, s, F.subject === s, 'subject')).join('') : '';
  const subs = SUBS[F.subject];
  $('#subRow').innerHTML = subs ? `<span class="lbl">分科</span>` + chip('', '全部', !F.sub, 'sub') + subs.map(s => chip(s, s, F.sub === s, 'sub')).join('') : '';
  $('#gradeRow').innerHTML = STUDENT ? '' : `<span class="lbl">年級</span>` + ['7', '8', '9'].map(g => chip(g, GRADE_NAME[g], F.grades.has(g), 'grade')).join('') + chip('none', '不分年級', F.grades.has('none'), 'grade');
  $('#tagRow').innerHTML = '';   // 標籤不再顯示（資料保留給搜尋用）
  const hasF = F.cat !== 'all' || F.subject || F.sub || F.grades.size || F.tags.size || F.q || F.fav;
  $('#clearF').hidden = !hasF;
  $('#reorderBtn').hidden = !(isTeacher() && !STUDENT && F.sort === 'default');
  $('#reorderBtn').textContent = REORDER ? '完成排序' : '調整順序';
  $('#q').value = F.q;
}
function chip(val, label, on, kind) { return `<button class="chip ${on ? 'on' : ''}" data-${kind}="${esc(val)}">${esc(label)}</button>`; }

function renderGrid() {
  const L = filtered();
  $('#count').textContent = `共 ${L.length} 個遊戲`;
  $('#empty').hidden = L.length > 0;
  $('#grid').classList.toggle('reo', REORDER && isTeacher() && !STUDENT && F.sort === 'default');
  if (REORDER && isTeacher() && !STUDENT && F.sort === 'default') {   // 排序模式：精簡清單，按住 ⠿ 拖曳
    $('#grid').innerHTML = `<p class="note reo-tip">按住左邊的 ⠿ 上下拖曳；長距離可以用「移到最前／最後」。只會調整目前篩選出來的這些遊戲之間的順序。</p>` +
      L.map((g, i) => `<div class="reo-row" data-rid="${esc(g.id)}" style="--sc:${subjColor(g._subjects.find(x => x !== '全科') || '')}">
        <span class="reo-h" data-handle="1" title="按住拖曳">⠿</span><span class="reo-n">${i + 1}</span>
        <span class="reo-t">${esc(g.title)}<small class="muted">${esc(g._all ? '全科' : g._subjects.join('・'))}</small></span>
        <button class="btn sm" data-mvto="first" data-id="${esc(g.id)}" title="移到最前">⤒</button><button class="btn sm" data-mv="-1" data-id="${esc(g.id)}" title="往前">↑</button><button class="btn sm" data-mv="1" data-id="${esc(g.id)}" title="往後">↓</button><button class="btn sm" data-mvto="last" data-id="${esc(g.id)}" title="移到最後">⤓</button></div>`).join('');
    return;
  }
  const wsCount = {}; DB.worksheets.forEach(w => wsCount[w.gameId] = (wsCount[w.gameId] || 0) + 1);
  $('#grid').innerHTML = L.map(g => {
    const grades = g._grades.length ? g._grades.map(x => GRADE_SHORT[x] || x).join('、') + '年級' : '不分年級';
    const plat = platformOf(g.url);
    const nWs = wsCount[g.id] || 0;
    const subjLabel = g._all ? '全科' : g._subjects.join('・'), oneSub = !g._all && g._subjects.length === 1;
    const reo = REORDER && isTeacher() && !STUDENT && F.sort === 'default';
    return `<article class="card" style="--sc:${subjColor(g._subjects.find(x => x !== '全科') || '')}">
      <div class="bar"></div>
      ${g.thumbnail ? `<div class="thumb" style="background-image:url('${esc(g.thumbnail)}')"></div>` : ''}
      <button class="fav ${FAVS.has(g.id) ? 'on' : ''}" data-favid="${esc(g.id)}" aria-label="收藏">${FAVS.has(g.id) ? '★' : '☆'}</button>
      <div class="body">
        <h3>${esc(g.title)}</h3>
        <div class="meta">
          <span class="pill subj">${esc(subjLabel)}${g.sub && oneSub ? '・' + esc(g.sub) : ''}</span>
          <span class="pill">${esc(grades)}</span>
          ${g.difficulty ? `<span class="pill">${esc(g.difficulty)}</span>` : ''}
          ${!STUDENT && plat ? `<span class="pill">${esc(plat)}</span>` : ''}
          ${!STUDENT && g._qsets.length ? `<span class="pill qb" title="${esc(qsetNames(g))}">題庫 ${g._qsets.length} 組${g.diffs ? '・' + esc(split(g.diffs).join('/')) : ''}</span>` : ''}
          ${!STUDENT && isTeacher() && g._bank && !g._qsets.length ? `<span class="pill qb0" title="這個遊戲可以共用題庫，但還沒指定題組">可用題庫・未指定</span>` : ''}
          ${!STUDENT && isTeacher() && !g.studentVisible ? `<span class="pill off">學生不可見</span>` : ''}
        </div>
        ${g.unit ? `<div class="unit">${esc(g.unit)}</div>` : ''}
        ${g.description ? `<p class="desc">${esc(g.description)}</p>` : ''}
        
        ${!STUDENT && g.author ? `<div class="desc">製作：${esc(g.author)}</div>` : ''}
      </div>
      <div class="foot">
        ${g.url ? `<a class="btn primary" href="${esc(launchURL(g))}" target="_blank" rel="noopener">開始遊戲</a>` : `<span class="pill warn">連結待補</span>`}
        <span class="grow"></span>
        ${reo ? `<button class="btn sm" data-mv="-1" data-id="${esc(g.id)}">◀ 前移</button><button class="btn sm" data-mv="1" data-id="${esc(g.id)}">後移 ▶</button>` : `
        ${!STUDENT && (nWs || isTeacher()) ? `<button class="btn sm" data-ws="${esc(g.id)}">學習單${nWs ? ' ' + nWs : ''}</button>` : ''}
        ${!STUDENT && isTeacher() ? `<button class="btn sm" data-edit="${esc(g.id)}">編輯</button>` : ''}`}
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
  if (d.mv) return moveGame(d.id, Number(d.mv));
  if (d.mvto) return moveTo(d.id, d.mvto);
  if (d.ws) return openWorksheets(d.ws);
  if (d.edit) return openGameForm(DB.games.find(g => g.id === d.edit));
});
function rerender() { renderTop(); renderCats(); renderFilters(); renderGrid(); syncURL(); }
let qT;
$('#q').addEventListener('input', e => { clearTimeout(qT); qT = setTimeout(() => { F.q = e.target.value.trim(); renderFilters(); renderGrid(); syncURL(); }, 150); });
$('#sort').addEventListener('change', e => { F.sort = e.target.value; if (F.sort !== 'default') REORDER = false; renderFilters(); renderGrid(); });
$('#reorderBtn').addEventListener('click', () => { REORDER = !REORDER; renderFilters(); renderGrid(); if (REORDER) toast('按住 ⠿ 拖曳，或用箭頭調整順序；順序會存起來，所有人看到的都一樣', 4000); });
/** 老師調整遊戲順序：和目前畫面上相鄰的那一個互換，並重新編號存回後台 */
/** 把目前篩選出來的遊戲排成 ids 的順序（其他遊戲位置不動），並存到後台 */
async function applyOrder(ids) {
  const G = DB.games.map((g, k) => [g, k]).sort((a, b) => (a[0]._order - b[0]._order) || (a[1] - b[1])).map(x => x[0]);
  const want = new Set(ids), slots = []; G.forEach((g, k) => { if (want.has(g.id)) slots.push(k); });
  const byId = Object.fromEntries(G.map(g => [g.id, g]));
  slots.forEach((k, n) => { G[k] = byId[ids[n]]; });
  const orders = [];
  G.forEach((g, k) => { const o = (k + 1) * 10; if (g._order !== o) { orders.push({ id: g.id, order: o }); g._order = o; g.order = String(o); } });
  renderGrid();
  if (!orders.length) return;
  try { await apiPost('setOrders', { sheet: 'games', orders }); toast('順序已儲存', 1200); } catch (err) { toast(err.message); load(true); }
}
function moveTo(id, where) { const ids = filtered().map(g => g.id).filter(x => x !== id); where === 'first' ? ids.unshift(id) : ids.push(id); applyOrder(ids); }
// 拖曳（滑鼠、手指、觸控筆都可以）
(function () {
  let drag = null;
  const rows = () => [...$('#grid').querySelectorAll('.reo-row')];
  $('#grid').addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-handle]'); if (!h) return;
    e.preventDefault();
    const row = h.closest('.reo-row'), r = row.getBoundingClientRect();
    const ghost = row.cloneNode(true); ghost.classList.add('reo-ghost'); ghost.style.width = r.width + 'px'; ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px';
    document.body.appendChild(ghost); row.classList.add('reo-ph');
    drag = { row, ghost, dy: e.clientY - r.top, before: rows().map(x => x.dataset.rid).join(), y: e.clientY };
    h.setPointerCapture && h.setPointerCapture(e.pointerId);
  });
  const step = () => {   // 靠近畫面上下緣時自動捲動
    if (!drag) return;
    const m = 70, y = drag.y, H = window.innerHeight;
    const v = y < m ? -(m - y) / 3 : y > H - m ? (y - (H - m)) / 3 : 0;
    if (v) { window.scrollBy(0, v); place(); }
    drag.raf = requestAnimationFrame(step);
  };
  const place = () => {
    drag.ghost.style.top = (drag.y - drag.dy) + 'px';
    const list = rows().filter(x => x !== drag.row);
    let target = null;
    for (const x of list) { const b = x.getBoundingClientRect(); if (drag.y < b.top + b.height / 2) { target = x; break; } }
    const grid = $('#grid');
    if (target) { if (drag.row.nextElementSibling !== target) grid.insertBefore(drag.row, target); }
    else if (grid.lastElementChild !== drag.row) grid.appendChild(drag.row);
  };
  document.addEventListener('pointermove', e => { if (!drag) return; e.preventDefault(); drag.y = e.clientY; if (!drag.raf) drag.raf = requestAnimationFrame(step); place(); }, { passive: false });
  const end = () => {
    if (!drag) return;
    cancelAnimationFrame(drag.raf); drag.ghost.remove(); drag.row.classList.remove('reo-ph');
    const ids = rows().map(x => x.dataset.rid), changed = ids.join() !== drag.before; drag = null;
    if (changed) applyOrder(ids);
  };
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
})();
async function moveGame(id, dir) {
  const L = filtered(), i = L.findIndex(g => g.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= L.length) return toast(dir < 0 ? '已經是第一個了' : '已經是最後一個了');
  const G = DB.games.map((g, k) => [g, k]).sort((a, b) => (a[0]._order - b[0]._order) || (a[1] - b[1])).map(x => x[0]);
  const a = G.findIndex(g => g.id === id), b = G.findIndex(g => g.id === L[j].id);
  [G[a], G[b]] = [G[b], G[a]];
  const orders = [];
  G.forEach((g, k) => { const o = (k + 1) * 10; if (g._order !== o) { orders.push({ id: g.id, order: o }); g._order = o; g.order = String(o); } });
  renderGrid();
  try { await apiPost('setOrders', { sheet: 'games', orders }); } catch (err) { toast(err.message); load(true); }
}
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
const onTools = () => location.hash === '#tools' && !STUDENT;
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
    case 'tools': location.hash = 'tools'; return;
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
function studentLinks() {
  const base = location.origin + location.pathname;
  return [{ label: '學生自選年級', url: base + '?mode=student' }].concat(['7', '8', '9'].map(g => ({ label: GRADE_NAME[g] + '專用', url: base + '?mode=student&grade=' + g })));
}
function openStudentLink() {
  const L = studentLinks();
  const row = (it, i) => `<div class="ws"><div class="nm"><b>${esc(it.label)}</b><small>${esc(it.url)}</small></div><button class="btn sm" data-copy="${esc(it.url)}">複製</button><button class="btn sm" data-qr="${i}">QR</button><a class="btn sm" href="${esc(it.url)}" target="_blank" rel="noopener">開啟</a></div>`;
  openModal(`<h2>學生版連結</h2><p class="muted">學生版只會看到開放給學生的遊戲，沒有學習單、投稿與管理功能。</p>
    <div class="ws-list">${L.map(row).join('')}</div>
    <div class="actions" style="justify-content:flex-start"><button class="btn primary" data-qr="all">產生全部 QR code（可列印）</button></div>`);
  $('#modalBody').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.copy) return navigator.clipboard.writeText(b.dataset.copy).then(() => toast('已複製'), () => toast('複製失敗，請手動選取'));
    if (b.dataset.qr) openQR(b.dataset.qr === 'all' ? L : [L[+b.dataset.qr]], L);
  };
}
function openQR(items, back) {
  if (!window.makeQR) return toast('QR code 元件沒有載入');
  const many = items.length > 1;
  openModal(`<h2>學生版 QR code</h2><p class="muted noprint">學生用手機相機掃描就能直接進入學生版。可以按「列印」貼在教室，或下載圖片放進簡報。</p>
    <div class="qr-grid ${many ? '' : 'one'}">${items.map((it, i) => `<figure class="qr"><div data-qrbox="${i}"></div><figcaption><b>${esc(it.label)}</b><small>${esc(it.url)}</small></figcaption><button class="btn sm noprint" data-qrdl="${i}">下載圖片</button></figure>`).join('')}</div>
    <div class="actions noprint"><button class="btn" data-qrback="1">← 返回</button><button class="btn primary" data-qrprint="1">列印</button></div>`, true);
  const body = $('#modalBody'), cv = [];
  items.forEach((it, i) => { const c = window.makeQR(it.url, many ? 6 : 9); cv[i] = c; body.querySelector(`[data-qrbox="${i}"]`).appendChild(c); });
  body.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.qrback) return openStudentLink();
    if (b.dataset.qrdl) cv[+b.dataset.qrdl].toBlob(bl => { const a = document.createElement('a'); a.href = URL.createObjectURL(bl); a.download = `QR_${items[+b.dataset.qrdl].label}.png`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800); });
    if (b.dataset.qrprint) { document.body.classList.add('print-qr'); const off = () => { document.body.classList.remove('print-qr'); window.removeEventListener('afterprint', off); }; window.addEventListener('afterprint', off); setTimeout(() => window.print(), 50); setTimeout(off, 60000); }
  };
}

/* ---------- 新增／編輯遊戲 ---------- */
function openGameForm(g) {
  const edit = !!g;
  g = g || { category: F.cat !== 'all' ? F.cat : '學科', subject: F.subject || '', grades: '', _grades: [], studentVisible: true };
  if (!g._subjects) g = normGame(g);
  const allTags = {}; DB.games.forEach(x => x._tags.forEach(t => allTags[t] = (allTags[t] || 0) + 1));
  const topTags = Object.entries(allTags).sort((a, b) => b[1] - a[1]).slice(0, 30).map(x => x[0]);
  openModal(`<h2>${edit ? '編輯遊戲' : isTeacher() ? '新增遊戲' : '投稿遊戲'}</h2>
    ${!edit && !isTeacher() ? '<p class="note">投稿後會先進入待審核，老師通過後才會顯示在網站上。</p>' : ''}
    <form class="form" id="gameF">
      <label>遊戲名稱 *<input type="text" name="title" required maxlength="80" value="${esc(g.title || '')}"></label>
      <label>遊戲連結 *<span class="hint">claude.ai、Gemini、Netlify 等的分享網址；放在本站的遊戲填 games/檔名.html</span>
        <input type="text" name="url" required value="${esc(g.url || '')}" placeholder="https://"></label>
      <div class="two">
        <label>類別<select name="category">${CATS.map(c => `<option ${gCat(g) === c.id ? 'selected' : ''}>${c.id}</option>`).join('')}</select></label>
        <label>科目／領域<span class="hint">可以複選，例如英文＋數學；「全科」＝所有學科都會出現</span><div class="checks" id="subjBox"></div></label>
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
      ${isTeacher() ? `<div class="checks"><label><input type="checkbox" name="bank" ${g._bank ? 'checked' : ''}> 這個遊戲可以共用題庫<span class="hint">　勾選後才會出現題組選項（遊戲要先改造成可讀共用題庫）</span></label></div>
      <div id="qsWrap" ${g._bank ? '' : 'hidden'}><label>使用的題庫（題組）<span class="hint">勾選的題組會成為遊戲裡的課別；學生在遊戲裡可以自己選要練哪幾組</span>
        <div class="qs-pick" id="qsPick">${DB.qsets.length ? sortSets(DB.qsets).map(s => `<label data-qsubj="${esc(s.subject)}" data-qsub="${esc(s.sub || '')}"><input type="checkbox" name="qset" value="${esc(s.id)}" ${g._qsets && g._qsets.includes(s.id) ? 'checked' : ''}> <span>${esc(s.name)} <small class="muted">${esc([s.subject, s.sub].filter(Boolean).join('・'))}・${s.count} 題</small></span></label>`).join('') : '<span class="muted">還沒有題組，可在「題庫」建立。</span>'}</div>
        <div class="checks"><label><input type="checkbox" id="qsAll"> 顯示所有科目的題組</label></div></label>
        <label>出題難度<span class="hint">都不勾＝全部難度。某個題組符合的題目不到 5 題時，那個題組會改出全部題目</span>
          <div class="checks">${DIFFS.map(d => `<label><input type="checkbox" name="diffs" value="${d}" ${split(g.diffs).includes(d) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
          <small class="muted" id="dcInfo"></small></label></div>` : ''}
      ${isTeacher() ? `<div class="checks"><label><input type="checkbox" name="studentVisible" ${g.studentVisible ? 'checked' : ''}> 學生版可以看到這個遊戲</label></div>` : ''}
      <div class="actions">
        ${edit && isTeacher() ? '<button class="btn danger" type="button" id="hideG">隱藏</button><button class="btn danger" type="button" id="delG">永久刪除</button><span style="flex:1"></span>' : ''}
        <button class="btn" type="button" id="cancelG">取消</button>
        <button class="btn primary" type="submit">${edit ? '儲存' : isTeacher() ? '新增' : '送出投稿'}</button>
      </div>
    </form>`);
  const f = $('#gameF');
  const subjOf = () => [...f.querySelectorAll('[name=subj]:checked')].map(x => x.value);
  const oneSubj = () => { const a = subjOf(); return a.length === 1 ? a[0] : ''; };
  const fillSubjects = () => {
    const cat = CATS.find(c => c.id === f.category.value), cur = new Set(split(g.subject));
    const list = cat.subjects.concat(cat.id === '學科' ? ['全科'] : []);
    $('#subjBox').innerHTML = list.map(x => `<label><input type="checkbox" name="subj" value="${esc(x)}" ${cur.has(x) || (!cur.size && list.length === 1) ? 'checked' : ''}> ${esc(x)}</label>`).join('');
    fillSubs();
  };
  const fillSubs = () => {
    const subs = SUBS[oneSubj()] || [];
    f.sub.innerHTML = '<option value="">（無）</option>' + subs.map(s => `<option ${g.sub === s ? 'selected' : ''}>${s}</option>`).join('');
    f.sub.disabled = !subs.length;
    renderPicker();
  };
  const renderPicker = () => {
    const subj = oneSubj(), box = $('#pickerBox');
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
    const sel = subjOf(), sub = f.sub.value, known = sel.some(x => SUBJ_ORDER.includes(x)), allS = sel.includes('全科');
    document.querySelectorAll('#qsPick label[data-qsubj]').forEach(l => {
      const ok = all.checked || !known || ((allS || sel.includes(l.dataset.qsubj)) && (!sub || !l.dataset.qsub || l.dataset.qsub === sub)) || l.querySelector('input').checked;
      l.hidden = !ok;
    });
  };
  if ($('#qsAll')) { $('#qsAll').onchange = filterQs; f.sub.addEventListener('change', filterQs); }
  f.category.onchange = () => { g.subject = ''; g._subjects = []; fillSubjects(); filterQs(); };
  $('#subjBox').onchange = e => {
    const t = e.target; if (t.name !== 'subj') return;
    if (t.value === '全科' && t.checked) f.querySelectorAll('[name=subj]').forEach(x => { if (x !== t) x.checked = false; });
    else if (t.checked) { const a = f.querySelector('[name=subj][value="全科"]'); if (a) a.checked = false; }
    g.sub = ''; fillSubs(); filterQs();
  };
  if (f.bank) f.bank.onchange = () => { $('#qsWrap').hidden = !f.bank.checked; };
  const dcInfo = () => {   // 顯示勾選的題組裡各難度有幾題
    const el = $('#dcInfo'); if (!el) return;
    const ids = [...f.querySelectorAll('[name=qset]:checked')].map(x => x.value), want = [...f.querySelectorAll('[name=diffs]:checked')].map(x => x.value);
    if (!ids.length) { el.textContent = ''; return; }
    const tot = {}; ids.forEach(id => { const s = DB.qsets.find(x => x.id === id); Object.entries((s && s.dc) || {}).forEach(([k, n]) => tot[k] = (tot[k] || 0) + n); });
    const few = want.length ? ids.map(id => DB.qsets.find(x => x.id === id)).filter(s => s && want.reduce((a, d) => a + ((s.dc || {})[d] || 0), 0) < 5) : [];
    el.textContent = '勾選的題組：' + ([...DIFFS, '未分'].filter(k => tot[k]).map(k => `${k === '未分' ? '未分難度' : k} ${tot[k]} 題`).join('、') || '沒有題目') +
      (few.length ? `。⚠ ${few.map(s => s.name).join('、')} 符合難度的題目不到 5 題，會出全部題目` : '');
  };
  f.addEventListener('change', e => { if (e.target.name === 'qset' || e.target.name === 'diffs') dcInfo(); });
  dcInfo();
  fillSubjects(); filterQs();
  $('#cancelG').onclick = closeModal;
  if (edit && isTeacher()) {
    $('#hideG').onclick = async e => {
      if (!confirm(`確定要隱藏「${g.title}」？之後可以在「管理 → 已隱藏」還原。`)) return;
      busy(e.target, true);
      try { await apiPost('setGameStatus', { id: g.id, status: 'hidden' }); closeModal(); toast('已隱藏'); load(true); }
      catch (err) { busy(e.target, false); toast(err.message); }
    };
    $('#delG').onclick = e => deleteGameFlow(g, e.target, () => { closeModal(); load(true); });
  }
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    const game = {
      id: edit ? g.id : '', title: f.title.value.trim(), url: f.url.value.trim(),
      category: f.category.value, subject: subjOf().join(','), sub: oneSubj() ? f.sub.value : '',
      grades: [...f.querySelectorAll('[name=grade]:checked')].map(x => x.value).join(','),
      semester: f.semester.value, unit: f.unit.value.trim(), difficulty: f.difficulty.value,
      tags: g.tags || '', description: f.description.value.trim(),
      author: f.author.value.trim(), thumbnail: f.thumbnail.value.trim(),
      studentVisible: f.studentVisible ? f.studentVisible.checked : true,
      status: edit ? g.status : '',
      bank: f.bank ? f.bank.checked : false,
      qsets: f.bank && f.bank.checked ? [...f.querySelectorAll('[name=qset]:checked')].map(x => x.value).join(',') : '',
      diffs: [...f.querySelectorAll('[name=diffs]:checked')].map(x => x.value).join(',')
    };
    if (!isTeacher()) { delete game.qsets; delete game.bank; delete game.diffs; }
    if (!game.subject) return toast('請至少選一個科目／領域');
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

/** 永久刪除遊戲：連同它的學習單紀錄一起刪（雲端硬碟裡的學習單檔案會移到垃圾桶） */
async function deleteGameFlow(g, btn, done, nWs) {
  const n = nWs != null ? nWs : DB.worksheets.filter(w => w.gameId === g.id).length;
  if (!confirm(`確定要永久刪除「${g.title}」嗎？\n\n・遊戲資料會從試算表刪除，無法復原\n・${n ? `它的 ${n} 份學習單紀錄也會一併刪除，上傳到雲端硬碟的檔案會移到垃圾桶` : '它沒有學習單'}\n\n只是暫時不想顯示的話，請改用「隱藏」。`)) return;
  busy(btn, true, '刪除中…');
  try { const r = await apiPost('deleteGame', { id: g.id }); toast('已永久刪除' + (r.worksheets ? `（含 ${r.worksheets} 份學習單）` : '')); done && done(); }
  catch (err) { busy(btn, false); toast(err.message); }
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
      <label data-for="file">檔案<span class="hint">PDF、Word、ODT、PPTX、JPG、PNG，每個檔案 ${maxMB}MB 以內。可以一次選很多個檔案（手機長按多選）；選多個時名稱會直接用檔名</span><input type="file" name="file" accept=".pdf,.doc,.docx,.odt,.pptx,.jpg,.jpeg,.png" multiple></label>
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
        const files = [...f.file.files];
        if (!files.length) return toast('請選擇檔案');
        const big = files.filter(x => x.size > maxMB * 1048576);
        if (big.length) return toast(`有檔案超過 ${maxMB}MB：${big.map(x => x.name).join('、')}`);
        const fails = []; let done = 0, pending = false;
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          busy(btn, true, files.length > 1 ? `上傳中 ${i + 1}/${files.length}…` : '上傳中…');
          try {
            const data = await toBase64(file);
            const title = files.length === 1 ? (f.title.value.trim() || file.name.replace(/\.[^.]+$/, '')) : file.name.replace(/\.[^.]+$/, '');
            r = await apiPost('uploadWorksheet', { gameId, title, fileName: file.name, mime: file.type || mimeFromName(file.name), data, uploader: f.uploader.value.trim() });
            done++; if (r.pending) pending = true; if (r.warn && done === 1) alert(r.warn);
          } catch (err) { fails.push(`${file.name}（${err.message}）`); }
        }
        if (fails.length) alert(`成功 ${done} 份，失敗 ${fails.length} 份：\n${fails.join('\n')}\n\n失敗的檔案可以再選一次重新上傳。`);
        await load(true);
        toast(done ? (pending ? `已送出 ${done} 份，等待老師審核` : `已加入 ${done} 份學習單`) : '全部上傳失敗');
        return openWorksheets(gameId);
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
  const tabs = [['pending', `待審核（${pendingCount}）`], ['hidden', `已隱藏（${hG.length}）`], ['ann', '學生公告'], ['versions', '版本設定'], ['backup', '備份'], ['log', '操作紀錄']];
  let html = `<h2>管理</h2><div class="tabs">${tabs.map(([k, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  if (tab === 'pending') {
    html += `<h3>投稿的遊戲</h3>` + (pG.length ? `<table><tr><th>名稱</th><th>科目</th><th>連結</th><th></th></tr>${pG.map(g => `<tr><td>${esc(g.title)}<br><small class="muted">${esc(g.description || '')}</small></td><td>${esc(g.subject)}</td><td><a href="${esc(g.url)}" target="_blank" rel="noopener">開啟</a></td>
      <td style="white-space:nowrap"><button class="btn sm accent" data-gs="${esc(g.id)}" data-st="published">通過</button> <button class="btn sm danger" data-gs="${esc(g.id)}" data-st="hidden">退回</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有待審核的遊戲。</p>');
    html += `<h3>投稿的學習單</h3>` + (pW.length ? `<table><tr><th>名稱</th><th>遊戲</th><th>檔案</th><th></th></tr>${pW.map(w => `<tr><td>${esc(w.title)}<br><small class="muted">${esc(w.uploader || '')}</small></td><td>${esc(gName(w.gameId))}</td><td><a href="${driveView(w.fileId)}" target="_blank" rel="noopener">預覽</a></td>
      <td style="white-space:nowrap"><button class="btn sm accent" data-wsid="${esc(w.id)}" data-st="active">通過</button> <button class="btn sm danger" data-wsid="${esc(w.id)}" data-st="hidden">退回</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有待審核的學習單。</p>');
  } else if (tab === 'hidden') {
    html += hG.length ? `<table><tr><th>名稱</th><th>科目</th><th></th></tr>${hG.map(g => `<tr><td>${esc(g.title)}</td><td>${esc(String(g.subject).replace(/,/g, '・'))}</td><td style="white-space:nowrap"><button class="btn sm" data-gs="${esc(g.id)}" data-st="published">還原</button> <button class="btn sm danger" data-gdel="${esc(g.id)}">永久刪除</button></td></tr>`).join('')}</table>` : '<p class="muted">沒有隱藏的遊戲。</p>';
    html += '<p class="note">「永久刪除」會把這個遊戲和它的學習單紀錄從試算表刪掉，無法復原。</p>';
  } else if (tab === 'backup') {
    html += `<p class="muted">把全站資料（遊戲、題庫、題組、學習單清單、工具箱、設定）打包成一個檔案下載到這台電腦，建議定期備份，或在大量整理、刪除之前先備份一次。</p>
      <div class="actions" style="justify-content:flex-start"><button class="btn primary" id="dlBackup">下載全站備份（.json）</button></div>
      <p class="note">備份檔不含上傳到雲端硬碟的學習單檔案本身（那些檔案本來就在你的雲端硬碟）。檔案裡有題目的圖片，題庫圖片多的話檔案會比較大。<br>另外，Google 試算表本身也有版本記錄：檔案 → 版本記錄，可以還原到之前的任一時間點。</p>`;
  } else if (tab === 'ann') {
    const L = (A.settings.announcements || []);
    const row = a => `<div class="ann-ed" data-aid="${esc(a.id || '')}">
      <textarea rows="3" maxlength="500" placeholder="想對學生說的話（500 字內）">${esc(a.text || '')}</textarea>
      <div class="ann-opts">
        <label class="inl"><input type="checkbox" data-a="on" ${a.on !== false ? 'checked' : ''}> 顯示</label>
        <span class="inl">給：<label class="inl"><input type="checkbox" data-a="all" ${!(a.grades || []).length ? 'checked' : ''}> 全部</label>${['7', '8', '9'].map(g => `<label class="inl"><input type="checkbox" data-a="g${g}" ${(a.grades || []).includes(g) ? 'checked' : ''}> ${GRADE_NAME[g]}</label>`).join('')}</span>
        <label class="inl">到期日<input type="date" data-a="until" value="${esc(a.until || '')}"></label>
        <button class="btn sm danger" data-adel="1">刪除</button>
      </div></div>`;
    html += `<p class="muted">會顯示在「學生版」首頁最上面。可以只給某個年級看、設定到期日（到期那天最後一天還會顯示），學生看完可以按 ✕ 關掉。</p>
      <div id="annList">${L.map(row).join('') || '<p class="muted" id="annNone">目前沒有公告。</p>'}</div>
      <div class="actions" style="justify-content:flex-start"><button class="btn" id="annAdd">＋ 新增一則</button><button class="btn primary" id="annSave">儲存公告</button></div>
      <template id="annTpl">${row({ on: true })}</template>`;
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
      if (b.dataset.gdel) { const g = A.games.find(x => x.id === b.dataset.gdel); return deleteGameFlow(g, b, () => { load(true); openAdmin(tab); }, A.worksheets.filter(w => w.gameId === g.id).length); }
      if (b.id === 'dlBackup') {
        busy(b, true, '備份中…');
        const j = await apiPost('backup');
        const a = document.createElement('a'), stamp = new Date().toISOString().slice(0, 10);
        a.href = URL.createObjectURL(new Blob([JSON.stringify(j.backup)], { type: 'application/json' })); a.download = `整合網站備份_${stamp}.json`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
        busy(b, false); toast('備份已下載'); return;
      }
      if (b.dataset.gs) { busy(b, true); await apiPost('setGameStatus', { id: b.dataset.gs, status: b.dataset.st }); toast('已更新'); load(true); return openAdmin(tab); }
      if (b.dataset.wsid) { busy(b, true); await apiPost('setWorksheetStatus', { id: b.dataset.wsid, status: b.dataset.st }); toast('已更新'); load(true); return openAdmin(tab); }
      if (b.id === 'annAdd') { const n = $('#annNone'); if (n) n.remove(); $('#annList').insertAdjacentHTML('beforeend', $('#annTpl').innerHTML); return; }
      if (b.dataset.adel) { b.closest('.ann-ed').remove(); return; }
      if (b.id === 'annSave') {
        const list = [...$('#annList').querySelectorAll('.ann-ed')].map(d => {
          const q = k => d.querySelector(`[data-a=${k}]`), gs = ['7', '8', '9'].filter(g => q('g' + g).checked);
          return { id: d.dataset.aid, text: d.querySelector('textarea').value.trim(), on: q('on').checked, grades: q('all').checked ? [] : gs, until: q('until').value };
        }).filter(x => x.text);
        busy(b, true, '儲存中…'); await apiPost('setSetting', { key: 'announcements', value: list }); toast('公告已儲存'); await load(true); busy(b, false); return openAdmin('ann');
      }
      if (b.id === 'saveVer') {
        const v = {};
        $('#modalBody').querySelectorAll('[data-vs]').forEach(s => { (v[s.dataset.vs] = v[s.dataset.vs] || {})[s.dataset.vg] = s.value; });
        busy(b, true); await apiPost('setSetting', { key: 'versions', value: v }); toast('版本設定已儲存'); load(true); busy(b, false);
      }
    } catch (err) { busy(b, false); toast(err.message); }
  };
}

/* ============================== 提供給 bank.js ============================== */
window.HUB = { SUBS, SUBJ_ORDER, sortSets, render, $, esc, split, toast, apiPost, openModal, closeModal, busy, curriculumPicker, isTeacher, load: () => load(true),
  get DB() { return DB; }, DEMO, CATS, GRADE_NAME, GRADE_SHORT, DIFFS };

/* ============================== 啟動 ============================== */
if (STUDENT && params.get('grade')) localStorage.setItem(LS.sgrade, params.get('grade'));
render();
load();
})();
