/* 抓娃娃游戏（3D 透视娃娃机版）
   依赖：chinese/app.js（遥控器焦点）、chinese/fx.js（庆祝特效）、games/claw.css。

   坐标系统（真 3D）：
   - x：水平位置，0~100（百分比，相对舞台宽度）
   - z：深度，0~1（0 = 最靠后，1 = 最靠前）
   舞台用 CSS perspective + .world 的 rotateX(52deg) 把箱底做成向后倾斜的地面。
   娃娃和爪子用 translate3d(x, y, z) 在斜面上真实前后移动 —— 前后不再是缩放，
   而是在倾斜地面上滑动。娃娃用 rotateX(-52deg) 反向补偿（billboard），
   让图片始终正对镜头。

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
  var DOLL_COUNT = 9;          // 场上娃娃数量
  var MOVE_SPEED = 46;         // 摇杆满推时每秒移动的 x 百分比
  var Z_SPEED = 0.85;          // 摇杆满推时每秒移动的 z 量
  var GRAB_RANGE_X = 8;        // 水平判定阈值（百分比）
  var GRAB_RANGE_Z = 0.30;     // 深度判定阈值
  var DROP_MS = 640;           // 下爪耗时
  var LIFT_MS = 640;           // 上升耗时
  var SWING_K = 0.16;          // 摆动弹簧刚度
  var SWING_DAMP = 0.86;       // 摆动阻尼
  var SWING_MAX = 26;          // 最大摆角（度）
  var TILT = 52;               // 地面倾斜角（度），与 CSS 的 rotateX 一致
  var CHUTE_X = 9;             // 出货口中心 x（百分比）

  var stage = document.getElementById('stage');
  var world = document.getElementById('world');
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
  var dolls = [];              // {el, x, z, alive, rot, jitter, name}
  var RAIL_TOP = 0;            // 导轨距舞台顶部像素
  var CLAW_H = 0;              // 爪子高度像素
  var FLOOR_H = 0;             // 地板高度像素
  var DOLL_BASE = 0;           // 娃娃未缩放时的边长像素（启动时测量）
  var STAGE_W = 0;             // 舞台宽度像素
  var STAGE_H = 0;             // 舞台高度像素
  var DEPTH = 0;               // 地面纵深（像素），z=0→1 对应的 translateZ 范围

  // 摇杆输入向量（-1~1）
  var joyX = 0, joyZ = 0;
  // 键盘输入向量
  var keyX = 0, keyZ = 0;

  // 摆动状态
  var swingAngle = 0;          // 当前摆角（度）
  var swingVel = 0;            // 角速度
  var ropeSwing = 0;           // 缆绳摆动角度（度），由 updateSwing 写入
  var lastMoveDir = 0;         // 最近一次水平移动方向（用于给摆动加速）

  function setTip(text, cls) {
    tipEl.textContent = text;
    tipEl.className = 'tip' + (cls ? ' ' + cls : '');
  }
  function renderScore() { scoreEl.textContent = '抓到 ' + score + ' 个'; }

  // ---- 3D 坐标换算 ----
  // x 百分比 → 像素
  function xPx(xv) { return STAGE_W * xv / 100; }
  // z（0 后 ~ 1 前）→ translateZ 像素。
  // 注意：.world 用 rotateX(52deg) 倾斜后，正 Z 在屏幕上更靠上（更远），
  // 所以「靠后」用正 Z、「靠前」用 0。
  function zPx(zv) { return (1 - zv) * DEPTH; }

  // 爪子位置：translate3d 到 (x, y, z)，再 rotateX(-TILT) 反向补偿让爪子正对镜头
  function placeClaw() {
    var px = xPx(x);
    var py = RAIL_TOP + ropeLen;
    var pz = zPx(z);
    claw.style.transform =
      'translate3d(' + px.toFixed(1) + 'px,' + py.toFixed(1) + 'px,' + pz.toFixed(1) + 'px)' +
      ' translateX(-50%) rotateX(' + (-TILT) + 'deg)';
    rope.style.transform =
      'translate3d(' + px.toFixed(1) + 'px,0,' + pz.toFixed(1) + 'px)' +
      ' translateX(-50%) rotate(' + ropeSwing.toFixed(2) + 'deg)';
    rope.style.height = Math.max(0, ropeLen) + 'px';
  }
  function setRope(px) {
    ropeLen = Math.max(0, px);
    placeClaw();
  }

  // 娃娃在 3D 场景里的位置：translate3d 到 (x, 地面高度, z)，
  // 再 rotateX(-TILT) 反向补偿（billboard）让图片正对镜头。
  // 注意：rotateX 之后的 translate 会被倾斜矩阵压缩（cos52°≈0.62），
  // 所以这里用像素精确补偿：先 rotateX 扶正，再按娃娃实际高度上移，
  // 让娃娃底边正好落在地面线上。
  function dollTransform(d) {
    var px = xPx(d.x);
    var pz = zPx(d.z);
    var groundY = STAGE_H - FLOOR_H;
    // 实测：rotateX(-TILT) 之后 translate(0,-h) 的屏幕位移 ≈ h（1:1），
    // 所以直接把娃娃往上抬 DOLL_BASE，让底边落在该 z 的地面线上。
    return 'translate3d(' + px.toFixed(1) + 'px,' + groundY.toFixed(1) + 'px,' + pz.toFixed(1) + 'px)' +
      ' rotateX(' + (-TILT) + 'deg)' +
      ' translate(' + (-DOLL_BASE / 2).toFixed(1) + 'px,' + (-DOLL_BASE).toFixed(1) + 'px)' +
      ' rotate(' + d.rot.toFixed(1) + 'deg) scale(' + d.jitter.toFixed(3) + ')';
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
      // 随机大小抖动（幅度小一点）
      var jitter = 0.94 + Math.random() * 0.12;

      var d = { el: el, x: px, z: zv, alive: true, rot: rot, jitter: jitter, name: item.name };
      el.style.transform = dollTransform(d);
      if (zv < 0.4) el.classList.add('far');
      // 靠后的娃娃层级更低
      el.style.zIndex = String(Math.round(zv * 100) + 10);

      dollsEl.appendChild(el);
      dolls.push(d);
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
    // 缆绳的 3D 定位由 placeClaw 负责，这里只叠加摆动角度
    ropeSwing = swingAngle * 0.55;
    placeClaw();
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

    // 爪子最多下到「地板顶 - 爪子高度」
    var maxDrop = Math.max(0, STAGE_H - FLOOR_H - CLAW_H - RAIL_TOP);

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
        // 娃娃挂到爪子上：跟随爪子（用 3D 定位，和爪子同一个坐标系）
        best.el.style.transition = 'none';
        setTip('夹住啦！', 'good');
      } else {
        setTip('没夹到，再试一次', 'bad');
      }

      // 上升：娃娃跟着爪子一起升到顶部
      animate(setRope, ropeLen, 0, LIFT_MS, function () {
        if (!best) {
          claw.classList.remove('closed');
          busy = false;
          return;
        }
        // 娃娃挂在爪子下方，随爪子一起横移到出货口上方
        var el = best.el;
        el.style.transition = 'transform .55s ease-in-out';
        // 爪子横移到出货口上方（x → CHUTE_X），z 保持
        animate(function (v) {
          x = v;
          placeClaw();
          // 娃娃跟着爪子走
          el.style.transform = heldTransform(best);
        }, x, CHUTE_X, 550, function () {
          // 到达出口上方：爪子张开 → 娃娃掉进洞口
          claw.classList.remove('closed');
          setTip('放进去啦！', 'good');
          dropIntoChute(best);
        });
      });
    });
  }

  // 被夹住的娃娃：挂在爪子下方（3D 定位，和爪子同一坐标系）
  function heldTransform(d) {
    var px = xPx(x);
    var pz = zPx(z);
    var py = RAIL_TOP + ropeLen + CLAW_H * 0.55;
    return 'translate3d(' + px.toFixed(1) + 'px,' + py.toFixed(1) + 'px,' + pz.toFixed(1) + 'px)' +
      ' translate(-50%,-50%) rotateX(' + (-TILT) + 'deg)' +
      ' rotate(' + d.rot.toFixed(1) + 'deg) scale(' + d.jitter.toFixed(3) + ')';
  }

  // 娃娃掉进洞口 → 从机身底部出口滑出来
  function dropIntoChute(best) {
    var el = best.el;
    // 把娃娃从 3D 场景移到舞台层（不参与倾斜），用 CSS 关键帧做「掉落」
    var st = stage.getBoundingClientRect();
    var r = el.getBoundingClientRect();
    var chute = stage.querySelector('.chute');
    var cb = chute.getBoundingClientRect();

    // 娃娃当前（被爪子夹着）在舞台坐标系里的中心位置
    var curX = r.left - st.left + r.width / 2;
    var curY = r.top - st.top + r.height / 2;

    // 洞口中心（舞台坐标）
    var holeX = cb.left - st.left + cb.width / 2;
    var holeY = cb.top - st.top + cb.height * 0.35;

    // 从 3D 场景摘出来，挂到 stage 上（脱离倾斜坐标系），
    // 定位在娃娃当前的位置，这样掉落动画从爪子处开始而不是瞬移到洞口。
    el.style.transition = 'none';
    el.style.transform = 'none';
    el.style.left = curX + 'px';
    el.style.top = curY + 'px';
    el.classList.remove('held');
    el.classList.add('drop-doll');
    stage.appendChild(el);

    // ① 掉进洞口：先横移到洞口上方，再落下（用 inline transition 精确控制）
    el.style.transition = 'left .3s ease-in-out, top .3s ease-in-out';
    void el.offsetWidth;
    el.style.left = holeX + 'px';
    el.style.top = holeY + 'px';

    setTimeout(function () {
      // ② 掉进洞口：CSS 关键帧 dollFall（下落 + 缩小 + 旋转 + 淡出）
      el.style.transition = 'none';
      el.style.animation = 'dollFall .46s ease-in forwards';
    }, 320);

    setTimeout(function () {
      // ③ 从出口滑出来：CSS 关键帧 dollOut（从洞口下方冒出，滚到机身底部）
      el.style.animation = 'dollOut .55s cubic-bezier(.2,.9,.3,1.2) forwards';

      // 计分 + 庆祝
      score++; renderScore();
      if (window.KidsFX) window.KidsFX.celebrate('抓到啦！', function () {}, 1600);
      setTip('抓到' + best.name + '啦！', 'good');

      setTimeout(function () {
        // 娃娃淡出，恢复可操作
        el.style.transition = 'opacity .35s';
        el.style.opacity = '0';
        setTimeout(function () {
          el.remove();
          busy = false;
          setTip('用摇杆移动爪子，按「抓」下爪');
        }, 380);
      }, 700);
    }, 320 + 460);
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
    STAGE_W = stage.clientWidth;
    STAGE_H = stage.clientHeight;
    RAIL_TOP = stage.querySelector('.rail-x').offsetTop;
    CLAW_H = claw.offsetHeight;
    FLOOR_H = floorEl.offsetHeight;
    // 地面纵深：倾斜地面在 Z 轴上的范围。
    // 实测：translateZ 每增加 1px，娃娃底边在屏幕上上移约 0.7px。
    // 取舞台高的 0.30 倍，纵深落差约 96px —— 前后层次明显但不至于「悬空」。
    DEPTH = Math.round(STAGE_H * 0.30);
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
    DOLL_BASE = probe.offsetHeight || Math.round(STAGE_H * 0.16);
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
      if (d.alive) d.el.style.transform = dollTransform(d);
    });
    placeClaw();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
