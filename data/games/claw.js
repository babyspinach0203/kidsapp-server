/* 抓娃娃游戏（卡通娃娃机版）
   依赖：chinese/app.js（遥控器焦点）、chinese/fx.js（庆祝特效）、games/claw.css。

   坐标系统：
   - x：水平位置，0~100（百分比，相对舞台宽度）
   - z：深度，0~1（0 = 最靠后，1 = 最靠前）
   爪子与娃娃都用 (x, z) 定位。z 通过「top 偏移 + scale」模拟纵深：
   越靠后 → top 越小（更靠上）、scale 越小（更小）。
   判定用二维距离：|dx| 与 |dz| 都要在阈值内才算夹到。

   爪子摆动：移动时给 pivot 一个角速度，用阻尼弹簧回正，模拟真实娃娃机
   爪子在缆绳下左右摇晃的惯性。 */
(function () {
  // 毛绒玩具素材：复用英语学科的动物插画（512×512 透明 PNG）
  var IMG_BASE = '../english/images/';
  var DOLLS = [
    { img: 'panda.png',    name: '熊猫' },
    { img: 'rabbit.png',   name: '兔子' },
    { img: 'lion.png',     name: '狮子' },
    { img: 'duck.png',     name: '鸭子' },
    { img: 'cat.png',      name: '小猫' },
    { img: 'dog.png',      name: '小狗' },
    { img: 'elephant.png', name: '大象' },
    { img: 'chicken.png',  name: '小鸡' },
    { img: 'cow.png',      name: '奶牛' },
    { img: 'pig.png',      name: '小猪' },
    { img: 'mouse.png',    name: '老鼠' },
    { img: 'fish.png',     name: '小鱼' }
  ];
  var DOLL_COUNT = 9;          // 场上娃娃数量（比之前多，堆得更满）
  var MOVE_SPEED = 46;         // 摇杆满推时每秒移动的 x 百分比
  var Z_SPEED = 0.85;          // 摇杆满推时每秒移动的 z 量
  var GRAB_RANGE_X = 8;        // 水平判定阈值（百分比）
  var GRAB_RANGE_Z = 0.30;     // 深度判定阈值
  var DROP_MS = 640;           // 下爪耗时
  var LIFT_MS = 640;           // 上升耗时
  var SWING_K = 0.16;          // 摆动弹簧刚度
  var SWING_DAMP = 0.86;       // 摆动阻尼
  var SWING_MAX = 26;          // 最大摆角（度）

  var stage = document.getElementById('stage');
  var rope = document.getElementById('rope');
  var claw = document.getElementById('claw');
  var pivot = claw.querySelector('.claw-pivot');
  var dollsEl = document.getElementById('dolls');
  var floorEl = stage.querySelector('.floor');
  var tipEl = document.getElementById('tip');
  var scoreEl = document.getElementById('score');
  var btnDrop = document.getElementById('btnDrop');
  var joystick = document.getElementById('joystick');
  var joyStick = document.getElementById('joyStick');

  var x = 50;                  // 爪子水平位置（百分比）
  var z = 0.55;                // 爪子深度（0 后 ~ 1 前）
  var ropeLen = 0;             // 缆绳长度（像素）
  var busy = false;            // 下爪动画进行中，忽略输入
  var score = 0;
  var dolls = [];              // {el, x, z, alive, size}
  var RAIL_TOP = 0;            // 导轨距舞台顶部像素
  var CLAW_H = 0;              // 爪子高度像素
  var FLOOR_H = 0;             // 地板高度像素
  var DOLL_BASE = 0;           // 娃娃未缩放时的边长像素（启动时测量）

  // 摇杆输入向量（-1~1）
  var joyX = 0, joyZ = 0;
  // 键盘输入向量
  var keyX = 0, keyZ = 0;

  // 摆动状态
  var swingAngle = 0;          // 当前摆角（度）
  var swingVel = 0;            // 角速度
  var lastMoveDir = 0;         // 最近一次水平移动方向（用于给摆动加速）

  function setTip(text, cls) {
    tipEl.textContent = text;
    tipEl.className = 'tip' + (cls ? ' ' + cls : '');
  }
  function renderScore() { scoreEl.textContent = '抓到 ' + score + ' 个'; }

  // ---- 深度 → 视觉参数 ----
  // z=0（最靠后）→ scale 0.52；z=1（最靠前）→ scale 1.0
  // 深度差拉大，让「堆在箱子里」的层次明显。
  function zScale(zv) { return 0.52 + 0.48 * zv; }
  // 靠后的娃娃整体往上抬（模拟透视：远处的地面在画面上更高）
  function zTopOffset(zv) { return -(1 - zv) * (stage.clientHeight * 0.26); }

  // 爪子位置：x 百分比 + z 决定的 top 偏移与缩放
  function placeClaw() {
    var s = zScale(z);
    var topOff = zTopOffset(z);
    claw.style.left = x + '%';
    claw.style.top = (RAIL_TOP + ropeLen + topOff) + 'px';
    claw.style.transform = 'translateX(-50%) scale(' + s.toFixed(3) + ')';
    rope.style.left = x + '%';
    rope.style.height = Math.max(0, ropeLen) + 'px';
  }
  function setRope(px) {
    ropeLen = Math.max(0, px);
    placeClaw();
  }

  // 娃娃站立位置（像素）：让娃娃「底部」落在「该深度的地面线」上。
  // 透视：z=1（最前）地面线 = 地板顶；z=0（最后）地面线 = 地板顶 - 20% 舞台高。
  // 娃娃用 transform: translateX(-50%) scale(s)，缩放中心是元素中心，
  // 视觉高度 = DOLL_BASE * s，视觉底边 = top + DOLL_BASE/2 + DOLL_BASE*s/2。
  // DOLL_BASE 是娃娃未缩放时的边长（CSS 里 .doll 的 font-size 决定，启动时测量）。
  function dollTopFor(zv) {
    var s = zScale(zv);
    var floorTop = stage.clientHeight - FLOOR_H;
    var groundY = floorTop + zTopOffset(zv);   // 该深度的地面线
    return groundY - DOLL_BASE * 0.5 - DOLL_BASE * s * 0.5;
  }

  // ---- 生成娃娃：不规整摆放 ----
  function spawnDolls() {
    dollsEl.innerHTML = '';
    dolls = [];
    var pool = DOLLS.slice();
    // 打乱
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    for (var n = 0; n < DOLL_COUNT; n++) {
      var item = pool[n % pool.length];
      var el = document.createElement('div');
      el.className = 'doll';

      // 毛绒玩具本体：图片 + 绒毛质感（CSS 负责）
      var img = document.createElement('img');
      img.className = 'doll-img';
      img.src = IMG_BASE + item.img;
      img.alt = item.name;
      img.draggable = false;
      el.appendChild(img);

      // 深度：分层抽样，保证有前有后（不是全挤在中间）
      var zv = (n + Math.random()) / DOLL_COUNT;   // 0~1 均匀铺开
      zv = 0.06 + zv * 0.90;
      // 水平：随机，但避开出货口区域（左侧 18%）
      var px = 20 + Math.random() * 74;
      // 随机旋转（-18~18 度），像随手扔进去的
      var rot = (Math.random() * 36 - 18);
      // 随机大小抖动（幅度小一点，避免把深度差异抹平）
      var jitter = 0.94 + Math.random() * 0.12;

      el.style.left = px + '%';
      el.style.top = dollTopFor(zv) + 'px';
      el.style.transform = 'translateX(-50%) rotate(' + rot.toFixed(1) + 'deg) scale(' +
        (zScale(zv) * jitter).toFixed(3) + ')';
      if (zv < 0.4) el.classList.add('far');
      // 靠后的娃娃层级更低
      el.style.zIndex = String(Math.round(zv * 100) + 10);

      dollsEl.appendChild(el);
      dolls.push({ el: el, x: px, z: zv, alive: true, rot: rot, jitter: jitter, name: item.name });
    }
  }

  // ---- 摆动：阻尼弹簧 ----
  function updateSwing(dt) {
    // 目标角度 0（垂直），弹簧拉回
    var accel = -SWING_K * swingAngle;
    swingVel += accel * dt * 60;
    swingVel *= Math.pow(SWING_DAMP, dt * 60);
    swingAngle += swingVel * dt * 60;
    if (swingAngle > SWING_MAX) { swingAngle = SWING_MAX; swingVel *= -0.4; }
    if (swingAngle < -SWING_MAX) { swingAngle = -SWING_MAX; swingVel *= -0.4; }
    if (Math.abs(swingAngle) < 0.05 && Math.abs(swingVel) < 0.05) {
      swingAngle = 0; swingVel = 0;
    }
    pivot.style.transform = 'rotate(' + swingAngle.toFixed(2) + 'deg)';
    rope.style.transform = 'translateX(-50%) rotate(' + (swingAngle * 0.55).toFixed(2) + 'deg)';
  }

  // ---- 主循环 ----
  var lastT = 0;
  function tick(now) {
    if (!lastT) lastT = now;
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    if (!busy) {
      // 合并摇杆与键盘输入
      var ix = joyX + keyX;
      var iz = joyZ + keyZ;
      if (ix > 1) ix = 1; if (ix < -1) ix = -1;
      if (iz > 1) iz = 1; if (iz < -1) iz = -1;

      if (ix !== 0) {
        var nx = x + ix * MOVE_SPEED * dt;
        nx = Math.max(8, Math.min(92, nx));
        var moved = nx - x;
        x = nx;
        // 移动时给摆动一个冲量
        swingVel += moved * 0.9;
        lastMoveDir = ix > 0 ? 1 : -1;
      }
      if (iz !== 0) {
        z = Math.max(0.05, Math.min(0.98, z + iz * Z_SPEED * dt));
      }
      placeClaw();
    }

    updateSwing(dt);
    requestAnimationFrame(tick);
  }

  // ---- 数值补间 ----
  function animate(setter, from, to, ms, done) {
    var t0 = performance.now();
    function step(now) {
      var k = Math.min(1, (now - t0) / ms);
      var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      setter(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
      else if (done) done();
    }
    requestAnimationFrame(step);
  }

  // ---- 抓取 ----
  function grab() {
    if (busy) return;
    busy = true;
    joyX = 0; joyZ = 0; keyX = 0; keyZ = 0;
    resetJoystick();
    claw.classList.remove('closed');
    setTip('下爪啦…');

    var stageH = stage.clientHeight;
    // 爪子最多下到「地板顶 - 爪子高度（按当前 z 缩放）」
    var s = zScale(z);
    var clawScaledH = CLAW_H * s;
    var maxDrop = Math.max(0, stageH - FLOOR_H - clawScaledH - RAIL_TOP - zTopOffset(z));

    animate(setRope, ropeLen, maxDrop, DROP_MS, function () {
      claw.classList.add('closed');
      // 二维判定：找 (x, z) 距离最近的娃娃
      var best = null, bestScore = 1e9;
      dolls.forEach(function (d) {
        if (!d.alive) return;
        var dx = Math.abs(d.x - x);
        var dz = Math.abs(d.z - z);
        if (dx <= GRAB_RANGE_X && dz <= GRAB_RANGE_Z) {
          var sc = dx / GRAB_RANGE_X + dz / GRAB_RANGE_Z;
          if (sc < bestScore) { best = d; bestScore = sc; }
        }
      });

      if (best) {
        best.alive = false;
        best.el.classList.add('held');
        // 娃娃挂到爪子上：改成相对舞台顶部定位，随爪子一起上升
        var r = best.el.getBoundingClientRect();
        var st = stage.getBoundingClientRect();
        best.el.style.transition = 'none';
        best.el.style.top = (r.top - st.top) + 'px';
        best.el.style.transform = 'translateX(-50%) rotate(' + best.rot.toFixed(1) + 'deg) scale(' +
          (zScale(z) * best.jitter).toFixed(3) + ')';
        setTip('夹住啦！', 'good');
      } else {
        setTip('没夹到，再试一次', 'bad');
      }

      animate(setRope, ropeLen, 0, LIFT_MS, function () {
        claw.classList.remove('closed');
        if (!best) { busy = false; return; }
        // 娃娃跟着爪子升到顶部，再滑到出货口（左侧）并消失
        var el = best.el;
        el.style.transition = 'top .5s ease-in, left .5s ease-in, opacity .35s .35s, transform .5s ease-in';
        el.style.top = (RAIL_TOP + CLAW_H * 0.5) + 'px';
        el.style.left = '9%';
        el.style.transform = 'translateX(-50%) scale(.7)';
        el.style.opacity = '0';
        setTimeout(function () {
          score++; renderScore();
          if (window.KidsFX) window.KidsFX.celebrate('抓到啦！', function () {}, 1600);
          setTip('抓到' + best.name + '啦！', 'good');
          setTimeout(function () {
            el.remove();
            busy = false;
            setTip('用摇杆移动爪子，按「抓」下爪');
          }, 600);
        }, 520);
      });
    });
  }

  // ---- 摇杆 ----
  var joyActive = false, joyId = null;
  var JOY_R = 0;   // 摇杆可移动半径（像素）

  function resetJoystick() {
    joyStick.style.transform = 'translate(-50%,-50%)';
    joyX = 0; joyZ = 0;
  }

  function joyFromEvent(e) {
    var rect = joystick.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var dx = e.clientX - cx;
    var dy = e.clientY - cy;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var maxR = rect.width * 0.32;
    if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; dist = maxR; }
    // 摇杆视觉位置
    joyStick.style.transform = 'translate(calc(-50% + ' + dx.toFixed(1) + 'px), calc(-50% + ' + dy.toFixed(1) + 'px))';
    // 归一化输入：右 = +x，上 = 前（z 增大）
    joyX = dx / maxR;
    joyZ = -dy / maxR;
  }

  function joyStart(e) {
    if (busy) return;
    joyActive = true;
    joyId = e.pointerId;
    try { joystick.setPointerCapture(e.pointerId); } catch (err) {}
    joyFromEvent(e);
    e.preventDefault();
  }
  function joyMove(e) {
    if (!joyActive || e.pointerId !== joyId) return;
    joyFromEvent(e);
    e.preventDefault();
  }
  function joyEnd(e) {
    if (!joyActive || (e.pointerId !== undefined && e.pointerId !== joyId)) return;
    joyActive = false; joyId = null;
    resetJoystick();
  }

  joystick.addEventListener('pointerdown', joyStart);
  joystick.addEventListener('pointermove', joyMove);
  joystick.addEventListener('pointerup', joyEnd);
  joystick.addEventListener('pointercancel', joyEnd);
  joystick.addEventListener('pointerleave', function (e) {
    if (joyActive && e.pointerId === joyId) { joyActive = false; joyId = null; resetJoystick(); }
  });

  // ---- 键盘（遥控器方向键）----
  window.addEventListener('keydown', function (e) {
    var k = e.key || '', kc = e.keyCode || 0;
    if (k === 'ArrowLeft' || kc === 37) {
      e.preventDefault(); e.stopPropagation(); keyX = -1;
    } else if (k === 'ArrowRight' || kc === 39) {
      e.preventDefault(); e.stopPropagation(); keyX = 1;
    } else if (k === 'ArrowUp' || kc === 38) {
      e.preventDefault(); e.stopPropagation(); keyZ = 1;
    } else if (k === 'ArrowDown' || kc === 40) {
      e.preventDefault(); e.stopPropagation(); keyZ = -1;
    }
  }, true);
  window.addEventListener('keyup', function (e) {
    var k = e.key || '', kc = e.keyCode || 0;
    if (k === 'ArrowLeft' || kc === 37 || k === 'ArrowRight' || kc === 39) keyX = 0;
    if (k === 'ArrowUp' || kc === 38 || k === 'ArrowDown' || kc === 40) keyZ = 0;
  });
  window.addEventListener('blur', function () {
    keyX = 0; keyZ = 0;
    if (joyActive) { joyActive = false; joyId = null; resetJoystick(); }
  });

  btnDrop.addEventListener('click', grab);

  // ---- 启动 ----
  function measure() {
    RAIL_TOP = stage.querySelector('.rail-x').offsetTop;
    CLAW_H = claw.offsetHeight;
    FLOOR_H = floorEl.offsetHeight;
    // 娃娃未缩放边长：临时放一个探针元素量一下（.doll 的尺寸由 CSS 决定）
    var probe = document.createElement('div');
    probe.className = 'doll';
    probe.style.visibility = 'hidden';
    probe.style.left = '-9999px';
    var pimg = document.createElement('img');
    pimg.className = 'doll-img';
    pimg.src = IMG_BASE + DOLLS[0].img;
    probe.appendChild(pimg);
    dollsEl.appendChild(probe);
    DOLL_BASE = probe.offsetHeight || Math.round(stage.clientHeight * 0.16);
    probe.remove();
  }

  function boot() {
    measure();
    spawnDolls();
    placeClaw();
    setRope(0);
    renderScore();
    setTip('用摇杆移动爪子，按「抓」下爪');
    if (window.KidsFocus) {
      var els = Array.prototype.slice.call(document.querySelectorAll('.focusable'));
      var i = els.indexOf(btnDrop);
      if (i >= 0) window.KidsFocus.focus(i);
    }
    requestAnimationFrame(tick);
  }

  // 窗口尺寸变化后重算娃娃位置
  window.addEventListener('resize', function () {
    if (busy) return;
    measure();
    dolls.forEach(function (d) {
      if (d.alive) d.el.style.top = dollTopFor(d.z) + 'px';
    });
    placeClaw();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
