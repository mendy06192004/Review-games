/* qbank.js — 遊戲讀取整合網站「共用題庫」的小程式
 *
 * 用法（遊戲放在整合網站的 games/ 資料夾時）：
 *   <script src="../config.js"></script>
 *   <script src="../qbank.js"></script>
 *   QBank.load().then(r => { if (r.bank.subjects.length) 用 r.bank 取代遊戲內建題庫; });
 *
 * 遊戲放在其他網站時，先設定後台網址：
 *   <script>window.QBANK_API = 'https://script.google.com/macros/s/…/exec';</script>
 *   <script src="https://你的整合網站.netlify.app/qbank.js"></script>
 *
 * 回傳的 r.bank 是「version 2 題庫格式」：
 *   { version: 2, subjects: [ { name: '數學', lessons: [ { name: '題組名稱', questions: [
 *       { q: '題目', options: ['正解', '錯1', '錯2', '錯3'], answer: 0, explain: '解析' } ] } ] } ] }
 *   每個「課別」就是老師在整合網站指定給這個遊戲的一個題組。
 *
 * r.source：'hub'（剛從後台取得）、'cache'（連不到後台，用上次存的）、'none'（沒有指定題組或沒有網址）
 */
(function () {
  'use strict';
  var KEY = 'qbank-cache:' + location.pathname;
  function api() { return (window.QBANK_API || (window.HUB_CONFIG || {}).API_URL || '').trim(); }
  function params() { try { return new URLSearchParams(location.search); } catch (e) { return { get: function () { return null; } }; } }
  var BASE = (function () { var c = document.currentScript; try { return c && c.src ? c.src.replace(/[^\/]*$/, '') : ''; } catch (e) { return ''; } })();
  var katexP = null;
  function addScript(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
  function loadKatex() {
    if (katexP) return katexP;
    var k = BASE + 'vendor/katex/';
    if (!document.querySelector('link[data-qb-katex]')) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = k + 'katex.min.css'; l.setAttribute('data-qb-katex', '1'); document.head.appendChild(l); }
    katexP = (window.katex ? Promise.resolve() : addScript(k + 'katex.min.js'))
      .then(function () { return window.katex && window.katex.__defineMacro && window.katex.__mhchem ? null : addScript(k + 'mhchem.min.js').catch(function () {}); })
      .then(function () { return window.renderMathInElement ? null : addScript(k + 'auto-render.min.js'); });
    return katexP;
  }
  function empty() { return { version: 2, subjects: [] }; }
  function count(bank) { var n = 0; (bank.subjects || []).forEach(function (s) { (s.lessons || []).forEach(function (l) { n += (l.questions || []).length; }); }); return n; }

  function fetchJSON(url, ms) {
    return new Promise(function (ok, no) {
      var done = false, t = setTimeout(function () { if (!done) { done = true; no(new Error('timeout')); } }, ms || 9000);
      fetch(url, { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (j) {
        if (done) return; done = true; clearTimeout(t); j && j.ok ? ok(j) : no(new Error((j && j.error) || 'bad response'));
      }).catch(function (e) { if (!done) { done = true; clearTimeout(t); no(e); } });
    });
  }

  var QBank = {
    lastResult: null,
    /** 取得指派給這個遊戲的題庫。opts.timeout 毫秒 */
    load: function (opts) {
      opts = opts || {};
      var base = api(), p = params();
      if (!base) return Promise.resolve(QBank.lastResult = { source: 'none', bank: empty(), qsets: [], game: null, reason: '沒有設定後台網址' });
      var q = 'action=gameBank&src=' + encodeURIComponent(location.href.split(/[?#]/)[0]);
      if (p.get('gid')) q += '&game=' + encodeURIComponent(p.get('gid'));
      if (p.get('qset')) q += '&qset=' + encodeURIComponent(p.get('qset'));
      var url = base + (base.indexOf('?') >= 0 ? '&' : '?') + q + '&t=' + Date.now();
      return fetchJSON(url, opts.timeout).then(function (j) {
        var r = { source: j.game && count(j.bank) ? 'hub' : 'none', bank: j.bank || empty(), qsets: j.qsets || [], game: j.game };
        if (!j.game) r.reason = '整合網站裡找不到這個遊戲（請確認遊戲連結填寫正確）';
        else if (!count(j.bank)) r.reason = '這個遊戲還沒有指定題組，或題組裡沒有題目';
        if (r.source === 'hub') { try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), r: r })); } catch (e) {} }
        return (QBank.lastResult = r);
      }).catch(function (err) {
        try {
          var c = JSON.parse(localStorage.getItem(KEY) || 'null');
          if (c && c.r && count(c.r.bank)) { c.r.source = 'cache'; c.r.cachedAt = c.at; return (QBank.lastResult = c.r); }
        } catch (e) {}
        return (QBank.lastResult = { source: 'none', bank: empty(), qsets: [], game: null, reason: '連不到後台：' + err.message });
      });
    },
    /** 攤平成題目陣列，每題附 subject、lesson */
    flat: function (bank) {
      var out = [];
      (bank.subjects || []).forEach(function (s) { (s.lessons || []).forEach(function (l) { (l.questions || []).forEach(function (q) { out.push(Object.assign({ subject: s.name, lesson: l.name }, q)); }); }); });
      return out;
    },
    count: count,
    /** 載入網站內建的 KaTeX（含化學式 mhchem），並排版 el 裡的 $…$、$$…$$ 數學式 */
    math: function (el) {
      return loadKatex().then(function () {
        if (el && window.renderMathInElement) {
          try { window.renderMathInElement(el, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }, { left: '\\(', right: '\\)', display: false }], throwOnError: false, ignoredClasses: ['no-math'] }); } catch (e) {}
        }
      }).catch(function () {});
    },
    /** 題目圖片的 <img> HTML（src 為 data:image 或 https 網址） */
    imgHTML: function (src, cls) {
      if (!src || !/^(data:image\/|https:\/\/)/.test(src)) return '';
      return '<img class="' + (cls || 'qb-img') + '" src="' + String(src).replace(/"/g, '&quot;') + '" alt="" style="max-width:100%;max-height:38vh;object-fit:contain;display:block;margin:6px auto;border-radius:6px">';
    },
    /** 同步取得上次存下的題庫（沒有則回傳 null），讓遊戲一啟動就能用 */
    cached: function () {
      try { var c = JSON.parse(localStorage.getItem(KEY) || 'null'); return c && c.r && count(c.r.bank) ? c.r.bank : null; } catch (e) { return null; }
    },
    /** 背景向後台更新題庫；題庫有變動且玩家還沒開始操作時，自動重新整理頁面套用 */
    autoRefresh: function (opts) {
      opts = opts || {};
      var sig = function (bank) { return bank ? JSON.stringify(bank.subjects || []) : 'null'; };
      var touched = false, before = sig(QBank.cached()), RK = 'qbank-reloaded:' + location.pathname;
      var recently = false; try { recently = Date.now() - Number(sessionStorage.getItem(RK) || 0) < 30000; } catch (e) {}
      ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { window.addEventListener(ev, function () { touched = true; }, { once: true, capture: true }); });
      return QBank.load(opts).then(function (r) {
        var after = r.source === 'hub' ? sig(r.bank) : null;
        if (r.source !== 'hub' && r.source !== 'cache') { try { if (r.game || /找不到|沒有指定/.test(r.reason || '')) localStorage.removeItem(KEY); } catch (e) {} }
        var changed = r.source === 'hub' ? after !== before : (r.source === 'none' && before !== 'null' && r.game !== undefined && !/連不到/.test(r.reason || ''));
        if (changed && !touched && !recently && !opts.noReload) { try { sessionStorage.setItem(RK, String(Date.now())); } catch (e) {} location.reload(); return r; }
        if (opts.badge !== false) QBank.badge(r);
        if (changed && opts.onChange) opts.onChange(r);
        return r;
      });
    },
    /** 在畫面角落顯示題庫來源的小標籤（可選用） */
    badge: function (r, el) {
      r = r || QBank.lastResult; if (!r) return;
      var b = document.createElement('div');
      b.textContent = r.source === 'hub' ? '共用題庫・' + count(r.bank) + ' 題' : r.source === 'cache' ? '共用題庫（離線存檔）・' + count(r.bank) + ' 題' : '使用遊戲內建題庫';
      b.title = r.reason || (r.qsets || []).map(function (s) { return s.name; }).join('、');
      b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;font:12px/1.4 system-ui,sans-serif;background:rgba(17,24,39,.78);color:#fff;padding:3px 9px;border-radius:99px;pointer-events:auto;cursor:default';
      (el || document.body).appendChild(b);
      setTimeout(function () { b.style.transition = 'opacity .6s'; b.style.opacity = '0'; setTimeout(function () { b.remove(); }, 700); }, 6000);
    }
  };
  window.QBank = QBank;
})();
