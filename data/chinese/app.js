(function () {
  var audioEl = null;
  function play(src, el) {
    try {
      if (audioEl) { try { audioEl.pause(); } catch (e) {} }
      audioEl = new Audio(src);
      var p = audioEl.play();
      if (p && p.catch) p.catch(function () {});
      if (el) {
        el.classList.add('playing');
        audioEl.onended = function () { el.classList.remove('playing'); };
        audioEl.onerror = function () { el.classList.remove('playing'); };
      }
    } catch (e) {}
  }
  function all() { return Array.prototype.slice.call(document.querySelectorAll('.focusable')); }
  var els = [], fi = -1, rows = [], rowsReady = true, selfFocus = false;
  function setFocus(i) {
    if (typeof i !== 'number') i = els.indexOf(i);   // 允许直接传 DOM 元素
    if (!els.length) return;
    if (i < 0) i = 0;
    if (i >= els.length) i = els.length - 1;
    if (fi >= 0 && els[fi]) els[fi].classList.remove('focused');
    fi = i;
    els[fi].classList.add('focused');
    // 标记「这是我们主动发起的 focus」，避免 syncFromNative 把它当成原生空间导航。
    selfFocus = true;
    try { els[fi].focus(); } catch (e) {}
    selfFocus = false;
    try { els[fi].scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }
  // 兜底：部分电视 WebView 会忽略 preventDefault、自行做原生 DPAD 空间导航。
  // 早期版本会「以 activeElement 为准」把内部索引改过去，结果高亮被原生焦点
  // 牵着走（如从 c 突然跳到 s），遥控器顺序就乱了。现在反过来：只认我们自己
  // 发起的 focus，其余一律视为原生越权导航并钉回当前高亮元素。
  function syncFromNative(i) {
    if (selfFocus || i === fi) return;
    if (fi >= 0 && els[fi] && document.activeElement !== els[fi]) {
      selfFocus = true;
      try { els[fi].focus(); } catch (e) {}
      selfFocus = false;
    }
  }
  // 第一行按「上」时清掉内部高亮，把方向键交还给 WebView 原生焦点系统，
  // 让焦点可以移出网页、到达顶部的「同步/设置」等原生按钮。
  function clearFocus() {
    if (fi >= 0 && els[fi]) els[fi].classList.remove('focused');
    fi = -1;
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  }
  // 按真实布局（offsetTop 分行）建立「行 → 元素索引」映射，行内保持 DOM 顺序。
  function buildRows() {
    rows = [];
    var lastTop = null, cur = null;
    els.forEach(function (el, i) {
      var top = el.offsetTop;
      if (lastTop === null || Math.abs(top - lastTop) > 6) {
        cur = []; rows.push(cur); lastTop = top;
      }
      cur.push(i);
    });
    // CSS 尚未布局时所有元素 offsetTop 都是 0，会被误判成「只有一行」，
    // 于是「第一行按上」被误当成网页顶部而交还焦点、焦点被甩飞。
    // 标记未就绪，期间禁止交还，等 load / resize / 字体 / 延时重建后放行。
    rowsReady = !(rows.length === 1 && els.length > 1 && lastTop === 0);
  }
  function rowColOf(i) {
    for (var r = 0; r < rows.length; r++) {
      var c = rows[r].indexOf(i);
      if (c >= 0) return { r: r, c: c };
    }
    return { r: 0, c: 0 };
  }
  // 若页面存在可滚动容器且下方还有未显示的选择项，显示"下面还有更多"提示。
  function initScrollHint() {
    var hint = document.querySelector('.scroll-hint');
    if (!hint) return;
    var sel = hint.getAttribute('data-scroll-container') || '.grid2scroll';
    var box = document.querySelector(sel);
    if (!box) return;
    function update() {
      var remain = box.scrollHeight - box.clientHeight - box.scrollTop;
      hint.classList.toggle('show', remain > 6);
    }
    box.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    window.addEventListener('load', update);
    setTimeout(update, 200);
  }
  // 绑定单个元素；带标记防重复绑定（动态页面 refresh 时会再次扫描）。
  function bindEl(el) {
    if (el.hasAttribute('data-focus-bound')) return;
    el.setAttribute('data-focus-bound', '1');
    // 统一设为「可程序化聚焦」(tabindex=-1，不进入 Tab 序列)。
    // 发音卡片以前没有 tabindex，focus() 无效 → activeElement 一直是 BODY，
    // JS 高亮与原生焦点脱节，边界/交还时 WebView 按屏幕坐标甩飞焦点。
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    if (el.hasAttribute('data-audio')) {
      el.addEventListener('click', function () { play(el.getAttribute('data-audio'), el); });
    }
    el.addEventListener('mouseenter', function () {
      var i = els.indexOf(el); if (i >= 0) setFocus(i);
    });
    el.addEventListener('focus', function () {
      var i = els.indexOf(el); if (i >= 0) syncFromNative(i);
    });
  }
  // 动态页面（如拼音听音游戏）重绘选项后重新扫描 .focusable，
  // 保持与静态页面完全一致的遥控器顺序 / 原生焦点同步行为。
  function refresh(idx) {
    // 动态重绘会替换元素，先清掉旧列表残留的高亮，避免两个焦点框同时出现。
    Array.prototype.slice.call(document.querySelectorAll('.focused')).forEach(function (el) {
      el.classList.remove('focused');
    });
    els = all();
    els.forEach(bindEl);
    buildRows();
    fi = -1;
    if (els.length) setFocus(typeof idx === 'number' ? idx : 0);
  }
  function init() {
    els = all();
    buildRows();
    els.forEach(bindEl);
    if (els.length) setFocus(0);
    initScrollHint();
    // 字体/布局异步完成后重建行映射
    window.addEventListener('load', buildRows);
    window.addEventListener('resize', buildRows);
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
      document.fonts.ready.then(buildRows);
    }
    setTimeout(buildRows, 200);
    setTimeout(buildRows, 600);
  }
  document.addEventListener('keydown', function (e) {
    if (!els.length) return;
    var k = e.key || '', kc = e.keyCode || 0;
    var left = (k === 'ArrowLeft' || kc === 37), right = (k === 'ArrowRight' || kc === 39);
    var up = (k === 'ArrowUp' || kc === 38), down = (k === 'ArrowDown' || kc === 40);
    if (left || right || up || down) {
      if (fi < 0) { setFocus(0); e.preventDefault(); return; }
      // 部分电视 WebView 会忽略 preventDefault、按屏幕坐标自行做原生空间导航，
      // 把原生焦点甩到别的卡片（如高亮停在 c、原生焦点却飘到 s），下一次按键
      // 就会从错误位置继续。按键时先把原生焦点钉回当前高亮元素，以 JS 焦点
      // 索引为唯一权威，保证方向键严格按视觉顺序移动。
      if (els[fi] && document.activeElement !== els[fi]) {
        try { els[fi].focus(); } catch (e) {}
      }
      // 兜底：若上面的 focus() 被 WebView 拒绝，仍以 activeElement 为准纠正
      // 内部索引作为最后防线（正常情况下钉回后 aeIdx === fi，不会触发）。
      var aeIdx = els.indexOf(document.activeElement);
      if (aeIdx >= 0 && aeIdx !== fi) {
        if (els[fi]) els[fi].classList.remove('focused');
        fi = aeIdx;
        els[fi].classList.add('focused');
      }
      var pos = rowColOf(fi), target = -1, handoff = false;
      if (left) {
        // 按 DOM 顺序倒退一个；到列表第一个就停住
        if (fi > 0) target = fi - 1;
      } else if (right) {
        // 按 DOM 顺序前进一个（行末自然接到下一行第一个）；到最后一个就停住
        if (fi < els.length - 1) target = fi + 1;
      } else if (up) {
        if (!rowsReady) { /* 布局未就绪：不交还、不移动，等重建 */ }
        else if (pos.r === 0) handoff = true;              // 交还 WebView，可到顶部按钮
        else { var pr = rows[pos.r - 1]; target = pr[Math.min(pos.c, pr.length - 1)]; }
      } else if (down) {
        if (rowsReady && pos.r < rows.length - 1) { var nr = rows[pos.r + 1]; target = nr[Math.min(pos.c, nr.length - 1)]; }
      }
      if (handoff) { clearFocus(); return; }
      // 内部边界一律拦住并重新聚焦当前卡片：即使 target 为 -1（列表首尾停住），
      // 也要把原生焦点钉回 els[fi]，否则 WebView 会按屏幕坐标自行找下一个焦点，
      // 造成「走到 Z 又跳回前面某个字母」这类错乱。
      e.preventDefault();
      setFocus(target >= 0 ? target : fi);
    } else if (k === 'Enter' || k === ' ' || kc === 13 || kc === 23) {
      if (fi >= 0) {
        e.preventDefault();
        // 确定键也要先对齐原生焦点：WebView 若已把原生焦点挪到另一张卡片，
        // 忽略 preventDefault 后会额外派发一次原生 click，出现「选 c 却判 s」。
        if (els[fi] && document.activeElement !== els[fi]) {
          try { els[fi].focus(); } catch (e) {}
        }
        els[fi].click();
      }
    }
  });
  window.KidsFocus = { refresh: refresh, focus: setFocus, clear: clearFocus };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
