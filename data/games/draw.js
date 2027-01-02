/* 墙面绘图 · 独立游戏
   数据模型（localStorage: kidsapp.claw.decor.v2，抓娃娃继续读取并显示）：
     { back: [ {id, shape, x, y, r, color, fill, strokeW, alpha, rot}, ... ], left: [...], ... }
   x / y 是 0~1 归一化坐标（相对墙面宽高，原点左上角）；
   r 是相对「墙高」的半径比例（0.04 ~ 0.60）；
   fill 为 true 时填充，false 时描边（strokeW 为相对墙高的线宽比例）；
   alpha 是透明度 0~1（缺省 1）；rot 是旋转角度（度，-180 ~ 180，缺省 0）。

   画布渲染与 claw.js 的 makeDecorTexture 完全一致（同一套形状函数），
   所以在绘图游戏里画好的图案会在抓娃娃的墙面上显示。 */
(function () {
  'use strict';

  var DECOR_KEY = 'kidsapp.claw.decor.v2';
  var DECOR_KEY_V1 = 'kidsapp.claw.decor.v1';
  var CUSTOM_COLORS_KEY = 'kidsapp.claw.decor.customColors';
  var CUSTOM_COLORS_MAX = 12;   // 自定义颜色最多保留几个
  var CUSTOM_IMAGES_KEY = 'kidsapp.claw.decor.customImages';
  var CUSTOM_IMAGES_MAX = 24;   // 自定义图片（形状）最多保留几个
  var WALLS = ['back', 'left', 'right', 'front'];
  // 每面墙的宽高比（与 claw.js 的 BOX_W/BOX_D/BOX_H 一致）
  var WALL_ASPECT = { back: 10 / 7, front: 10 / 7, left: 7 / 7, right: 7 / 7 };
  var SHAPES = ['star', 'ring', 'dot', 'heart', 'triangle', 'flower',
    'square', 'diamond', 'cross', 'moon', 'cloud', 'note'];
  var PALETTE = ['#FF7BAC', '#FFD166', '#7BD3FF', '#B388FF', '#7BE0A8', '#FF9F6B',
    '#FF6B9D', '#66D9E8', '#FFFFFF', '#FF5C5C', '#4C6EF5', '#2B2B45'];

  var R_MIN = 0.04, R_MAX = 0.60;
  var STROKE_MIN = 0.01, STROKE_MAX = 0.20;
  var ROT_HANDLE_ARM = 40;   // 旋转手柄伸出选中框的长度（CSS 像素）
  var ROT_HANDLE_HIT = 24;   // 旋转手柄命中半径（CSS 像素，触摸友好）
  var RESIZE_HANDLE_HIT = 24; // 缩放手柄命中半径：缩放要拖拽，比旋转更难按住，命中区域不该比旋转小
  // 涂色工具：每种工具固定一种笔触效果（相对图形半径 R 的线宽/点径比例 + 透明度）
  var PAINT_TOOLS = {
    pencil: { w: 0.035, alpha: 1 },
    brush: { w: 0.17, alpha: 0.4 },
    crayon: { w: 0.10, alpha: 0.92 },
    eraser: { w: 0.22, alpha: 1 },
    fill: { w: 0, alpha: 1 }
  };
  // ---------- 轻量音效：新增/涂色/删除时的小反馈音，合成音色，不依赖音频文件 ----------
  var sfxCtx = null;
  function playTone(freq, dur, type, gain) {
    try {
      sfxCtx = sfxCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (sfxCtx.state === 'suspended') sfxCtx.resume();
      var t0 = sfxCtx.currentTime;
      var o = sfxCtx.createOscillator(), g = sfxCtx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain || 0.22, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(sfxCtx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) {}
  }
  function sfxAdd() {
    playTone(660, 0.12, 'triangle');
    setTimeout(function () { playTone(880, 0.14, 'triangle'); }, 60);
  }
  function sfxPaint() { playTone(520, 0.09, 'sine', 0.12); }
  function sfxDelete() { playTone(220, 0.16, 'sine', 0.18); }

  var PAINT_MIN_DIST = 2.2;   // 涂色描点最小间距（CSS 像素），避免记录过密
  var PAINT_MAX_STROKES = 200; // 单个图形最多保留的涂色笔画数，超出时丢弃最早的一笔
  var PAINT_MAX_PTS = 600;    // 单笔最多记录的点数，避免一笔画太久导致数据过大

  // ---------- DOM ----------
  var stage = document.getElementById('stage');
  var viewport = document.getElementById('dviewport');
  var canvas = document.getElementById('wallCanvas');
  var ctx = canvas.getContext('2d');
  var hintEl = document.getElementById('hint');
  var zoomVal = document.getElementById('zoomVal');
  var zoomInBtn = document.getElementById('zoomIn');
  var zoomOutBtn = document.getElementById('zoomOut');
  var zoomPanBtn = document.getElementById('zoomPan');
  var rotBox = document.getElementById('rotBox');
  var rotInput = document.getElementById('rotInput');
  var rotMinus = document.getElementById('rotMinus');
  var rotPlus = document.getElementById('rotPlus');
  var zoomBox = document.getElementById('zoomBox');
  var wallsEl = document.getElementById('walls');
  var toolsEl = document.getElementById('tools');
  var sheetMask = document.getElementById('sheetMask');
  var confirmMask = document.getElementById('confirmMask');
  var confirmBox = document.getElementById('confirmBox');
  var confirmCancel = document.getElementById('confirmCancel');
  var confirmOk = document.getElementById('confirmOk');
  var sheet = document.getElementById('sheet');
  var sheetTitle = document.getElementById('sheetTitle');
  var sheetClose = document.getElementById('sheetClose');
  var sheetDone = document.getElementById('sheetDone');
  var sheetClip = document.getElementById('sheetClip');
  var sheetBody = document.getElementById('sheetBody');
  // 编辑框里的各面板（data-panel 与底部图标一一对应）
  var PANELS = {};
  (function () {
    // 涂色面板已经搬到画布上的浮动小条（#paintBar）里，不再挂在编辑框下面，
    // 所以这里要在整个文档里找 .dpanel，而不是只在编辑框内找
    var els = document.querySelectorAll('.dpanel');
    for (var i = 0; i < els.length; i++) PANELS[els[i].dataset.panel] = els[i];
  })();
  var PANEL_TITLES = {
    shape: '形状', color: '颜色', paint: '涂色', group: '打组 / 裁切'
  };
  // 需要选中图案才能用的工具（形状按钮始终可用：从面板拖拽新增图案 / 编辑选中图案形状）
  var NEED_SEL = ['color', 'paint', 'del'];
  var shapesEl = document.getElementById('shapes');
  var shapeImgInput = document.getElementById('shapeImgInput');
  var shapeGroupTip = document.getElementById('shapeGroupTip');
  var colorsEl = document.getElementById('colors');
  var colorRow = document.getElementById('colorRow');
  var colorGroupTip = document.getElementById('colorGroupTip');
  var customColor = document.getElementById('customColor');
  var paintBtn = document.getElementById('paintBtn');
  var paintToolSeg = document.getElementById('paintToolSeg');
  var paintColor = document.getElementById('paintColor');
  var paintColorsEl = document.getElementById('paintColors');
  var paintGroupTip = document.getElementById('paintGroupTip');
  var paintClearBtn = document.getElementById('paintClearBtn');
  var paintBar = document.getElementById('paintBar');
  var paintBarClose = document.getElementById('paintBarClose');
  var fillSeg = document.getElementById('fillSeg');
  var strokeRow = document.getElementById('strokeRow');
  var strokeRange = document.getElementById('strokeRange');
  var strokeVal = document.getElementById('strokeVal');
  var alphaRange = document.getElementById('alphaRange');
  var alphaVal = document.getElementById('alphaVal');
  var groupBtn = document.getElementById('groupBtn');
  var ungroupBtn = document.getElementById('ungroupBtn');
  var snapBtn = document.getElementById('snapBtn');
  var raiseBtn = document.getElementById('raiseBtn');
  var saveShapeBtn = document.getElementById('saveShapeBtn');
  var flipHBtn = document.getElementById('flipHBtn');
  var flipVBtn = document.getElementById('flipVBtn');
  var copyBtn = document.getElementById('copyBtn');
  var alignGrid = document.getElementById('alignGrid');
  var undoBtn = document.getElementById('undoBtn');
  var clearBtn = document.getElementById('clearBtn');
  var doneBtn = document.getElementById('doneBtn');
  var hintDefault = hintEl ? hintEl.textContent : '';

  // ---------- 状态 ----------
  var decorData = loadDecor();
  var customColors = loadCustomColors();
  var customImages = loadCustomImages();
  var customImageMap = {};   // id -> { id, src, w, h, img, ready }
  var curWall = 'front';
  var selId = null;          // 当前选中的图案 id
  var multiMode = false;     // 框选打组模式
  var multiIds = [];         // 框选模式下已选中的图案 id 列表
  var marquee = null;        // 手指滑动框选：{ startX, startY, curX, curY, moved }
  var shapeDrag = null;      // 从形状面板拖拽形状到画布新增
  var pendingDeselect = false; // 空白处按下、等待抬起时取消选中
  var ADD_SHAPE_R = 0.18;    // 新增图案的默认半径（相对画布高度）
  var anchorId = null;       // 对齐锚点（属于锚点分组/图案的一个 id）
  var anchorPickMode = false; // 正在点选新的锚点
  var undoStack = [];        // 每面墙一个栈：{ wall, snapshot }
  var drag = null;           // { mode:'move'|'resize', id, startX, startY, orig }
  var snapGuides = [];       // 拖动时的锚点对齐辅助线：{ type:'v'|'h', pos, from, to }
  var canvasRect = { x: 0, y: 0, w: 1, h: 1 };   // 画布在页面上的位置（CSS 像素）
  var cssW = 1, cssH = 1;    // 画布 CSS 尺寸（已包含缩放）
  var viewZoom = 1;          // 画布放大倍率（1 ~ 4）
  var ZOOM_MIN = 1, ZOOM_MAX = 4, ZOOM_STEP = 1.25;
  var panMode = false;       // 平移模式：拖动画布平移而非操作图形
  var panDrag = null;        // { id, x, y, sl, st }
  var activePointers = {};   // 当前按在画布上的手指/指针：id -> { x, y }
  var ignoredPointers = {};  // 被忽略的指针（如拖新图形时/手写笔使用中的手掌触摸），吞掉其后续事件
  var penActive = false;     // 手写笔正在操作画布：忽略触摸点，避免手掌误触
  var pinch = null;          // 双指缩放：{ dist, midX, midY, zoom }
  var suppressUntilAllUp = false; // 双指手势结束后忽略剩余手指的抬起/点击
  var snapEnabled = true;    // 吸附对齐开关（默认开启）
  var paintTool = 'pencil';  // 当前涂色工具：pencil / brush / crayon / eraser
  var paintActive = null;    // 正在进行的涂色描边：{ id, pointerId, lastLx, lastLy }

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

  // ---------- 自定义颜色历史 ----------
  // 用户用取色器选过的颜色会追加到标准色那一行里；已存在（忽略大小写）则不重复追加。
  // 取色器拖动过程中会连续触发 input，这里做三重校验：
  //   1) 颜色值必须是合法的 #RRGGBB
  //   2) 与标准色 / 已有自定义色重复（忽略大小写）不追加
  //   3) 与上一次追加的颜色相同不追加（拖动时同一颜色会反复触发）
  //   4) 总数不超过 CUSTOM_COLORS_MAX，超出时丢弃最旧的
  function loadCustomColors() {
    try {
      var raw = localStorage.getItem(CUSTOM_COLORS_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (typeof arr[i] === 'string' && /^#[0-9a-fA-F]{6}$/.test(arr[i])) {
          var c = arr[i].toUpperCase();
          if (out.indexOf(c) === -1) out.push(c);   // 读入时也去重
        }
      }
      if (out.length > CUSTOM_COLORS_MAX) out = out.slice(out.length - CUSTOM_COLORS_MAX);
      return out;
    } catch (e) { return []; }
  }

  function saveCustomColors() {
    try { localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(customColors)); } catch (e) {}
  }

  // 追加一个自定义颜色；已存在（含标准色）则返回 false
  function addCustomColor(color) {
    if (typeof color !== 'string') return false;
    var c = color.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(c)) return false;
    for (var i = 0; i < PALETTE.length; i++) {
      if (PALETTE[i].toUpperCase() === c) return false;
    }
    for (var j = 0; j < customColors.length; j++) {
      if (customColors[j] === c) return false;
    }
    customColors.push(c);
    if (customColors.length > CUSTOM_COLORS_MAX) customColors.shift();
    saveCustomColors();
    return true;
  }

  // 兜底：把 localStorage 里已经堆进去的重复项清掉（旧版本拖动时写进去的）
  function dedupeCustomColors() {
    var seen = {}, out = [];
    for (var i = 0; i < customColors.length; i++) {
      var c = customColors[i];
      if (seen[c]) continue;
      seen[c] = 1;
      out.push(c);
    }
    if (out.length > CUSTOM_COLORS_MAX) out = out.slice(out.length - CUSTOM_COLORS_MAX);
    if (out.length !== customColors.length) {
      customColors = out;
      saveCustomColors();
    }
  }

  // ---------- 自定义图片（形状面板中的自定义形状） ----------
  // 图片压缩后以 data URL 存在 localStorage；图形数据里用 shape = 'img:<id>' 引用
  function loadCustomImages() {
    try {
      var raw = localStorage.getItem(CUSTOM_IMAGES_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        var it = arr[i];
        if (it && typeof it.id === 'string' && typeof it.src === 'string' &&
            it.src.indexOf('data:image/') === 0 &&
            typeof it.w === 'number' && it.w > 0 && typeof it.h === 'number' && it.h > 0) {
          out.push({ id: it.id, src: it.src, w: it.w, h: it.h });
        }
      }
      if (out.length > CUSTOM_IMAGES_MAX) out = out.slice(out.length - CUSTOM_IMAGES_MAX);
      return out;
    } catch (e) { return []; }
  }

  function saveCustomImages() {
    try { localStorage.setItem(CUSTOM_IMAGES_KEY, JSON.stringify(customImages)); return true; }
    catch (e) { return false; }
  }

  function registerCustomImage(entry) {
    var img = new Image();
    var e = { id: entry.id, src: entry.src, w: entry.w, h: entry.h, img: img, ready: false };
    img.onload = function () {
      e.ready = true;
      var shape = 'img:' + entry.id;
      var tile = shapesEl ? shapesEl.querySelector('.dshape[data-shape="' + shape + '"]') : null;
      if (tile) {
        var pv = tile.querySelector('canvas');
        if (pv) paintShapePreview(pv, shape, tile.classList.contains('active'));
      }
      render();
    };
    img.onerror = function () { e.ready = true; render(); };
    img.src = entry.src;
    customImageMap[entry.id] = e;
  }

  function initCustomImages() {
    for (var i = 0; i < customImages.length; i++) registerCustomImage(customImages[i]);
  }

  function customImageEntry(shape) {
    if (!shape || shape.indexOf('img:') !== 0) return null;
    return customImageMap[shape.slice(4)] || null;
  }

  function addCustomImageFile(file) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) return;
    if (customImages.length >= CUSTOM_IMAGES_MAX) {
      alert('最多保存 ' + CUSTOM_IMAGES_MAX + ' 张自定义图片，删除几张已保存的再试试');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var srcImg = new Image();
      srcImg.onload = function () {
        var w = srcImg.naturalWidth || srcImg.width, h = srcImg.naturalHeight || srcImg.height;
        if (!w || !h) return;
        // 缩到最大边 384px（保留透明通道），控制存储体积
        var maxSide = 384;
        var scale = Math.min(1, maxSide / Math.max(w, h));
        var dw = Math.max(1, Math.round(w * scale)), dh = Math.max(1, Math.round(h * scale));
        var cv = document.createElement('canvas');
        cv.width = dw; cv.height = dh;
        var g = cv.getContext('2d');
        g.drawImage(srcImg, 0, 0, dw, dh);
        var data = cv.toDataURL('image/png');
        if (data.length > 200000) {
          try {
            var webp = cv.toDataURL('image/webp', 0.9);
            if (webp.indexOf('data:image/webp') === 0 && webp.length < data.length) data = webp;
          } catch (err) {}
        }
        var entry = {
          id: 'im' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
          src: data, w: dw, h: dh
        };
        customImages.push(entry);
        if (!saveCustomImages()) {
          customImages.pop();
          alert('存储空间不足，无法添加图片');
          return;
        }
        registerCustomImage(entry);
        buildShapes();
        render();
      };
      srcImg.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  // 把选中的图形（单图形 / 打组 / 裁切结果）快照成自定义形状，添加到形状面板
  function saveSelectionAsShape() {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return false;
    var grp = groupOf(sel.id);
    if (!grp.length) return false;
    // 可见成员范围（旧裁切结构里的裁切板不可见，不计入）
    var visible = [];
    for (var vi = 0; vi < grp.length; vi++) {
      if (grp[vi].clipMask) continue;
      visible.push(grp[vi]);
    }
    if (!visible.length) visible = grp;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var bi = 0; bi < visible.length; bi++) {
      var vb = itemWorldBox(visible[bi]);
      if (vb.minX < minX) minX = vb.minX;
      if (vb.minY < minY) minY = vb.minY;
      if (vb.maxX > maxX) maxX = vb.maxX;
      if (vb.maxY > maxY) maxY = vb.maxY;
    }
    var pad = 4;
    var cropX = Math.max(0, minX - pad), cropY = Math.max(0, minY - pad);
    var cropR = Math.min(cssW, maxX + pad), cropB = Math.min(cssH, maxY + pad);
    var srcW = Math.max(1, cropR - cropX), srcH = Math.max(1, cropB - cropY);
    // 用全尺寸离屏画布按当前渲染方式绘制所选图形
    var full = document.createElement('canvas');
    full.width = canvas.width;
    full.height = canvas.height;
    var fg = full.getContext('2d');
    var dpr = canvas.width / Math.max(1, cssW);
    fg.setTransform(dpr, 0, 0, dpr, 0, 0);
    var activeMasks = {};
    for (var ci = 0; ci < grp.length; ci++) {
      if (!grp[ci].clipTo) continue;
      for (var mj = 0; mj < grp.length; mj++) {
        if (grp[mj].clipMask && grp[mj].id === grp[ci].clipTo) activeMasks[grp[mj].id] = 1;
      }
    }
    for (var ii = 0; ii < grp.length; ii++) {
      var it = grp[ii];
      if (it.clipMask && activeMasks[it.id]) continue;
      if (it.cuts && it.cuts.length) {
        drawShapeWithCutouts(it, itemCutMasks(it), fg);
        if (it.paint && it.paint.length) drawItemPaint(it, fg, full.width, full.height, dpr, clipMaskScratch);
        continue;
      }
      if (it.clipTo) {
        var maskIt = findItem(it.clipTo);
        if (maskIt && maskIt.clipMask) {
          drawClippedShape(it, maskIt, fg);
          if (it.paint && it.paint.length) drawItemPaint(it, fg, full.width, full.height, dpr, clipMaskScratch);
          continue;
        }
      }
      drawShape(fg, it.shape, it.x * cssW, it.y * cssH, it.r * cssH, it.color,
        it.fill !== false, it.strokeW, it.rot || 0, it.alpha === undefined ? 1 : it.alpha,
        false, !!it.flipX, !!it.flipY);
      if (it.paint && it.paint.length) drawItemPaint(it, fg, full.width, full.height, dpr);
    }
    // 裁剪到紧凑包围盒，输出透明背景图片
    var maxSide = 384;
    var k = Math.min(2, maxSide / Math.max(srcW, srcH));
    if (!(k > 0)) k = 1;
    var outW = Math.max(1, Math.round(srcW * k));
    var outH = Math.max(1, Math.round(srcH * k));
    var snap = document.createElement('canvas');
    snap.width = outW; snap.height = outH;
    var sg = snap.getContext('2d');
    sg.imageSmoothingEnabled = true;
    try { sg.imageSmoothingQuality = 'high'; } catch (err) {}
    sg.drawImage(full, cropX * dpr, cropY * dpr, srcW * dpr, srcH * dpr, 0, 0, outW, outH);
    var data = snap.toDataURL('image/png');
    if (data.length > 200000) {
      try {
        var webp = snap.toDataURL('image/webp', 0.9);
        if (webp.indexOf('data:image/webp') === 0 && webp.length < data.length) data = webp;
      } catch (err2) {}
    }
    var entry = {
      id: 'im' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      src: data, w: outW, h: outH
    };
    customImages.push(entry);
    if (!saveCustomImages()) {
      customImages.pop();
      alert('存储空间不足，无法添加形状');
      return false;
    }
    registerCustomImage(entry);
    // 存入后取消选中，形状面板保持打开且可交互，可立即拖拽新形状使用
    selId = null;
    snapGuides = [];
    buildShapes();
    render();
    return true;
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

  // ---------- 分组 ----------
  // 每个图案可选字段 gid（组 id）。同 gid 的图案视为一组，一起移动/缩放/旋转/改属性。
  // 没有 gid 的图案是独立图案；旧数据没有该字段，完全兼容。
  function newGid() {
    return 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  }

  // 与 id 同组的全部图案（含自己）；未分组时只返回自己
  function groupOf(id) {
    var it = findItem(id);
    if (!it) return [];
    if (!it.gid) return [it];
    var arr = wallItems(), out = [];
    for (var i = 0; i < arr.length; i++) if (arr[i].gid === it.gid) out.push(arr[i]);
    return out;
  }

  // 各形状在本地坐标下的紧致包围盒（单位为 r 的倍数：[minX, minY, maxX, maxY]）
  var SHAPE_BOX = {
    star: [-0.9511, -1, 0.9511, 0.809],
    heart: [-0.7923, -0.7558, 0.7923, 0.75],
    ring: [-1, -1, 1, 1],
    dot: [-1, -1, 1, 1],
    triangle: [-0.8661, -1, 0.8661, 0.5],
    flower: [-0.9145, -0.94, 0.9145, 0.8406],
    square: [-0.86, -0.86, 0.86, 0.86],
    diamond: [-0.78, -1, 0.78, 1],
    cross: [-0.95, -0.95, 0.95, 0.95],
    moon: [-1, -1, 0.7844, 1],
    cloud: [-0.88, -0.78, 0.9, 0.56],
    note: [-0.70, -0.96, 0.72, 0.95]
  };

  // 旧裁切结构（裁切板 + 被裁切图形两个图案）→ 转换成本地坐标下的挖空描述
  function clipCutFrom(it, mask) {
    var R = it.r * cssH;
    if (!R || !it.r) return null;
    var wx = (mask.x - it.x) * cssW, wy = (mask.y - it.y) * cssH;
    var base = (it.rot || 0) * Math.PI / 180, cos = Math.cos(base), sin = Math.sin(base);
    var lx = (wx * cos + wy * sin) / R;
    var ly = (-wx * sin + wy * cos) / R;
    var fx = it.flipX ? -1 : 1, fy = it.flipY ? -1 : 1, s = fx * fy;
    var mfx = mask.flipX ? -1 : 1, mfy = mask.flipY ? -1 : 1;
    return {
      shape: mask.shape,
      dx: fx * lx,
      dy: fy * ly,
      rr: mask.r / it.r,
      rot: s * ((mask.rot || 0) - (it.rot || 0)),
      fx: fx * mfx,
      fy: fy * mfy
    };
  }

  // 图形本地的挖空列表（新结构 cuts；旧裁切结构动态换算）
  function itemLocalCuts(it) {
    if (it.cuts && it.cuts.length) return it.cuts;
    if (it.clipTo) {
      var mask = findItem(it.clipTo);
      if (mask && mask.clipMask) {
        var c = clipCutFrom(it, mask);
        if (c) return [c];
      }
    }
    return null;
  }

  // 深拷贝挖空描述：嵌套保存裁切板自身的挖空（透明区域不能再参与裁切）
  function cloneCuts(cuts) {
    if (!Array.isArray(cuts)) return [];
    var out = [];
    for (var i = 0; i < cuts.length; i++) {
      var c = cuts[i], copy = {};
      for (var k in c) {
        if (!Object.prototype.hasOwnProperty.call(c, k) || k === 'cuts') continue;
        copy[k] = c[k];
      }
      if (c.cuts && c.cuts.length) copy.cuts = cloneCuts(c.cuts);
      out.push(copy);
    }
    return out;
  }

  // 深拷贝涂色笔画（结构与 cuts 类似：复制时需要独立副本，不能共享引用）
  function clonePaintStrokes(strokes) {
    if (!Array.isArray(strokes)) return [];
    var out = [];
    for (var i = 0; i < strokes.length; i++) {
      var s = strokes[i], pts = [];
      for (var j = 0; j < (s.pts || []).length; j++) pts.push({ u: s.pts[j].u, v: s.pts[j].v });
      out.push({ tool: s.tool, color: s.color, alpha: s.alpha, w: s.w, pts: pts });
    }
    return out;
  }

  // 把“某图形本地坐标系里的挖空描述”递归展开为世界坐标下的挖空轮廓。
  // cuts 里某个裁切板自身可能带 cuts，展开时按裁切板当前的位置/大小/角度/翻转继续换算，
  // 渲染和紧致包围盒只需处理展开后的扁平轮廓（嵌套轮廓挂在 cuts 上递归挖空）。
  function expandCuts(cuts, ox, oy, R, rotOwner, fx, fy) {
    var out = [];
    if (!cuts || !cuts.length) return out;
    var rad = (rotOwner || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    var s = fx * fy;
    for (var i = 0; i < cuts.length; i++) {
      var c = cuts[i];
      var lx = fx * c.dx * R, ly = fy * c.dy * R;
      var x = ox + lx * cos - ly * sin;
      var y = oy + lx * sin + ly * cos;
      var r = c.rr * R;
      var rot = (rotOwner || 0) + s * (c.rot || 0);
      var cfx = fx * (c.fx === undefined ? 1 : c.fx);
      var cfy = fy * (c.fy === undefined ? 1 : c.fy);
      var m = {
        shape: c.shape, x: x, y: y, r: r, rot: rot, strokeW: 0.06,
        flipX: cfx === -1, flipY: cfy === -1
      };
      if (c.cuts && c.cuts.length) m.cuts = expandCuts(c.cuts, x, y, r, rot, cfx, cfy);
      out.push(m);
    }
    return out;
  }

  // 裁切后的紧致本地包围盒缓存：key -> [minX, minY, maxX, maxY]（单位为 r 的倍数）
  var cutBoxCache = {};
  // 把形状（含挖空）栅格化后扫描实际占用像素，重新计算裁切后剩余的占用空间
  function rasterCutBox(it, cuts, fx, fy) {
    if (it.shape && it.shape.indexOf('img:') === 0) {
      var imgEntry = customImageEntry(it.shape);
      if (!imgEntry || !imgEntry.ready) return null;
    }
    var key = JSON.stringify([it.shape, it.fill !== false, it.strokeW || 0, fx, fy, cuts]);
    if (Object.prototype.hasOwnProperty.call(cutBoxCache, key)) return cutBoxCache[key];
    var S = 160, Rr = 60, cx = S / 2, cy = S / 2;
    var cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    var g = cv.getContext('2d');
    drawShape(g, it.shape, cx, cy, Rr, '#000000', it.fill !== false, it.strokeW || 0.06,
      0, 1, false, fx === -1, fy === -1);
    g.globalCompositeOperation = 'destination-out';
    var expanded = expandCuts(cuts, cx, cy, Rr, 0, fx, fy);
    var smallRenderer = null;
    for (var i = 0; i < expanded.length; i++) {
      var m = expanded[i];
      if (m.cuts && m.cuts.length) {
        if (!smallRenderer) smallRenderer = createMaskSilhouetteRenderer(S, S, 1);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'destination-out';
        g.globalAlpha = 1;
        g.drawImage(smallRenderer.render(m, 0), 0, 0);
      } else {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'destination-out';
        g.globalAlpha = 1;
        drawShape(g, m.shape, m.x, m.y, m.r, '#FFFFFF', true, m.strokeW || 0.06,
          m.rot || 0, 1, true, !!m.flipX, !!m.flipY);
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    var data;
    try { data = g.getImageData(0, 0, S, S).data; } catch (err) { return null; }
    var minX = S, minY = S, maxX = -1, maxY = -1;
    for (var y = 0; y < S; y++) {
      for (var x = 0; x < S; x++) {
        if (data[(y * S + x) * 4 + 3] > 4) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;   // 完全被裁掉：回退原包围盒
    var box = [
      Math.round(((minX - cx) / Rr) * 1000) / 1000,
      Math.round(((minY - cy) / Rr) * 1000) / 1000,
      Math.round(((maxX + 1 - cx) / Rr) * 1000) / 1000,
      Math.round(((maxY + 1 - cy) / Rr) * 1000) / 1000
    ];
    if (Object.keys(cutBoxCache).length > 400) cutBoxCache = {};
    cutBoxCache[key] = box;
    return box;
  }

  // 形状的紧致本地包围盒（包含描边宽度、翻转与裁切影响）
  // 按图形缓存：成组后每一帧（哪怕什么都没动）都要给组里每个成员重新算一遍紧致包围盒，
  // 裁切过的图形还要走 rasterCutBox 先 JSON.stringify 整棵 cuts 树再查缓存——
  // 图形本身没变时这步也该跳过，不然裁切+打组的东西一多，光算包围盒就先卡住了
  var shapeBoxCache = new WeakMap();
  function shapeLocalBox(it) {
    var fx = it.flipX ? -1 : 1, fy = it.flipY ? -1 : 1;
    var cuts = itemLocalCuts(it);
    var sig = it.shape + '|' + (it.fill !== false) + '|' + (it.strokeW || 0) + '|' +
      fx + ',' + fy + '|' + (cuts ? cuts.length : 0) + '|' + (it.r * cssH);
    var cached = shapeBoxCache.get(it);
    if (cached && cached.sig === sig && cached.cutsRef === cuts) return cached.box;
    var imgEntry = customImageEntry(it.shape);
    var base;
    if (imgEntry && imgEntry.w > 0 && imgEntry.h > 0) {
      var ar = imgEntry.w / imgEntry.h;
      base = ar >= 1 ? [-1, -1 / ar, 1, 1 / ar] : [-ar, -1, ar, 1];
    } else {
      var b = SHAPE_BOX[it.shape];
      var minX, minY, maxX, maxY;
      if (b) { minX = b[0]; minY = b[1]; maxX = b[2]; maxY = b[3]; }
      else { minX = -1; minY = -1; maxX = 1; maxY = 1; }
      var rPx = it.r * cssH;
      if (it.shape === 'ring') {
        var rp = rPx > 0 ? Math.max(1 / rPx, 0.13) : 0.13;
        minX -= rp; minY -= rp; maxX += rp; maxY += rp;
      } else if (it.fill === false && it.shape !== 'flower' && it.shape !== 'note' && rPx > 0) {
        var pad = Math.max(0.5 / rPx, it.strokeW || 0.06);
        minX -= pad; minY -= pad; maxX += pad; maxY += pad;
      }
      if (fx === -1) { var t = -maxX; maxX = -minX; minX = t; }
      if (fy === -1) { var t2 = -maxY; maxY = -minY; minY = t2; }
      base = [minX, minY, maxX, maxY];
    }
    var result = base;
    if (cuts && cuts.length) {
      var cutBox = rasterCutBox(it, cuts, fx, fy);
      if (cutBox) result = cutBox;
    }
    shapeBoxCache.set(it, { sig: sig, cutsRef: cuts, box: result });
    return result;
  }

  // 一组图案的紧致包围盒（画布 CSS 像素）：{ cx, cy, halfW, halfH }
  // 单个图案（考虑旋转）的包围盒（画布像素）
  function itemWorldBox(it) {
    var cx = it.x * cssW, cy = it.y * cssH, rPx = it.r * cssH;
    var b = shapeLocalBox(it);
    var x0 = b[0] * rPx, x1 = b[2] * rPx, y0 = b[1] * rPx, y1 = b[3] * rPx;
    var rot = it.rot || 0;
    if (rot) {
      var rad = rot * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      var lx = (x0 + x1) / 2, ly = (y0 + y1) / 2;
      var hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
      var wx = cx + lx * cos - ly * sin, wy = cy + lx * sin + ly * cos;
      var ehw = Math.abs(hw * cos) + Math.abs(hh * sin);
      var ehh = Math.abs(hw * sin) + Math.abs(hh * cos);
      return { minX: wx - ehw, minY: wy - ehh, maxX: wx + ehw, maxY: wy + ehh };
    }
    return { minX: cx + x0, minY: cy + y0, maxX: cx + x1, maxY: cy + y1 };
  }

  function unionItemBoxes(items) {
    var u = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (var i = 0; i < items.length; i++) {
      var b = itemWorldBox(items[i]);
      if (b.minX < u.minX) u.minX = b.minX;
      if (b.minY < u.minY) u.minY = b.minY;
      if (b.maxX > u.maxX) u.maxX = b.maxX;
      if (b.maxY > u.maxY) u.maxY = b.maxY;
    }
    return u;
  }

  function groupBox(items) {
    // 裁切单元：裁切板自身不显示，被裁切图形只显示在裁切板轮廓外 → 包围盒按被裁切图形计算
    var visible = [];
    for (var mi = 0; mi < items.length; mi++) {
      if (!items[mi].clipMask) visible.push(items[mi]);
    }
    if (!visible.length) visible = items;
    var box = unionItemBoxes(visible);
    return {
      cx: (box.minX + box.maxX) / 2, cy: (box.minY + box.maxY) / 2,
      halfW: Math.max(1, (box.maxX - box.minX) / 2), halfH: Math.max(1, (box.maxY - box.minY) / 2)
    };
  }

  // ---------- 拖动/缩放/旋转对齐：9 锚点（包围盒 左/中/右 × 上/中/下） ----------
  var SNAP_DIST = 8;     // 吸附阈值（CSS 像素）
  var GUIDE_EPS = 0.75;  // 判断已对齐的误差（CSS 像素）
  var ROT_SPECIAL_STEP = 45;   // 特殊角度间隔（度）
  var ROT_SPECIAL_SNAP = 5;    // 拖动时吸附到特殊角度的阈值（度）

  function normDeg(d) {
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return d;
  }

  // 输入框显示与旋转弧度用：0~360°
  function deg360(d) {
    var v = d % 360;
    if (v < 0) v += 360;
    return v;
  }
  function fmtDeg(d) {
    var v = Math.round(deg360(d) * 100) / 100;
    if (v >= 360) v = 0;
    return String(v);
  }

  // 当前角度正好落在特殊角度（45° 的倍数）上时返回该角度，否则 null
  function specialAngleOf(deg) {
    var target = Math.round(deg / ROT_SPECIAL_STEP) * ROT_SPECIAL_STEP;
    if (Math.abs(normDeg(deg - target)) <= 0.05) return normDeg(target);
    return null;
  }

  // 特殊角度的虚线标记（沿当前朝向穿过选中框中心），样式与锚点对齐辅助线一致
  function specialRotGuide() {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return null;
    var ang = specialAngleOf(sel.rot || 0);
    if (ang === null) return null;
    var f = selFrame();
    if (!f) return null;
    var rad = ang * Math.PI / 180;
    var dx = Math.cos(rad), dy = Math.sin(rad);
    var half = Math.abs(f.halfW * dx) + Math.abs(f.halfH * dy) + 20;
    return {
      type: 'line',
      x1: f.cx - dx * half, y1: f.cy - dy * half,
      x2: f.cx + dx * half, y2: f.cy + dy * half
    };
  }

  function boxAnchors(b) {
    var xs = [b.cx - b.halfW, b.cx, b.cx + b.halfW];
    var ys = [b.cy - b.halfH, b.cy, b.cy + b.halfH];
    var out = [];
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) out.push({ x: xs[j], y: ys[i] });
    }
    return out;
  }

  // 一个单元（单个图案或整组）的 9 个锚点；单个旋转的图案跟随其选中框旋转
  function unitAnchors(items) {
    if (items.length === 1) {
      var it = items[0];
      var cx = it.x * cssW, cy = it.y * cssH, rPx = it.r * cssH;
      var b = shapeLocalBox(it);
      var xs = [b[0] * rPx, (b[0] + b[2]) / 2 * rPx, b[2] * rPx];
      var ys = [b[1] * rPx, (b[1] + b[3]) / 2 * rPx, b[3] * rPx];
      var rad = (it.rot || 0) * Math.PI / 180;
      var cos = Math.cos(rad), sin = Math.sin(rad);
      var out = [];
      for (var i = 0; i < 3; i++) {
        for (var j = 0; j < 3; j++) {
          var ox = xs[j], oy = ys[i];
          out.push({ x: cx + ox * cos - oy * sin, y: cy + ox * sin + oy * cos });
        }
      }
      return out;
    }
    return boxAnchors(groupBox(items));
  }

  function anchorsSpan(anchors) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < anchors.length; i++) {
      if (anchors[i].x < minX) minX = anchors[i].x;
      if (anchors[i].x > maxX) maxX = anchors[i].x;
      if (anchors[i].y < minY) minY = anchors[i].y;
      if (anchors[i].y > maxY) maxY = anchors[i].y;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  // 被拖动单元之外的其他单元：未分组的图案各自一个单元，已分组的整组作为一个单元
  function otherUnits(dragIds) {
    var arr = wallItems();
    var seen = {}, units = [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (dragIds[it.id] || seen[it.id]) continue;
      var grp = it.gid ? groupOf(it.id) : [it];
      var members = [];
      for (var g = 0; g < grp.length; g++) {
        if (dragIds[grp[g].id] || seen[grp[g].id]) continue;
        seen[grp[g].id] = 1;
        members.push(grp[g]);
      }
      if (!members.length) continue;
      var anchors = unitAnchors(members);
      units.push({ anchors: anchors, span: anchorsSpan(anchors), items: members });
    }
    return units;
  }

  function flattenTargets(units) {
    var targets = [];
    for (var u = 0; u < units.length; u++) {
      var ua = units[u].anchors;
      for (var k = 0; k < ua.length; k++) {
        targets.push({ x: ua[k].x, y: ua[k].y, span: units[u].span });
      }
    }
    return targets;
  }

  // 计算拖动位移（CSS 像素）：吸附最近的锚点对齐，并限制在画布范围内
  function snapMoveDelta(orig, units, rawX, rawY, minX, maxX, minY, maxY) {
    rawX = clamp(rawX, minX, maxX);
    rawY = clamp(rawY, minY, maxY);
    var anchors = unitAnchors(orig);
    var targets = flattenTargets(units);
    var adjX = 0, adjY = 0, bestX = SNAP_DIST + 1, bestY = SNAP_DIST + 1;
    for (var i = 0; i < anchors.length; i++) {
      for (var t = 0; t < targets.length; t++) {
        var dx = targets[t].x - (anchors[i].x + rawX);
        if (Math.abs(dx) < bestX) { bestX = Math.abs(dx); adjX = dx; }
        var dy = targets[t].y - (anchors[i].y + rawY);
        if (Math.abs(dy) < bestY) { bestY = Math.abs(dy); adjY = dy; }
      }
    }
    return {
      shiftX: clamp(rawX + adjX, minX, maxX),
      shiftY: clamp(rawY + adjY, minY, maxY)
    };
  }

  // 通用参数吸附（缩放比例 k / 旋转角度）：用有限差分求锚点移动方向，
  // 在 snapTol 内找最近对齐并把参数修正到精确对齐（snapTol 默认 SNAP_DIST）
  function snapParam(units, param, anchorsFn, eps, minP, maxP, snapTol) {
    var tol = snapTol || SNAP_DIST;
    var cur = anchorsFn(param);
    var targets = flattenTargets(units);
    var cands = [];
    for (var i = 0; i < cur.length; i++) {
      for (var t = 0; t < targets.length; t++) {
        var dx = targets[t].x - cur[i].x;
        if (Math.abs(dx) <= tol) cands.push({ i: i, axis: 'x', t: targets[t], diff: dx });
        var dy = targets[t].y - cur[i].y;
        if (Math.abs(dy) <= tol) cands.push({ i: i, axis: 'y', t: targets[t], diff: dy });
      }
    }
    if (!cands.length) return { param: param, anchors: cur };
    cands.sort(function (a, b) { return Math.abs(a.diff) - Math.abs(b.diff); });
    var plus = anchorsFn(param + eps);
    function maxMove(from, to) {
      var m2 = 0;
      for (var m = 0; m < to.length; m++) {
        var ddx = to[m].x - from[m].x, ddy = to[m].y - from[m].y;
        var d2 = ddx * ddx + ddy * ddy;
        if (d2 > m2) m2 = d2;
      }
      return Math.sqrt(m2);
    }
    for (var c = 0; c < cands.length; c++) {
      var cd = cands[c];
      var slope = cd.axis === 'x'
        ? (plus[cd.i].x - cur[cd.i].x) / eps
        : (plus[cd.i].y - cur[cd.i].y) / eps;
      if (Math.abs(slope) < 1e-4) continue;
      var np = param + cd.diff / slope;
      if (np < minP || np > maxP) continue;
      var after = anchorsFn(np);
      // 防止旋转后某些锚点对缩放/旋转角度的变化极不敏感，导致为对齐而大幅跳变
      if (maxMove(cur, after) > tol * 3) continue;
      var err = cd.axis === 'x'
        ? Math.abs(after[cd.i].x - cd.t.x)
        : Math.abs(after[cd.i].y - cd.t.y);
      if (err <= GUIDE_EPS) {
        // 再做一次斜率修正，尽量贴近精确对齐（旋转等非线性变换）
        var plus2 = anchorsFn(np + eps);
        var slope2 = cd.axis === 'x'
          ? (plus2[cd.i].x - after[cd.i].x) / eps
          : (plus2[cd.i].y - after[cd.i].y) / eps;
        if (Math.abs(slope2) > 1e-4) {
          var resid = cd.axis === 'x' ? cd.t.x - after[cd.i].x : cd.t.y - after[cd.i].y;
          var np2 = np + resid / slope2;
          if (np2 >= minP && np2 <= maxP) {
            var after2 = anchorsFn(np2);
            var err2 = cd.axis === 'x'
              ? Math.abs(after2[cd.i].x - cd.t.x)
              : Math.abs(after2[cd.i].y - cd.t.y);
            if (err2 < err && maxMove(cur, after2) <= tol * 3) { np = np2; after = after2; }
          }
        }
        return { param: np, anchors: after };
      }
    }
    return { param: param, anchors: cur };
  }

  // 缩放时的比例范围：让整组用同一个比例缩放，避免个别图案碰到大小/边界限制后被单独钳制而错位
  function resizeRange(orig, pivot) {
    var minK = 0.02, maxK = 30;
    for (var i = 0; i < orig.length; i++) {
      var o = orig[i];
      if (R_MIN / o.r > minK) minK = R_MIN / o.r;
      if (R_MAX / o.r < maxK) maxK = R_MAX / o.r;
      var dx = o.x * cssW - pivot.x;
      if (dx > 1e-6) maxK = Math.min(maxK, (cssW - pivot.x) / dx);
      else if (dx < -1e-6) maxK = Math.min(maxK, pivot.x / -dx);
      var dy = o.y * cssH - pivot.y;
      if (dy > 1e-6) maxK = Math.min(maxK, (cssH - pivot.y) / dy);
      else if (dy < -1e-6) maxK = Math.min(maxK, pivot.y / -dy);
    }
    if (minK > maxK) minK = maxK;
    return { minK: Math.max(0.02, minK), maxK: Math.max(minK, maxK) };
  }

  // 旋转可行角度范围（相对按下时）：整组一起转，避免个别图案被画布边界钳制后错位
  function rotateRange(orig, pivot) {
    function inside(deg) {
      var rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      for (var i = 0; i < orig.length; i++) {
        var o = orig[i];
        var dx = o.x * cssW - pivot.x, dy = o.y * cssH - pivot.y;
        var x = pivot.x + dx * cos - dy * sin;
        var y = pivot.y + dx * sin + dy * cos;
        if (x < -1e-6 || x > cssW + 1e-6 || y < -1e-6 || y > cssH + 1e-6) return false;
      }
      return true;
    }
    var full = true;
    for (var i = 0; i < orig.length; i++) {
      var o = orig[i];
      var rad = Math.hypot(o.x * cssW - pivot.x, o.y * cssH - pivot.y);
      if (pivot.x - rad < -1e-6 || pivot.x + rad > cssW + 1e-6 ||
          pivot.y - rad < -1e-6 || pivot.y + rad > cssH + 1e-6) { full = false; break; }
    }
    if (full) return { minDelta: -360, maxDelta: 360 };
    function bound(dir) {
      var lastOk = 0, bad = null;
      for (var a = 1; a <= 360; a++) {
        if (!inside(dir * a)) { bad = a; break; }
        lastOk = a;
      }
      if (bad === null) return dir * 360;
      var lo = lastOk, hi = bad;
      for (var it = 0; it < 20; it++) {
        var mid = (lo + hi) / 2;
        if (inside(dir * mid)) lo = mid; else hi = mid;
      }
      return dir * lo;
    }
    return { minDelta: bound(-1), maxDelta: bound(1) };
  }

  // 缩放/旋转时的几何变换（返回变换后的图案副本，不改原数据）
  function transformedResize(orig, pivot, k) {
    var out = [];
    for (var i = 0; i < orig.length; i++) {
      var o = orig[i];
      out.push({
        id: o.id,
        x: clamp01((pivot.x + (o.x * cssW - pivot.x) * k) / cssW),
        y: clamp01((pivot.y + (o.y * cssH - pivot.y) * k) / cssH),
        r: clamp(o.r * k, R_MIN, R_MAX),
        rot: o.rot || 0,
        shape: o.shape, fill: o.fill, strokeW: o.strokeW,
        clipMask: o.clipMask, clipTo: o.clipTo,
        cuts: o.cuts, flipX: o.flipX, flipY: o.flipY
      });
    }
    return out;
  }

  function transformedRotate(orig, pivot, delta) {
    var rad = delta * Math.PI / 180;
    var cos = Math.cos(rad), sin = Math.sin(rad);
    var out = [];
    for (var i = 0; i < orig.length; i++) {
      var o = orig[i];
      var px0 = o.x * cssW - pivot.x, py0 = o.y * cssH - pivot.y;
      var rot = o.rot + delta;
      while (rot > 180) rot -= 360;
      while (rot < -180) rot += 360;
      out.push({
        id: o.id,
        x: clamp01((pivot.x + px0 * cos - py0 * sin) / cssW),
        y: clamp01((pivot.y + px0 * sin + py0 * cos) / cssH),
        r: o.r,
        rot: Math.round(rot * 100) / 100,
        shape: o.shape, fill: o.fill, strokeW: o.strokeW,
        clipMask: o.clipMask, clipTo: o.clipTo,
        cuts: o.cuts, flipX: o.flipX, flipY: o.flipY
      });
    }
    return out;
  }

  function applyTransformed(items) {
    for (var i = 0; i < items.length; i++) {
      var t = findItem(items[i].id);
      if (!t) continue;
      t.x = items[i].x;
      t.y = items[i].y;
      t.r = items[i].r;
      t.rot = items[i].rot;
    }
  }

  // 按最终落位的 9 个锚点计算需要显示的虚线辅助线
  function computeSnapGuides(anchors, units) {
    var targets = flattenTargets(units);
    var ds = anchorsSpan(anchors);
    var guides = [], vSeen = {}, hSeen = {};

    // 垂直对齐线（x 相同 → 竖直虚线）
    for (var i = 0; i < anchors.length; i++) {
      var ax = anchors[i].x;
      var matched = false, y1 = ds.minY, y2 = ds.maxY;
      for (var t = 0; t < targets.length; t++) {
        if (Math.abs(targets[t].x - ax) > GUIDE_EPS) continue;
        matched = true;
        var sp = targets[t].span;
        if (sp.minY < y1) y1 = sp.minY;
        if (sp.maxY > y2) y2 = sp.maxY;
      }
      if (!matched) continue;
      var vk = Math.round(ax * 2) / 2;
      if (vSeen[vk]) continue;
      vSeen[vk] = 1;
      guides.push({ type: 'v', pos: ax, from: y1, to: y2 });
    }

    // 水平对齐线（y 相同 → 水平虚线）
    for (var j = 0; j < anchors.length; j++) {
      var ay = anchors[j].y;
      var matchedH = false, x1 = ds.minX, x2 = ds.maxX;
      for (var t2 = 0; t2 < targets.length; t2++) {
        if (Math.abs(targets[t2].y - ay) > GUIDE_EPS) continue;
        matchedH = true;
        var sp2 = targets[t2].span;
        if (sp2.minX < x1) x1 = sp2.minX;
        if (sp2.maxX > x2) x2 = sp2.maxX;
      }
      if (!matchedH) continue;
      var hk = Math.round(ay * 2) / 2;
      if (hSeen[hk]) continue;
      hSeen[hk] = 1;
      guides.push({ type: 'h', pos: ay, from: x1, to: x2 });
    }
    return guides;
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
    paintActive = null;
    var op = undoStack.pop();
    try { decorData[op.wall] = JSON.parse(op.snapshot); } catch (e) {}
    if (op.wall !== curWall) { curWall = op.wall; syncWallButtons(); }
    if (selId && !findItem(selId)) selId = null;
    // 多选模式下，撤销后把已不存在的图案从选择里剔除
    if (multiMode) {
      var keep = [];
      for (var i = 0; i < multiIds.length; i++) if (findItem(multiIds[i])) keep.push(multiIds[i]);
      multiIds = keep;
    }
    ensureAnchor();
    snapGuides = [];
    saveDecor();
    render();
    updateUndoBtn();
  }
  function updateUndoBtn() {
    undoBtn.classList.toggle('disabled', !undoStack.length);
  }

  // ---------- 颜色工具 ----------
  // 把 #RRGGBB / #RGB 转成带透明度的 rgba()；alpha 缺省为 1
  function hexToRgba(color, alpha) {
    var a = (typeof alpha === 'number' && !isNaN(alpha)) ? alpha : 1;
    if (a < 0) a = 0; else if (a > 1) a = 1;
    var c = String(color || '#000000').trim();
    if (c.charAt(0) === '#') c = c.slice(1);
    if (c.length === 3) c = c.charAt(0) + c.charAt(0) + c.charAt(1) + c.charAt(1) + c.charAt(2) + c.charAt(2);
    if (c.length !== 6) return 'rgba(0,0,0,' + a + ')';
    var n = parseInt(c, 16);
    if (isNaN(n)) return 'rgba(0,0,0,' + a + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // ---------- 形状绘制（与 claw.js 完全一致） ----------
  // rot 为旋转角度（度），alpha 为透明度 0~1；flipX / flipY 为左右/上下镜像
  function drawShape(g, shape, cx, cy, r, color, fill, strokeW, rot, alpha, silhouette, flipX, flipY) {
    g.save();
    g.translate(cx, cy);
    if (rot) g.rotate(rot * Math.PI / 180);
    if (flipX) g.scale(-1, 1);
    if (flipY) g.scale(1, -1);
    // 自定义图片形状：按原图比例居中绘制，忽略颜色/填充/描边
    if (shape && shape.indexOf('img:') === 0) {
      var imgEntry = customImageEntry(shape);
      if (imgEntry && imgEntry.ready) {
        var iw = imgEntry.w || 1, ih = imgEntry.h || 1;
        var idw, idh;
        if (iw >= ih) { idw = r * 2; idh = r * 2 * ih / iw; }
        else { idh = r * 2; idw = r * 2 * iw / ih; }
        g.globalAlpha = silhouette ? 1 : (typeof alpha === 'number' ? alpha : 1);
        g.drawImage(imgEntry.img, -idw / 2, -idh / 2, idw, idh);
        g.globalAlpha = 1;
      }
      g.restore();
      return;
    }
    var col = hexToRgba(color, alpha);
    var lw = Math.max(1, r * (strokeW || 0.06) * 2);

    function paint() {
      if (fill) { g.fillStyle = col; g.fill(); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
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
      g.strokeStyle = col; g.lineWidth = Math.max(2, r * 0.26); g.stroke();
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
      g.fillStyle = col;
      for (var f = 0; f < 5; f++) {
        var fa = -Math.PI / 2 + f * Math.PI * 2 / 5;
        g.beginPath();
        g.arc(Math.cos(fa) * r * 0.52, Math.sin(fa) * r * 0.52, r * 0.42, 0, Math.PI * 2);
        g.fill();
      }
      g.beginPath();
      g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      g.fillStyle = hexToRgba('#FFFFFF', silhouette ? 1 : ((typeof alpha === 'number' ? alpha : 1) * 0.85));
      g.fill();
    } else if (shape === 'square') {
      var sq = r * 0.86;
      g.beginPath();
      g.rect(-sq, -sq, sq * 2, sq * 2);
      paint();
    } else if (shape === 'diamond') {
      g.beginPath();
      g.moveTo(0, -r);
      g.lineTo(r * 0.78, 0);
      g.lineTo(0, r);
      g.lineTo(-r * 0.78, 0);
      g.closePath(); paint();
    } else if (shape === 'cross') {
      var cw = r * 0.34, cl = r * 0.95;
      g.beginPath();
      g.moveTo(-cw, -cl); g.lineTo(cw, -cl); g.lineTo(cw, -cw);
      g.lineTo(cl, -cw); g.lineTo(cl, cw); g.lineTo(cw, cw);
      g.lineTo(cw, cl); g.lineTo(-cw, cl); g.lineTo(-cw, cw);
      g.lineTo(-cl, cw); g.lineTo(-cl, -cw); g.lineTo(-cw, -cw);
      g.closePath(); paint();
    } else if (shape === 'moon') {
      // 月牙：大圆减去偏移的小圆
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.arc(r * 0.42, -r * 0.16, r * 0.86, 0, Math.PI * 2, true);
      g.closePath();
      if (fill) { g.fillStyle = col; g.fill('evenodd'); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
    } else if (shape === 'cloud') {
      // 三个圆 + 底部圆角矩形拼成云朵
      g.beginPath();
      g.arc(-r * 0.42, r * 0.1, r * 0.46, 0, Math.PI * 2);
      g.arc(0, -r * 0.22, r * 0.56, 0, Math.PI * 2);
      g.arc(r * 0.46, r * 0.12, r * 0.44, 0, Math.PI * 2);
      g.rect(-r * 0.42, r * 0.1, r * 0.88, r * 0.46);
      if (fill) { g.fillStyle = col; g.fill(); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
    } else if (shape === 'note') {
      // 音符：符头 + 符干 + 符尾
      g.beginPath();
      g.ellipse(-r * 0.28, r * 0.52, r * 0.42, r * 0.32, -0.35, 0, Math.PI * 2);
      if (fill) { g.fillStyle = col; g.fill(); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.stroke(); }
      g.beginPath();
      g.moveTo(r * 0.08, r * 0.5);
      g.lineTo(r * 0.08, -r * 0.86);
      g.lineTo(r * 0.62, -r * 0.62);
      g.lineTo(r * 0.62, -r * 0.2);
      g.strokeStyle = col; g.lineWidth = Math.max(2, r * 0.2);
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.stroke();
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
    // 画布尽量铺满舞台：只留 1% 的极小安全边，避免贴边被圆角裁掉。
    var pad = 0.01;
    var availW = sw * (1 - pad * 2);
    var availH = sh * (1 - pad * 2);
    var w = availW, h = w / aspect;
    if (h > availH) { h = availH; w = h * aspect; }
    // 缩放：直接放大画布 CSS 尺寸（数据坐标是归一化的，全部交互自动适配）
    cssW = Math.max(1, Math.round(w * viewZoom));
    cssH = Math.max(1, Math.round(h * viewZoom));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    // 放大后限制离屏/实际像素尺寸，避免画布过大
    var backCap = 4096;
    if (cssW * dpr > backCap) dpr = backCap / cssW;
    if (cssH * dpr > backCap) dpr = Math.min(dpr, backCap / cssH);
    if (dpr < 0.5) dpr = 0.5;
    var bw = Math.max(1, Math.round(cssW * dpr));
    var bh = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(bw / cssW, 0, 0, bh / cssH, 0, 0);
    var r = canvas.getBoundingClientRect();
    canvasRect = { x: r.left, y: r.top, w: cssW, h: cssH };
    positionRotBox();
  }

  // 旋转角度输入框定位到画布顶部中间（放大平移后限制在舞台可见范围内）
  function positionRotBox() {
    if (!rotBox) return;
    var sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return;
    var sr = stage.getBoundingClientRect();
    var r = canvas.getBoundingClientRect();
    var left = clamp(r.left - sr.left + r.width / 2, 90, Math.max(90, sw - 90));
    var top = clamp(r.top - sr.top + 8, 8, Math.max(8, sh - 120));
    rotBox.style.left = left + 'px';
    rotBox.style.top = top + 'px';
  }

  // ---------- 画布缩放 / 平移 ----------
  // 以屏幕锚点 (ax, ay) 为中心缩放到 nz（默认视口中心）
  function zoomTo(nz, ax, ay) {
    nz = clamp(nz, ZOOM_MIN, ZOOM_MAX);
    if (Math.abs(nz - viewZoom) < 1e-4) return;
    var r0 = canvas.getBoundingClientRect();
    if (ax === undefined || ay === undefined) {
      var vr = viewport.getBoundingClientRect();
      ax = vr.left + vr.width / 2;
      ay = vr.top + vr.height / 2;
    }
    var nx = r0.width ? clamp((ax - r0.left) / r0.width, 0, 1) : 0.5;
    var ny = r0.height ? clamp((ay - r0.top) / r0.height, 0, 1) : 0.5;
    viewZoom = nz;
    if (viewZoom <= ZOOM_MIN + 1e-4 && panMode) panMode = false;
    render();
    var r1 = canvas.getBoundingClientRect();
    viewport.scrollLeft += (r1.left + nx * r1.width) - ax;
    viewport.scrollTop += (r1.top + ny * r1.height) - ay;
    positionRotBox();
    updateZoomUI();
  }

  function resetZoom() {
    viewZoom = 1;
    panMode = false;
    pinch = null;
    panDrag = null;
    render();
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    positionRotBox();
    updateZoomUI();
  }

  function updateZoomUI() {
    if (zoomVal) zoomVal.textContent = Math.round(viewZoom * 100) + '%';
    if (zoomOutBtn) zoomOutBtn.classList.toggle('disabled', viewZoom <= ZOOM_MIN + 1e-4);
    if (zoomInBtn) zoomInBtn.classList.toggle('disabled', viewZoom >= ZOOM_MAX - 1e-4);
    if (zoomPanBtn) {
      zoomPanBtn.classList.toggle('active', panMode);
      zoomPanBtn.classList.toggle('disabled', viewZoom <= ZOOM_MIN + 1e-4);
    }
    if (panMode) canvas.style.cursor = panDrag ? 'grabbing' : 'grab';
  }

  // 选中框本地坐标 → 画布世界坐标（CSS 像素）
  function frameToWorld(f, lx, ly) {
    var rad = (f.rot || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    return { x: f.cx + lx * cos - ly * sin, y: f.cy + lx * sin + ly * cos };
  }

  function roundRectPath(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // 旋转手柄位置：优先放在选中框外侧；贴边/被控件遮挡/放大平移后超出可视区时，
  // 依次换到其他外侧、选中框内侧，最后兜底放到可见区域内，保证大图形也始终能拖到
  function rotHandleGeom(f) {
    var cr = canvas.getBoundingClientRect();
    var sx = cr.width / Math.max(1, cssW) || 1;
    var sy = cr.height / Math.max(1, cssH) || 1;
    var vr = viewport ? viewport.getBoundingClientRect() : cr;
    var l = Math.max(cr.left, vr.left), rgt = Math.min(cr.right, vr.right);
    var t = Math.max(cr.top, vr.top), b = Math.min(cr.bottom, vr.bottom);
    var vis = {
      minX: Math.max(0, (l - cr.left) / sx),
      maxX: Math.min(cssW, (rgt - cr.left) / sx),
      minY: Math.max(0, (t - cr.top) / sy),
      maxY: Math.min(cssH, (b - cr.top) / sy)
    };
    if (vis.maxX < vis.minX) vis.maxX = vis.minX;
    if (vis.maxY < vis.minY) vis.maxY = vis.minY;
    // 浮层遮挡区域（转成画布世界坐标）
    var blocks = [], blockers = [rotBox, zoomBox, sheet, hintEl];
    for (var bi = 0; bi < blockers.length; bi++) {
      var el = blockers[bi];
      if (!el || el.hidden) continue;
      var er = el.getBoundingClientRect();
      if (er.width <= 0 || er.height <= 0) continue;
      blocks.push({
        minX: (er.left - 8 - cr.left) / sx, maxX: (er.right + 8 - cr.left) / sx,
        minY: (er.top - 8 - cr.top) / sy, maxY: (er.bottom + 8 - cr.top) / sy
      });
    }
    var edgeMx = Math.min(18, Math.max(0, (vis.maxX - vis.minX) / 2));
    var edgeMy = Math.min(18, Math.max(0, (vis.maxY - vis.minY) / 2));
    function valid(wx, wy) {
      if (wx < vis.minX + edgeMx || wx > vis.maxX - edgeMx ||
          wy < vis.minY + edgeMy || wy > vis.maxY - edgeMy) return false;
      for (var k = 0; k < blocks.length; k++) {
        var bk = blocks[k];
        if (wx >= bk.minX && wx <= bk.maxX && wy >= bk.minY && wy <= bk.maxY) return false;
      }
      return true;
    }
    var arm = ROT_HANDLE_ARM;
    var inTop = Math.min(30, Math.max(8, f.halfH * 0.45));
    var inLeft = Math.min(30, Math.max(8, f.halfW * 0.45));
    var cands = [
      // 选中框外侧四边
      { ax: 0, ay: -f.halfH, hx: 0, hy: -f.halfH - arm },
      { ax: 0, ay: f.halfH, hx: 0, hy: f.halfH + arm },
      { ax: -f.halfW, ay: 0, hx: -f.halfW - arm, hy: 0 },
      { ax: f.halfW, ay: 0, hx: f.halfW + arm, hy: 0 },
      // 大图形：外侧放不下时放到选中框内侧边缘
      { ax: 0, ay: -f.halfH, hx: 0, hy: -f.halfH + inTop },
      { ax: 0, ay: f.halfH, hx: 0, hy: f.halfH - inTop },
      { ax: -f.halfW, ay: 0, hx: -f.halfW + inLeft, hy: 0 },
      { ax: f.halfW, ay: 0, hx: f.halfW - inLeft, hy: 0 }
    ];
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      var aw = frameToWorld(f, c.ax, c.ay);
      var hw = frameToWorld(f, c.hx, c.hy);
      if (valid(hw.x, hw.y)) return { ax: aw.x, ay: aw.y, hx: hw.x, hy: hw.y };
    }
    // 兜底：在可见区域内找一个不被遮挡的落点
    var fmx = Math.min(30, Math.max(0, (vis.maxX - vis.minX) / 2));
    var fmy = Math.min(30, Math.max(0, (vis.maxY - vis.minY) / 2));
    var midX = (vis.minX + vis.maxX) / 2, midY = (vis.minY + vis.maxY) / 2;
    var spots = [
      { x: vis.minX + fmx, y: vis.minY + fmy },
      { x: vis.maxX - fmx, y: vis.minY + fmy },
      { x: vis.minX + fmx, y: vis.maxY - fmy },
      { x: vis.maxX - fmx, y: vis.maxY - fmy },
      { x: midX, y: vis.minY + fmy },
      { x: midX, y: vis.maxY - fmy },
      { x: vis.minX + fmx, y: midY },
      { x: vis.maxX - fmx, y: midY },
      { x: midX, y: midY }
    ];
    var anchor = frameToWorld(f, 0, -f.halfH);
    for (var si = 0; si < spots.length; si++) {
      if (valid(spots[si].x, spots[si].y)) {
        return { ax: anchor.x, ay: anchor.y, hx: spots[si].x, hy: spots[si].y };
      }
    }
    return { ax: anchor.x, ay: anchor.y, hx: midX, hy: midY };
  }

  // ---------- 渲染 ----------
  // 画选中框 + 缩放手柄 + 旋转手柄（cx/cy 为中心，halfW/halfH 为半宽半高，rot 为旋转角度）
  function drawSelFrame(cx, cy, halfW, halfH, rot) {
    var f = { cx: cx, cy: cy, halfW: halfW, halfH: halfH, rot: rot || 0 };
    ctx.save();
    ctx.translate(cx, cy);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    ctx.strokeStyle = '#5B4BE0';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(-halfW, -halfH, halfW * 2, halfH * 2);
    ctx.setLineDash([]);
    // 右下角缩放手柄
    ctx.fillStyle = '#5B4BE0';
    ctx.beginPath();
    ctx.arc(halfW, halfH, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
    // 旋转手柄：短线 + 圆点（位置随可用空间自适应）
    var g = rotHandleGeom(f);
    ctx.save();
    ctx.strokeStyle = '#5B4BE0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(g.ax, g.ay);
    ctx.lineTo(g.hx, g.hy);
    ctx.stroke();
    ctx.fillStyle = '#5B4BE0';
    ctx.beginPath();
    ctx.arc(g.hx, g.hy, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // 圆点里的旋转箭头（白色小弧线）
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(g.hx, g.hy, 4.6, Math.PI * 0.35, Math.PI * 1.75);
    ctx.stroke();
    ctx.restore();
  }

  // 把单个挖空轮廓（可能自带嵌套挖空）渲染成独立蒙版画布。
  // 多个裁切板先各自渲染再合并，避免 A 的透明区域把 B 的轮廓也擦掉。
  function createMaskSilhouetteRenderer(width, height, scale) {
    var pool = [];
    function slot(depth) {
      while (pool.length <= depth) {
        var cv = document.createElement('canvas');
        cv.width = width;
        cv.height = height;
        pool.push({ canvas: cv, ctx: cv.getContext('2d') });
      }
      return pool[depth];
    }
    function render(mask, depth) {
      depth = depth || 0;
      var s = slot(depth), g = s.ctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.clearRect(0, 0, width, height);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      drawShape(g, mask.shape, mask.x, mask.y, mask.r, '#FFFFFF', true, mask.strokeW || 0.06,
        mask.rot || 0, 1, true, !!mask.flipX, !!mask.flipY);
      var holes = mask.cuts;
      if (holes && holes.length) {
        for (var i = 0; i < holes.length; i++) {
          var holeCanvas = render(holes[i], depth + 1);
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.globalCompositeOperation = 'destination-out';
          g.globalAlpha = 1;
          g.drawImage(holeCanvas, 0, 0);
          g.globalCompositeOperation = 'source-over';
        }
      }
      return s.canvas;
    }
    return { render: render };
  }

  // 裁切渲染：位图按图形自身的局部包围盒大小缓存，和图形在画布上的屏幕位置无关——
  // 拖动只是把这张缓存位图平移到新位置贴一下，不需要跟着每帧把整棵挖空树（含嵌套裁切板）
  // 重新合成一遍；只有形状/旋转/翻转/挖空这些真正变了才重算，纯移动位置完全免费，
  // 不然裁切叠得越深、组里被裁切的图形越多，拖动时重算的开销就越大，弱一点的设备上会卡
  var clipLocalScratch = null, clipLocalScratchCtx = null;
  var clipLocalMaskScratch = null, clipLocalMaskScratchCtx = null;
  // 供涂色裁剪（drawItemPaint）使用：整张画布大小、贴在世界坐标位置上的挖空蒙版
  var clipMaskScratch = null, clipMaskScratchCtx = null;
  var clipRenderCache = new WeakMap();
  // 图形（含描边、旋转）自身的局部包围盒，像素单位，未加上图形的屏幕位置——
  // 用来决定局部缓存画布要开多大、图形中心落在这张画布里的哪个位置
  function clipLocalBox(it) {
    var rPx = it.r * cssH;
    var b = shapeLocalBox(it);
    var x0 = b[0] * rPx, x1 = b[2] * rPx, y0 = b[1] * rPx, y1 = b[3] * rPx;
    var rot = it.rot || 0;
    if (rot) {
      var rad = rot * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      var lx = (x0 + x1) / 2, ly = (y0 + y1) / 2;
      var hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
      var ehw = Math.abs(hw * cos) + Math.abs(hh * sin);
      var ehh = Math.abs(hw * sin) + Math.abs(hh * cos);
      return { minX: lx - ehw, minY: ly - ehh, maxX: lx + ehw, maxY: ly + ehh };
    }
    return { minX: x0, minY: y0, maxX: x1, maxY: y1 };
  }
  // 用最终展开的 masks（而不是 it.cuts）算 key：新旧两种裁切数据结构（cuts 数组 / 旧版
  // clipTo+clipMask 两个图案）最终都会转换成同一份 masks 传进来，这样缓存对两种结构都准确；
  // key 不含图形的屏幕位置（it.x / it.y），纯移动不应该让缓存失效
  function clipCacheKey(it, masks, dpr, lw, lh) {
    return dpr + '|' + lw + 'x' + lh + '|' + it.shape + '|' + it.color + '|' + (it.fill !== false) + '|' +
      it.strokeW + '|' + (it.alpha === undefined ? 1 : it.alpha) + '|' +
      it.r + ',' + (it.rot || 0) + ',' + (!!it.flipX) + ',' + (!!it.flipY) + '|' +
      JSON.stringify(masks);
  }
  // masks：相对图形自身中心（局部坐标原点，不含屏幕位置）的裁切板轮廓列表
  // [{ shape, x, y, r, rot, strokeW, cuts? }]，由 itemCutMasks / drawClippedShape 提供
  function drawShapeWithCutouts(it, masks, targetCtx) {
    if (!masks.length) return;
    var bw = canvas.width, bh = canvas.height;
    if (!bw || !bh || !it.r) return;
    var dpr = bw / Math.max(1, cssW);
    var box = clipLocalBox(it);
    var pad = 1.5;
    var minX = box.minX - pad, minY = box.minY - pad, maxX = box.maxX + pad, maxY = box.maxY + pad;
    var localWcss = Math.max(1, maxX - minX), localHcss = Math.max(1, maxY - minY);
    var lw = Math.max(1, Math.ceil(localWcss * dpr)), lh = Math.max(1, Math.ceil(localHcss * dpr));
    var originX = -minX, originY = -minY;
    var cacheKey = clipCacheKey(it, masks, dpr, lw, lh);
    var cached = clipRenderCache.get(it);
    var destX = it.x * cssW - originX, destY = it.y * cssH - originY;
    if (!cached || cached.key !== cacheKey) {
      if (!clipLocalScratch) clipLocalScratch = document.createElement('canvas');
      if (!clipLocalMaskScratch) clipLocalMaskScratch = document.createElement('canvas');
      if (clipLocalScratch.width !== lw || clipLocalScratch.height !== lh) {
        clipLocalScratch.width = lw;
        clipLocalScratch.height = lh;
        clipLocalScratchCtx = null;
      }
      if (clipLocalMaskScratch.width !== lw || clipLocalMaskScratch.height !== lh) {
        clipLocalMaskScratch.width = lw;
        clipLocalMaskScratch.height = lh;
        clipLocalMaskScratchCtx = null;
      }
      if (!clipLocalScratchCtx) clipLocalScratchCtx = clipLocalScratch.getContext('2d');
      if (!clipLocalMaskScratchCtx) clipLocalMaskScratchCtx = clipLocalMaskScratch.getContext('2d');
      var g = clipLocalScratchCtx;
      var mg = clipLocalMaskScratchCtx;
      // 裁切板轮廓（合并挖空区域；裁切板自身被裁切过的透明部分不参与裁切）
      mg.setTransform(1, 0, 0, 1, 0, 0);
      mg.globalCompositeOperation = 'source-over';
      mg.globalAlpha = 1;
      mg.clearRect(0, 0, lw, lh);
      for (var mi = 0; mi < masks.length; mi++) {
        var m = masks[mi];
        if (m.cuts && m.cuts.length) {
          // 嵌套裁切板只在真正重算时才创建渲染器（一次性、不跨帧复用），
          // 避免不同图形局部画布尺寸不一时互相顶掉对方的缓存
          var sil = createMaskSilhouetteRenderer(lw, lh, dpr).render(m, 0);
          mg.setTransform(1, 0, 0, 1, 0, 0);
          mg.globalCompositeOperation = 'source-over';
          mg.globalAlpha = 1;
          mg.drawImage(sil, Math.round(originX * dpr), Math.round(originY * dpr));
        } else {
          mg.setTransform(dpr, 0, 0, dpr, originX * dpr, originY * dpr);
          mg.globalCompositeOperation = 'source-over';
          mg.globalAlpha = 1;
          drawShape(mg, m.shape, m.x, m.y, m.r, '#FFFFFF', true, m.strokeW || 0.06, m.rot || 0, 1, true,
            !!m.flipX, !!m.flipY);
        }
      }
      // 内容图形
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.clearRect(0, 0, lw, lh);
      g.setTransform(dpr, 0, 0, dpr, originX * dpr, originY * dpr);
      drawShape(g, it.shape, 0, 0, it.r * cssH, it.color,
        it.fill !== false, it.strokeW, it.rot || 0, it.alpha === undefined ? 1 : it.alpha,
        false, !!it.flipX, !!it.flipY);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(clipLocalMaskScratch, 0, 0);
      g.globalCompositeOperation = 'source-over';
      if (!cached) {
        cached = { key: null, canvas: document.createElement('canvas'), maskCanvas: document.createElement('canvas') };
        clipRenderCache.set(it, cached);
      }
      if (cached.canvas.width !== lw || cached.canvas.height !== lh) {
        cached.canvas.width = lw;
        cached.canvas.height = lh;
        cached.maskCanvas.width = lw;
        cached.maskCanvas.height = lh;
      }
      var cctx = cached.canvas.getContext('2d');
      cctx.setTransform(1, 0, 0, 1, 0, 0);
      cctx.clearRect(0, 0, lw, lh);
      cctx.drawImage(clipLocalScratch, 0, 0);
      var mctx = cached.maskCanvas.getContext('2d');
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, lw, lh);
      mctx.drawImage(clipLocalMaskScratch, 0, 0);
      cached.key = cacheKey;
    }
    (targetCtx || ctx).drawImage(cached.canvas, destX, destY, localWcss, localHcss);
    // 涂色裁剪（drawItemPaint）需要整张画布大小、贴在世界坐标位置上的挖空蒙版；
    // 缓存命中时局部位图没有重新画，这里把它贴到当前世界坐标对应的位置，供涂色使用
    if (!clipMaskScratch) clipMaskScratch = document.createElement('canvas');
    if (clipMaskScratch.width !== bw || clipMaskScratch.height !== bh) {
      clipMaskScratch.width = bw;
      clipMaskScratch.height = bh;
      clipMaskScratchCtx = null;
    }
    if (!clipMaskScratchCtx) clipMaskScratchCtx = clipMaskScratch.getContext('2d');
    clipMaskScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    clipMaskScratchCtx.clearRect(0, 0, bw, bh);
    clipMaskScratchCtx.drawImage(cached.maskCanvas, Math.round(destX * dpr), Math.round(destY * dpr));
  }

  // 旧数据结构兼容：裁切板 / 被裁切图形是两个关联图案（mask 位置换算成相对 it 自身中心的偏移，
  // 这样只要两者一起移动——比如同组拖拽——偏移不变，缓存依然有效）
  function drawClippedShape(it, mask, targetCtx) {
    drawShapeWithCutouts(it, [{
      shape: mask.shape, x: (mask.x - it.x) * cssW, y: (mask.y - it.y) * cssH, r: mask.r * cssH,
      rot: mask.rot || 0, strokeW: mask.strokeW,
      flipX: !!mask.flipX, flipY: !!mask.flipY
    }], targetCtx);
  }

  // 单个图形的裁切挖空：cut 存的是相对当前图形本地坐标的位置/大小/角度，随图形一起变换。
  // 这里用 ox=0,oy=0（图形自身中心）而不是世界坐标展开，这样 masks 只跟图形自身的
  // 形状/旋转/翻转/挖空有关，和图形在画布上的位置无关，拖动时才能直接复用缓存位图
  function itemCutMasks(it) {
    var R = it.r * cssH;
    var fx = it.flipX ? -1 : 1, fy = it.flipY ? -1 : 1;
    return expandCuts(it.cuts || [], 0, 0, R, it.rot || 0, fx, fy);
  }

  // ---------- 涂色（铅笔 / 画笔 / 蜡笔 / 橡皮） ----------
  // 涂色笔画存在图形本地坐标（u, v 是相对半径 R 的比例，随图形一起移动/旋转/翻转/缩放），
  // 橡皮本质是同一套笔画机制，只是用 destination-out 擦除而非叠色。
  // 裁切过的图形形状复杂多变（含挖空、嵌套裁切板），暂不支持涂色；成组不影响涂色，
  // 因为打组只是让多个图案一起移动/缩放/旋转，每个图案自己的涂色数据仍按自己的坐标系画。
  function canPaintItem(it) {
    return !!(it && !(it.cuts && it.cuts.length) && !it.clipTo && !it.clipMask);
  }

  // 把涂色笔画画到离屏画布（仅含描边的笔触图层，不含底色图形），再整体叠加/擦除到目标图形上。
  // 笔画叠好后用形状轮廓做一次 destination-in，裁掉画出轮廓外的部分（橡皮除外：橡皮只需要在
  // 图形范围内擦色，擦除操作本身不会在轮廓外产生可见像素，不裁也没问题，裁一下更省心）。
  var paintScratch = null, paintScratchCtx = null;
  var paintMaskScratch = null, paintMaskScratchCtx = null;
  function drawItemPaint(it, targetCtx, bw, bh, dpr, holesCanvas) {
    var strokes = it.paint;
    if (!strokes || !strokes.length) return;
    if (!paintScratch) paintScratch = document.createElement('canvas');
    if (!paintMaskScratch) paintMaskScratch = document.createElement('canvas');
    if (paintScratch.width !== bw || paintScratch.height !== bh) {
      paintScratch.width = bw; paintScratch.height = bh;
      paintScratchCtx = null;
    }
    if (paintMaskScratch.width !== bw || paintMaskScratch.height !== bh) {
      paintMaskScratch.width = bw; paintMaskScratch.height = bh;
      paintMaskScratchCtx = null;
    }
    if (!paintScratchCtx) paintScratchCtx = paintScratch.getContext('2d');
    if (!paintMaskScratchCtx) paintMaskScratchCtx = paintMaskScratch.getContext('2d');
    var pg = paintScratchCtx;
    pg.setTransform(1, 0, 0, 1, 0, 0);
    pg.globalCompositeOperation = 'source-over';
    pg.globalAlpha = 1;
    pg.clearRect(0, 0, bw, bh);
    var R = it.r * cssH, ox = it.x * cssW, oy = it.y * cssH;
    var rad = (it.rot || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    var fx = it.flipX ? -1 : 1, fy = it.flipY ? -1 : 1;
    pg.setTransform(dpr, 0, 0, dpr, 0, 0);
    pg.lineCap = 'round';
    pg.lineJoin = 'round';
    for (var i = 0; i < strokes.length; i++) {
      var s = strokes[i];
      // 填充：不是沿路径画的笔触，直接把整块画布铺满颜色，稍后统一按形状轮廓裁剪
      if (s.tool === 'fill') {
        pg.setTransform(1, 0, 0, 1, 0, 0);
        pg.globalCompositeOperation = 'source-over';
        pg.fillStyle = hexToRgba(s.color, s.alpha);
        pg.fillRect(0, 0, bw, bh);
        pg.setTransform(dpr, 0, 0, dpr, 0, 0);
        continue;
      }
      var pts = s.pts;
      if (!pts || pts.length < 1) continue;
      var isEraser = s.tool === 'eraser';
      pg.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
      pg.strokeStyle = isEraser ? '#000' : hexToRgba(s.color, s.alpha);
      pg.lineWidth = Math.max(1, s.w * R);
      if (pts.length === 1) {
        var p0 = localToWorld(pts[0], ox, oy, R, cos, sin, fx, fy);
        pg.beginPath();
        pg.arc(p0.x, p0.y, pg.lineWidth / 2, 0, Math.PI * 2);
        pg.fillStyle = isEraser ? '#000' : hexToRgba(s.color, s.alpha);
        pg.fill();
        continue;
      }
      pg.beginPath();
      for (var j = 0; j < pts.length; j++) {
        var p = localToWorld(pts[j], ox, oy, R, cos, sin, fx, fy);
        if (j === 0) pg.moveTo(p.x, p.y); else pg.lineTo(p.x, p.y);
      }
      pg.stroke();
    }
    // 裁到形状轮廓内（蜡笔/画笔描边可能略出界，避免颜色溢到图形外）
    var mg = paintMaskScratchCtx;
    mg.setTransform(1, 0, 0, 1, 0, 0);
    mg.globalCompositeOperation = 'source-over';
    mg.globalAlpha = 1;
    mg.clearRect(0, 0, bw, bh);
    mg.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawShape(mg, it.shape, ox, oy, R, '#FFFFFF', true, it.strokeW || 0.06, it.rot || 0, 1, true, !!it.flipX, !!it.flipY);
    pg.setTransform(1, 0, 0, 1, 0, 0);
    pg.globalCompositeOperation = 'destination-in';
    pg.globalAlpha = 1;
    pg.drawImage(paintMaskScratch, 0, 0);
    // 图形被裁切挖空后，挖空的部分不再属于这个图形，涂色也不该留在那片区域里
    if (holesCanvas) {
      pg.globalCompositeOperation = 'destination-out';
      pg.drawImage(holesCanvas, 0, 0);
    }
    pg.globalCompositeOperation = 'source-over';
    // 涂色要跟着图形本身的透明度一起变淡，不然图形调淡了涂色还是死黑一块，看着很怪
    var tctx = targetCtx || ctx;
    tctx.save();
    tctx.globalAlpha = it.alpha === undefined ? 1 : it.alpha;
    tctx.drawImage(paintScratch, 0, 0, cssW, cssH);
    tctx.restore();
  }

  function localToWorld(pt, ox, oy, R, cos, sin, fx, fy) {
    var lx = fx * pt.u * R, ly = fy * pt.v * R;
    return { x: ox + lx * cos - ly * sin, y: oy + lx * sin + ly * cos };
  }

  function render() {
    layoutCanvas();
    ctx.clearRect(0, 0, cssW, cssH);

    // 墙面底色（模拟玻璃箱内壁）
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.fillRect(0, 0, cssW, cssH);

    var arr = wallItems();
    // 被使用的裁切板自身不绘制，只作为被裁切图形的轮廓蒙版
    var activeMasks = {};
    for (var ci = 0; ci < arr.length; ci++) {
      var cit = arr[ci];
      if (!cit.clipTo) continue;
      var cm = findItem(cit.clipTo);
      if (cm && cm.clipMask) activeMasks[cm.id] = 1;
    }
    var paintDpr = canvas.width / Math.max(1, cssW);
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      var cx = it.x * cssW, cy = it.y * cssH;
      var r = it.r * cssH;
      if (it.clipMask && activeMasks[it.id]) continue;
      if (it.cuts && it.cuts.length) {
        drawShapeWithCutouts(it, itemCutMasks(it));
        if (it.paint && it.paint.length) drawItemPaint(it, ctx, canvas.width, canvas.height, paintDpr, clipMaskScratch);
        continue;
      }
      if (it.clipTo) {
        var maskIt = findItem(it.clipTo);
        if (maskIt && maskIt.clipMask) {
          drawClippedShape(it, maskIt);
          if (it.paint && it.paint.length) drawItemPaint(it, ctx, canvas.width, canvas.height, paintDpr, clipMaskScratch);
          continue;
        }
      }
      drawShape(ctx, it.shape, cx, cy, r, it.color, it.fill !== false, it.strokeW,
        it.rot || 0, it.alpha === undefined ? 1 : it.alpha, false, !!it.flipX, !!it.flipY);
      if (it.paint && it.paint.length) drawItemPaint(it, ctx, canvas.width, canvas.height, paintDpr);
    }

    // 从形状面板拖拽到画布：显示半透明拖拽预览与落点圆圈
    if (shapeDrag && shapeDrag.dragging && shapeDrag.overCanvas) {
      var ghostR = ADD_SHAPE_R * cssH;
      ctx.save();
      ctx.globalAlpha = 0.7;
      drawShape(ctx, shapeDrag.shape, shapeDrag.x, shapeDrag.y, ghostR, shapeDrag.color, true, 0.06, 0, 1);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = '#5B4BE0';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(shapeDrag.x, shapeDrag.y, ghostR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 选中框 + 缩放手柄 + 旋转手柄（紧贴图案的包围矩形）
    var sel = selId ? findItem(selId) : null;
    if (sel) {
      var sf = selFrame();
      if (sf) drawSelFrame(sf.cx, sf.cy, sf.halfW, sf.halfH, sf.rot);
    }

    // 框选打组模式：按「独立单元」画选中框。旧分组只画整组一个包围框，
    // 不再给组内每个成员画框；锚点单元用下方的橙色框表示。
    if (multiMode) {
      var selUnits = multiUnits();
      var anchorUnit = getAnchorUnit(selUnits);
      for (var ui = 0; ui < selUnits.length; ui++) {
        var unit = selUnits[ui];
        if (unit === anchorUnit) continue;
        ctx.save();
        ctx.strokeStyle = '#FF7BAC';
        ctx.lineWidth = 3;
        ctx.setLineDash([7, 5]);
        if (unit.items.length === 1) {
          var mit = unit.items[0];
          var mrp = mit.r * cssH;
          var mb = shapeLocalBox(mit);
          ctx.translate(mit.x * cssW, mit.y * cssH);
          ctx.rotate((mit.rot || 0) * Math.PI / 180);
          ctx.strokeRect(mb[0] * mrp, mb[1] * mrp, (mb[2] - mb[0]) * mrp, (mb[3] - mb[1]) * mrp);
        } else {
          var ub = unit.box;
          ctx.strokeRect(ub.cx - ub.halfW, ub.cy - ub.halfH, ub.halfW * 2, ub.halfH * 2);
        }
        ctx.restore();
      }

      // 锚点：橙色虚线框 + 中心准星
      if (anchorUnit) {
        var ab = anchorUnit.box;
        ctx.save();
        ctx.strokeStyle = '#FF8A00';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 5]);
        ctx.strokeRect(ab.cx - ab.halfW - 4, ab.cy - ab.halfH - 4,
          (ab.halfW + 4) * 2, (ab.halfH + 4) * 2);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(ab.cx - 12, ab.cy); ctx.lineTo(ab.cx + 12, ab.cy);
        ctx.moveTo(ab.cx, ab.cy - 12); ctx.lineTo(ab.cx, ab.cy + 12);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(ab.cx, ab.cy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 手指滑动框选：半透明选框 + 虚线描边
      if (marquee && marquee.moved) {
        var mLeft = Math.min(marquee.startX, marquee.curX);
        var mTop = Math.min(marquee.startY, marquee.curY);
        var mW = Math.abs(marquee.curX - marquee.startX);
        var mH = Math.abs(marquee.curY - marquee.startY);
        ctx.save();
        ctx.fillStyle = 'rgba(91,75,224,.12)';
        ctx.fillRect(mLeft, mTop, mW, mH);
        ctx.strokeStyle = '#5B4BE0';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(mLeft + 0.5, mTop + 0.5, mW, mH);
        ctx.restore();
      }
    }

    // 旋转过程中：在转轴中心绘制半透明圆弧（0° 到当前角度），半径随选中框大小自适应
    if (drag && drag.mode === 'rotate' && drag.pivot) {
      var rit = findItem(drag.id);
      var rdeg = rit ? deg360(rit.rot || 0) : 0;
      var rrad = rdeg * Math.PI / 180;
      var rf = selFrame();
      var rOff = rf ? Math.hypot(rf.cx - drag.pivot.x, rf.cy - drag.pivot.y) : 0;
      var aR = rf ? Math.max(20, Math.hypot(rf.halfW, rf.halfH) + rOff + 14) : 40;
      ctx.save();
      ctx.beginPath();
      ctx.arc(drag.pivot.x, drag.pivot.y, aR, 0, rrad, false);
      ctx.strokeStyle = 'rgba(255,59,127,.55)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.setLineDash([]);
      ctx.stroke();
      // 从中心到弧线起点的水平虚线 + 从中心到弧线当前端点的虚线（清晰虚线样式）
      ctx.strokeStyle = 'rgba(255,59,127,.55)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'butt';
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(drag.pivot.x, drag.pivot.y);
      ctx.lineTo(drag.pivot.x + aR, drag.pivot.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(drag.pivot.x, drag.pivot.y);
      ctx.lineTo(drag.pivot.x + aR * Math.cos(rrad), drag.pivot.y + aR * Math.sin(rrad));
      ctx.stroke();
      ctx.restore();
    }

    // 拖动/旋转时的辅助线（虚线；样式与锚点对齐一致）
    if (!selId) snapGuides = [];
    for (var gi = 0; gi < snapGuides.length; gi++) {
      var gd = snapGuides[gi];
      ctx.save();
      ctx.strokeStyle = '#FF3B7F';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      if (gd.type === 'v') {
        ctx.moveTo(gd.pos, Math.max(0, gd.from - 10));
        ctx.lineTo(gd.pos, Math.min(cssH, gd.to + 10));
      } else if (gd.type === 'h') {
        ctx.moveTo(Math.max(0, gd.from - 10), gd.pos);
        ctx.lineTo(Math.min(cssW, gd.to + 10), gd.pos);
      } else {
        ctx.moveTo(gd.x1, gd.y1);
        ctx.lineTo(gd.x2, gd.y2);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 旋转过程中：在手指上方显示实时角度气泡（手指不会挡住数值）
    if (drag && drag.mode === 'rotate' && drag.lastX !== null && drag.lastX !== undefined) {
      var bit = findItem(drag.id);
      var bdeg = Math.round(deg360((bit && bit.rot) || 0));
      var btxt = bdeg + '°';
      var bSnap = !!(bit && specialAngleOf(bit.rot || 0) !== null);
      ctx.save();
      ctx.font = '800 15px -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      var btw = ctx.measureText(btxt).width;
      var bw = Math.max(50, btw + 24), bh = 30;
      var bx = clamp(drag.lastX - bw / 2, 6, Math.max(6, cssW - bw - 6));
      var by = clamp(drag.lastY - 64, 6, Math.max(6, cssH - bh - 6));
      roundRectPath(ctx, bx, by, bw, bh, 15);
      ctx.fillStyle = 'rgba(255,255,255,.96)';
      ctx.fill();
      ctx.strokeStyle = bSnap ? '#FF3B7F' : '#5B4BE0';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = bSnap ? '#FF3B7F' : '#5B4BE0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(btxt, bx + bw / 2, by + bh / 2 + 0.5);
      ctx.restore();
    }

    updateHint();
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
    // 旋转角度输入框：选中图案/组时显示在画布上方
    if (rotBox) {
      var showRot = !!(sel && !multiMode);
      rotBox.hidden = !showRot;
      if (showRot && document.activeElement !== rotInput) {
        rotInput.value = fmtDeg(sel.rot || 0);
      }
    }
    // 未选中图案 → 属性类工具置灰；编辑框若开着则自动收起
    for (var t = 0; t < NEED_SEL.length; t++) {
      var btn = toolsEl.querySelector('.dtool[data-panel="' + NEED_SEL[t] + '"]');
      if (btn) btn.classList.toggle('disabled', !sel);
    }
    // 打组：同一面墙有至少 2 个图案时可进入框选模式；框选模式下高亮
    if (groupBtn) {
      groupBtn.classList.toggle('disabled', !multiMode && wallItems().length < 2);
      groupBtn.classList.toggle('active', multiMode);
    }
    // 裁切按钮：多选至少 2 个图形时可用
    if (sheetClip) sheetClip.classList.toggle('disabled', !(multiMode && multiCount() >= 2));
    if (ungroupBtn) {
      var inGroup = !!(sel && sel.gid);
      ungroupBtn.classList.toggle('disabled', !inGroup);
      ungroupBtn.classList.toggle('active', inGroup);
    }
    // 提升层级：选中可上移的图案（或整组）后可用
    if (raiseBtn) {
      var canRaise = false;
      if (sel && !multiMode) {
        var raiseGrp = groupOf(sel.id);
        var raiseArr = wallItems();
        var raiseIds = {};
        for (var rgi = 0; rgi < raiseGrp.length; rgi++) raiseIds[raiseGrp[rgi].id] = 1;
        for (var rai = raiseArr.length - raiseGrp.length; rai < raiseArr.length; rai++) {
          if (!raiseIds[raiseArr[rai].id]) { canRaise = true; break; }
        }
      }
      raiseBtn.classList.toggle('disabled', !canRaise);
    }
    if (saveShapeBtn) saveShapeBtn.classList.toggle('disabled', !sel || multiMode);
    if (copyBtn) copyBtn.classList.toggle('disabled', !sel || multiMode);
    if (flipHBtn) flipHBtn.classList.toggle('disabled', !sel || multiMode);
    if (flipVBtn) flipVBtn.classList.toggle('disabled', !sel || multiMode);
    // 锚点对齐：仅在多选模式下、且至少有两个独立图案/分组时可用
    var alignUnits = multiMode ? multiUnits() : [];
    var alignOk = multiMode && alignUnits.length > 1;
    if (alignGrid) {
      var alignEls = alignGrid.querySelectorAll('.dalign');
      for (var ali = 0; ali < alignEls.length; ali++) alignEls[ali].classList.toggle('disabled', !alignOk);
    }
    if (!sel && openPanel && openPanel !== 'group' && openPanel !== 'shape') closeSheet();
    if (!sel) {
      shapesEl.classList.remove('disabled');
      if (shapeGroupTip) shapeGroupTip.hidden = true;
      colorRow.classList.remove('disabled');
      colorsEl.classList.remove('disabled');
      customColor.disabled = false;
      if (colorGroupTip) colorGroupTip.hidden = true;
      fillSeg.classList.remove('disabled');
      strokeRow.classList.remove('disabled');
      strokeRow.hidden = true;
      if (paintToolSeg) paintToolSeg.classList.add('disabled');
      if (paintGroupTip) paintGroupTip.hidden = true;
      if (paintClearBtn) paintClearBtn.classList.add('disabled');
      var idleShapes = shapesEl.querySelectorAll('.dshape');
      for (var ii = 0; ii < idleShapes.length; ii++) {
        if (idleShapes[ii].classList.contains('active')) {
          idleShapes[ii].classList.remove('active');
          var idleCv = idleShapes[ii].querySelector('canvas');
          if (idleCv) paintShapePreview(idleCv, idleShapes[ii].dataset.shape, false);
        }
      }
      var idleColors = colorsEl.querySelectorAll('.dcolor');
      for (var jj = 0; jj < idleColors.length; jj++) idleColors[jj].classList.remove('active');
      return;
    }

    // 形状：成组图案不允许改形状
    var isGroup = selIsGroup();
    shapesEl.classList.toggle('disabled', isGroup);
    if (shapeGroupTip) shapeGroupTip.hidden = !isGroup;
    var shEls = shapesEl.querySelectorAll('.dshape');
    for (var i = 0; i < shEls.length; i++) {
      var shapeActive = !isGroup && shEls[i].dataset.shape === sel.shape;
      if (shEls[i].classList.contains('active') !== shapeActive) {
        shEls[i].classList.toggle('active', shapeActive);
        var prevCanvas = shEls[i].querySelector('canvas');
        if (prevCanvas) paintShapePreview(prevCanvas, shEls[i].dataset.shape, shapeActive);
      }
    }
    // 颜色
    if (colorRow) colorRow.classList.toggle('disabled', isGroup);
    colorsEl.classList.toggle('disabled', isGroup);
    customColor.disabled = isGroup;
    if (colorGroupTip) colorGroupTip.hidden = !isGroup;
    var cEls = colorsEl.querySelectorAll('.dcolor');
    for (var j = 0; j < cEls.length; j++) {
      cEls[j].classList.toggle('active', !isGroup && cEls[j].dataset.color === sel.color);
    }
    if (!isGroup && customColor.value.toLowerCase() !== sel.color.toLowerCase()) {
      customColor.value = sel.color;
    }
    // 透明度
    var av = Math.round((sel.alpha === undefined ? 1 : sel.alpha) * 100);
    alphaRange.value = av; alphaVal.textContent = av;
    // 填充 / 描边（成组图案禁用）
    fillSeg.classList.toggle('disabled', isGroup);
    strokeRow.classList.toggle('disabled', isGroup);
    var isFill = sel.fill !== false;
    var fEls = fillSeg.querySelectorAll('.dseg-b');
    for (var k = 0; k < fEls.length; k++) {
      fEls[k].classList.toggle('active', (fEls[k].dataset.fill === '1') === isFill);
    }
    strokeRow.hidden = isFill;
    var sw = Math.round((sel.strokeW || 0.06) * 100);
    strokeRange.value = sw; strokeVal.textContent = sw;
    // 涂色：裁切过的形状轮廓复杂，暂不支持涂色（成组不受影响）
    var paintOk = canPaintItem(sel);
    if (paintToolSeg) {
      paintToolSeg.classList.toggle('disabled', !paintOk);
      var ptEls = paintToolSeg.querySelectorAll('.dtool-seg-b');
      for (var pt = 0; pt < ptEls.length; pt++) ptEls[pt].classList.toggle('active', ptEls[pt].dataset.tool === paintTool);
    }
    if (paintGroupTip) paintGroupTip.hidden = paintOk;
    if (paintClearBtn) paintClearBtn.classList.toggle('disabled', !paintOk || !(sel.paint && sel.paint.length));
  }

  // ---------- 命中测试 ----------
  // 图案重叠时，最上层会挡住下面的。这里按「从上层到下层」收集所有命中的图案，
  // 连续点击同一位置时依次往下轮换，这样被挡住的图案也能选中。
  function hitList(px, py) {
    var arr = wallItems();
    var out = [];
    for (var i = arr.length - 1; i >= 0; i--) {
      var it = arr[i];
      var cx = it.x * cssW, cy = it.y * cssH, r = it.r * cssH;
      var dx = px - cx, dy = py - cy;
      // 自定义图片 / 存为形状：按实际宽高比的矩形命中（随旋转），
      // 避免矩形边角点不中，也避免图片外的空白处被误判为命中而无法取消选中
      var imgEntry = customImageEntry(it.shape);
      if (imgEntry && imgEntry.w > 0 && imgEntry.h > 0) {
        var a = -(it.rot || 0) * Math.PI / 180;
        var lx = dx * Math.cos(a) - dy * Math.sin(a);
        var ly = dx * Math.sin(a) + dy * Math.cos(a);
        var ar = imgEntry.w / imgEntry.h;
        var hw = ar >= 1 ? r : r * ar;
        var hh = ar >= 1 ? r / ar : r;
        var pad = 4;
        if (Math.abs(lx) <= hw + pad && Math.abs(ly) <= hh + pad) out.push(it);
        continue;
      }
      if (dx * dx + dy * dy <= r * r * 1.3) out.push(it);
    }
    return out;
  }

  // 上一次「重叠轮换」的上下文：同一位置连续点击才轮换
  var cycleCtx = { x: -9999, y: -9999, ids: null, idx: -1 };

  // 切换墙面 / 清空 / 删除后重置轮换状态，避免残留的索引指向已不存在的图案
  function resetCycle() { cycleCtx.ids = null; cycleCtx.idx = -1; }

  // ---------- 框选 / 打组 ----------
  function inMulti(id) { return multiIds.indexOf(id) !== -1; }

  function multiCount() {
    var cnt = 0;
    for (var q = 0; q < multiIds.length; q++) if (findItem(multiIds[q])) cnt++;
    return cnt;
  }

  // 框选矩形（画布 CSS 像素坐标）内的全部图案；命中旧分组的任一成员时整组一起选中
  function selectInRect(x1, y1, x2, y2) {
    var left = Math.min(x1, x2), right = Math.max(x1, x2);
    var top = Math.min(y1, y2), bottom = Math.max(y1, y2);
    var arr = wallItems();
    var picked = [], seen = {};
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      var cx = it.x * cssW, cy = it.y * cssH;
      if (cx < left || cx > right || cy < top || cy > bottom) continue;
      var grp = it.gid ? groupOf(it.id) : [it];
      for (var g = 0; g < grp.length; g++) {
        if (seen[grp[g].id]) continue;
        seen[grp[g].id] = 1;
        picked.push(grp[g].id);
      }
    }
    multiIds = picked;
    ensureAnchor();
  }

  function updateHint() {
    if (!hintEl) return;
    if (!multiMode) {
      if (openPanel === 'paint') {
        var paintSel = selId ? findItem(selId) : null;
        hintEl.textContent = (paintSel && canPaintItem(paintSel))
          ? '手指在形状内涂抹上色，橡皮可擦掉涂色'
          : hintDefault;
      } else {
        hintEl.textContent = hintDefault;
      }
      return;
    }
    if (anchorPickMode) {
      hintEl.textContent = '点一个已选中的图案设为锚点';
      return;
    }
    var cnt = multiCount();
    if (marquee) {
      hintEl.textContent = marquee.moved
        ? '已框选 ' + cnt + ' 个，松开手指确认'
        : '滑动框选形状（至少 2 个），可打组或设为裁切板';
    } else if (openPanel === 'group' && cnt >= 2) {
      hintEl.textContent = '已选 ' + cnt + ' 个：点 完成 打组，或点 裁切（最上层为裁切板）';
    } else if (cnt > 0) {
      hintEl.textContent = '只框选了 ' + cnt + ' 个，至少需要 2 个，请重新滑动框选';
    } else {
      hintEl.textContent = '滑动框选形状（至少 2 个），可打组或设为裁切板';
    }
  }

  function enterMulti() {
    multiMode = true;
    multiIds = [];
    marquee = null;
    selId = null;
    anchorId = null;
    anchorPickMode = false;
    resetCycle();
    closeSheet();
    render();
  }

  function exitMulti() {
    multiMode = false;
    multiIds = [];
    marquee = null;
    anchorId = null;
    anchorPickMode = false;
    render();
  }

  // ---------- 锚点对齐（合并确认前） ----------
  function ensureAnchor() {
    if (!multiMode) {
      anchorId = null;
      anchorPickMode = false;
      return;
    }
    if (!anchorId || multiIds.indexOf(anchorId) === -1) {
      anchorId = multiIds.length ? multiIds[0] : null;
      anchorPickMode = false;
    }
  }

  // 多选中的图案按“独立功能单元”划分：完整旧分组算一个整体，未分组图案各自独立
  function multiUnits() {
    var arr = wallItems();
    var picked = [];
    for (var i = 0; i < arr.length; i++) if (inMulti(arr[i].id)) picked.push(arr[i]);
    var seen = {}, units = [];
    for (var p = 0; p < picked.length; p++) {
      var it = picked[p];
      if (seen[it.id]) continue;
      var grp = it.gid ? groupOf(it.id) : [it];
      var members = [];
      for (var g = 0; g < grp.length; g++) {
        seen[grp[g].id] = 1;
        if (inMulti(grp[g].id)) members.push(grp[g]);
      }
      if (!members.length) continue;
      units.push({ items: members, box: groupBox(members) });
    }
    return units;
  }

  function getAnchorUnit(units) {
    for (var i = 0; i < units.length; i++) {
      for (var j = 0; j < units[i].items.length; j++) {
        if (units[i].items[j].id === anchorId) return units[i];
      }
    }
    return units.length ? units[0] : null;
  }

  function clampUnitShift(items, delta, axis) {
    var lo = -Infinity, hi = Infinity;
    for (var i = 0; i < items.length; i++) {
      var v = axis === 'x' ? items[i].x : items[i].y;
      if (-v > lo) lo = -v;
      if (1 - v < hi) hi = 1 - v;
    }
    return Math.max(lo, Math.min(hi, delta));
  }

  // 把除锚点外的选中单元对齐到锚点（不改变组内相对位置）
  function doAlign(dir) {
    if (!multiMode) return;
    ensureAnchor();
    var units = multiUnits();
    var anchorUnit = getAnchorUnit(units);
    if (!anchorUnit || units.length < 2) return;
    var ab = anchorUnit.box;
    var moves = [];
    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      if (u === anchorUnit) continue;
      var ub = u.box;
      var dx = 0, dy = 0;
      if (dir === 'left') dx = (ab.cx - ab.halfW) - (ub.cx - ub.halfW);
      else if (dir === 'hcenter') dx = ab.cx - ub.cx;
      else if (dir === 'right') dx = (ab.cx + ab.halfW) - (ub.cx + ub.halfW);
      else if (dir === 'top') dy = (ab.cy - ab.halfH) - (ub.cy - ub.halfH);
      else if (dir === 'vcenter') dy = ab.cy - ub.cy;
      else if (dir === 'bottom') dy = (ab.cy + ab.halfH) - (ub.cy + ub.halfH);
      var dxn = dx ? clampUnitShift(u.items, dx / cssW, 'x') : 0;
      var dyn = dy ? clampUnitShift(u.items, dy / cssH, 'y') : 0;
      if (Math.abs(dxn) > 1e-6 || Math.abs(dyn) > 1e-6) {
        moves.push({ items: u.items, dx: dxn, dy: dyn });
      }
    }
    if (!moves.length) return;
    pushUndo();
    for (var m = 0; m < moves.length; m++) {
      for (var k = 0; k < moves[m].items.length; k++) {
        var mit = moves[m].items[k];
        mit.x = clamp01(mit.x + moves[m].dx);
        mit.y = clamp01(mit.y + moves[m].dy);
      }
    }
    resetCycle();
    saveDecor();
    render();
  }

  // 把多选中的图案合并成一组（至少 2 个）
  function doGroup() {
    // 只统计当前墙上还存在的图案
    var arr = wallItems();
    var picked = [], pickedSet = {};
    for (var i = 0; i < arr.length; i++) {
      if (inMulti(arr[i].id)) {
        picked.push(arr[i]);
        pickedSet[arr[i].id] = 1;
      }
    }
    if (picked.length < 2) return;
    // 选中里恰好包含一个完整的旧分组时，沿用它的 gid，把新增图案并入原组
    var completeGid = null, seenGids = {};
    for (var p = 0; p < picked.length; p++) {
      var pg = picked[p].gid;
      if (!pg || seenGids[pg]) continue;
      seenGids[pg] = 1;
      var complete = true;
      for (var a = 0; a < arr.length; a++) {
        if (arr[a].gid === pg && !pickedSet[arr[a].id]) { complete = false; break; }
      }
      if (complete) {
        if (completeGid) { completeGid = null; break; }
        completeGid = pg;
      }
    }
    pushUndo();
    var gid = completeGid || newGid();
    for (var j = 0; j < picked.length; j++) picked[j].gid = gid;
    selId = picked[0].id;
    multiMode = false;
    multiIds = [];
    anchorId = null;
    anchorPickMode = false;
    resetCycle();
    saveDecor();
    render();
  }

  // 裁切：把多选中的图形生成裁切结果——最上层图形作为裁切板，其余图形被挖空成独立图形
  // 裁切板自身不再保留；裁切板相对被裁切图形的位置以本地坐标记录，随图形一起移动/缩放/旋转
  function circlesOverlap(it, mask) {
    var wx = (mask.x - it.x) * cssW, wy = (mask.y - it.y) * cssH;
    var dist = Math.sqrt(wx * wx + wy * wy);
    var r1 = (it.r || 0) * cssH, r2 = (mask.r || 0) * cssH;
    return dist < (r1 + r2);
  }

  function doClip() {
    var arr = wallItems();
    var picked = [];
    for (var i = 0; i < arr.length; i++) {
      if (inMulti(arr[i].id)) picked.push(arr[i]);
    }
    if (picked.length < 2) return false;
    var mask = picked[picked.length - 1];
    var contents = picked.slice(0, picked.length - 1);
    // 裁切前先看裁切板是否真的和至少一个图形挨到一起；完全没碰到的话直接裁切
    // 只会让裁切板凭空消失、被裁图形却毫无变化，对孩子来说像是无缘无故少了一个图案
    var touches = false;
    for (var c = 0; c < contents.length; c++) {
      if (circlesOverlap(contents[c], mask)) { touches = true; break; }
    }
    if (!touches) return false;
    // 裁切板自身可能已经被裁切过：把它自己的挖空一并记录下来，
    // 这些透明区域不能再参与本次裁切
    var maskCuts = itemLocalCuts(mask);
    var maskNested = maskCuts && maskCuts.length ? cloneCuts(maskCuts) : null;
    pushUndo();
    for (var k = 0; k < contents.length; k++) {
      var it = contents[k];
      var cut = clipCutFrom(it, mask);
      if (!cut) continue;
      if (maskNested) cut.cuts = cloneCuts(maskNested);
      if (!Array.isArray(it.cuts)) it.cuts = [];
      it.cuts.push(cut);
      delete it.clipMask;
      delete it.clipTo;
    }
    // 裁切板完成使命后从画布移除，被裁切图形本身就是一个独立图形
    var idx = arr.indexOf(mask);
    if (idx !== -1) arr.splice(idx, 1);
    // 若原分组只剩自己一个成员，清掉分组标记，让结果成为普通单图形（可编辑形状/颜色）
    for (var g = 0; g < contents.length; g++) {
      var gidc = contents[g].gid;
      if (!gidc) continue;
      var hasMate = false;
      for (var ai = 0; ai < arr.length; ai++) {
        if (arr[ai] !== contents[g] && arr[ai].gid === gidc) { hasMate = true; break; }
      }
      if (!hasMate) delete contents[g].gid;
    }
    var top = contents[contents.length - 1];
    selId = top ? top.id : null;
    multiMode = false;
    multiIds = [];
    marquee = null;
    anchorId = null;
    anchorPickMode = false;
    resetCycle();
    saveDecor();
    render();
    return true;
  }

  // 把选中图案（或整组）移到当前墙面绘制顺序的最上层
  function doRaise() {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return;
    var arr = wallItems();
    var grp = groupOf(sel.id);
    if (!grp.length) return;
    var ids = {};
    for (var i = 0; i < grp.length; i++) ids[grp[i].id] = 1;
    var rest = [], moved = [];
    for (var j = 0; j < arr.length; j++) {
      if (ids[arr[j].id]) moved.push(arr[j]); else rest.push(arr[j]);
    }
    if (!moved.length) return;
    // 已经在最上层时不做重复操作
    var alreadyTop = true;
    for (var k = arr.length - moved.length; k < arr.length; k++) {
      if (!ids[arr[k].id]) { alreadyTop = false; break; }
    }
    if (alreadyTop) return;
    pushUndo();
    decorData[curWall] = rest.concat(moved);
    resetCycle();
    saveDecor();
    render();
  }

  // 解开当前选中图案所在的组
  function doUngroup() {
    var it = selId ? findItem(selId) : null;
    if (!it || !it.gid) return;
    pushUndo();
    var gid = it.gid;
    var arr = wallItems();
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].gid === gid) {
        delete arr[i].gid;
        delete arr[i].clipMask;
        delete arr[i].clipTo;
      }
    }
    resetCycle();
    saveDecor();
    render();
  }

  // 对称变形：镜像当前选中图形/整组（axis: 'x' 左右翻转，'y' 上下翻转）
  function doMirror(axis) {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return;
    var grp = groupOf(sel.id);
    if (!grp.length) return;
    pushUndo();
    var pivot;
    if (grp.length === 1) {
      pivot = axis === 'x' ? sel.x * cssW : sel.y * cssH;
    } else {
      var gb = groupBox(grp);
      pivot = axis === 'x' ? gb.cx : gb.cy;
    }
    for (var i = 0; i < grp.length; i++) {
      var it = grp[i];
      if (axis === 'x') {
        it.x = clamp01((2 * pivot - it.x * cssW) / cssW);
        if (it.flipX) delete it.flipX; else it.flipX = true;
      } else {
        it.y = clamp01((2 * pivot - it.y * cssH) / cssH);
        if (it.flipY) delete it.flipY; else it.flipY = true;
      }
      var r = -(it.rot || 0);
      while (r > 180) r -= 360;
      while (r < -180) r += 360;
      it.rot = r;
    }
    // cuts 存的是图形本地坐标，渲染时会随 flip 一起镜像，无需改动
    snapGuides = [];
    resetCycle();
    saveDecor();
    render();
  }

  // 复制当前选中图形/整组，偏移一点位置并选中副本
  function duplicateSelection() {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return;
    var grp = groupOf(sel.id);
    if (!grp.length) return;
    pushUndo();
    // 复制的偏移量按所选图形（或整组）的实际大小来算，避免大图形复制出来几乎完全重叠、看不出新增了一份
    var dupBox = unionItemBoxes(grp);
    var offX = clamp((dupBox.maxX - dupBox.minX) / cssW * 0.32, 0.04, 0.22);
    var offY = clamp((dupBox.maxY - dupBox.minY) / cssH * 0.32, 0.04, 0.22);
    if (sel.x > 0.72) offX = -offX;
    if (sel.y > 0.72) offY = -offY;
    var newGidVal = sel.gid ? newGid() : null;
    var idMap = {}, pairs = [];
    for (var i = 0; i < grp.length; i++) {
      var src = grp[i];
      var nid = newId();
      idMap[src.id] = nid;
      var cp = {};
      for (var k in src) {
        if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
        if (k === 'id' || k === 'gid') continue;
        cp[k] = src[k];
      }
      cp.id = nid;
      if (newGidVal) cp.gid = newGidVal;
      if (Array.isArray(src.cuts)) {
        cp.cuts = cloneCuts(src.cuts);
      }
      if (Array.isArray(src.paint)) {
        cp.paint = clonePaintStrokes(src.paint);
      }
      cp.x = clamp01(cp.x + offX);
      cp.y = clamp01(cp.y + offY);
      pairs.push({ src: src, cp: cp });
    }
    for (var p = 0; p < pairs.length; p++) {
      if (pairs[p].src.clipTo) {
        if (idMap[pairs[p].src.clipTo]) pairs[p].cp.clipTo = idMap[pairs[p].src.clipTo];
        else delete pairs[p].cp.clipTo;
      }
    }
    var arr = wallItems();
    for (var q = 0; q < pairs.length; q++) arr.push(pairs[q].cp);
    selId = idMap[sel.id];
    snapGuides = [];
    resetCycle();
    saveDecor();
    render();
  }

  function hitTest(px, py) {
    var list = hitList(px, py);
    if (!list.length) { cycleCtx.ids = null; return null; }
    // 归并为独立单元：同一组的多个成员只算一个候选，避免组内成员互相轮换导致要点很多次
    var units = [], seen = {};
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var key = it.gid ? ('g:' + it.gid) : ('i:' + it.id);
      if (seen[key]) continue;
      seen[key] = 1;
      units.push({ key: key, item: it });
    }
    if (units.length === 1) { cycleCtx.ids = null; return units[0].item; }

    var keys = [];
    for (var u = 0; u < units.length; u++) keys.push(units[u].key);
    var sameSpot = cycleCtx.ids &&
      Math.abs(px - cycleCtx.x) <= 14 && Math.abs(py - cycleCtx.y) <= 14 &&
      cycleCtx.ids.join(',') === keys.join(',');

    if (sameSpot) {
      // 同一位置再点一次 → 轮到下一个（更下层）的组/图案
      cycleCtx.idx = (cycleCtx.idx + 1) % units.length;
    } else {
      // 新位置：优先选当前已选中的那个单元（如果它也在命中列表里），否则选最上层
      var selItem = selId ? findItem(selId) : null;
      var selKey = selItem ? (selItem.gid ? ('g:' + selItem.gid) : ('i:' + selItem.id)) : null;
      var cur = -1;
      for (var j = 0; j < keys.length; j++) { if (keys[j] === selKey) { cur = j; break; } }
      cycleCtx.idx = cur === -1 ? 0 : cur;
      cycleCtx.x = px; cycleCtx.y = py; cycleCtx.ids = keys;
    }
    return units[cycleCtx.idx].item;
  }

  // 把画布坐标换算到「选中图案的本地坐标系」（原点在图案中心，随图案旋转）
  function toLocal(sel, px, py) {
    var sx = sel.x * cssW, sy = sel.y * cssH;
    var a = -(sel.rot || 0) * Math.PI / 180;
    var dx = px - sx, dy = py - sy;
    return {
      x: dx * Math.cos(a) - dy * Math.sin(a),
      y: dx * Math.sin(a) + dy * Math.cos(a)
    };
  }

  // 世界坐标 → 涂色笔画点（u, v：图形本地未翻转/未旋转坐标系下相对半径 R 的比例，
  // 与 cuts 的 dx/dy 是同一套换算，笔画才能随图形一起移动/旋转/翻转/缩放）
  function worldToPaintUV(it, px, py) {
    var R = it.r * cssH;
    if (!R) return { u: 0, v: 0 };
    var loc = toLocal(it, px, py);
    var fx = it.flipX ? -1 : 1, fy = it.flipY ? -1 : 1;
    return { u: fx * loc.x / R, v: fy * loc.y / R };
  }

  // 填充：点一下就把整个图形铺满选中的颜色，盖在之前的涂色下面（已画的笔触仍留在上层）
  function doFillPaint(it) {
    pushUndo();
    if (!Array.isArray(it.paint)) it.paint = [];
    // 重新填充视为换底色：旧的填充和旧的橡皮擦痕都一起清掉，
    // 否则之前擦出的洞会一直透到新颜色下面、盖不住；手绘笔触仍保留在上层
    it.paint = it.paint.filter(function (s) { return s.tool !== 'fill' && s.tool !== 'eraser'; });
    it.paint.unshift({ tool: 'fill', color: paintColor.value, alpha: 1, pts: [] });
    while (it.paint.length > PAINT_MAX_STROKES) it.paint.splice(1, 1);
    saveDecor();
    render();
    sfxPaint();
  }

  function startPaintStroke(it, pointerId, px, py) {
    pushUndo();
    if (!Array.isArray(it.paint)) it.paint = [];
    var cfg = PAINT_TOOLS[paintTool] || PAINT_TOOLS.pencil;
    var stroke = {
      tool: paintTool,
      color: paintTool === 'eraser' ? '#000000' : paintColor.value,
      alpha: cfg.alpha, w: cfg.w,
      pts: [worldToPaintUV(it, px, py)]
    };
    it.paint.push(stroke);
    if (it.paint.length > PAINT_MAX_STROKES) it.paint.shift();
    paintActive = { id: it.id, pointerId: pointerId, stroke: stroke, lastX: px, lastY: py };
    // 手指正在画布上涂抹：把浮动小条挪开，尽量把整块画布让出来
    if (paintBar) paintBar.classList.add('dpaintbar-drawing');
    render();
  }

  function continuePaintStroke(px, py) {
    if (!paintActive) return;
    var it = findItem(paintActive.id);
    if (!it) { paintActive = null; return; }
    var dx = px - paintActive.lastX, dy = py - paintActive.lastY;
    if (dx * dx + dy * dy < PAINT_MIN_DIST * PAINT_MIN_DIST) return;
    var pts = paintActive.stroke.pts;
    if (pts.length < PAINT_MAX_PTS) pts.push(worldToPaintUV(it, px, py));
    paintActive.lastX = px; paintActive.lastY = py;
    render();
  }

  function endPaintStroke() {
    if (!paintActive) return;
    paintActive = null;
    if (paintBar) paintBar.classList.remove('dpaintbar-drawing');
    saveDecor();
    sfxPaint();
    render();
  }

  // 当前选中对象的「操作框」：单个图案 → 它自己的框；一组 → 整组包围盒。
  // 返回 { cx, cy, halfW, halfH, rot }（CSS 像素 / 度）
  function selFrame() {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return null;
    var grp = groupOf(sel.id);
    if (grp.length <= 1) {
      var rPx = sel.r * cssH;
      var b = shapeLocalBox(sel);
      var hw = (b[2] - b[0]) / 2 * rPx;
      var hh = (b[3] - b[1]) / 2 * rPx;
      var lx = (b[0] + b[2]) / 2 * rPx;
      var ly = (b[1] + b[3]) / 2 * rPx;
      var rad = (sel.rot || 0) * Math.PI / 180;
      var cos = Math.cos(rad), sin = Math.sin(rad);
      return {
        cx: sel.x * cssW + lx * cos - ly * sin,
        cy: sel.y * cssH + lx * sin + ly * cos,
        halfW: Math.max(1, hw), halfH: Math.max(1, hh), rot: sel.rot || 0
      };
    }
    var gb = groupBox(grp);
    return { cx: gb.cx, cy: gb.cy, halfW: gb.halfW, halfH: gb.halfH, rot: 0 };
  }

  // 单个图案的缩放/旋转中心取图案自身的原点（图形真实中心，如五角星外接圆圆心）；
  // 成组时取整组包围盒中心
  function selPivot() {
    var sel = selId ? findItem(selId) : null;
    if (!sel) return null;
    var grp = groupOf(sel.id);
    if (grp.length <= 1) return { x: sel.x * cssW, y: sel.y * cssH };
    var gb = groupBox(grp);
    return { x: gb.cx, y: gb.cy };
  }

  // 返回命中的手柄类型：'rotate' | 'resize' | null
  function hitHandle(px, py) {
    var f = selFrame();
    if (!f) return null;
    // 旋转手柄：命中区域加大，方便手指按到
    var g = rotHandleGeom(f);
    var rx = px - g.hx, ry = py - g.hy;
    if (rx * rx + ry * ry <= ROT_HANDLE_HIT * ROT_HANDLE_HIT) return 'rotate';
    // 缩放手柄：右下角
    var a = -f.rot * Math.PI / 180;
    var dx = px - f.cx, dy = py - f.cy;
    var lx = dx * Math.cos(a) - dy * Math.sin(a);
    var ly = dx * Math.sin(a) + dy * Math.cos(a);
    var hx = lx - f.halfW, hy = ly - f.halfH;
    if (hx * hx + hy * hy <= RESIZE_HANDLE_HIT * RESIZE_HANDLE_HIT) return 'resize';
    return null;
  }

  function canvasPos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // 悬停时给手柄一个「可抓」的光标提示
  function updateCursor(e) {
    if (drag) return;
    if (panMode) { canvas.style.cursor = 'grab'; return; }
    var p = canvasPos(e);
    var hh = hitHandle(p.x, p.y);
    var blankCursor = multiMode ? 'crosshair' : 'default';
    canvas.style.cursor = hh === 'rotate' ? 'grab' : (hh === 'resize' ? 'nwse-resize' : blankCursor);
  }

  // ---------- 指针交互 ----------
  function pointerCount() {
    var n = 0;
    for (var k in activePointers) if (Object.prototype.hasOwnProperty.call(activePointers, k)) n++;
    return n;
  }
  function pointerArray() {
    var out = [];
    for (var k in activePointers) if (Object.prototype.hasOwnProperty.call(activePointers, k)) out.push(activePointers[k]);
    return out;
  }
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    var ptype = e.pointerType || 'mouse';
    // 正在从形状面板拖新图形时，画布上的其他手指不参与操作
    if (shapeDrag) { ignoredPointers[e.pointerId] = true; return; }
    // 手写笔使用中：忽略手掌/手指触摸，避免误触
    if (ptype === 'touch' && penActive) { ignoredPointers[e.pointerId] = true; return; }
    if (ptype === 'pen') {
      penActive = true;
      // 笔落下时取消仍在进行的触摸操作（框选/拖动/捏合/平移）
      if (pointerCount() > 0 || drag || marquee || pinch || panDrag) {
        for (var pk in activePointers) {
          if (Object.prototype.hasOwnProperty.call(activePointers, pk)) ignoredPointers[pk] = true;
        }
        if (drag) endDrag(e, true);
        if (marquee) endMarquee(true);
        panDrag = null;
        pinch = null;
        suppressUntilAllUp = false;
        activePointers = {};
        pendingDeselect = false;
      }
    }
    activePointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (pointerCount() >= 2) {
      // 双指捏合缩放 / 平移：取消正在进行的单指操作
      if (drag) endDrag(e, true);
      if (marquee) endMarquee(true);
      if (paintActive) endPaintStroke();
      panDrag = null;
      pendingDeselect = false;
      suppressUntilAllUp = true;
      if (!pinch) {
        var pts = pointerArray();
        pinch = {
          dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          zoom: viewZoom
        };
      }
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      return;
    }
    var p = canvasPos(e);
    pendingDeselect = false;

    // 平移模式：拖动平移放大后的画布
    if (panMode && viewZoom > 1) {
      panDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, sl: viewport.scrollLeft, st: viewport.scrollTop };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      updateZoomUI();
      return;
    }

    // 涂色模式：编辑框打开着「涂色」面板时，手指在选中图形范围内按下即开始涂抹
    if (openPanel === 'paint') {
      var paintSel = selId ? findItem(selId) : null;
      if (paintSel && canPaintItem(paintSel)) {
        // 填充是点一下就生效的桶装涂色，不需要像其他笔触那样拖动记录路径
        if (paintTool === 'fill') {
          doFillPaint(paintSel);
          return;
        }
        startPaintStroke(paintSel, e.pointerId, p.x, p.y);
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        return;
      }
    }

    // 框选打组模式：手指滑动框选区域内所有形状；仅「设为锚点」时点选图案
    if (multiMode) {
      if (anchorPickMode) {
        var mhit = hitTest(p.x, p.y);
        if (mhit && inMulti(mhit.id)) {
          anchorId = mhit.id;
          anchorPickMode = false;
          render();
        }
        return;
      }
      marquee = {
        startX: p.x, startY: p.y, curX: p.x, curY: p.y, moved: false,
        prevIds: multiIds.slice(), prevAnchor: anchorId
      };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      render();
      return;
    }

    // 1) 先看是否点在缩放手柄 / 旋转手柄上
    var hh = hitHandle(p.x, p.y);
    if (hh) {
      var sel = findItem(selId);
      if (sel) {
        var grp = groupOf(sel.id);
        pushUndo();
        var snapOrig = snapshotGroup(grp);
        var snapIds = {};
        for (var si = 0; si < snapOrig.length; si++) snapIds[snapOrig[si].id] = 1;
        var snapUnits = otherUnits(snapIds);
        var piv = selPivot();
        if (hh === 'rotate') {
          var rrot = rotateRange(snapOrig, piv);
          drag = {
            mode: 'rotate', id: sel.id,
            orig: snapOrig,
            units: snapUnits,
            // 记录按下时的指针角度，拖动时按角度差旋转
            startAngle: Math.atan2(p.y - piv.y, p.x - piv.x),
            prevAngle: Math.atan2(p.y - piv.y, p.x - piv.x),
            accumRad: 0,
            lastX: null, lastY: null,
            pivot: piv,
            baseRot: sel.rot || 0,
            minDelta: rrot.minDelta, maxDelta: rrot.maxDelta
          };
        } else {
          var rr = resizeRange(snapOrig, piv);
          drag = {
            mode: 'resize', id: sel.id,
            orig: snapOrig,
            units: snapUnits,
            pivot: piv,
            startDist: Math.max(1, Math.hypot(p.x - piv.x, p.y - piv.y)),
            minK: rr.minK, maxK: rr.maxK
          };
        }
        snapGuides = [];
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        return;
      }
    }

    // 2) 命中已有图案 → 准备拖动（选中/重叠轮换在抬起时触发；拖拽优先移动当前已选中的图案）
    var hits = hitList(p.x, p.y);
    if (hits.length) {
      // 优先移动当前已选中的图案/组（按组判断，而不是只看具体成员）
      var selItem0 = selId ? findItem(selId) : null;
      var selKey0 = selItem0 ? (selItem0.gid ? ('g:' + selItem0.gid) : ('i:' + selItem0.id)) : null;
      var target = hits[0];
      for (var hi = 0; hi < hits.length; hi++) {
        var hitKey = hits[hi].gid ? ('g:' + hits[hi].gid) : ('i:' + hits[hi].id);
        if (selKey0 && hitKey === selKey0) { target = hits[hi]; break; }
      }
      var moveGrp = groupOf(target.id);
      var moveOrig = snapshotGroup(moveGrp);
      var moveIds = {}, minX = -Infinity, maxX = Infinity, minY = -Infinity, maxY = Infinity;
      for (var mi = 0; mi < moveOrig.length; mi++) {
        var mo = moveOrig[mi];
        moveIds[mo.id] = 1;
        if (-mo.x * cssW > minX) minX = -mo.x * cssW;
        if ((1 - mo.x) * cssW < maxX) maxX = (1 - mo.x) * cssW;
        if (-mo.y * cssH > minY) minY = -mo.y * cssH;
        if ((1 - mo.y) * cssH < maxY) maxY = (1 - mo.y) * cssH;
      }
      snapGuides = [];
      drag = {
        mode: 'move', id: target.id,
        orig: moveOrig,
        dragIds: moveIds,
        units: otherUnits(moveIds),
        minX: minX, maxX: maxX, minY: minY, maxY: maxY,
        startX: p.x, startY: p.y,
        downX: p.x, downY: p.y,
        moved: false
      };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      return;
    }

    // 3) 空白处：抬起时取消选中并关闭编辑框；新增图案仅支持从形状面板拖拽到画布
    if (selId || openPanel) pendingDeselect = true;
    return;
  });

  // 记录一组图案的初始状态（拖动/缩放/旋转时按它算增量）
  function snapshotGroup(grp) {
    var out = [];
    for (var i = 0; i < grp.length; i++) {
      out.push({
        id: grp[i].id, x: grp[i].x, y: grp[i].y, r: grp[i].r, rot: grp[i].rot || 0,
        shape: grp[i].shape, fill: grp[i].fill, strokeW: grp[i].strokeW,
        clipMask: grp[i].clipMask, clipTo: grp[i].clipTo,
        cuts: grp[i].cuts, flipX: grp[i].flipX, flipY: grp[i].flipY
      });
    }
    return out;
  }

  canvas.addEventListener('pointermove', function (e) {
    if (ignoredPointers[e.pointerId]) return;
    if (Object.prototype.hasOwnProperty.call(activePointers, e.pointerId)) {
      activePointers[e.pointerId].x = e.clientX;
      activePointers[e.pointerId].y = e.clientY;
    }
    if (shapeDrag) return;
    // 双指捏合缩放 + 平移
    if (pinch && pointerCount() >= 2) {
      e.preventDefault();
      var pts = pointerArray();
      var p1 = pts[0], p2 = pts[1];
      var d = Math.max(1, Math.hypot(p1.x - p2.x, p1.y - p2.y));
      var mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      viewport.scrollLeft -= (mx - pinch.midX);
      viewport.scrollTop -= (my - pinch.midY);
      var nz = clamp(pinch.zoom * (d / pinch.dist), ZOOM_MIN, ZOOM_MAX);
      pinch.midX = mx; pinch.midY = my;
      zoomTo(nz, mx, my);
      return;
    }
    if (pinch) return;
    if (paintActive && paintActive.pointerId === e.pointerId) {
      e.preventDefault();
      var pp = canvasPos(e);
      continuePaintStroke(pp.x, pp.y);
      return;
    }
    if (panDrag && panDrag.id === e.pointerId) {
      e.preventDefault();
      viewport.scrollLeft = panDrag.sl - (e.clientX - panDrag.x);
      viewport.scrollTop = panDrag.st - (e.clientY - panDrag.y);
      positionRotBox();
      return;
    }
    if (suppressUntilAllUp) return;
    if (marquee) {
      e.preventDefault();
      var mp = canvasPos(e);
      marquee.curX = mp.x;
      marquee.curY = mp.y;
      var mdx = marquee.curX - marquee.startX, mdy = marquee.curY - marquee.startY;
      if (mdx * mdx + mdy * mdy >= 64) marquee.moved = true;
      if (marquee.moved) selectInRect(marquee.startX, marquee.startY, marquee.curX, marquee.curY);
      render();
      return;
    }
    if (!drag) { updateCursor(e); return; }
    e.preventDefault();
    var p = canvasPos(e);
    var it = findItem(drag.id);
    if (!it) return;
    var orig = drag.orig || [];
    if (drag.mode === 'move') {
      // 轻点（移动不超过阈值）不算拖拽，抬起时按点击处理选中/重叠轮换
      if (!drag.moved) {
        var tmX = p.x - drag.startX, tmY = p.y - drag.startY;
        if (tmX * tmX + tmY * tmY < 36) return;
        drag.moved = true;
        pushUndo();
        selId = drag.id;
      }
      // 整组平移；开启吸附时靠近其他图案/组的 9 个锚点会吸附并显示对齐虚线
      var rawX = p.x - drag.startX, rawY = p.y - drag.startY;
      var shiftX, shiftY;
      if (snapEnabled) {
        var snap = snapMoveDelta(orig, drag.units, rawX, rawY,
          drag.minX, drag.maxX, drag.minY, drag.maxY);
        shiftX = snap.shiftX; shiftY = snap.shiftY;
      } else {
        shiftX = clamp(rawX, drag.minX, drag.maxX);
        shiftY = clamp(rawY, drag.minY, drag.maxY);
      }
      var dx = shiftX / cssW;
      var dy = shiftY / cssH;
      var moved = [];
      for (var i = 0; i < orig.length; i++) {
        var o = orig[i], t = findItem(o.id);
        if (!t) continue;
        t.x = clamp01(o.x + dx);
        t.y = clamp01(o.y + dy);
        moved.push(t);
      }
      snapGuides = (snapEnabled && moved.length) ? computeSnapGuides(unitAnchors(moved), drag.units) : [];
    } else if (drag.mode === 'rotate') {
      // 旋转：开启吸附时优先吸附特殊角度（45° 倍数）并画虚线标记，否则吸附锚点对齐；
      // 关闭吸附后自由旋转。累计每帧角度增量，手指跨过 ±180° 时不会跳变
      var ang = Math.atan2(p.y - drag.pivot.y, p.x - drag.pivot.x);
      var da = ang - drag.prevAngle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      drag.accumRad = (drag.accumRad || 0) + da;
      drag.prevAngle = ang;
      drag.lastX = p.x;
      drag.lastY = p.y;
      var delta = drag.accumRad * 180 / Math.PI;
      var rlo = drag.minDelta, rhi = drag.maxDelta;
      delta = clamp(delta, rlo, rhi);
      if (!snapEnabled) {
        applyTransformed(transformedRotate(orig, drag.pivot, delta));
        snapGuides = [];
      } else {
        var baseRot = drag.baseRot || 0;
        var specDelta = null;
        var targetRot = Math.round((baseRot + delta) / ROT_SPECIAL_STEP) * ROT_SPECIAL_STEP;
        var specDiff = normDeg(targetRot - (baseRot + delta));
        if (Math.abs(specDiff) <= ROT_SPECIAL_SNAP + 1e-6) {
          var sd = clamp(delta + specDiff, rlo, rhi);
          if (Math.abs(normDeg(baseRot + sd - targetRot)) <= 0.05) specDelta = sd;
        }
        if (specDelta !== null) {
          applyTransformed(transformedRotate(orig, drag.pivot, specDelta));
          var sg = specialRotGuide();
          snapGuides = sg ? [sg] : [];
        } else {
          var rotAnchors = function (deg) {
            return unitAnchors(transformedRotate(orig, drag.pivot, deg));
          };
          var rotSnap = snapParam(drag.units, delta, rotAnchors, 2, rlo, rhi, 5);
          applyTransformed(transformedRotate(orig, drag.pivot, rotSnap.param));
          snapGuides = computeSnapGuides(rotSnap.anchors, drag.units);
          var sg2 = specialRotGuide();
          if (sg2) snapGuides.push(sg2);
        }
      }
    } else {
      // 缩放：开启吸附时比例吸附到最近的锚点对齐
      var d = Math.hypot(p.x - drag.pivot.x, p.y - drag.pivot.y);
      var lo = drag.minK, hi = drag.maxK;
      var k = clamp(d / drag.startDist, lo, hi);
      if (!snapEnabled) {
        applyTransformed(transformedResize(orig, drag.pivot, k));
        snapGuides = [];
      } else {
        var resAnchors = function (kk) {
          return unitAnchors(transformedResize(orig, drag.pivot, kk));
        };
        var resSnap = snapParam(drag.units, k, resAnchors, 0.01, lo, hi);
        applyTransformed(transformedResize(orig, drag.pivot, resSnap.param));
        snapGuides = computeSnapGuides(resSnap.anchors, drag.units);
      }
    }
    render();
  });

  function endDrag(e, cancelled) {
    if (!drag) return;
    var d = drag;
    drag = null;
    snapGuides = [];
    if (d.mode === 'move') {
      if (d.moved) {
        selId = d.id;
      } else if (!cancelled) {
        // 轻点：抬起时触发选中；重叠时同一位置连续点击依次轮换
        var tapHit = hitTest(d.downX, d.downY);
        if (tapHit) selId = tapHit.id;
      }
    }
    saveDecor();
    render();
  }
  function endMarquee(cancelled) {
    if (!marquee) return;
    var m = marquee;
    marquee = null;
    if (cancelled) {
      multiIds = m.prevIds || [];
      anchorId = m.prevAnchor || null;
      ensureAnchor();
    } else if (m.moved) {
      selectInRect(m.startX, m.startY, m.curX, m.curY);
      // 框选到至少 2 个形状 → 弹出打组确认框
      if (multiCount() >= 2) {
        openSheet('group');
      } else if (openPanel === 'group') {
        closeSheet();
      }
    } else if (openPanel) {
      // 未拖动（点击空白处）：关闭编辑框并退出框选
      closeSheetAndMulti();
      return;
    }
    render();
  }
  canvas.addEventListener('pointerup', function (e) {
    if (ignoredPointers[e.pointerId]) { delete ignoredPointers[e.pointerId]; return; }
    if (e.pointerType === 'pen') penActive = false;
    if (Object.prototype.hasOwnProperty.call(activePointers, e.pointerId)) delete activePointers[e.pointerId];
    if (paintActive && paintActive.pointerId === e.pointerId) { endPaintStroke(); return; }
    if (panDrag && panDrag.id === e.pointerId) {
      panDrag = null;
      updateZoomUI();
      return;
    }
    if (pinch) {
      if (pointerCount() < 2) pinch = null;
      if (pointerCount() === 0) suppressUntilAllUp = false;
      return;
    }
    if (suppressUntilAllUp) {
      if (pointerCount() === 0) suppressUntilAllUp = false;
      return;
    }
    if (marquee) { endMarquee(false); return; }
    if (!drag && pendingDeselect) {
      pendingDeselect = false;
      var dismissed = false;
      if (selId) {
        selId = null;
        snapGuides = [];
        dismissed = true;
      }
      if (openPanel) {
        closeSheet();
        dismissed = true;
      }
      if (dismissed) render();
      return;
    }
    pendingDeselect = false;
    endDrag(e, false);
  });
  canvas.addEventListener('pointercancel', function (e) {
    if (ignoredPointers[e.pointerId]) { delete ignoredPointers[e.pointerId]; return; }
    if (e.pointerType === 'pen') penActive = false;
    if (Object.prototype.hasOwnProperty.call(activePointers, e.pointerId)) delete activePointers[e.pointerId];
    if (paintActive && paintActive.pointerId === e.pointerId) { endPaintStroke(); return; }
    if (panDrag && panDrag.id === e.pointerId) {
      panDrag = null;
      updateZoomUI();
      return;
    }
    if (pinch) {
      if (pointerCount() < 2) pinch = null;
      if (pointerCount() === 0) suppressUntilAllUp = false;
      return;
    }
    if (suppressUntilAllUp) {
      if (pointerCount() === 0) suppressUntilAllUp = false;
      return;
    }
    if (marquee) { endMarquee(true); return; }
    pendingDeselect = false;
    endDrag(e, true);
  });

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------- 面板控件 ----------
  // 当前选中图案所在的整组（未分组时就是它自己）
  function selGroup() {
    var sel = selId ? findItem(selId) : null;
    return sel ? groupOf(sel.id) : [];
  }

  function selIsGroup() {
    var sel = selId ? findItem(selId) : null;
    return !!(sel && sel.gid);
  }

  function paintShapePreview(cv, shape, active) {
    var size = 128;
    cv.width = size; cv.height = size;
    var g = cv.getContext('2d');
    g.clearRect(0, 0, size, size);
    drawShape(g, shape, size / 2, size / 2, size * 0.32,
      active ? '#FFFFFF' : '#5B4BE0', true, 0.06);
  }

  // 拖拽落点：返回画布内坐标（带边距，保证整个图案在画布内）以及是否真正落在画布上（未被面板遮挡）
  function shapeDropPos(clientX, clientY) {
    var cr = canvas.getBoundingClientRect();
    var topEl = document.elementFromPoint(clientX, clientY);
    var over = topEl === canvas;
    var margin = ADD_SHAPE_R * Math.max(1, cr.height) * 1.05 + 2;
    var x = clamp(clientX - cr.left, margin, Math.max(margin, cr.width - margin));
    var y = clamp(clientY - cr.top, margin, Math.max(margin, cr.height - margin));
    return { x: x, y: y, overCanvas: over };
  }

  // 轻点形状图标（不拖动）时的落点：画布中间附近，随机小范围偏移，
  // 避免连续点击同一个图标时新图案完全重叠在一起
  function randomDropPos() {
    var margin = ADD_SHAPE_R * Math.max(1, cssH) * 1.05 + 2;
    var spread = Math.min(cssW, cssH) * 0.22;
    var x = clamp(cssW / 2 + (Math.random() - 0.5) * spread, margin, Math.max(margin, cssW - margin));
    var y = clamp(cssH / 2 + (Math.random() - 0.5) * spread, margin, Math.max(margin, cssH - margin));
    return { x: x, y: y };
  }

  function addShapeOnCanvas(shape, px, py, color) {
    pushUndo();
    snapGuides = [];
    var item = {
      id: newId(),
      shape: shape,
      x: clamp01(px / Math.max(1, cssW)),
      y: clamp01(py / Math.max(1, cssH)),
      r: ADD_SHAPE_R,
      color: color,
      fill: true,
      strokeW: 0.06,
      alpha: 1,
      rot: 0
    };
    wallItems().push(item);
    selId = item.id;
    saveDecor();
    sfxAdd();
    render();
  }

  function buildShapes() {
    shapesEl.innerHTML = '';
    function addShapeTile(shape, label) {
      var d = document.createElement('div');
      d.className = 'dshape';
      d.dataset.shape = shape;
      d.setAttribute('role', 'button');
      d.setAttribute('aria-label', label || shape);
      // 小预览图（高分辨率绘制，选中后变白色）
      var cv = document.createElement('canvas');
      paintShapePreview(cv, shape, false);
      d.appendChild(cv);
      // 按住拖到画布中新增该形状；轻点则修改当前选中图案的形状
      d.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        if (selIsGroup()) return;
        var pid = e.pointerId;
        var startX = e.clientX, startY = e.clientY;
        var ds = {
          shape: shape, pointerId: pid, dragging: false, overCanvas: false, x: 0, y: 0,
          color: PALETTE[Math.floor(Math.random() * PALETTE.length)]
        };
        shapeDrag = ds;
        try { d.setPointerCapture(pid); } catch (err) {}

        function onMove(ev) {
          if (shapeDrag !== ds) return;
          ev.preventDefault();
          if (!ds.dragging) {
            if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
            ds.dragging = true;
          }
          var dp = shapeDropPos(ev.clientX, ev.clientY);
          ds.x = dp.x; ds.y = dp.y; ds.overCanvas = dp.overCanvas;
          render();
        }
        function finish(cancelled) {
          if (shapeDrag !== ds) return;
          d.removeEventListener('pointermove', onMove);
          d.removeEventListener('pointerup', onUp);
          d.removeEventListener('pointercancel', onCancel);
          shapeDrag = null;
          try { d.releasePointerCapture(pid); } catch (err) {}
          if (ds.dragging) {
            if (!cancelled && ds.overCanvas) addShapeOnCanvas(shape, ds.x, ds.y, ds.color);
            else render();
            return;
          }
          if (cancelled) return;
          var grp = selGroup();
          if (!grp.length) {
            // 没有选中任何图案时，轻点形状直接把它加到画布中间附近，
            // 免得小朋友不知道要「拖」才能新增，点了却什么都没发生
            var dp = randomDropPos();
            addShapeOnCanvas(shape, dp.x, dp.y, ds.color);
            return;
          }
          pushUndo();
          for (var gi = 0; gi < grp.length; gi++) grp[gi].shape = shape;
          saveDecor();
          render();
        }
        function onUp() { finish(false); }
        function onCancel() { finish(true); }
        d.addEventListener('pointermove', onMove);
        d.addEventListener('pointerup', onUp);
        d.addEventListener('pointercancel', onCancel);
      });
      shapesEl.appendChild(d);
    }
    for (var i = 0; i < SHAPES.length; i++) addShapeTile(SHAPES[i]);
    for (var ci = 0; ci < customImages.length; ci++) addShapeTile('img:' + customImages[ci].id, '自定义图片');

    // 添加自定义图片按钮
    var add = document.createElement('div');
    add.className = 'dshape dshape-add';
    add.setAttribute('role', 'button');
    add.setAttribute('aria-label', '添加图片');
    add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    add.addEventListener('click', function (e) {
      e.preventDefault();
      if (shapeImgInput) shapeImgInput.click();
    });
    shapesEl.appendChild(add);
  }

  function buildColors() {
    colorsEl.innerHTML = '';
    // 标准色 + 自定义色（自定义色追加在后面，已去重）
    var all = PALETTE.concat(customColors);
    for (var i = 0; i < all.length; i++) {
      (function (color, isCustom) {
        var d = document.createElement('div');
        d.className = 'dcolor' + (isCustom ? ' custom' : '');
        d.dataset.color = color;
        d.style.background = color;
        d.setAttribute('role', 'button');
        d.setAttribute('aria-label', '颜色 ' + color);
        // 长按自定义色 → 删除该颜色
        if (isCustom) bindColorLongPress(d, color);
        d.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          if (selIsGroup()) return;
          var grp = selGroup();
          if (!grp.length) return;
          pushUndo();
          for (var gi = 0; gi < grp.length; gi++) grp[gi].color = color;
          saveDecor();
          render();
        });
        colorsEl.appendChild(d);
      })(all[i], i >= PALETTE.length);
    }
  }

  // 涂色颜色面板：与形状颜色共用同一套标准色 + 自定义色历史，
  // 选中的只是「下一笔用什么颜色」，不直接改图形本身的 color 字段
  function buildPaintColors() {
    if (!paintColorsEl) return;
    paintColorsEl.innerHTML = '';
    var all = PALETTE.concat(customColors);
    for (var i = 0; i < all.length; i++) {
      (function (color, isCustom) {
        var d = document.createElement('div');
        d.className = 'dcolor' + (isCustom ? ' custom' : '');
        d.dataset.color = color;
        d.style.background = color;
        d.setAttribute('role', 'button');
        d.setAttribute('aria-label', '涂色颜色 ' + color);
        if (isCustom) bindColorLongPress(d, color);
        d.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          paintColor.value = color;
          syncPaintColorActive();
        });
        paintColorsEl.appendChild(d);
      })(all[i], i >= PALETTE.length);
    }
    syncPaintColorActive();
  }

  function syncPaintColorActive() {
    if (!paintColorsEl) return;
    var v = paintColor.value.toLowerCase();
    var els = paintColorsEl.querySelectorAll('.dcolor');
    for (var i = 0; i < els.length; i++) {
      els[i].classList.toggle('active', els[i].dataset.color.toLowerCase() === v);
    }
  }

  // ---------- 自定义色长按删除 ----------
  var LONG_PRESS_MS = 600;
  var LONG_PRESS_MOVE = 12;      // 移动超过这个像素就取消长按（CSS 像素）

  function removeCustomColor(color) {
    var idx = customColors.indexOf(color);
    if (idx === -1) return false;
    customColors.splice(idx, 1);
    saveCustomColors();
    buildColors();
    buildPaintColors();
    syncPanel();
    return true;
  }

  function bindColorLongPress(el, color) {
    var timer = null, sx = 0, sy = 0, fired = false;

    function cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
    }
    function start(e) {
      if (selIsGroup()) return;
      fired = false;
      sx = e.clientX; sy = e.clientY;
      cancel();
      timer = setTimeout(function () {
        timer = null;
        fired = true;
        el.classList.add('removing');
        // 轻微震动反馈（支持的设备）
        if (navigator.vibrate) { try { navigator.vibrate(30); } catch (err) {} }
        removeCustomColor(color);
      }, LONG_PRESS_MS);
    }
    function move(e) {
      if (!timer) return;
      if (Math.abs(e.clientX - sx) > LONG_PRESS_MOVE || Math.abs(e.clientY - sy) > LONG_PRESS_MOVE) cancel();
    }

    el.addEventListener('pointerdown', start);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', cancel);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('pointerleave', cancel);
    // 长按已触发时，吞掉随后的点击，避免误改颜色
    el.addEventListener('click', function (e) { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } }, true);
  }

  // 取色器拖动时会连续触发 input，只在「点确认应用」时才把颜色记进历史。
  // 拖动过程中只做实时预览，不写入颜色行，避免把中间色一股脑追加进去。
  var pendingCustomColor = null;   // 拖动中但还没确认的颜色

  customColor.addEventListener('input', function () {
    if (selIsGroup()) return;
    var grp = selGroup();
    if (!grp.length) return;
    pendingCustomColor = customColor.value;
    for (var gi = 0; gi < grp.length; gi++) grp[gi].color = customColor.value;
    saveDecor();
    render();
  });

  // 确认应用：把当前颜色追加到颜色行（重复则不追加）
  function commitCustomColor() {
    if (selIsGroup()) return;
    var grp = selGroup();
    if (!grp.length) return;
    var c = customColor.value;
    for (var gi = 0; gi < grp.length; gi++) grp[gi].color = c;
    if (addCustomColor(c)) { buildColors(); buildPaintColors(); }
    pendingCustomColor = null;
    saveDecor();
    render();
  }

  // 取色器关闭/确认时触发
  customColor.addEventListener('change', commitCustomColor);
  // 部分浏览器（尤其移动端）拖动结束只发 pointerup/touchend，补上兜底
  customColor.addEventListener('pointerup', function () {
    if (pendingCustomColor !== null) commitCustomColor();
  });
  customColor.addEventListener('touchend', function () {
    if (pendingCustomColor !== null) commitCustomColor();
  });

  // 拖动滑杆时每次 input 都会连续触发，撤销快照只在按下的那一刻存一次，
  // 不然拖一下滑杆撤销栈里全是同一次拖动的中间值，撤销键形同虚设
  strokeRange.addEventListener('pointerdown', function () {
    if (selIsGroup()) return;
    if (!selGroup().length) return;
    pushUndo();
  });
  strokeRange.addEventListener('input', function () {
    if (selIsGroup()) return;
    var grp = selGroup();
    if (!grp.length) return;
    var v = clamp(Number(strokeRange.value) / 100, STROKE_MIN, STROKE_MAX);
    for (var gi = 0; gi < grp.length; gi++) grp[gi].strokeW = v;
    strokeVal.textContent = strokeRange.value;
    saveDecor();
    render();
  });

  alphaRange.addEventListener('pointerdown', function () {
    if (!selGroup().length) return;
    pushUndo();
  });
  alphaRange.addEventListener('input', function () {
    var grp = selGroup();
    if (!grp.length) return;
    var v = clamp(Number(alphaRange.value) / 100, 0, 1);
    for (var gi = 0; gi < grp.length; gi++) grp[gi].alpha = v;
    alphaVal.textContent = alphaRange.value;
    saveDecor();
    render();
  });

  // ---------- 涂色面板 ----------
  if (paintToolSeg) {
    paintToolSeg.addEventListener('pointerdown', function (e) {
      var t = e.target.closest ? e.target.closest('.dtool-seg-b') : null;
      if (!t || !t.dataset.tool || paintToolSeg.classList.contains('disabled')) return;
      e.preventDefault();
      paintTool = t.dataset.tool;
      syncPanel();
    });
  }
  if (paintColor) {
    paintColor.addEventListener('input', syncPaintColorActive);
    paintColor.addEventListener('change', function () {
      if (addCustomColor(paintColor.value)) { buildColors(); buildPaintColors(); }
    });
  }
  if (paintClearBtn) {
    paintClearBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (paintClearBtn.classList.contains('disabled')) return;
      var sel = selId ? findItem(selId) : null;
      if (!sel || !sel.paint || !sel.paint.length) return;
      paintActive = null;
      pushUndo();
      sel.paint = [];
      saveDecor();
      render();
    });
  }

  // ---------- 滑块手势隔离 ----------
  // 只阻止事件冒泡到外层（避免触发浏览器/系统的左右滑动切页手势），
  // 绝不调用 preventDefault()，否则原生 range 的拖动会被一并取消。
  // 横向手势的隔离交给 CSS 的 touch-action: pan-y 完成。
  function lockSlider(el) {
    el.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
    el.addEventListener('touchmove', function (e) { e.stopPropagation(); }, { passive: true });
    el.addEventListener('touchend', function (e) { e.stopPropagation(); }, { passive: true });
    el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    el.addEventListener('pointermove', function (e) { e.stopPropagation(); });
  }
  var SLIDERS = [alphaRange, strokeRange];
  for (var si = 0; si < SLIDERS.length; si++) lockSlider(SLIDERS[si]);

  fillSeg.addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.dseg-b') : null;
    if (!t || !t.dataset.fill) return;
    e.preventDefault();
    if (selIsGroup()) return;
    var grp = selGroup();
    if (!grp.length) return;
    pushUndo();
    var isFill = t.dataset.fill === '1';
    for (var gi = 0; gi < grp.length; gi++) grp[gi].fill = isFill;
    saveDecor();
    render();
  });

  // 直接删除当前选中（整组一起删）
  function deleteSelection() {
    if (!selId) return;
    paintActive = null;
    pushUndo();
    var ids = {};
    var grp = selGroup();
    for (var g = 0; g < grp.length; g++) ids[grp[g].id] = 1;
    var arr = wallItems();
    for (var i = arr.length - 1; i >= 0; i--) {
      if (ids[arr[i].id]) arr.splice(i, 1);
    }
    selId = null;
    resetCycle();
    saveDecor();
    sfxDelete();
    render();
  }

  // ---------- 编辑框（底部图标 → 弹出独立编辑框） ----------
  var openPanel = null;      // 当前打开的编辑框面板名，null 表示关闭

  function openSheet(name) {
    if (!PANELS[name]) return;
    var sel = selId ? findItem(selId) : null;
    // 形状面板无选中时也可打开（用于点空白处随机新增图案）
    if (!sel && name !== 'group' && name !== 'shape') return;   // 没选中图案时属性类工具不可用
    openPanel = name;
    // 只显示对应面板
    for (var k in PANELS) {
      if (Object.prototype.hasOwnProperty.call(PANELS, k)) PANELS[k].hidden = (k !== name);
    }
    sheetTitle.textContent = PANEL_TITLES[name] || '编辑';
    sheet.classList.toggle('dsheet-group', name === 'group');
    // 涂色用画布上的浮动小条，不用底部大编辑框（大编辑框会挡住大半个画布，没法涂色）
    sheet.hidden = (name === 'paint') ? true : false;
    if (paintBar) paintBar.hidden = (name !== 'paint');
    // 形状面板需要继续点画布（空白随机新增 / 点选图案编辑），打组需要框选，
    // 涂色需要手指在画布上涂抹，均不能显示会拦截点击的全屏遮罩
    sheetMask.hidden = (name === 'group' || name === 'shape' || name === 'paint');
    // 底部图标高亮（打组/解组是动作按钮，不参与面板高亮）
    var btns = toolsEl.querySelectorAll('.dtool');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].id === 'groupBtn' || btns[i].id === 'ungroupBtn' || btns[i].id === 'snapBtn') continue;
      btns[i].classList.toggle('active', btns[i].dataset.panel === name);
    }
    syncPanel();
  }

  function closeSheet() {
    if (paintActive) endPaintStroke();
    openPanel = null;
    sheet.hidden = true;
    sheet.classList.remove('dsheet-group');
    sheetMask.hidden = true;
    if (paintBar) { paintBar.hidden = true; paintBar.classList.remove('dpaintbar-drawing'); }
    var btns = toolsEl.querySelectorAll('.dtool');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].id === 'groupBtn' || btns[i].id === 'ungroupBtn' || btns[i].id === 'snapBtn') continue;
      btns[i].classList.remove('active');
    }
  }

  // 底部图标：点一下打开对应编辑框
  toolsEl.addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.dtool') : null;
    if (!t) {
      // 点到底部菜单空白处 / 图标间隙：取消选中、关闭编辑框、退出打组
      if (e.target.closest && e.target.closest('.dbtn')) return;
      e.preventDefault();
      if (multiMode) { closeSheetAndMulti(); return; }
      if (selId || openPanel) {
        selId = null;
        snapGuides = [];
        closeSheet();
        render();
      }
      return;
    }
    e.preventDefault();
    // 打组 / 解组是动作按钮，不弹编辑框
    if (t.id === 'groupBtn') {
      if (multiMode) { exitMulti(); closeSheet(); return; }
      if (t.classList.contains('disabled')) return;
      enterMulti();
      return;
    }
    if (t.id === 'ungroupBtn') {
      doUngroup();
      return;
    }
    // 复制按钮：复制当前选中图形/整组
    if (t.id === 'copyBtn') {
      if (!selId || t.classList.contains('disabled')) return;
      duplicateSelection();
      return;
    }
    // 删除按钮：直接删除，不弹出编辑框
    if (t.dataset.panel === 'del') {
      if (!selId || t.classList.contains('disabled')) return;
      deleteSelection();
      return;
    }
    var name = t.dataset.panel;
    if (openPanel === name) { closeSheet(); return; }   // 再点一次收起
    openSheet(name);
  });

  // 提升层级（位于形状面板内）
  if (raiseBtn) {
    raiseBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      doRaise();
    });
  }
  // 把选中的图形（单图形 / 打组 / 裁切结果）添加到形状面板
  if (saveShapeBtn) {
    saveShapeBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (saveShapeBtn.classList.contains('disabled')) return;
      saveSelectionAsShape();
    });
  }
  if (flipHBtn) {
    flipHBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (flipHBtn.classList.contains('disabled')) return;
      doMirror('x');
    });
  }
  if (flipVBtn) {
    flipVBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (flipVBtn.classList.contains('disabled')) return;
      doMirror('y');
    });
  }

  // ---------- 画布缩放 / 平移控件 ----------
  if (zoomInBtn) {
    zoomInBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (zoomInBtn.classList.contains('disabled')) return;
      zoomTo(viewZoom * ZOOM_STEP);
    });
  }
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (zoomOutBtn.classList.contains('disabled')) return;
      zoomTo(viewZoom / ZOOM_STEP);
    });
  }
  if (zoomVal) {
    zoomVal.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      resetZoom();
    });
  }
  if (zoomPanBtn) {
    zoomPanBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (zoomPanBtn.classList.contains('disabled')) return;
      panMode = !panMode;
      panDrag = null;
      canvas.style.cursor = panMode ? 'grab' : 'crosshair';
      updateZoomUI();
    });
  }
  // 吸附对齐开关：默认开启，关闭后自由拖动/缩放/旋转且不显示辅助线
  if (snapBtn) {
    snapBtn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      snapEnabled = !snapEnabled;
      snapBtn.classList.toggle('active', snapEnabled);
      snapBtn.setAttribute('aria-pressed', snapEnabled ? 'true' : 'false');
      snapGuides = [];
      render();
    });
  }
  // 触控板/鼠标捏合（ctrl+wheel）以指针位置为中心缩放；普通滚轮交给视口滚动
  canvas.addEventListener('wheel', function (e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    var factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomTo(viewZoom * factor, e.clientX, e.clientY);
  }, { passive: false });
  if (viewport) {
    viewport.addEventListener('scroll', function () { positionRotBox(); });
    // 点击画布外的空白区域（画布留白/舞台边缘）：取消选中并关闭所有编辑框
    viewport.addEventListener('pointerdown', function (e) {
      if (e.target !== viewport && e.target !== stage) return;
      e.preventDefault();
      if (multiMode) { closeSheetAndMulti(); return; }
      if (selId || openPanel) {
        selId = null;
        snapGuides = [];
        closeSheet();
        resetCycle();
        render();
      }
    });
  }

  // 锚点对齐按钮
  if (alignGrid) {
    alignGrid.addEventListener('pointerdown', function (e) {
      var t = e.target.closest ? e.target.closest('.dalign') : null;
      if (!t || t.classList.contains('disabled')) return;
      e.preventDefault();
      doAlign(t.dataset.align);
    });
  }

  // 关闭：点遮罩 / 点关闭按钮 / 点完成
  // 多选面板被关掉时，一并退出多选模式，避免状态残留
  function closeSheetAndMulti() {
    if (multiMode) exitMulti();
    closeSheet();
  }
  sheetMask.addEventListener('pointerdown', function (e) { e.preventDefault(); closeSheetAndMulti(); });
  sheetClose.addEventListener('pointerdown', function (e) { e.preventDefault(); closeSheetAndMulti(); });
  if (paintBarClose) {
    paintBarClose.addEventListener('pointerdown', function (e) { e.preventDefault(); closeSheetAndMulti(); });
  }
  sheetDone.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    // 打组面板里点「完成」＝确认打组；其他面板只保存并关闭
    if (openPanel === 'group' && multiMode) {
      doGroup();
      closeSheetAndMulti();
      return;
    }
    saveDecor();
    closeSheetAndMulti();
  });
  if (sheetClip) {
    sheetClip.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (sheetClip.classList.contains('disabled')) return;
      if (doClip()) { closeSheetAndMulti(); return; }
      // 两个图形完全没碰到：裁切板凭空消失、另一个却毫无变化会让孩子以为出了故障，
      // 这里什么都不改，只用抖动 + 提示文字 + 提示音告诉TA再靠近点试试
      var span = sheetClip.querySelector('span');
      var old = span ? span.textContent : '';
      if (span) span.textContent = '没碰到，靠近点';
      sheetClip.classList.add('dsheet-clip-shake');
      playTone(260, 0.12, 'sine', 0.16);
      setTimeout(function () {
        sheetClip.classList.remove('dsheet-clip-shake');
        if (span) span.textContent = old || '裁切';
      }, 1100);
    });
  }

  // ---------- 墙面切换 ----------
  wallsEl.addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.dwall') : null;
    if (!t) return;
    e.preventDefault();
    curWall = t.dataset.wall;
    selId = null;
    snapGuides = [];
    multiMode = false;
    multiIds = [];
    drag = null; // 切墙后原拖拽指针还按着不松开的话，不能让它残留着等切回来时又悄悄继续拖
    marquee = null;
    anchorId = null;
    anchorPickMode = false;
    viewZoom = 1;
    panMode = false;
    pinch = null;
    panDrag = null;
    activePointers = {};
    ignoredPointers = {};
    penActive = false;
    suppressUntilAllUp = false;
    resetCycle();
    closeSheet();
    syncWallButtons();
    render();
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    updateZoomUI();
  });

  // ---------- 顶栏按钮 ----------
  undoBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); undo(); });

  // ---------- 确认弹框 ----------
  function openConfirm() {
    confirmMask.hidden = false;
    confirmBox.hidden = false;
  }
  function closeConfirm() {
    confirmMask.hidden = true;
    confirmBox.hidden = true;
  }
  confirmCancel.addEventListener('pointerdown', function (e) { e.preventDefault(); closeConfirm(); });
  confirmMask.addEventListener('pointerdown', function (e) { e.preventDefault(); closeConfirm(); });

  clearBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (!wallItems().length) return;
    openConfirm();
  });

  confirmOk.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    closeConfirm();
    if (!wallItems().length) return;
    paintActive = null;
    pushUndo();
    decorData[curWall] = [];
    selId = null;
    snapGuides = [];
    multiMode = false;
    multiIds = [];
    marquee = null;
    anchorId = null;
    anchorPickMode = false;
    resetCycle();
    saveDecor();
    render();
  });

  doneBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    saveDecor();
    var hasArt = WALLS.some(function (w) { return (decorData[w] || []).length > 0; });
    if (window.KidsFX && hasArt) {
      KidsFX.celebrate('太棒了！', function () { location.href = 'index.html'; }, 1400);
    } else {
      location.href = 'index.html';
    }
  });

  // ---------- 旋转角度输入框 ----------
  function applyRotInput() {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode || !rotInput) {
      if (rotInput) rotInput.blur();
      return;
    }
    if (rotInput.value === '') {
      rotInput.value = fmtDeg(sel.rot || 0);
      return;
    }
    var raw = Number(rotInput.value);
    if (!isFinite(raw)) {
      rotInput.value = fmtDeg(sel.rot || 0);
      return;
    }
    var val = ((raw % 360) + 360) % 360;
    var target = val > 180 ? val - 360 : val;
    var cur = normDeg(sel.rot || 0);
    var delta = normDeg(target - cur);
    if (Math.abs(delta) < 0.005) {
      rotInput.value = fmtDeg(sel.rot || 0);
      return;
    }
    var grp = groupOf(sel.id);
    var orig = snapshotGroup(grp);
    var pivot = selPivot();
    var rrot = rotateRange(orig, pivot);
    var d = clamp(delta, rrot.minDelta, rrot.maxDelta);
    pushUndo();
    applyTransformed(transformedRotate(orig, pivot, d));
    saveDecor();
    var sg = specialRotGuide();
    snapGuides = (snapEnabled && sg) ? [sg] : [];
    render();
    rotInput.value = fmtDeg((findItem(sel.id) || {}).rot || 0);
  }

  if (rotInput) {
    rotInput.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        applyRotInput();
        rotInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        var selNow = selId ? findItem(selId) : null;
        if (selNow) rotInput.value = fmtDeg(selNow.rot || 0);
        rotInput.blur();
      }
    });
    rotInput.addEventListener('change', function () { applyRotInput(); });
    rotInput.addEventListener('focus', function () {
      if (rotInput.select) { try { rotInput.select(); } catch (err) {} }
    });
    rotInput.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  }

  // 旋转角度步进按钮（±15°）
  function stepRotate(deg) {
    var sel = selId ? findItem(selId) : null;
    if (!sel || multiMode) return;
    var grp = groupOf(sel.id);
    var orig = snapshotGroup(grp);
    var pivot = selPivot();
    var rrot = rotateRange(orig, pivot);
    var d = clamp(deg, rrot.minDelta, rrot.maxDelta);
    if (Math.abs(d) < 0.01) return;
    pushUndo();
    applyTransformed(transformedRotate(orig, pivot, d));
    saveDecor();
    var sg = specialRotGuide();
    snapGuides = (snapEnabled && sg) ? [sg] : [];
    render();
  }
  function bindRotStep(el, deg) {
    if (!el) return;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      stepRotate(deg);
    });
  }
  bindRotStep(rotMinus, -15);
  bindRotStep(rotPlus, 15);

  // ---------- 键盘（遥控器/键盘也能用） ----------
  window.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    var k = e.key || '';
    if (k === 'Escape') {
      // 确认弹框开着 → 先关闭弹框
      if (!confirmBox.hidden) { closeConfirm(); return; }
      // 编辑框/框选模式开着 → 关闭并退出；否则返回游戏乐园
      if (multiMode || openPanel) { closeSheetAndMulti(); } else { location.href = 'index.html'; }
    }
    else if ((k === 'Delete' || k === 'Backspace') && selId) {
      e.preventDefault();
      deleteSelection();
    }
    else if ((k === 'd' || k === 'D') && (e.ctrlKey || e.metaKey) && selId && !multiMode) {
      e.preventDefault();
      duplicateSelection();
    }
  });

  // ---------- 自定义图片选择 ----------
  if (shapeImgInput) {
    shapeImgInput.addEventListener('change', function () {
      var f = shapeImgInput.files && shapeImgInput.files[0];
      if (f) addCustomImageFile(f);
      shapeImgInput.value = '';
    });
  }

  // ---------- 启动 ----------
  initCustomImages();
  buildShapes();
  dedupeCustomColors();
  buildColors();
  buildPaintColors();
  syncWallButtons();
  updateUndoBtn();
  updateZoomUI();
  render();

  window.addEventListener('resize', function () {
    render();
    updateZoomUI();
    positionRotBox();
  });
})();
