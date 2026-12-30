(function () {
  'use strict';

  var W = 400, H = 300, CW = 200, CH = 150;
  var M = 512, P = 192, TS = 2, RAD = Math.PI / 180;
  var COLORS = ['#FF8A73', '#5FB4FF', '#7BC67E'];
  var INK = '#3F3568';
  var ACTIVE = '#5B4BE0';
  var MIN_CUT_AREA = 220;
  var MIN_REMAIN_AREA = 240;
  var STORAGE_KEY = 'kidsapp.snipper.progress';
  var MAX_UNDO = 12;

  var S2 = Math.SQRT2;

  var LEVELS = [
    {
      name: '小房子',
      hint: '把方纸斜着剪成三角形屋顶，和长方形拼成小房子',
      tol: 0.84,
      pieces: [
        { shape: { kind: 'rect', w: 136, h: 80 }, x: 85, y: 218, rot: 0 },
        { shape: { kind: 'square', w: 92, h: 92 }, x: 285, y: 178, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'rect', w: 136, h: 80, x: 200, y: 195, rot: 0 },
          { kind: 'triangle', w: 92 * S2, h: 46 * S2, x: 200, y: 155 - 23 * S2, rot: 0 }
        ]
      }
    },
    {
      name: '帆船',
      hint: '用三角形剪掉长方形下方的两个角，做出船身和船帆',
      tol: 0.83,
      pieces: [
        { shape: { kind: 'triangle', w: 104, h: 112 }, x: 85, y: 210, rot: 0 },
        { shape: { kind: 'rect', w: 140, h: 44 }, x: 200, y: 115, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'rect', w: 140, h: 44, x: 200, y: 215, rot: 0 },
          { kind: 'triangle', w: 104, h: 112, x: 200, y: 137, rot: 0 }
        ],
        remove: [
          { kind: 'poly', pts: [[130, 193], [130, 237], [150, 237]] },
          { kind: 'poly', pts: [[270, 193], [270, 237], [250, 237]] }
        ]
      }
    },
    {
      name: '小树',
      hint: '用大三角形剪掉方纸的左右两边，做成树干，和树冠拼成小树',
      tol: 0.83,
      pieces: [
        { shape: { kind: 'triangle', w: 104, h: 96 }, x: 96, y: 104, rot: 0 },
        { shape: { kind: 'square', w: 64, h: 64 }, x: 280, y: 104, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'triangle', w: 104, h: 96, x: 200, y: 142, rot: 0 },
          { kind: 'rect', w: 28, h: 64, x: 200, y: 214, rot: 0 }
        ]
      }
    },
    {
      name: '火箭',
      hint: '用三角形剪出尖尖的箭头顶角，再倒过来当尾焰，拼成小火箭',
      tol: 0.82,
      pieces: [
        { shape: { kind: 'rect', w: 84, h: 142 }, x: 112, y: 160, rot: 0 },
        { shape: { kind: 'triangle', w: 76, h: 76 }, x: 326, y: 110, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'rect', w: 84, h: 142, x: 200, y: 148, rot: 0 },
          { kind: 'triangle', w: 76, h: 76, x: 200, y: 254, rot: 180 }
        ],
        remove: [
          { kind: 'poly', pts: [[158, 77], [158, 129], [200, 77]] },
          { kind: 'poly', pts: [[242, 77], [242, 129], [200, 77]] }
        ]
      }
    },
    {
      name: '小鱼',
      hint: '用椭圆纸片在三角形尾巴上咬一口，再和椭圆鱼身拼成小鱼',
      tol: 0.82,
      pieces: [
        { shape: { kind: 'ellipse', w: 128, h: 86 }, x: 92, y: 96, rot: 0 },
        { shape: { kind: 'triangle', w: 92, h: 96 }, x: 250, y: 150, rot: -90 }
      ],
      target: {
        add: [
          { kind: 'ellipse', w: 128, h: 86, x: 188, y: 150, rot: 0 },
          { kind: 'triangle', w: 92, h: 96, x: 268, y: 150, rot: -90 }
        ],
        remove: [
          { kind: 'ellipse', w: 128, h: 86, x: 352, y: 150, rot: 0 }
        ]
      }
    },
    {
      name: '月牙与星球',
      hint: '用小圆纸片在大圆上咬一口，剪出弯弯的月牙，再摆好小星球',
      tol: 0.84,
      pieces: [
        { shape: { kind: 'circle', w: 124, h: 124 }, x: 98, y: 150, rot: 0 },
        { shape: { kind: 'circle', w: 96, h: 96 }, x: 312, y: 104, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'circle', w: 124, h: 124, x: 176, y: 150, rot: 0 },
          { kind: 'circle', w: 96, h: 96, x: 312, y: 196, rot: 0 }
        ],
        remove: [
          { kind: 'circle', w: 96, h: 96, x: 224, y: 142, rot: 0 }
        ]
      }
    },
    {
      name: '蝴蝶结',
      hint: '用大三角形把方纸沿对角线剪开，再把两个三角形对称拼成蝴蝶结',
      tol: 0.82,
      pieces: [
        { shape: { kind: 'triangle', w: 130, h: 65 }, x: 96, y: 220, rot: 0 },
        { shape: { kind: 'square', w: 91, h: 91 }, x: 304, y: 118, rot: 0 }
      ],
      target: {
        add: [
          { kind: 'triangle', w: 130, h: 65, x: 171.7, y: 150, rot: 90 },
          { kind: 'triangle', w: 91 * S2, h: 45.5 * S2, x: 228.3, y: 150, rot: -90 }
        ]
      }
    }
  ];

  // ---------- DOM ----------
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('cutCanvas');
  var ctx = canvas.getContext('2d');
  var matchBox = document.getElementById('matchBox');
  var matchVal = document.getElementById('matchVal');
  var matchFill = document.getElementById('matchFill');
  var toastEl = document.getElementById('toast');
  var winBox = document.getElementById('winBox');
  var winText = document.getElementById('winText');
  var winReplay = document.getElementById('winReplay');
  var winNext = document.getElementById('winNext');
  var prevLv = document.getElementById('prevLv');
  var nextLv = document.getElementById('nextLv');
  var levelName = document.getElementById('levelName');
  var levelNum = document.getElementById('levelNum');
  var levelDone = document.getElementById('levelDone');
  var modeSwitch = document.getElementById('modeSwitch');
  var modeBtns = Array.prototype.slice.call(modeSwitch.querySelectorAll('.cmode-btn'));
  var undoBtn = document.getElementById('undoBtn');
  var resetBtn = document.getElementById('resetBtn');
  var cutBtn = document.getElementById('cutBtn');
  var pieceChips = document.getElementById('pieceChips');
  var chipEls = Array.prototype.slice.call(pieceChips.querySelectorAll('.cchip'));
  var hintMain = document.getElementById('hintMain');
  var hintSub = document.getElementById('hintSub');
  var HINT_DEFAULT = '拖动移动 · 拖圆点旋转 · 红色重叠后点「剪」';

  // ---------- State ----------
  var pieces = [];
  var currentIdx = 0;
  var activePiece = 0;
  var mode = 'dual';
  var won = false;
  var undoStack = [];
  var pointerOps = new Map();
  var preview = null;
  var previewArea = 0;
  var previewCanvas = document.createElement('canvas');
  previewCanvas.width = P;
  previewCanvas.height = P;
  var previewCtx = previewCanvas.getContext('2d', { willReadFrequently: true });

  var targetRaw = null;
  var targetTint = null;
  var targetOutline = null;
  var targetData = null;
  var sceneBg = null;
  var targetPixelsCount = 0;
  var matchCanvas = document.createElement('canvas');
  matchCanvas.width = CW;
  matchCanvas.height = CH;
  var matchCtx = matchCanvas.getContext('2d', { willReadFrequently: true });
  var lastMatch = { score: 0, coverage: 0, excess: 1, pct: 0 };
  var lastMatchAt = 0;

  // cached layout metrics, refreshed only on resize / level load
  var view = { u: 0.5, rect: null, blockers: [], spriteU: -1 };

  var winCheckQueued = false;
  var matchTimer = 0;
  var winTimer = 0;
  var toastTimer = 0;
  var rendPending = false;
  var confetti = [];
  var confettiRunning = false;

  // ---------- Small helpers ----------
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function createCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  // CPU-backed canvas for masks and anything read back every frame (avoids GPU readback stalls)
  function cpuCanvas(w, h) {
    var c = createCanvas(w, h);
    c.getContext('2d', { willReadFrequently: true });
    return c;
  }
  function copyCanvas(src) {
    var c = cpuCanvas(src.width, src.height);
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }
  function tintCanvas(src, color) {
    var c = cpuCanvas(src.width, src.height);
    var g = c.getContext('2d');
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  // ---------- Shape paths (world units, centered at cx,cy) ----------
  function traceShape(g, sp, cx, cy, w, h, rot) {
    if (sp.kind === 'poly') {
      var pts = sp.pts || [];
      g.beginPath();
      for (var i = 0; i < pts.length; i++) {
        if (i) g.lineTo(pts[i][0], pts[i][1]); else g.moveTo(pts[i][0], pts[i][1]);
      }
      g.closePath();
      return;
    }
    g.save();
    g.translate(cx, cy);
    if (rot) g.rotate(rot * RAD);
    var hw = w / 2, hh = h / 2;
    g.beginPath();
    var i, a, f, x, y;
    switch (sp.kind) {
      case 'circle':
      case 'ellipse':
        g.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
        break;
      case 'square':
      case 'rect':
        g.rect(-hw, -hh, hw * 2, hh * 2);
        break;
      case 'triangle':
        g.moveTo(0, -hh); g.lineTo(hw, hh); g.lineTo(-hw, hh); g.closePath();
        break;
      case 'diamond':
        g.moveTo(0, -hh); g.lineTo(hw, 0); g.lineTo(0, hh); g.lineTo(-hw, 0); g.closePath();
        break;
      case 'trapezoid':
        g.moveTo(-hw * 0.62, -hh); g.lineTo(hw * 0.62, -hh);
        g.lineTo(hw, hh); g.lineTo(-hw, hh); g.closePath();
        break;
      case 'semicircle':
        g.ellipse(0, hh, hw, hh * 2, 0, Math.PI, Math.PI * 2);
        g.closePath();
        break;
      case 'star':
        for (i = 0; i < 10; i++) {
          a = -Math.PI / 2 + i * Math.PI / 5;
          f = i % 2 ? 0.45 : 1;
          x = Math.cos(a) * hw * f; y = Math.sin(a) * hh * f;
          if (i) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.closePath();
        break;
      case 'heart':
        g.moveTo(0, hh);
        g.bezierCurveTo(-hw * 1.15, hh * 0.35, -hw * 1.1, -hh * 0.65, -hw * 0.48, -hh * 0.72);
        g.bezierCurveTo(-hw * 0.18, -hh * 0.76, 0, -hh * 0.48, 0, -hh * 0.32);
        g.bezierCurveTo(0, -hh * 0.48, hw * 0.18, -hh * 0.76, hw * 0.48, -hh * 0.72);
        g.bezierCurveTo(hw * 1.1, -hh * 0.65, hw * 1.15, hh * 0.35, 0, hh);
        g.closePath();
        break;
      case 'moon':
        g.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
        g.ellipse(hw * 0.42, -hh * 0.18, hw * 0.82, hh * 0.84, 0, 0, Math.PI * 2, true);
        break;
      default:
        g.arc(0, 0, Math.max(hw, hh), 0, Math.PI * 2);
    }
    g.restore();
  }

  // ---------- Progress ----------
  function loadProgress() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) {}
    if (!raw || typeof raw !== 'object') raw = {};
    var unlocked = parseInt(raw.unlocked, 10);
    if (!isFinite(unlocked)) unlocked = 1;
    unlocked = clamp(unlocked, 1, LEVELS.length);
    var completed = [];
    if (Array.isArray(raw.completed)) {
      raw.completed.forEach(function (n) {
        if (typeof n === 'number' && n >= 0 && n < LEVELS.length && completed.indexOf(n) < 0) completed.push(n);
      });
    }
    var last = parseInt(raw.last, 10);
    if (!isFinite(last) || last < 0 || last >= LEVELS.length) last = 0;
    last = Math.min(last, unlocked - 1);
    return { unlocked: unlocked, completed: completed, last: last };
  }
  function saveProgress(p) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch (e) {}
  }

  // ---------- Piece lifecycle ----------
  function createMask(shape, box) {
    var c = cpuCanvas(M, M);
    var g = c.getContext('2d');
    var s = M / box;
    g.setTransform(s, 0, 0, s, M / 2, M / 2);
    traceShape(g, shape, 0, 0, shape.w, shape.h, 0);
    g.fillStyle = '#fff';
    g.fill();
    return c;
  }

  function scanBoundsFromAlpha(alpha) {
    var minX = M, minY = M, maxX = -1, maxY = -1, count = 0;
    for (var y = 0; y < M; y++) {
      var row = y * M;
      for (var x = 0; x < M; x++) {
        var k = (row + x) * 4 + 3;
        if (alpha[k] > 16) {
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return { minX: M / 2, maxX: M / 2, minY: M / 2, maxY: M / 2, count: 0 };
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY, count: count };
  }

  function refreshPieceArt(p) {
    p.alpha = p.mask.getContext('2d').getImageData(0, 0, M, M).data;
    p.bounds = scanBoundsFromAlpha(p.alpha);
    p.tint = tintCanvas(p.mask, p.color);
    p.inkTint = tintCanvas(p.mask, INK);
    p.glowTint = tintCanvas(p.mask, ACTIVE);
    buildPieceSprites(p);
  }

  var SPRITE_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];

  // Pre-composite shadow + outline/glow + fill so each frame draws one bitmap per piece.
  function buildPieceSprites(p) {
    var k = p.box / M;
    var u = clamp(view.u || 0.5, 0.3, 1.3);
    function bake(active) {
      var c = createCanvas(M, M);
      var g = c.getContext('2d');
      g.globalAlpha = 0.15;
      g.drawImage(p.inkTint, 1.2 / k, 1.8 / k);
      g.globalAlpha = 1;
      var i, d;
      if (active) {
        var gw = (4.6 * u) / k;
        g.globalAlpha = 0.95;
        for (i = 0; i < SPRITE_DIRS.length; i++) {
          d = SPRITE_DIRS[i];
          g.drawImage(p.glowTint, d[0] * gw, d[1] * gw);
        }
        g.globalAlpha = 1;
      }
      var iw = ((active ? 2.0 : 1.7) * u) / k;
      for (i = 0; i < SPRITE_DIRS.length; i++) {
        d = SPRITE_DIRS[i];
        g.drawImage(p.inkTint, d[0] * iw, d[1] * iw);
      }
      g.drawImage(p.tint, 0, 0);
      return c;
    }
    p.spriteNormal = bake(false);
    p.spriteActive = bake(true);
  }

  function rebuildSpritesForView() {
    var u = clamp(view.u || 0.5, 0.3, 1.3);
    if (Math.abs(u - view.spriteU) < 0.02) return;
    view.spriteU = u;
    for (var i = 0; i < pieces.length; i++) buildPieceSprites(pieces[i]);
  }

  function pieceLocalBoundsWorld(p) {
    var b = p.bounds, s = M / p.box;
    return {
      x0: (b.minX - M / 2) / s,
      x1: (b.maxX + 1 - M / 2) / s,
      y0: (b.minY - M / 2) / s,
      y1: (b.maxY + 1 - M / 2) / s
    };
  }

  function clampPiece(p) {
    var lb = pieceLocalBoundsWorld(p);
    var c = Math.cos(p.rot * RAD), s = Math.sin(p.rot * RAD);
    var corners = [[lb.x0, lb.y0], [lb.x1, lb.y0], [lb.x1, lb.y1], [lb.x0, lb.y1]];
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < 4; i++) {
      var lx = corners[i][0], ly = corners[i][1];
      var wx = lx * c - ly * s, wy = lx * s + ly * c;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    var margin = 1.5;
    var loX = -minX + margin, hiX = W - maxX - margin;
    var loY = -minY + margin, hiY = H - maxY - margin;
    p.x = loX <= hiX ? clamp(p.x, loX, hiX) : W / 2;
    p.y = loY <= hiY ? clamp(p.y, loY, hiY) : H / 2;
  }

  function pointInPiece(p, wx, wy) {
    var dx = wx - p.x, dy = wy - p.y;
    var c = Math.cos(p.rot * RAD), s = Math.sin(p.rot * RAD);
    var lx = dx * c + dy * s;
    var ly = -dx * s + dy * c;
    var sM = M / p.box;
    var mx = Math.floor(lx * sM + M / 2);
    var my = Math.floor(ly * sM + M / 2);
    if (mx < 0 || my < 0 || mx >= M || my >= M) return false;
    return p.alpha[(my * M + mx) * 4 + 3] > 24;
  }

  // ---------- Target ----------
  function buildTarget(def) {
    var raw = createCanvas(W * TS, H * TS);
    var g = raw.getContext('2d');
    g.setTransform(TS, 0, 0, TS, 0, 0);
    g.fillStyle = '#fff';
    var add = def.target.add || [];
    var rem = def.target.remove || [];
    add.forEach(function (sp) {
      traceShape(g, sp, sp.x || 0, sp.y || 0, sp.w || 0, sp.h || 0, sp.rot || 0);
      g.fill();
    });
    if (rem.length) {
      g.globalCompositeOperation = 'destination-out';
      rem.forEach(function (sp) {
        traceShape(g, sp, sp.x || 0, sp.y || 0, sp.w || 0, sp.h || 0, sp.rot || 0);
        g.fill();
      });
      g.globalCompositeOperation = 'source-over';
    }
    targetRaw = raw;
    targetTint = tintCanvas(raw, '#8B7BE8');

    // outline ring: draw silhouette offsets, then erase the interior
    var ring = createCanvas(W * TS, H * TS);
    var rg = ring.getContext('2d');
    var off = 1.15 * TS;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
    for (var di = 0; di < dirs.length; di++) {
      rg.drawImage(targetTint, dirs[di][0] * off, dirs[di][1] * off);
    }
    rg.globalCompositeOperation = 'destination-out';
    rg.drawImage(raw, 0, 0);
    rg.globalCompositeOperation = 'source-over';
    targetOutline = ring;

    var tc = createCanvas(CW, CH);
    var tg = tc.getContext('2d', { willReadFrequently: true });
    tg.imageSmoothingEnabled = true;
    tg.imageSmoothingQuality = 'high';
    tg.drawImage(raw, 0, 0, CW, CH);
    targetData = tg.getImageData(0, 0, CW, CH).data;
    targetPixelsCount = 0;
    for (var i = 3; i < targetData.length; i += 4) {
      if (targetData[i] > 96) targetPixelsCount++;
    }
    buildSceneBg();
  }

  // Bake background + target silhouette at backing-store resolution so each frame
  // can blit the backdrop 1:1 with no full-screen resampling.
  function buildSceneBg() {
    var bw = Math.max(2, canvas.width), bh = Math.max(2, canvas.height);
    if (!sceneBg || sceneBg.width !== bw || sceneBg.height !== bh) sceneBg = createCanvas(bw, bh);
    var b = sceneBg.getContext('2d');
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.globalAlpha = 1;
    b.globalCompositeOperation = 'source-over';
    b.setTransform(bw / W, 0, 0, bh / H, 0, 0);
    var grad = b.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#FFFDF8');
    grad.addColorStop(0.55, '#F8F4FF');
    grad.addColorStop(1, '#EFF8FF');
    b.fillStyle = grad;
    b.fillRect(0, 0, W, H);
    b.fillStyle = 'rgba(108,92,231,.075)';
    for (var yy = 18; yy < H; yy += 18) {
      for (var xx = 18; xx < W; xx += 18) {
        b.beginPath();
        b.arc(xx, yy, 1.1, 0, Math.PI * 2);
        b.fill();
      }
    }
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.imageSmoothingEnabled = true;
    b.imageSmoothingQuality = 'high';
    if (targetOutline) {
      b.globalAlpha = 0.85;
      b.drawImage(targetOutline, 0, 0, bw, bh);
    }
    if (targetTint) {
      b.globalAlpha = 0.2;
      b.drawImage(targetTint, 0, 0, bw, bh);
    }
    b.globalAlpha = 1;
    b.imageSmoothingQuality = 'low';
  }

  // ---------- Level load ----------
  function loadLevel(idx) {
    idx = clamp(idx | 0, 0, LEVELS.length - 1);
    currentIdx = idx;
    hideWin();
    won = false;
    winCheckQueued = false;
    pointerOps.clear();
    canvas.classList.remove('dragging');
    undoStack.length = 0;
    confetti = [];
    confettiRunning = false;

    var saved = loadProgress();
    saved.last = Math.min(idx, saved.unlocked - 1);
    saveProgress(saved);

    var def = LEVELS[idx];
    pieces = def.pieces.map(function (pd, i) {
      var shape = { kind: pd.shape.kind, w: pd.shape.w, h: pd.shape.h };
      var box = Math.ceil(Math.max(shape.w, shape.h) + 16);
      var p = {
        index: i,
        color: COLORS[i % COLORS.length],
        shape: shape,
        box: box,
        x: pd.x,
        y: pd.y,
        rot: pd.rot || 0,
        mask: createMask(shape, box)
      };
      refreshPieceArt(p);
      clampPiece(p);
      return p;
    });
    activePiece = 0;
    buildTarget(def);
    preview = null;
    previewArea = 0;
    lastMatch = { score: 0, coverage: 0, excess: 1, pct: 0 };
    updateUI();
    renderNow();
  }

  function resetLevel() {
    loadLevel(currentIdx);
  }

  // ---------- Preview ----------
  function computePreview() {
    preview = null;
    previewArea = 0;
    if (pieces.length < 2) return;
    // already matches the goal: don't offer to cut overlapping finished pieces
    if (lastMatch && lastMatch.score >= (LEVELS[currentIdx].tol || 0.84)) return;
    var ai = clamp(activePiece, 0, pieces.length - 1);
    var oi = ai === 0 ? 1 : 0;
    var a = pieces[ai], b = pieces[oi];
    if (!a || !b) return;
    var g = previewCtx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, P, P);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(a.mask, 0, 0, M, M, 0, 0, P, P);

    g.globalCompositeOperation = 'destination-in';
    var sPa = P / a.box, sB = M / b.box;
    g.save();
    g.translate(P / 2, P / 2);
    g.scale(sPa, sPa);
    g.rotate(-a.rot * RAD);
    g.translate(b.x - a.x, b.y - a.y);
    g.rotate(b.rot * RAD);
    g.scale(1 / sB, 1 / sB);
    g.drawImage(b.mask, -M / 2, -M / 2);
    g.restore();
    g.globalCompositeOperation = 'source-over';

    var data = g.getImageData(0, 0, P, P).data;
    var count = 0;
    for (var i = 3; i < data.length; i += 4) {
      if (data[i] > 24) count++;
    }
    var area = count * (a.box / P) * (a.box / P);
    previewArea = area;
    if (area < MIN_CUT_AREA) {
      g.clearRect(0, 0, P, P);
      return;
    }
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#FF2F78';
    g.fillRect(0, 0, P, P);
    g.globalCompositeOperation = 'source-over';
    preview = { active: ai, other: oi, area: area };
  }

  // ---------- Cut ----------
  function eraseAndClean(active, other) {
    var tmp = cpuCanvas(M, M);
    var g = tmp.getContext('2d');
    g.drawImage(active.mask, 0, 0);
    g.globalCompositeOperation = 'destination-out';
    g.save();
    g.translate(M / 2, M / 2);
    var sA = M / active.box, sB = M / other.box;
    g.scale(sA, sA);
    g.rotate(-active.rot * RAD);
    g.translate(other.x - active.x, other.y - active.y);
    g.rotate(other.rot * RAD);
    g.scale(1 / sB, 1 / sB);
    g.drawImage(other.mask, -M / 2, -M / 2);
    g.restore();
    g.globalCompositeOperation = 'source-over';

    var img = g.getImageData(0, 0, M, M);
    var data = img.data;
    var TH = 16;
    var labels = new Int32Array(M * M);
    var stack = new Int32Array(M * M);
    var label = 0, bestLabel = 0, bestSize = 0;
    for (var i = 0; i < M * M; i++) {
      if (labels[i] || data[i * 4 + 3] <= TH) continue;
      label++;
      var sp = 0;
      stack[sp++] = i;
      labels[i] = label;
      var size = 0;
      while (sp > 0) {
        var cur = stack[--sp];
        size++;
        var x = cur % M, y = (cur / M) | 0;
        if (x > 0) { var n = cur - 1; if (!labels[n] && data[n * 4 + 3] > TH) { labels[n] = label; stack[sp++] = n; } }
        if (x < M - 1) { var n2 = cur + 1; if (!labels[n2] && data[n2 * 4 + 3] > TH) { labels[n2] = label; stack[sp++] = n2; } }
        if (y > 0) { var n3 = cur - M; if (!labels[n3] && data[n3 * 4 + 3] > TH) { labels[n3] = label; stack[sp++] = n3; } }
        if (y < M - 1) { var n4 = cur + M; if (!labels[n4] && data[n4 * 4 + 3] > TH) { labels[n4] = label; stack[sp++] = n4; } }
      }
      if (size > bestSize) { bestSize = size; bestLabel = label; }
    }
    if (!bestLabel) return null;

    var minX = M, minY = M, maxX = -1, maxY = -1, area = 0;
    for (var yy = 0; yy < M; yy++) {
      var row = yy * M;
      for (var xx = 0; xx < M; xx++) {
        var idx = row + xx, k = idx * 4;
        if (data[k + 3] <= 0) continue;
        if (labels[idx] !== bestLabel) {
          data[k] = 0; data[k + 1] = 0; data[k + 2] = 0; data[k + 3] = 0;
          continue;
        }
        if (data[k + 3] > TH) {
          area++;
          if (xx < minX) minX = xx;
          if (xx > maxX) maxX = xx;
          if (yy < minY) minY = yy;
          if (yy > maxY) maxY = yy;
        }
      }
    }
    if (maxX < 0) return null;
    g.putImageData(img, 0, 0);

    var dx = Math.round(M / 2 - (minX + maxX + 1) / 2);
    var dy = Math.round(M / 2 - (minY + maxY + 1) / 2);
    var out = cpuCanvas(M, M);
    out.getContext('2d').drawImage(tmp, dx, dy);
    var areaWorld = area * (active.box / M) * (active.box / M);
    return { mask: out, dx: dx, dy: dy, areaWorld: areaWorld, sA: sA };
  }

  function performCut() {
    if (won) return;
    if (previewArea < MIN_CUT_AREA) return;
    if (pieces.length < 2) return;
    var ai = clamp(activePiece, 0, pieces.length - 1);
    var a = pieces[ai];
    var b = pieces[ai === 0 ? 1 : 0];
    if (!a || !b) return;
    var res = eraseAndClean(a, b);
    if (!res || res.areaWorld < MIN_REMAIN_AREA) {
      showToast('剩下的纸太小啦，换个位置再剪');
      requestRender();
      return;
    }
    pushUndo(ai);
    var c = Math.cos(a.rot * RAD), s = Math.sin(a.rot * RAD);
    var shiftX = res.dx / res.sA, shiftY = res.dy / res.sA;
    a.x -= c * shiftX - s * shiftY;
    a.y -= s * shiftX + c * shiftY;
    a.mask = res.mask;
    refreshPieceArt(a);
    clampPiece(a);
    winCheckQueued = true;
    requestRender();
  }

  function pushUndo(index) {
    var p = pieces[index];
    if (!p) return;
    undoStack.push({
      index: index,
      mask: copyCanvas(p.mask),
      x: p.x, y: p.y, rot: p.rot
    });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    updateUI();
  }

  function undo() {
    if (won || !undoStack.length) return;
    var snap = undoStack.pop();
    var p = pieces[snap.index];
    if (!p) { updateUI(); return; }
    p.mask = snap.mask;
    p.x = snap.x; p.y = snap.y; p.rot = snap.rot;
    refreshPieceArt(p);
    activePiece = snap.index;
    updateUI();
    requestRender();
  }

  // ---------- Match / win ----------
  function computeMatch() {
    var g = matchCtx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, CW, CH);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    var cs = CW / W;
    for (var j = 0; j < pieces.length; j++) {
      var p = pieces[j];
      g.save();
      g.translate(p.x * cs, p.y * cs);
      g.rotate(p.rot * RAD);
      var sc = cs * p.box / M;
      g.scale(sc, sc);
      g.drawImage(p.mask, -M / 2, -M / 2);
      g.restore();
    }
    var d = g.getImageData(0, 0, CW, CH).data;
    var td = targetData || [];
    var pieceCount = 0, inter = 0;
    for (var i = 0; i < d.length; i += 4) {
      var pa = d[i + 3] > 96;
      var ta = td[i + 3] > 96;
      if (pa) {
        pieceCount++;
        if (ta) inter++;
      }
    }
    var tp = targetPixelsCount;
    if (!tp || !pieceCount) {
      lastMatch = { score: 0, coverage: 0, excess: 1, pct: 0 };
      return lastMatch;
    }
    var cov = clamp(inter / tp, 0, 1);
    var exc = clamp((pieceCount - inter) / pieceCount, 0, 1);
    var score = clamp(Math.min(cov, 1 - exc), 0, 1);
    lastMatch = { score: score, coverage: cov, excess: exc, pct: Math.round(score * 100) };
    return lastMatch;
  }

  function evaluateWinNow() {
    if (won) return;
    if (pointerOps.size > 0) return;
    var lv = LEVELS[currentIdx];
    if (lastMatch && lastMatch.score >= lv.tol) triggerWin();
  }

  function triggerWin() {
    if (won) return;
    won = true;
    pointerOps.clear();
    canvas.classList.remove('dragging');
    var p = loadProgress();
    if (p.completed.indexOf(currentIdx) < 0) p.completed.push(currentIdx);
    p.unlocked = Math.max(p.unlocked, Math.min(LEVELS.length, currentIdx + 2));
    p.last = currentIdx;
    saveProgress(p);
    updateUI();
    startConfetti();
    clearTimeout(winTimer);
    winTimer = setTimeout(function () {
      if (!won) return;
      winText.textContent = LEVELS[currentIdx].name + '拼好啦！';
      winNext.textContent = currentIdx >= LEVELS.length - 1 ? '回到乐园' : '下一关';
      winBox.hidden = false;
      requestAnimationFrame(function () { winBox.classList.add('show'); });
    }, 420);
  }

  function hideWin() {
    clearTimeout(winTimer);
    winBox.classList.remove('show');
    winBox.hidden = true;
  }

  // ---------- Confetti ----------
  function startConfetti() {
    var palette = ['#FF6F91', '#FFB86B', '#FFE066', '#6EE7B7', '#7AA8FF', '#B79CFF', '#FF8A73'];
    confetti = [];
    for (var i = 0; i < 110; i++) {
      confetti.push({
        x: W * 0.5 + (Math.random() - 0.5) * 190,
        y: H * 0.32 + (Math.random() - 0.5) * 70,
        vx: (Math.random() - 0.5) * 4.4,
        vy: -Math.random() * 4.8 - 1.2,
        size: 1.6 + Math.random() * 2.8,
        color: palette[(Math.random() * palette.length) | 0],
        rot: Math.random() * 6.28,
        vr: (Math.random() - 0.5) * 0.32
      });
    }
    if (confettiRunning) return;
    confettiRunning = true;
    var last = performance.now();
    function tick(now) {
      var dt = Math.min(2.4, (now - last) / 16.67);
      last = now;
      for (var i = 0; i < confetti.length; i++) {
        var c = confetti[i];
        c.x += c.vx * dt; c.y += c.vy * dt;
        c.vy += 0.13 * dt; c.vx *= 0.995; c.rot += c.vr * dt;
      }
      confetti = confetti.filter(function (c) { return c.y < H + 20 && c.x > -30 && c.x < W + 30; });
      drawScene();
      if (confetti.length) requestAnimationFrame(tick);
      else { confettiRunning = false; drawScene(); }
    }
    requestAnimationFrame(tick);
  }

  // ---------- Knobs ----------
  function getDomBlockers(cr, u) {
    var out = [];
    try {
      var mb = matchBox.getBoundingClientRect();
      if (mb.width > 0 && mb.height > 0 && cr.width > 0) {
        var k = W / cr.width;
        out.push({
          x0: (mb.left - cr.left) * k, x1: (mb.right - cr.left) * k,
          y0: (mb.top - cr.top) * k, y1: (mb.bottom - cr.top) * k
        });
      }
    } catch (e) {}
    return out;
  }

  function knobGeom(p, cr, u, blockers) {
    var b = p.bounds, s = M / p.box;
    var lx0 = (b.minX - M / 2) / s, lx1 = (b.maxX + 1 - M / 2) / s;
    var ly0 = (b.minY - M / 2) / s, ly1 = (b.maxY + 1 - M / 2) / s;
    var cx = (lx0 + lx1) / 2, cy = (ly0 + ly1) / 2;
    var pad = 20 * u;
    var c = Math.cos(p.rot * RAD), sn = Math.sin(p.rot * RAD);
    function toW(lx, ly) {
      return { x: p.x + lx * c - ly * sn, y: p.y + lx * sn + ly * c };
    }
    var locals = [
      { ax: cx, ay: ly0, hx: cx, hy: ly0 - pad },
      { ax: lx1, ay: cy, hx: lx1 + pad, hy: cy },
      { ax: cx, ay: ly1, hx: cx, hy: ly1 + pad },
      { ax: lx0, ay: cy, hx: lx0 - pad, hy: cy }
    ];
    var margin = 10 * u;
    var best = null;
    for (var i = 0; i < locals.length; i++) {
      var l = locals[i];
      var hw = toW(l.hx, l.hy);
      var v = Math.max(0, margin - hw.x) + Math.max(0, hw.x - (W - margin)) +
              Math.max(0, margin - hw.y) + Math.max(0, hw.y - (H - margin)) + i * 0.01;
      if (blockers) {
        for (var k = 0; k < blockers.length; k++) {
          var br = blockers[k];
          if (hw.x > br.x0 - 16 * u && hw.x < br.x1 + 16 * u &&
              hw.y > br.y0 - 16 * u && hw.y < br.y1 + 16 * u) v += 500;
        }
      }
      if (!best || v < best.v) {
        best = { v: v, attach: toW(l.ax, l.ay), hx: hw.x, hy: hw.y, local: { x: l.hx, y: l.hy } };
      }
    }
    return {
      attach: best.attach,
      x: clamp(best.hx, margin, W - margin),
      y: clamp(best.hy, margin, H - margin),
      local: best.local
    };
  }

  function knobHit(wx, wy, cr, u, blockers) {
    var order = [activePiece];
    if (mode === 'dual') {
      for (var i = 0; i < pieces.length; i++) {
        if (i !== activePiece) order.push(i);
      }
    }
    var hitR = 25 * u;
    for (var j = 0; j < order.length; j++) {
      var idx = order[j];
      var p = pieces[idx];
      if (!p) continue;
      var g = knobGeom(p, cr, u, blockers);
      var dx = wx - g.x, dy = wy - g.y;
      if (dx * dx + dy * dy <= hitR * hitR) return { index: idx, geom: g };
    }
    return null;
  }

  // ---------- Render ----------
  function drawPiece(g, p, isActive) {
    var k = p.box / M;
    var spr = isActive ? p.spriteActive : p.spriteNormal;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.rot * RAD);
    g.scale(k, k);
    g.drawImage(spr, -M / 2, -M / 2);
    g.restore();
  }

  function drawPreviewLayer(g, p) {
    g.save();
    g.globalAlpha = 0.62;
    g.translate(p.x, p.y);
    g.rotate(p.rot * RAD);
    g.scale(p.box / P, p.box / P);
    g.drawImage(previewCanvas, -P / 2, -P / 2);
    g.restore();
  }

  function drawKnobLayer(g) {
    if (!pieces.length) return;
    var u = view.u;
    var blockers = view.blockers;
    var order = [];
    if (mode === 'dual') {
      for (var i = 0; i < pieces.length; i++) if (i !== activePiece) order.push(i);
    }
    order.push(activePiece);
    for (var j = 0; j < order.length; j++) {
      var idx = order[j];
      var p = pieces[idx];
      if (!p) continue;
      var isActive = idx === activePiece;
      var geo = knobGeom(p, null, u, blockers);

      g.save();
      g.strokeStyle = isActive ? ACTIVE : 'rgba(63,53,104,.5)';
      g.lineWidth = (isActive ? 2.4 : 1.8) * u;
      g.setLineDash([4.5 * u, 4.5 * u]);
      g.beginPath();
      g.moveTo(geo.attach.x, geo.attach.y);
      g.lineTo(geo.x, geo.y);
      g.stroke();
      g.setLineDash([]);

      var r = (isActive ? 11 : 9) * u;
      g.beginPath();
      g.arc(geo.x, geo.y, r, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = (isActive ? 3 : 2.2) * u;
      g.strokeStyle = isActive ? ACTIVE : INK;
      g.stroke();

      g.translate(geo.x, geo.y);
      g.strokeStyle = isActive ? ACTIVE : INK;
      g.fillStyle = isActive ? ACTIVE : INK;
      g.lineWidth = 1.8 * u;
      g.lineCap = 'round';
      var rr = r * 0.5, a0 = Math.PI * 0.35, a1 = Math.PI * 1.55;
      g.beginPath();
      g.arc(0, 0, rr, a0, a1);
      g.stroke();
      var ex = Math.cos(a1) * rr, ey = Math.sin(a1) * rr;
      var tx = -Math.sin(a1), ty = Math.cos(a1);
      var rx = Math.cos(a1), ry = Math.sin(a1);
      g.beginPath();
      g.moveTo(ex + tx * 3.4 * u, ey + ty * 3.4 * u);
      g.lineTo(ex + rx * 2.2 * u, ey + ry * 2.2 * u);
      g.lineTo(ex - rx * 2.2 * u, ey - ry * 2.2 * u);
      g.closePath();
      g.fill();
      g.restore();
    }
  }

  function drawConfetti(g) {
    if (!confetti.length) return;
    for (var i = 0; i < confetti.length; i++) {
      var c = confetti[i];
      g.save();
      g.translate(c.x, c.y);
      g.rotate(c.rot);
      g.fillStyle = c.color;
      g.fillRect(-c.size, -c.size * 0.6, c.size * 2, c.size * 1.2);
      g.restore();
    }
  }

  function drawScene() {
    var g = ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    if (sceneBg) g.drawImage(sceneBg, 0, 0);
    var sx = canvas.width / W, sy = canvas.height / H;
    g.setTransform(sx, 0, 0, sy, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'low';

    if (pieces.length) {
      var order = [];
      for (var i = 0; i < pieces.length; i++) if (i !== activePiece) order.push(i);
      if (activePiece >= 0 && activePiece < pieces.length) order.push(activePiece);
      for (var j = 0; j < order.length; j++) {
        var idx = order[j];
        drawPiece(g, pieces[idx], idx === activePiece);
        if (idx === activePiece && preview) drawPreviewLayer(g, pieces[idx]);
      }
      drawKnobLayer(g);
    }
    drawConfetti(g);
  }

  function updateMatchUI() {
    var pct = lastMatch ? lastMatch.pct : 0;
    var pctText = pct + '%';
    if (matchVal.textContent !== pctText) matchVal.textContent = pctText;
    var width = clamp(pct, 0, 100) + '%';
    if (matchFill.style.width !== width) matchFill.style.width = width;
    var tolPct = Math.round((LEVELS[currentIdx].tol || 0.84) * 100);
    var isFull = pct >= tolPct;
    if (matchBox.classList.contains('full') !== isFull) matchBox.classList.toggle('full', isFull);
  }

  function updateCutButton() {
    var canCut = !won && previewArea >= MIN_CUT_AREA && winBox.hidden;
    if (cutBtn.disabled === canCut) cutBtn.disabled = !canCut;
    var label = (canCut && preview)
      ? '剪掉纸片 ' + (preview.active + 1) + ' 的红色部分'
      : '剪';
    if (cutBtn.getAttribute('aria-label') !== label) cutBtn.setAttribute('aria-label', label);
    var sub = (canCut && preview)
      ? '红色 = 纸片 ' + (preview.active + 1) + ' 将被剪掉的部分'
      : HINT_DEFAULT;
    if (hintSub.textContent !== sub) hintSub.textContent = sub;
  }

  function renderNow(opts) {
    opts = opts || {};
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    var interacting = pointerOps.size > 0;
    var needMatch = !interacting || opts.fresh || winCheckQueued || now - lastMatchAt > 96;
    if (needMatch) {
      computeMatch();
      lastMatchAt = now;
    } else {
      clearTimeout(matchTimer);
      matchTimer = setTimeout(function () {
        if (pointerOps.size > 0) requestRender();
      }, 100);
    }
    computePreview();
    updateMatchUI();
    drawScene();
    updateCutButton();
    if (winCheckQueued && !won) {
      winCheckQueued = false;
      evaluateWinNow();
    }
  }

  function requestRender() {
    if (rendPending) return;
    rendPending = true;
    requestAnimationFrame(function () {
      rendPending = false;
      renderNow();
    });
  }

  // ---------- Canvas layout ----------
  function layoutCanvas() {
    var rect = stage.getBoundingClientRect();
    var pad = clamp(Math.min(rect.width, rect.height) * 0.02, 6, 16);
    var aw = Math.max(120, rect.width - pad * 2);
    var ah = Math.max(90, rect.height - pad * 2);
    var cw, ch;
    if (aw / ah > W / H) { ch = ah; cw = ah * W / H; }
    else { cw = aw; ch = aw * H / W; }
    cw = Math.max(100, Math.floor(cw));
    ch = Math.max(75, Math.round(cw * H / W));
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var scale = dpr;
    var maxSide = Math.max(cw, ch) * scale;
    if (maxSide > 1280) scale *= 1280 / maxSide;
    canvas.width = Math.max(2, Math.round(cw * scale));
    canvas.height = Math.max(2, Math.round(ch * scale));
    if (targetTint || targetOutline) buildSceneBg();

    var cr = canvas.getBoundingClientRect();
    view.u = W / Math.max(1, cr.width);
    view.rect = { left: cr.left, top: cr.top, width: cr.width, height: cr.height };
    view.blockers = getDomBlockers(cr, view.u);
    rebuildSpritesForView();

    if (pieces.length) renderNow(); else drawScene();
  }

  // ---------- UI ----------
  function updateUI() {
    var p = loadProgress();
    var lv = LEVELS[currentIdx];
    levelName.textContent = lv.name;
    levelNum.textContent = (currentIdx + 1) + ' / ' + LEVELS.length;
    levelDone.hidden = p.completed.indexOf(currentIdx) < 0;
    prevLv.disabled = currentIdx <= 0;
    nextLv.disabled = currentIdx + 1 >= p.unlocked;
    hintMain.textContent = lv.hint;
    undoBtn.disabled = won || undoStack.length === 0;
    chipEls.forEach(function (el, i) {
      el.classList.toggle('active', i === activePiece);
      el.hidden = i >= pieces.length;
    });
    modeBtns.forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    updateCutButton();
  }

  function updateChips() {
    chipEls.forEach(function (el, i) {
      el.classList.toggle('active', i === activePiece);
    });
  }

  function showToast(msg, ms) {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 1700);
  }

  function setMode(m) {
    if (m !== 'dual' && m !== 'solo') return;
    if (mode === m) return;
    mode = m;
    pointerOps.clear();
    canvas.classList.remove('dragging');
    updateUI();
    showToast(m === 'solo' ? '单人操作：一次移动一张纸片' : '双人同屏：两人可以同时操作两张纸片', 1500);
    requestRender();
  }

  // ---------- Pointer interaction ----------
  function isBusy(idx) {
    var busy = false;
    pointerOps.forEach(function (op) { if (op.idx === idx) busy = true; });
    return busy;
  }

  function eventWorld(e) {
    var cr = view.rect || canvas.getBoundingClientRect();
    return {
      x: (e.clientX - cr.left) * W / Math.max(1, cr.width),
      y: (e.clientY - cr.top) * H / Math.max(1, cr.height),
      cr: cr
    };
  }

  function onPointerDown(e) {
    if (won) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (mode === 'solo' && pointerOps.size > 0) return;
    var pos = eventWorld(e);
    var cr = pos.cr;
    var u = view.u;
    var blockers = view.blockers;

    var grabbed = knobHit(pos.x, pos.y, cr, u, blockers);
    if (!grabbed) {
      var order = [activePiece];
      for (var i = 0; i < pieces.length; i++) if (i !== activePiece) order.push(i);
      for (var j = 0; j < order.length; j++) {
        var idx = order[j];
        if (pieces[idx] && pointInPiece(pieces[idx], pos.x, pos.y)) {
          grabbed = { index: idx, geom: null };
          break;
        }
      }
    }
    if (!grabbed) return;
    var pi = grabbed.index;
    if (!pieces[pi] || isBusy(pi)) return;
    e.preventDefault();

    if (pi !== activePiece) {
      activePiece = pi;
      updateChips();
    }
    var p = pieces[pi];
    if (grabbed.geom) {
      var ang = Math.atan2(pos.y - p.y, pos.x - p.x);
      pointerOps.set(e.pointerId, {
        idx: pi, type: 'rotate', startRot: p.rot, prevAngle: ang, accum: 0
      });
    } else {
      pointerOps.set(e.pointerId, {
        idx: pi, type: 'move', startWX: pos.x, startWY: pos.y, startX: p.x, startY: p.y
      });
    }
    canvas.classList.add('dragging');
    requestRender();
  }

  function onPointerMove(e) {
    var op = pointerOps.get(e.pointerId);
    if (!op) return;
    e.preventDefault();
    var pos = eventWorld(e);
    var p = pieces[op.idx];
    if (!p) return;
    if (op.type === 'move') {
      p.x = op.startX + (pos.x - op.startWX);
      p.y = op.startY + (pos.y - op.startWY);
      clampPiece(p);
    } else {
      var ang = Math.atan2(pos.y - p.y, pos.x - p.x);
      var d = ang - op.prevAngle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      op.accum += d;
      op.prevAngle = ang;
      p.rot = op.startRot + op.accum / RAD;
      clampPiece(p);
    }
    requestRender();
  }

  function onPointerUp(e) {
    var op = pointerOps.get(e.pointerId);
    if (!op) return;
    pointerOps.delete(e.pointerId);
    if (pointerOps.size === 0) canvas.classList.remove('dragging');
    winCheckQueued = true;
    requestRender();
  }

  function onPointerCancel(e) {
    if (!pointerOps.has(e.pointerId)) return;
    pointerOps.delete(e.pointerId);
    if (pointerOps.size === 0) canvas.classList.remove('dragging');
    requestRender();
  }

  // ---------- UI events ----------
  modeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () { setMode(btn.getAttribute('data-mode')); });
  });
  chipEls.forEach(function (el, i) {
    el.addEventListener('click', function () {
      if (i >= pieces.length) return;
      activePiece = i;
      updateChips();
      requestRender();
    });
  });
  undoBtn.addEventListener('click', undo);
  resetBtn.addEventListener('click', function () {
    resetLevel();
    showToast('本关已重置', 1100);
  });
  prevLv.addEventListener('click', function () {
    if (currentIdx > 0) loadLevel(currentIdx - 1);
  });
  nextLv.addEventListener('click', function () {
    var p = loadProgress();
    if (currentIdx + 1 < LEVELS.length && currentIdx + 1 < p.unlocked) loadLevel(currentIdx + 1);
  });
  cutBtn.addEventListener('click', function () {
    if (!cutBtn.disabled) performCut();
  });
  winReplay.addEventListener('click', function () {
    loadLevel(currentIdx);
  });
  winNext.addEventListener('click', function () {
    if (currentIdx >= LEVELS.length - 1) { location.href = 'index.html'; return; }
    loadLevel(currentIdx + 1);
  });

  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ---------- Init ----------
  var prog = loadProgress();
  currentIdx = clamp(prog.last, 0, LEVELS.length - 1);
  loadLevel(currentIdx);

  var resizeRaf = 0;
  function onResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      layoutCanvas();
    });
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.ResizeObserver) {
    try { new ResizeObserver(onResize).observe(stage); } catch (e) {}
  }
  layoutCanvas();

  // ---------- Debug hook (test mode only) ----------
  if (/[?&]test=1(?:&|$)/.test(location.search)) {
    window.__cutDebug = {
      state: function () {
        var cr = canvas.getBoundingClientRect();
        var u = W / Math.max(1, cr.width);
        var blockers = getDomBlockers(cr, u);
        return {
          level: currentIdx,
          levelName: LEVELS[currentIdx].name,
          won: won,
          active: activePiece,
          mode: mode,
          previewArea: previewArea,
          cutEnabled: !cutBtn.disabled,
          match: lastMatch,
          tol: LEVELS[currentIdx].tol,
          undo: undoStack.length,
          progress: loadProgress(),
          winShown: !winBox.hidden && winBox.classList.contains('show'),
          rect: { left: cr.left, top: cr.top, width: cr.width, height: cr.height },
          pieces: pieces.map(function (p) {
            var g = knobGeom(p, cr, u, blockers);
            return {
              x: p.x, y: p.y, rot: p.rot, box: p.box, color: p.color,
              bounds: { minX: p.bounds.minX, maxX: p.bounds.maxX, minY: p.bounds.minY, maxY: p.bounds.maxY, count: p.bounds.count },
              knob: { x: g.x, y: g.y, attachX: g.attach.x, attachY: g.attach.y },
              knobPx: {
                x: cr.left + g.x * cr.width / W,
                y: cr.top + g.y * cr.height / H
              }
            };
          })
        };
      },
      setPiece: function (i, o) {
        var p = pieces[i];
        if (!p || !o) return;
        if (o.x != null) p.x = o.x;
        if (o.y != null) p.y = o.y;
        if (o.rot != null) p.rot = o.rot;
        clampPiece(p);
        renderNow();
      },
      render: function () { renderNow(); },
      cut: function () { performCut(); renderNow(); },
      evaluate: function () { winCheckQueued = true; renderNow(); },
      loadLevel: function (i) { loadLevel(i); renderNow(); },
      reset: function () { var i = currentIdx; loadLevel(i); renderNow(); },
      clearProgress: function () { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} updateUI(); },
      setMode: function (m) { setMode(m); renderNow(); },
      setActive: function (i) { if (pieces[i]) { activePiece = i; updateChips(); renderNow(); } },
      cutAll: function () { performCut(); renderNow(); },
      bench: function (n) {
        n = n || 60;
        var a = 0, b = 0, c = 0, t0, t1;
        for (var i = 0; i < n; i++) {
          drawScene();
          t0 = performance.now(); computeMatch(); t1 = performance.now(); a += t1 - t0;
          t0 = t1; computePreview(); t1 = performance.now(); b += t1 - t0;
          t0 = t1; drawScene(); t1 = performance.now(); c += t1 - t0;
        }
        return { matchMs: +(a / n).toFixed(2), previewMs: +(b / n).toFixed(2), drawMs: +(c / n).toFixed(2), totalMs: +((a + b + c) / n).toFixed(2) };
      }
    };
  }
})();
