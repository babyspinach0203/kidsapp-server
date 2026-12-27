/* 抓娃娃 · 墙面装饰编辑页
   数据模型（localStorage: kidsapp.claw.decor.v2）：
     { back: [ {id, shape, x, y, r, color, fill, strokeW}, ... ], left: [...], ... }
   x / y 是 0~1 归一化坐标（相对墙面宽高，原点左上角）；
   r 是相对「墙高」的半径比例（0.04 ~ 0.60）；
   fill 为 true 时填充，false 时描边（strokeW 为相对墙高的线宽比例）。

   画布渲染与游戏内 claw.js 的 makeDecorTexture 完全一致（同一套形状函数），
   所以编辑页看到的就是游戏里看到的效果。 */
(function () {
  'use strict';

  var DECOR_KEY = 'kidsapp.claw.decor.v2';
  var DECOR_KEY_V1 = 'kidsapp.claw.decor.v1';
  var WALLS = ['back', 'left', 'right', 'front'];
  // 每面墙的宽高比（与 claw.js 的 BOX_W/BOX_D/BOX_H 一致）
  var WALL_ASPECT = { back: 10 / 7, front: 10 / 7, left: 7 / 7, right: 7 / 7 };
  var SHAPES = ['star', 'ring', 'dot', 'heart', 'triangle', 'flower'];
  var PALETTE = ['#FF7BAC', '#FFD166', '#7BD3FF', '#B388FF', '#7BE0A8', '#FF9F6B',
    '#FF6B9D', '#66D9E8', '#FFFFFF', '#FF5C5C', '#4C6EF5', '#2B2B45'];

  var R_MIN = 0.04, R_MAX = 0.60;
  var STROKE_MIN = 0.01, STROKE_MAX = 0.20;

  // ---------- DOM ----------
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('wallCanvas');
  var ctx = canvas.getContext('2d');
  var hintEl = document.getElementById('hint');
  var wallsEl = document.getElementById('walls');
  var propSec = document.getElementById('propSec');
  var emptySec = document.getElementById('emptySec');
  var shapesEl = document.getElementById('shapes');
  var colorsEl = document.getElementById('colors');
  var customColor = document.getElementById('customColor');
  var sizeRange = document.getElementById('sizeRange');
  var sizeVal = document.getElementById('sizeVal');
  var fillSeg = document.getElementById('fillSeg');
  var strokeRow = document.getElementById('strokeRow');
  var strokeRange = document.getElementById('strokeRange');
  var strokeVal = document.getElementById('strokeVal');
  var xRange = document.getElementById('xRange');
  var xVal = document.getElementById('xVal');
  var yRange = document.getElementById('yRange');
  var yVal = document.getElementById('yVal');
  var delBtn = document.getElementById('delBtn');
  var undoBtn = document.getElementById('undoBtn');
  var clearBtn = document.getElementById('clearBtn');
  var doneBtn = document.getElementById('doneBtn');

  // ---------- 状态 ----------
  var decorData = loadDecor();
  var curWall = 'front';
  var selId = null;          // 当前选中的图案 id
  var undoStack = [];        // 每面墙一个栈：{ wall, snapshot }
  var drag = null;           // { mode:'move'|'resize', id, startX, startY, orig }
  var canvasRect = { x: 0, y: 0, w: 1, h: 1 };   // 画布在页面上的位置（CSS 像素）
  var cssW = 1, cssH = 1;    // 画布 CSS 尺寸

  // ---------- 数据读写 ----------
  function emptyData() {
    return { back: [], left: [], right: [], front: [] };
  }

  function loadDecor() {
    var out = emptyData();
    try {
      var raw = localStorage.getItem(DECOR_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (var i = 0; i < WALLS.length; i++) {
            var w = WALLS[i];
            if (Array.isArray(parsed[w])) out[w] = parsed[w].filter(isValidItem);
          }
        }
        return out;
      }
      // 兼容旧版 v1（{ wall: { cellIndex: color } }）：转成新模型
      var raw1 = localStorage.getItem(DECOR_KEY_V1);
      if (raw1) {
        var p1 = JSON.parse(raw1);
        if (p1 && typeof p1 === 'object') {
          for (var j = 0; j < WALLS.length; j++) {
            var w1 = WALLS[j];
            var cells = p1[w1];
            if (!cells || typeof cells !== 'object') continue;
            var cols = 8, rows = 6;
            for (var k in cells) {
              if (!cells[k]) continue;
              var idx = Number(k);
              if (isNaN(idx)) continue;
              out[w1].push({
                id: 'm' + idx,
                shape: SHAPES[Math.abs(idx * 7) % SHAPES.length],
                x: (idx % cols + 0.5) / cols,
                y: (Math.floor(idx / cols) + 0.5) / rows,
                r: 0.18,
                color: cells[k],
                fill: true,
                strokeW: 0.06
              });
            }
          }
        }
      }
    } catch (e) {}
    return out;
  }

  function isValidItem(it) {
    return it && typeof it === 'object' && typeof it.shape === 'string' &&
      typeof it.x === 'number' && typeof it.y === 'number' &&
      typeof it.r === 'number' && typeof it.color === 'string';
  }

  function saveDecor() {
    try { localStorage.setItem(DECOR_KEY, JSON.stringify(decorData)); } catch (e) {}
  }

  function wallItems() {
    return decorData[curWall] || (decorData[curWall] = []);
  }

  function findItem(id) {
    var arr = wallItems();
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function newId() {
    return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  }

  // ---------- 撤销 ----------
  var UNDO_MAX = 60;
  function pushUndo() {
    undoStack.push({ wall: curWall, snapshot: JSON.stringify(decorData[curWall] || []) });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
    updateUndoBtn();
  }
  function undo() {
    if (!undoStack.length) return;
    var op = undoStack.pop();
    try { decorData[op.wall] = JSON.parse(op.snapshot); } catch (e) {}
    if (op.wall !== curWall) { curWall = op.wall; syncWallButtons(); }
    if (selId && !findItem(selId)) selId = null;
    saveDecor();
    render();
    updateUndoBtn();
  }
  function updateUndoBtn() {
    undoBtn.classList.toggle('disabled', !undoStack.length);
  }

  // ---------- 形状绘制（与 claw.js 完全一致） ----------
  function drawShape(g, shape, cx, cy, r, color, fill, strokeW) {
    g.save();
    g.translate(cx, cy);
    var lw = Math.max(1, r * (strokeW || 0.06) * 2);

    function paint() {
      if (fill) { g.fillStyle = color; g.fill(); }
      else { g.strokeStyle = color; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
    }

    if (shape === 'star') {
      g.beginPath();
      for (var i = 0; i < 10; i++) {
        var rr = (i % 2 === 0) ? r : r * 0.45;
        var a = -Math.PI / 2 + i * Math.PI / 5;
        var x = Math.cos(a) * rr, y = Math.sin(a) * rr;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); paint();
    } else if (shape === 'heart') {
      g.beginPath();
      g.moveTo(0, r * 0.75);
      g.bezierCurveTo(-r * 1.5, -r * 0.35, -r * 0.5, -r * 1.25, 0, -r * 0.45);
      g.bezierCurveTo(r * 0.5, -r * 1.25, r * 1.5, -r * 0.35, 0, r * 0.75);
      g.closePath(); paint();
    } else if (shape === 'ring') {
      g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2);
      g.strokeStyle = color; g.lineWidth = Math.max(2, r * 0.26); g.stroke();
    } else if (shape === 'triangle') {
      g.beginPath();
      for (var t = 0; t < 3; t++) {
        var ta = -Math.PI / 2 + t * Math.PI * 2 / 3;
        var tx = Math.cos(ta) * r, ty = Math.sin(ta) * r;
        if (t === 0) g.moveTo(tx, ty); else g.lineTo(tx, ty);
      }
      g.closePath(); paint();
    } else if (shape === 'flower') {
      // 5 片花瓣 + 花心（花心固定白色，与游戏内一致）
      g.fillStyle = color;
      for (var f = 0; f < 5; f++) {
        var fa = -Math.PI / 2 + f * Math.PI * 2 / 5;
        g.beginPath();
        g.arc(Math.cos(fa) * r * 0.52, Math.sin(fa) * r * 0.52, r * 0.42, 0, Math.PI * 2);
        g.fill();
      }
      g.beginPath();
      g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,.85)';
      g.fill();
    } else { // dot
      g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); paint();
    }
    g.restore();
  }

  // ---------- 画布尺寸 ----------
  function layoutCanvas() {
    var sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return;
    var aspect = WALL_ASPECT[curWall] || 1;
    var pad = 0.06;
    var availW = sw * (1 - pad * 2);
    var availH = sh * (1 - pad * 2);
    var w = availW, h = w / aspect;
    if (h > availH) { h = availH; w = h * aspect; }
    cssW = Math.max(1, Math.round(w));
    cssH = Math.max(1, Math.round(h));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var r = canvas.getBoundingClientRect();
    canvasRect = { x: r.left, y: r.top, w: cssW, h: cssH };
  }

  // ---------- 渲染 ----------
  function render() {
    layoutCanvas();
    ctx.clearRect(0, 0, cssW, cssH);

    // 墙面底色（模拟玻璃箱内壁）
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.fillRect(0, 0, cssW, cssH);

    var arr = wallItems();
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      var cx = it.x * cssW, cy = it.y * cssH;
      var r = it.r * cssH;
      drawShape(ctx, it.shape, cx, cy, r, it.color, it.fill !== false, it.strokeW);
    }

    // 选中框 + 缩放手柄
    var sel = selId ? findItem(selId) : null;
    if (sel) {
      var sx = sel.x * cssW, sy = sel.y * cssH, sr = sel.r * cssH;
      var box = sr * 1.25;
      ctx.save();
      ctx.strokeStyle = '#5B4BE0';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(sx - box, sy - box, box * 2, box * 2);
      ctx.setLineDash([]);
      // 右下角缩放手柄
      ctx.fillStyle = '#5B4BE0';
      ctx.beginPath();
      ctx.arc(sx + box, sy + box, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    syncPanel();
  }

  // ---------- 面板同步 ----------
  function syncWallButtons() {
    var els = wallsEl.querySelectorAll('.dwall');
    for (var i = 0; i < els.length; i++) {
      els[i].classList.toggle('active', els[i].dataset.wall === curWall);
    }
  }

  function syncPanel() {
    var sel = selId ? findItem(selId) : null;
    var hasAny = wallItems().length > 0;
    propSec.hidden = !sel;
    emptySec.hidden = hasAny;
    if (!sel) return;

    // 形状
    var shEls = shapesEl.querySelectorAll('.dshape');
    for (var i = 0; i < shEls.length; i++) {
      shEls[i].classList.toggle('active', shEls[i].dataset.shape === sel.shape);
    }
    // 颜色
    var cEls = colorsEl.querySelectorAll('.dcolor');
    for (var j = 0; j < cEls.length; j++) {
      cEls[j].classList.toggle('active', cEls[j].dataset.color === sel.color);
    }
    if (customColor.value.toLowerCase() !== sel.color.toLowerCase()) {
      customColor.value = sel.color;
    }
    // 大小
    var rv = Math.round(sel.r * 100);
    sizeRange.value = rv; sizeVal.textContent = rv;
    // 填充 / 描边
    var isFill = sel.fill !== false;
    var fEls = fillSeg.querySelectorAll('.dseg-b');
    for (var k = 0; k < fEls.length; k++) {
      fEls[k].classList.toggle('active', (fEls[k].dataset.fill === '1') === isFill);
    }
    strokeRow.hidden = isFill;
    var sw = Math.round((sel.strokeW || 0.06) * 100);
    strokeRange.value = sw; strokeVal.textContent = sw;
    // 位置
    var xv = Math.round(sel.x * 100), yv = Math.round(sel.y * 100);
    xRange.value = xv; xVal.textContent = xv;
    yRange.value = yv; yVal.textContent = yv;
  }

  // ---------- 命中测试 ----------
  function hitTest(px, py) {
    var arr = wallItems();
    // 从后往前（后画的在上层）
    for (var i = arr.length - 1; i >= 0; i--) {
      var it = arr[i];
      var cx = it.x * cssW, cy = it.y * cssH, r = it.r * cssH;
      var dx = px - cx, dy = py - cy;
      if (dx * dx + dy * dy <= r * r * 1.3) return it;
    }
    return null;
  }

  function hitHandle(px, py) {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return false;
    var sx = sel.x * cssW, sy = sel.y * cssH, sr = sel.r * cssH;
    var box = sr * 1.25;
    var dx = px - (sx + box), dy = py - (sy + box);
    return dx * dx + dy * dy <= 16 * 16;
  }

  function canvasPos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // ---------- 指针交互 ----------
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    var p = canvasPos(e);
    var nx = p.x / cssW, ny = p.y / cssH;

    // 1) 先看是否点在缩放手柄上
    if (hitHandle(p.x, p.y)) {
      var sel = findItem(selId);
      if (sel) {
        pushUndo();
        drag = { mode: 'resize', id: sel.id, orig: { r: sel.r } };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        return;
      }
    }

    // 2) 命中已有图案 → 选中并准备拖动
    var hit = hitTest(p.x, p.y);
    if (hit) {
      selId = hit.id;
      pushUndo();
      drag = { mode: 'move', id: hit.id, orig: { x: hit.x, y: hit.y } };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      render();
      return;
    }

    // 3) 空白处 → 新增图案
    pushUndo();
    var item = {
      id: newId(),
      shape: SHAPES[Math.floor(Math.random() * SHAPES.length)],
      x: clamp01(nx),
      y: clamp01(ny),
      r: 0.18,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      fill: true,
      strokeW: 0.06
    };
    wallItems().push(item);
    selId = item.id;
    saveDecor();
    render();
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    e.preventDefault();
    var p = canvasPos(e);
    var it = findItem(drag.id);
    if (!it) return;
    if (drag.mode === 'move') {
      it.x = clamp01(p.x / cssW);
      it.y = clamp01(p.y / cssH);
    } else {
      var cx = it.x * cssW, cy = it.y * cssH;
      var d = Math.hypot(p.x - cx, p.y - cy);
      it.r = clamp(d / cssH, R_MIN, R_MAX);
    }
    render();
  });

  function endDrag(e) {
    if (!drag) return;
    drag = null;
    saveDecor();
    render();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------- 面板控件 ----------
  function buildShapes() {
    shapesEl.innerHTML = '';
    for (var i = 0; i < SHAPES.length; i++) {
      (function (shape) {
        var d = document.createElement('div');
        d.className = 'dshape';
        d.dataset.shape = shape;
        d.setAttribute('role', 'button');
        d.setAttribute('aria-label', shape);
        // 小预览图
        var cv = document.createElement('canvas');
        cv.width = 64; cv.height = 64;
        var g = cv.getContext('2d');
        drawShape(g, shape, 32, 32, 24, '#5B4BE0', true, 0.06);
        d.appendChild(cv);
        d.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          var sel = selId ? findItem(selId) : null;
          if (!sel) return;
          pushUndo();
          sel.shape = shape;
          saveDecor();
          render();
        });
        shapesEl.appendChild(d);
      })(SHAPES[i]);
    }
  }

  function buildColors() {
    colorsEl.innerHTML = '';
    for (var i = 0; i < PALETTE.length; i++) {
      (function (color) {
        var d = document.createElement('div');
        d.className = 'dcolor';
        d.dataset.color = color;
        d.style.background = color;
        d.setAttribute('role', 'button');
        d.setAttribute('aria-label', '颜色 ' + color);
        d.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          var sel = selId ? findItem(selId) : null;
          if (!sel) return;
          pushUndo();
          sel.color = color;
          saveDecor();
          render();
        });
        colorsEl.appendChild(d);
      })(PALETTE[i]);
    }
  }

  customColor.addEventListener('input', function () {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    sel.color = customColor.value;
    saveDecor();
    render();
  });

  sizeRange.addEventListener('input', function () {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    sel.r = clamp(Number(sizeRange.value) / 100, R_MIN, R_MAX);
    sizeVal.textContent = sizeRange.value;
    saveDecor();
    render();
  });

  strokeRange.addEventListener('input', function () {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    sel.strokeW = clamp(Number(strokeRange.value) / 100, STROKE_MIN, STROKE_MAX);
    strokeVal.textContent = strokeRange.value;
    saveDecor();
    render();
  });

  xRange.addEventListener('input', function () {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    sel.x = clamp01(Number(xRange.value) / 100);
    xVal.textContent = xRange.value;
    saveDecor();
    render();
  });

  yRange.addEventListener('input', function () {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    sel.y = clamp01(Number(yRange.value) / 100);
    yVal.textContent = yRange.value;
    saveDecor();
    render();
  });

  fillSeg.addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.dseg-b') : null;
    if (!t || !t.dataset.fill) return;
    e.preventDefault();
    var sel = selId ? findItem(selId) : null;
    if (!sel) return;
    pushUndo();
    sel.fill = t.dataset.fill === '1';
    saveDecor();
    render();
  });

  delBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (!selId) return;
    pushUndo();
    var arr = wallItems();
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === selId) { arr.splice(i, 1); break; }
    }
    selId = null;
    saveDecor();
    render();
  });

  // ---------- 墙面切换 ----------
  wallsEl.addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.dwall') : null;
    if (!t) return;
    e.preventDefault();
    curWall = t.dataset.wall;
    selId = null;
    syncWallButtons();
    render();
  });

  // ---------- 顶栏按钮 ----------
  undoBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); undo(); });

  clearBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (!wallItems().length) return;
    pushUndo();
    decorData[curWall] = [];
    selId = null;
    saveDecor();
    render();
  });

  doneBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    saveDecor();
    location.href = 'claw.html';
  });

  // ---------- 键盘（遥控器/键盘也能用） ----------
  window.addEventListener('keydown', function (e) {
    var k = e.key || '';
    if (k === 'Escape') { location.href = 'claw.html'; }
    else if ((k === 'Delete' || k === 'Backspace') && selId) {
      e.preventDefault();
      delBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    }
  });

  // ---------- 启动 ----------
  buildShapes();
  buildColors();
  syncWallButtons();
  updateUndoBtn();
  render();

  window.addEventListener('resize', function () { render(); });
})();
