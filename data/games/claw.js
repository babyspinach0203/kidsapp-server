/* 抓娃娃游戏（Three.js 真 3D 版）
   依赖：chinese/app.js（遥控器焦点）、chinese/fx.js（庆祝特效）、games/claw.css、
        games/vendor/three.module.js（本地 Three.js，离线可用）。

   坐标系统（Three.js 世界坐标，单位 = 场景单位）：
   - x：水平，-BOX_W/2 ~ +BOX_W/2
   - y：高度，0 = 箱底，向上为正
   - z：深度，-BOX_D/2（靠后）~ +BOX_D/2（靠前，靠近镜头）

   娃娃 = 薄板 BoxGeometry，正面贴动物 PNG（TextureLoader），
   站在箱底，有真实前后位置，近大远小由相机透视自然产生。
   爪子 = 缆绳 + 爪身 + 3 个爪指（ConeGeometry），抓取时爪指旋转开合。

   抓取流程：下爪 → 夹住 → 上升 → 缓慢横移到出货口上方 → 张开爪子
            → 娃娃自由落体（抛物线）→ 从机身底部出口滑出 → 计分。 */
import * as THREE from './vendor/three.module.js';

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

  // ---- 场景尺寸（世界单位）----
  var BOX_W = 10;              // 箱子宽（x）
  var BOX_D = 7;               // 箱子深（z）
  var BOX_H = 7;               // 箱子高（y）
  var DOLL_SIZE = 1.5;         // 娃娃边长
  var DOLL_THICK = 0.22;       // 娃娃厚度
  var RAIL_Y = BOX_H - 0.35;   // 导轨高度
  var CHUTE_X = -BOX_W / 2 + 1.1;  // 出货口中心 x（左侧）
  var CHUTE_Z = BOX_D / 2 - 1.0;   // 出货口中心 z（靠前）

  // ---- 玩法参数 ----
  var MOVE_SPEED = 4.6;        // 摇杆满推时每秒移动的世界单位
  var GRAB_RANGE = 1.15;       // 夹取判定半径（世界单位）
  var DROP_MS = 620;           // 下爪耗时
  var LIFT_MS = 620;           // 上升耗时
  var CARRY_MS = 1200;         // 横移到出货口的耗时（缓慢）
  var OPEN_MS = 320;           // 张开爪子耗时
  var GRAVITY = 22;            // 自由落体重力加速度（世界单位/s²）

  var stage = document.getElementById('stage');
  var tipEl = document.getElementById('tip');
  var scoreEl = document.getElementById('score');
  var btnDrop = document.getElementById('btnDrop');
  var joystick = document.getElementById('joystick');
  var joyStick = document.getElementById('joyStick');

  // ---- Three.js 对象 ----
  var renderer, scene, camera, canvas;
  var clawGroup, clawHead, clawArms = [], ropeMesh;
  var dollGroup;
  var chuteMesh;

  // ---- 状态 ----
  var clawX = 0, clawZ = 0;    // 爪子水平位置（世界坐标）
  var ropeLen = 0;             // 缆绳长度（世界单位，0 = 收到顶）
  var clawOpen = 0;            // 爪子张开程度 0（闭合）~ 1（张开）
  var busy = false;
  var score = 0;
  var dolls = [];              // {mesh, x, z, alive, rot, jitter, name, tex}
  var falling = [];            // 自由落体中的娃娃 {mesh, vx, vy, vz, spin, ...}

  // 摇杆/键盘输入
  var joyX = 0, joyZ = 0;
  var keyX = 0, keyZ = 0;

  // 摆动
  var swingAngle = 0, swingVel = 0;
  var SWING_K = 0.16, SWING_DAMP = 0.86, SWING_MAX = 26;

  function setTip(text, cls) {
    tipEl.textContent = text;
    tipEl.className = 'tip' + (cls ? ' ' + cls : '');
  }
  function renderScore() { scoreEl.textContent = '抓到 ' + score + ' 个'; }

  // ================= 场景搭建 =================
  function initThree() {
    canvas = document.createElement('canvas');
    canvas.className = 'gl';
    stage.insertBefore(canvas, stage.firstChild);

    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();

    // 相机：从前方偏上俯视箱底，能明显看出前后纵深
    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, BOX_H * 0.92, BOX_D * 1.55);
    camera.lookAt(0, BOX_H * 0.30, 0);

    // ---- 光照 ----
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));

    var key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(-4, 12, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -BOX_W;
    key.shadow.camera.right = BOX_W;
    key.shadow.camera.top = BOX_D;
    key.shadow.camera.bottom = -BOX_D;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.0012;
    scene.add(key);

    var fill = new THREE.DirectionalLight(0xbfd4ff, 0.42);
    fill.position.set(6, 6, -6);
    scene.add(fill);

    // ---- 箱体 ----
    buildBox();

    // ---- 爪子 ----
    buildClaw();

    // ---- 娃娃容器 ----
    dollGroup = new THREE.Group();
    scene.add(dollGroup);
  }

  function buildBox() {
    // 底板（娃娃站的地面）
    var floorMat = new THREE.MeshStandardMaterial({
      color: 0x8fa8e8, roughness: 0.92, metalness: 0.02
    });
    var floor = new THREE.Mesh(new THREE.BoxGeometry(BOX_W, 0.3, BOX_D), floorMat);
    floor.position.set(0, -0.15, 0);
    floor.receiveShadow = true;
    scene.add(floor);

    // 后壁
    var backMat = new THREE.MeshStandardMaterial({
      color: 0x6f86d6, roughness: 0.95, metalness: 0.0,
      transparent: true, opacity: 0.55, side: THREE.DoubleSide
    });
    var back = new THREE.Mesh(new THREE.PlaneGeometry(BOX_W, BOX_H), backMat);
    back.position.set(0, BOX_H / 2, -BOX_D / 2);
    scene.add(back);

    // 左右侧壁（半透明玻璃）
    var sideMat = new THREE.MeshStandardMaterial({
      color: 0xa8c0ff, roughness: 0.2, metalness: 0.1,
      transparent: true, opacity: 0.22, side: THREE.DoubleSide
    });
    var left = new THREE.Mesh(new THREE.PlaneGeometry(BOX_D, BOX_H), sideMat);
    left.rotation.y = Math.PI / 2;
    left.position.set(-BOX_W / 2, BOX_H / 2, 0);
    scene.add(left);

    var right = new THREE.Mesh(new THREE.PlaneGeometry(BOX_D, BOX_H), sideMat);
    right.rotation.y = -Math.PI / 2;
    right.position.set(BOX_W / 2, BOX_H / 2, 0);
    scene.add(right);

    // 顶部导轨（横向 + 纵向）
    var railMat = new THREE.MeshStandardMaterial({
      color: 0x3a4a8a, roughness: 0.5, metalness: 0.6
    });
    var railX = new THREE.Mesh(new THREE.BoxGeometry(BOX_W, 0.16, 0.16), railMat);
    railX.position.set(0, RAIL_Y, 0);
    scene.add(railX);

    var railZ = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, BOX_D), railMat);
    railZ.position.set(0, RAIL_Y, 0);
    scene.add(railZ);

    // 出货口：箱底左侧的洞（深色圆盘 + 亮边）
    var holeMat = new THREE.MeshStandardMaterial({
      color: 0x1a1f3a, roughness: 1.0, metalness: 0.0
    });
    var hole = new THREE.Mesh(new THREE.CircleGeometry(0.95, 32), holeMat);
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(CHUTE_X, 0.02, CHUTE_Z);
    scene.add(hole);

    var rimMat = new THREE.MeshStandardMaterial({
      color: 0xffd76a, roughness: 0.4, metalness: 0.5,
      emissive: 0x6a4a00, emissiveIntensity: 0.5
    });
    var rim = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.07, 10, 32), rimMat);
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(CHUTE_X, 0.05, CHUTE_Z);
    scene.add(rim);
    chuteMesh = hole;
  }

  function buildClaw() {
    clawGroup = new THREE.Group();
    scene.add(clawGroup);

    // 缆绳（细圆柱，长度动态调整）
    var ropeMat = new THREE.MeshStandardMaterial({
      color: 0xdfe6ff, roughness: 0.6, metalness: 0.3
    });
    ropeMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1, 8), ropeMat);
    ropeMesh.position.y = -0.5;   // 以顶端为原点向下延伸
    clawGroup.add(ropeMesh);

    // 爪身（倒锥形）
    var headMat = new THREE.MeshStandardMaterial({
      color: 0xffc93c, roughness: 0.35, metalness: 0.55
    });
    clawHead = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.62, 16), headMat);
    clawHead.position.y = -0.31;
    clawHead.castShadow = true;
    clawGroup.add(clawHead);

    // 3 个爪指（绕 Y 轴 120° 分布）
    var armMat = new THREE.MeshStandardMaterial({
      color: 0xffb020, roughness: 0.4, metalness: 0.5
    });
    for (var i = 0; i < 3; i++) {
      var arm = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.72, 8), armMat);
      arm.castShadow = true;
      // 用 pivot 包一层，方便绕顶部旋转做开合
      var pivot = new THREE.Group();
      pivot.add(arm);
      arm.position.y = -0.36;
      // 先绕 Y 定方位，再绕本地 X 轴向外张开（YXZ 顺序保证张开方向正确）
      pivot.rotation.order = 'YXZ';
      pivot.rotation.y = (i / 3) * Math.PI * 2;
      clawGroup.add(pivot);
      clawArms.push({ pivot: pivot, arm: arm });
    }
    updateClawVisual();
  }

  // 爪子视觉：位置 + 缆绳长度 + 爪指开合
  function updateClawVisual() {
    if (!clawGroup) return;
    var topY = RAIL_Y;
    var clawY = topY - ropeLen;
    clawGroup.position.set(clawX, clawY, clawZ);

    // 缆绳：从导轨到爪身顶部
    var len = Math.max(0.001, ropeLen);
    ropeMesh.scale.y = len;
    ropeMesh.position.y = len / 2;

    // 爪指开合：张开时向外倾斜
    var openAngle = clawOpen * 0.62;   // 弧度
    for (var i = 0; i < clawArms.length; i++) {
      var a = clawArms[i];
      // 绕本地 X 轴向外张开（pivot 已绕 Y 旋转到各自方位）
      a.pivot.rotation.x = -openAngle;
      a.pivot.position.y = -0.62;
    }
  }

  // ================= 娃娃 =================
  var texLoader = null;
  var texCache = {};

  function loadTexture(file) {
    if (texCache[file]) return texCache[file];
    if (!texLoader) texLoader = new THREE.TextureLoader();
    var t = texLoader.load(IMG_BASE + file);
    t.colorSpace = THREE.SRGBColorSpace;
    texCache[file] = t;
    return t;
  }

  function makeDollMesh(item) {
    var tex = loadTexture(item.img);
    // 薄板：正面贴图，侧面用纯色
    var sideMat = new THREE.MeshStandardMaterial({
      color: 0xf2f4ff, roughness: 0.9, metalness: 0.0
    });
    var faceMat = new THREE.MeshStandardMaterial({
      map: tex, transparent: true, alphaTest: 0.35,
      roughness: 0.85, metalness: 0.0, side: THREE.DoubleSide
    });
    // BoxGeometry 材质顺序：+x, -x, +y, -y, +z, -z
    var mats = [sideMat, sideMat, sideMat, sideMat, faceMat, faceMat];
    var mesh = new THREE.Mesh(
      new THREE.BoxGeometry(DOLL_SIZE, DOLL_SIZE, DOLL_THICK), mats
    );
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    return mesh;
  }

  function spawnDolls() {
    // 清掉旧的
    for (var i = dollGroup.children.length - 1; i >= 0; i--) {
      dollGroup.remove(dollGroup.children[i]);
    }
    dolls = [];

    var pool = DOLLS.slice();
    for (var k = pool.length - 1; k > 0; k--) {
      var j = Math.floor(Math.random() * (k + 1));
      var t = pool[k]; pool[k] = pool[j]; pool[j] = t;
    }

    for (var n = 0; n < DOLL_COUNT; n++) {
      var item = pool[n % pool.length];
      var mesh = makeDollMesh(item);

      // 深度：分层抽样，保证有前有后
      var zv = (n + Math.random()) / DOLL_COUNT;
      zv = 0.06 + zv * 0.88;
      var zPos = -BOX_D / 2 + 0.9 + zv * (BOX_D - 1.8);

      // 水平：随机，避开出货口区域（左侧）
      var xPos = -BOX_W / 2 + 1.9 + Math.random() * (BOX_W - 3.4);

      var rot = (Math.random() * 36 - 18) * Math.PI / 180;
      var jitter = 0.94 + Math.random() * 0.12;

      mesh.position.set(xPos, DOLL_SIZE / 2 * jitter, zPos);
      mesh.rotation.y = rot;
      mesh.scale.setScalar(jitter);

      dollGroup.add(mesh);
      dolls.push({
        mesh: mesh, x: xPos, z: zPos, alive: true,
        rot: rot, jitter: jitter, name: item.name
      });
    }
  }

  // ================= 摆动 =================
  function updateSwing(dt) {
    var accel = -SWING_K * swingAngle;
    swingVel += accel * dt * 60;
    swingVel *= Math.pow(SWING_DAMP, dt * 60);
    swingAngle += swingVel * dt * 60;
    if (swingAngle > SWING_MAX) { swingAngle = SWING_MAX; swingVel *= -0.4; }
    if (swingAngle < -SWING_MAX) { swingAngle = -SWING_MAX; swingVel *= -0.4; }
    if (Math.abs(swingAngle) < 0.05 && Math.abs(swingVel) < 0.05) {
      swingAngle = 0; swingVel = 0;
    }
    // 摆动作用在爪子上（绕 Z 轴轻微摇晃）
    if (clawGroup) clawGroup.rotation.z = swingAngle * Math.PI / 180 * 0.5;
  }

  // ================= 主循环 =================
  var lastT = 0;
  function tick(now) {
    if (!lastT) lastT = now;
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    if (!busy) {
      var ix = joyX + keyX;
      var iz = joyZ + keyZ;
      if (ix > 1) ix = 1; if (ix < -1) ix = -1;
      if (iz > 1) iz = 1; if (iz < -1) iz = -1;

      if (ix !== 0) {
        var nx = clawX + ix * MOVE_SPEED * dt;
        nx = Math.max(-BOX_W / 2 + 0.6, Math.min(BOX_W / 2 - 0.6, nx));
        var moved = nx - clawX;
        clawX = nx;
        swingVel += moved * 2.2;
      }
      if (iz !== 0) {
        clawZ = Math.max(-BOX_D / 2 + 0.6, Math.min(BOX_D / 2 - 0.6, clawZ + iz * MOVE_SPEED * dt));
      }
      updateClawVisual();
    }

    updateSwing(dt);
    updateFalling(dt);

    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  }

  // ================= 自由落体 =================
  function updateFalling(dt) {
    for (var i = falling.length - 1; i >= 0; i--) {
      var f = falling[i];
      f.vy -= GRAVITY * dt;
      f.mesh.position.x += f.vx * dt;
      f.mesh.position.y += f.vy * dt;
      f.mesh.position.z += f.vz * dt;
      f.mesh.rotation.x += f.spinX * dt;
      f.mesh.rotation.z += f.spinZ * dt;

      // 落到底板或掉进出货口
      if (f.mesh.position.y <= DOLL_SIZE / 2 * f.mesh.scale.x) {
        var dx = f.mesh.position.x - CHUTE_X;
        var dz = f.mesh.position.z - CHUTE_Z;
        var inHole = Math.sqrt(dx * dx + dz * dz) < 1.0;
        if (inHole) {
          // 掉进出货口 → 触发出口动画
          falling.splice(i, 1);
          onDollInChute(f);
        } else {
          // 落在底板上：停下
          f.mesh.position.y = DOLL_SIZE / 2 * f.mesh.scale.x;
          f.vy = 0; f.vx = 0; f.vz = 0;
          f.spinX = 0; f.spinZ = 0;
          falling.splice(i, 1);
        }
      }
    }
  }

  // ================= 数值补间 =================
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

  // ================= 抓取 =================
  function grab() {
    if (busy) return;
    busy = true;
    joyX = 0; joyZ = 0; keyX = 0; keyZ = 0;
    resetJoystick();
    clawOpen = 0;
    updateClawVisual();
    setTip('下爪啦…');

    // 爪子最多下到「箱底 + 一点」
    var maxDrop = RAIL_Y - 0.9;

    animate(function (v) { ropeLen = v; updateClawVisual(); }, ropeLen, maxDrop, DROP_MS, function () {
      // 闭合爪子
      animate(function (v) { clawOpen = v; updateClawVisual(); }, 0, 0, 1, null);
      clawOpen = 0;
      updateClawVisual();

      // 判定：找 (x, z) 距离最近的娃娃
      var best = null, bestScore = 1e9;
      for (var i = 0; i < dolls.length; i++) {
        var d = dolls[i];
        if (!d.alive) continue;
        var dx = d.x - clawX;
        var dz = d.z - clawZ;
        var dist = Math.sqrt(dx * dx + dz * dz);
        if (dist <= GRAB_RANGE && dist < bestScore) {
          best = d; bestScore = dist;
        }
      }

      if (best) {
        best.alive = false;
        setTip('夹住啦！', 'good');
        // 娃娃挂到爪子下方：跟随爪子
        attachToClaw(best);
      } else {
        setTip('没夹到，再试一次', 'bad');
      }

      // 上升
      animate(function (v) { ropeLen = v; updateClawVisual(); if (best) followClaw(best); },
        ropeLen, 0, LIFT_MS, function () {
          if (!best) {
            busy = false;
            setTip('用摇杆移动爪子，按「抓」下爪');
            return;
          }
          // 缓慢横移到出货口上方（x 和 z 都要移到出货口中心）
          setTip('搬过去…');
          var fromX = clawX, fromZ = clawZ;
          animate(function (v) {
            // v: 0 → 1 的进度
            clawX = fromX + (CHUTE_X - fromX) * v;
            clawZ = fromZ + (CHUTE_Z - fromZ) * v;
            updateClawVisual();
            followClaw(best);
          }, 0, 1, CARRY_MS, function () {
            // 到达出货口上方：张开爪子 → 娃娃自由落体
            setTip('放进去啦！', 'good');
            animate(function (v) { clawOpen = v; updateClawVisual(); }, 0, 1, OPEN_MS, function () {
              releaseDoll(best);
            });
          });
        });
    });
  }

  // 娃娃挂到爪子上（记录挂载状态）
  function attachToClaw(d) {
    d.held = true;
    followClaw(d);
  }

  // 让被夹住的娃娃跟随爪子位置
  function followClaw(d) {
    if (!d.held) return;
    var clawY = RAIL_Y - ropeLen;
    d.mesh.position.set(clawX, clawY - 0.95, clawZ);
    d.mesh.rotation.y = 0;
    d.mesh.rotation.x = 0;
    d.mesh.rotation.z = 0;
  }

  // 松开爪子 → 娃娃自由落体
  function releaseDoll(d) {
    d.held = false;
    var mesh = d.mesh;
    // 爪子已停在出货口正上方，娃娃基本垂直落下（只带很小的随机扰动和翻滚）
    falling.push({
      mesh: mesh,
      vx: (Math.random() - 0.5) * 0.18,
      vy: 0,
      vz: (Math.random() - 0.5) * 0.18,
      spinX: (Math.random() - 0.5) * 3,
      spinZ: (Math.random() - 0.5) * 3,
      name: d.name
    });
  }

  // 娃娃掉进出货口 → 计分 + 出口动画
  function onDollInChute(f) {
    // 娃娃从场景移除，改用 DOM 做出口滑出动画
    dollGroup.remove(f.mesh);
    score++; renderScore();
    if (window.KidsFX) window.KidsFX.celebrate('抓到啦！', function () {}, 1600);
    setTip('抓到' + f.name + '啦！', 'good');

    // 出口滑出动画（DOM 层，在舞台底部）
    playChuteOut(f.name);

    setTimeout(function () {
      busy = false;
      setTip('用摇杆移动爪子，按「抓」下爪');
    }, 900);
  }

  // 出口滑出动画：在舞台底部用 DOM 元素滑出
  function playChuteOut(name) {
    var item = null;
    for (var i = 0; i < DOLLS.length; i++) {
      if (DOLLS[i].name === name) { item = DOLLS[i]; break; }
    }
    if (!item) return;
    var el = document.createElement('div');
    el.className = 'drop-doll';
    var img = document.createElement('img');
    img.className = 'doll-img';
    img.src = IMG_BASE + item.img;
    img.alt = name;
    el.appendChild(img);
    // 定位在舞台左下（出货口下方）
    el.style.left = '12%';
    el.style.top = '78%';
    stage.appendChild(el);
    el.style.animation = 'dollOut .55s cubic-bezier(.2,.9,.3,1.2) forwards';
    setTimeout(function () {
      el.style.transition = 'opacity .35s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 380);
    }, 700);
  }

  // ================= 摇杆 =================
  var joyActive = false, joyId = null;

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
    joyStick.style.transform = 'translate(calc(-50% + ' + dx.toFixed(1) + 'px), calc(-50% + ' + dy.toFixed(1) + 'px))';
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

  // ================= 键盘（遥控器方向键）=================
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

  // ================= 尺寸 =================
  function resize() {
    var w = stage.clientWidth;
    var h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // ================= 启动 =================
  function boot() {
    initThree();
    resize();
    spawnDolls();
    updateClawVisual();
    renderScore();
    setTip('用摇杆移动爪子，按「抓」下爪');
    if (window.KidsFocus) {
      var els = Array.prototype.slice.call(document.querySelectorAll('.focusable'));
      var i = els.indexOf(btnDrop);
      if (i >= 0) window.KidsFocus.focus(i);
    }
    requestAnimationFrame(tick);
  }

  window.addEventListener('resize', resize);

  // 调试钩子（自动化测试用；不影响正常玩法）
  window.__claw = {
    state: function () {
      return {
        clawX: clawX, clawZ: clawZ, ropeLen: ropeLen, clawOpen: clawOpen,
        busy: busy, score: score,
        dolls: dolls.map(function (d) { return { x: d.x, z: d.z, alive: d.alive, name: d.name }; }),
        falling: falling.length
      };
    },
    // 把爪子直接放到某个娃娃正上方（测试用）
    aimAt: function (i) {
      var d = dolls[i];
      if (!d) return false;
      clawX = d.x; clawZ = d.z;
      updateClawVisual();
      return true;
    },
    // 爪指尖端相对爪心的水平距离（测试开合方向用）
    armSpread: function () {
      var out = [];
      for (var i = 0; i < clawArms.length; i++) {
        var a = clawArms[i];
        a.pivot.updateMatrixWorld(true);
        var tip = new THREE.Vector3(0, -0.72, 0);
        tip.applyMatrix4(a.pivot.matrixWorld);
        var cx = clawGroup.position.x, cz = clawGroup.position.z;
        out.push(Math.sqrt(Math.pow(tip.x - cx, 2) + Math.pow(tip.z - cz, 2)));
      }
      return out;
    },
    setOpen: function (v) { clawOpen = v; updateClawVisual(); },
    grab: grab
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
