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
  var GRAB_RANGE_MIN = 0.55;   // 判定半径下限：爪子越偏，越难夹住（见 grab 里的判定）
  var DROP_MS = 620;           // 下爪耗时
  var LIFT_MS = 620;           // 上升耗时
  var CARRY_MS = 1200;         // 横移到出货口的耗时（缓慢）
  var OPEN_MS = 320;           // 张开爪子耗时
  var CLOSE_MS = 220;          // 闭合爪子耗时（夹取瞬间）
  var OPEN_ANGLE = 0.62;       // 完全张开时爪指外张角度（弧度）
  var GRAVITY = 22;            // 自由落体重力加速度（世界单位/s²）

  var stage = document.getElementById('stage');
  var scoreEl = document.getElementById('score');   // 顶栏已移除，可能为 null
  var joystick = document.getElementById('joystick');
  var joyStick = document.getElementById('joyStick');
  var grabBtn = document.getElementById('grabBtn');
  var viewStrip = document.getElementById('viewStrip');

  // ---- Three.js 对象 ----
  var renderer, scene, camera, canvas;
  var clawGroup, clawHead, clawArms = [], ropeMesh;
  var dollGroup;
  var chuteMesh;
  var marker;

  // 四面墙的贴花材质（装饰模式要替换它们的 map）
  var wallDecalMats = { back: null, left: null, right: null, front: null };
  // 每面墙的默认贴花纹理（用户清空自定义后回退到它）
  var wallDefaultTex = { back: null, left: null, right: null, front: null };

  // ---- 状态 ----
  var clawX = 0, clawZ = 0;    // 爪子水平位置（世界坐标）
  var ropeLen = 0;             // 缆绳长度（世界单位，0 = 收到顶）
  var clawOpen = 1;            // 爪子张开程度 0（闭合）~ 1（张开）；移动时保持张开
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

  // ---- 相机视角 ----
  // 'high'：俯视（看得清前后纵深）
  // 'front'：平视（像站在机器前面看）
  // 'low'：仰视（人蹲下往上看，相机在箱外下方隔着玻璃仰视整个箱子）
  var camView = 'high';
  var CAM_VIEW_ORDER = ['high', 'front', 'low'];
  var CAM_VIEWS = {
    high:  { pos: [0, BOX_H * 1.10, BOX_D * 1.95], look: [0, BOX_H * 0.30, 0], fov: 42 },
    front: { pos: [0, BOX_H * 0.72, BOX_D * 2.65], look: [0, BOX_H * 0.42, 0], fov: 40 },
    low:   { pos: [0, -BOX_H * 0.62, BOX_D * 2.15], look: [0, BOX_H * 0.55, 0], fov: 46 }
  };
  // 相机当前实际状态（用于平滑过渡）
  var camPos = new THREE.Vector3();
  var camLook = new THREE.Vector3();
  var camFov = 42;
  var camTarget = null;      // 目标视角 {pos, look, fov}
  var camLerp = 1;           // 0 → 1 的过渡进度，1 表示已到位
  var CAM_LERP_MS = 520;     // 视角切换过渡时长

  function applyCameraView() {
    var v = CAM_VIEWS[camView] || CAM_VIEWS.high;
    camPos.set(v.pos[0], v.pos[1], v.pos[2]);
    camLook.set(v.look[0], v.look[1], v.look[2]);
    camFov = v.fov;
    camTarget = null;
    camLerp = 1;
    camera.position.copy(camPos);
    camera.fov = camFov;
    camera.lookAt(camLook);
    camera.updateProjectionMatrix();
  }
  function setCameraView(name) {
    if (!CAM_VIEWS[name]) return;
    camView = name;
    var v = CAM_VIEWS[name];
    // 目标视角：从当前相机状态平滑过渡过去
    camTarget = {
      pos: new THREE.Vector3(v.pos[0], v.pos[1], v.pos[2]),
      look: new THREE.Vector3(v.look[0], v.look[1], v.look[2]),
      fov: v.fov
    };
    camLerp = 0;
  }
  // 每帧推进视角过渡（缓入缓出）
  function updateCamera(dt) {
    if (!camTarget || camLerp >= 1) return;
    camLerp = Math.min(1, camLerp + dt * 1000 / CAM_LERP_MS);
    var k = camLerp;
    var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;   // easeInOutQuad
    camPos.lerp(camTarget.pos, e);
    camLook.lerp(camTarget.look, e);
    camFov = camFov + (camTarget.fov - camFov) * e;
    camera.position.copy(camPos);
    camera.fov = camFov;
    camera.lookAt(camLook);
    camera.updateProjectionMatrix();
    if (camLerp >= 1) camTarget = null;
  }
  // 沿视角序列上下移动：dir = +1 往下一个（更仰），-1 往上一个（更俯）
  function stepCameraView(dir) {
    var i = CAM_VIEW_ORDER.indexOf(camView);
    if (i < 0) i = 0;
    var n = i + dir;
    if (n < 0) n = 0;
    if (n > CAM_VIEW_ORDER.length - 1) n = CAM_VIEW_ORDER.length - 1;
    if (n !== i) setCameraView(CAM_VIEW_ORDER[n]);
  }

  // 提示条已移除（文案会挡住画面），保留空实现避免改动调用点
  function setTip() {}
  function renderScore() { if (scoreEl) scoreEl.textContent = '抓到 ' + score + ' 个'; }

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
    applyCameraView();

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

    // 贴花纹理：默认是空纹理（全透明），用户涂了格子才会出现图案
    var decalTex = makeEmptyTexture();

    // 后壁
    var backMat = new THREE.MeshStandardMaterial({
      color: 0x6f86d6, roughness: 0.95, metalness: 0.0,
      transparent: true, opacity: 0.55, side: THREE.DoubleSide
    });
    var back = new THREE.Mesh(new THREE.PlaneGeometry(BOX_W, BOX_H), backMat);
    back.position.set(0, BOX_H / 2, -BOX_D / 2);
    scene.add(back);

    // 后壁贴花（半透明，贴在后壁前面一点点，避免 z-fighting）
    var backDecalMat = new THREE.MeshBasicMaterial({
      map: decalTex, transparent: true, opacity: 0.55,
      depthWrite: false, side: THREE.DoubleSide
    });
    var backDecal = new THREE.Mesh(new THREE.PlaneGeometry(BOX_W, BOX_H), backDecalMat);
    backDecal.position.set(0, BOX_H / 2, -BOX_D / 2 + 0.02);
    scene.add(backDecal);
    wallDecalMats.back = backDecalMat;
    wallDefaultTex.back = decalTex;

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

    // 左右侧壁贴花（贴在玻璃内侧一点点）
    // 注意：左右墙各自独立材质，否则给一面墙换纹理会同时影响另一面
    var leftDecalMat = new THREE.MeshBasicMaterial({
      map: decalTex, transparent: true, opacity: 0.42,
      depthWrite: false, side: THREE.DoubleSide
    });
    var leftDecal = new THREE.Mesh(new THREE.PlaneGeometry(BOX_D, BOX_H), leftDecalMat);
    leftDecal.rotation.y = Math.PI / 2;
    leftDecal.position.set(-BOX_W / 2 + 0.02, BOX_H / 2, 0);
    scene.add(leftDecal);
    wallDecalMats.left = leftDecalMat;
    wallDefaultTex.left = decalTex;

    var rightDecalMat = new THREE.MeshBasicMaterial({
      map: decalTex, transparent: true, opacity: 0.42,
      depthWrite: false, side: THREE.DoubleSide
    });
    var rightDecal = new THREE.Mesh(new THREE.PlaneGeometry(BOX_D, BOX_H), rightDecalMat);
    rightDecal.rotation.y = -Math.PI / 2;
    rightDecal.position.set(BOX_W / 2 - 0.02, BOX_H / 2, 0);
    scene.add(rightDecal);
    wallDecalMats.right = rightDecalMat;
    wallDefaultTex.right = decalTex;

    // 正面墙（靠镜头那一面）：默认空纹理，用户涂了格子才出现图案
    var frontDecalMat = new THREE.MeshBasicMaterial({
      map: makeEmptyTexture(), transparent: true, opacity: 0.5,
      depthWrite: false, side: THREE.DoubleSide
    });
    var frontDecal = new THREE.Mesh(new THREE.PlaneGeometry(BOX_W, BOX_H), frontDecalMat);
    frontDecal.position.set(0, BOX_H / 2, BOX_D / 2 - 0.02);
    scene.add(frontDecal);
    wallDecalMats.front = frontDecalMat;
    wallDefaultTex.front = frontDecalMat.map;

    // 顶部导轨已移除（原来是一横一纵两根深色方条，俯视时像个黑色十字）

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

    // 落点指示圈：贴在箱底，跟着爪子水平位置走
    var markerMat = new THREE.MeshBasicMaterial({
      color: 0xffe066, transparent: true, opacity: 0.5,
      side: THREE.DoubleSide, depthWrite: false
    });
    marker = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 32), markerMat);
    marker.rotation.x = -Math.PI / 2;
    marker.position.set(0, 0.06, 0);
    scene.add(marker);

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
    // 爪身也做成「尖朝下」的倒锥：ConeGeometry 尖端默认 +Y，翻 180° 后尖端朝下
    clawHead.rotation.x = Math.PI;
    clawHead.position.y = -0.31;
    clawHead.castShadow = true;
    clawGroup.add(clawHead);

    // 4 个爪指（绕 Y 轴 90° 分布）：弧形钩，从爪身向外鼓出再向内收
    var armMat = new THREE.MeshStandardMaterial({
      color: 0xffb020, roughness: 0.4, metalness: 0.5
    });
    // 弧形爪指的中心线（pivot 本地坐标，y 向下为负）：
    // 起点在爪身底部附近，先向外鼓出，再向内收，尖端朝内下方。
    var armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.00, 0.00, 0),
      new THREE.Vector3(0.30, -0.22, 0),
      new THREE.Vector3(0.40, -0.52, 0),
      new THREE.Vector3(0.26, -0.80, 0),
      new THREE.Vector3(0.06, -0.98, 0)
    ]);
    // 沿曲线做「上粗下细」的管状爪指：用 TubeGeometry 半径固定，
    // 再靠缩放做不出渐变，所以改用分段圆柱拼出锥度（每段半径递减）。
    var ARM_SEG = 14;
    for (var i = 0; i < 4; i++) {
      var pivot = new THREE.Group();
      pivot.rotation.order = 'YXZ';
      pivot.rotation.y = (i / 4) * Math.PI * 2;

      var prev = armCurve.getPoint(0);
      for (var s = 1; s <= ARM_SEG; s++) {
        var t = s / ARM_SEG;
        var cur = armCurve.getPoint(t);
        var r0 = 0.115 * (1 - t * 0.72);   // 根部粗、尖端细
        var r1 = 0.115 * (1 - (s / ARM_SEG) * 0.72);
        var seg = new THREE.Mesh(
          new THREE.CylinderGeometry(r1, r0, prev.distanceTo(cur), 8),
          armMat
        );
        seg.castShadow = true;
        // 把圆柱从 prev 指向 cur
        seg.position.copy(prev).add(cur).multiplyScalar(0.5);
        seg.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          cur.clone().sub(prev).normalize()
        );
        pivot.add(seg);
        prev = cur;
      }
      // 尖端小球，收口更圆润
      var tipBall = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), armMat);
      tipBall.position.copy(armCurve.getPoint(1));
      tipBall.castShadow = true;
      pivot.add(tipBall);

      clawGroup.add(pivot);
      clawArms.push({ pivot: pivot, arm: null });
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

    // 落点指示圈：贴在箱底，标出爪子正下方会抓到哪
    if (marker) {
      marker.position.set(clawX, 0.06, clawZ);
      // 爪子越低，圈越亮（越接近抓取）
      var near = 1 - Math.min(1, ropeLen / (RAIL_Y - 0.9));
      marker.material.opacity = 0.35 + near * 0.5;
    }

    // 爪指开合：张开时绕 pivot 顶部向外倾斜
    var openAngle = clawOpen * OPEN_ANGLE;   // 弧度
    for (var i = 0; i < clawArms.length; i++) {
      var a = clawArms[i];
      // 绕本地 X 轴向外张开（pivot 已绕 Y 旋转到各自方位）
      a.pivot.rotation.x = -openAngle;
      a.pivot.position.y = -0.30;   // 挂在爪身底部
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
    updateCamera(dt);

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
    // 下爪过程中爪子保持张开，夹取瞬间才闭合
    clawOpen = 1;
    updateClawVisual();
    setTip('下爪啦…');

    // 爪子最多下到「箱底 + 一点」
    var maxDrop = RAIL_Y - 0.9;

    animate(function (v) { ropeLen = v; updateClawVisual(); }, ropeLen, maxDrop, DROP_MS, function () {
      // 夹取瞬间闭合爪子（从张开 1 → 闭合 0），闭合动画结束后再判定
      animate(function (v) { clawOpen = v; updateClawVisual(); }, 1, 0, CLOSE_MS, function () {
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

        // 夹住概率：正中时必中，越偏越容易滑掉（GRAB_RANGE_MIN 处降到 0）
        if (best) {
          var k = 1 - (bestScore - GRAB_RANGE_MIN) / (GRAB_RANGE - GRAB_RANGE_MIN);
          k = Math.max(0, Math.min(1, k));
          if (Math.random() > k) best = null;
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
              // 没夹到：爪子重新张开，回到可移动状态
              animate(function (v) { clawOpen = v; updateClawVisual(); }, 0, 1, OPEN_MS, null);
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
    // 娃娃中心不能低于「站在底板上」的高度，否则夹取瞬间会穿进底板
    var restY = DOLL_SIZE / 2 * d.mesh.scale.x;
    d.mesh.position.set(clawX, Math.max(restY, clawY - 0.95), clawZ);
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
      // 抓完一轮：爪子重新张开，准备下一次移动
      animate(function (v) { clawOpen = v; updateClawVisual(); }, 0, 1, OPEN_MS, null);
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
    // 摇杆「往上推」= 爪子往「里」（远离镜头，-z）走。
    // 屏幕坐标 dy 向上为负，所以这里取 +dy：上推 → joyZ 为负 → clawZ 减小 → 靠后（里）。
    joyZ = dy / maxR;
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

  // 摇杆只负责移动爪子，不再承担「点击中心 = 抓」的功能
  // （抓取统一走右侧圆形「抓」按钮，见下方 grabBtn 绑定）

  // 左侧边框窄条：上下滑动切换视角
  if (viewStrip) {
    var stripActive = false, stripId = null, stripLastY = 0;
    viewStrip.addEventListener('pointerdown', function (e) {
      stripActive = true; stripId = e.pointerId; stripLastY = e.clientY;
      try { viewStrip.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    viewStrip.addEventListener('pointermove', function (e) {
      if (!stripActive || e.pointerId !== stripId) return;
      var dy = e.clientY - stripLastY;
      if (Math.abs(dy) >= 24) {
        // 往下滑 = 视角更仰（蹲下往上看）；往上滑 = 视角更俯
        stepCameraView(dy > 0 ? 1 : -1);
        stripLastY = e.clientY;
      }
      e.preventDefault();
    });
    function stripEnd(e) {
      if (!stripActive || (e.pointerId !== undefined && e.pointerId !== stripId)) return;
      stripActive = false; stripId = null;
    }
    viewStrip.addEventListener('pointerup', stripEnd);
    viewStrip.addEventListener('pointercancel', stripEnd);
  }

  // ================= 键盘（遥控器方向键）=================
  // 焦点在摇杆上时：方向键移动爪子、确认键抓取。
  // 注意这里只 preventDefault、不 stopPropagation —— 事件继续冒泡给
  // chinese/app.js 的焦点系统，它只有一个 .focusable（摇杆），方向键
  // 找不到别的目标会原地不动；但按「上」时 pos.r === 0 会触发 handoff
  // → clearFocus() → 摇杆 blur，焦点交还给 WebView 原生焦点系统，
  // 这样遥控器就能从摇杆走出去、到达顶部原生按钮。
  // 焦点一旦不在摇杆上，本函数直接 return，方向键完全交给 app.js。
  window.addEventListener('keydown', function (e) {
    if (document.activeElement !== joystick) return;
    var k = e.key || '', kc = e.keyCode || 0;
    if (k === 'ArrowLeft' || kc === 37) {
      e.preventDefault(); keyX = -1;
    } else if (k === 'ArrowRight' || kc === 39) {
      e.preventDefault(); keyX = 1;
    } else if (k === 'ArrowUp' || kc === 38) {
      // 上 = 往「里」（远离镜头，-z）
      e.preventDefault(); keyZ = -1;
    } else if (k === 'ArrowDown' || kc === 40) {
      // 下 = 往「外」（靠近镜头，+z）
      e.preventDefault(); keyZ = 1;
    } else if (k === 'Enter' || kc === 13 || k === ' ' || k === 'Spacebar' || kc === 32) {
      // 遥控器确认键 / 空格 = 抓（原「抓！」按钮已移除，改由键盘触发）
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) grab();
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
  // 焦点离开摇杆（app.js 的 handoff / clearFocus 会 blur 它）时，
  // 立刻清掉方向键状态，避免爪子「粘住」继续走。
  joystick.addEventListener('blur', function () {
    keyX = 0; keyZ = 0;
  });

  // 抓取入口：摇杆中心点击（见上方 pointerup）+ 右侧圆形「抓」按钮
  if (grabBtn) {
    // 按下即抓（pointerdown 比 click 更跟手）。
    // 注意：不能再监听 click —— 触屏/鼠标按下会同时触发 pointerdown 和 click，
    // 而 grab() 是异步的（busy 在动画结束后才复位），两次调用会重复下爪。
    // 遥控器确认键由 app.js 的焦点系统派发 click，所以只在「非指针来源」时补一次。
    var btnPointerDown = false;
    grabBtn.addEventListener('pointerdown', function (e) {
      btnPointerDown = true;
      e.preventDefault();
      grabBtn.classList.add('pressed');
      grab();
    });
    function releaseBtn() { grabBtn.classList.remove('pressed'); }
    grabBtn.addEventListener('pointerup', releaseBtn);
    grabBtn.addEventListener('pointercancel', releaseBtn);
    grabBtn.addEventListener('pointerleave', releaseBtn);
    // 遥控器确认键 / 键盘 Enter：app.js 的焦点系统会派发 click（没有 pointerdown 前置）
    grabBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (btnPointerDown) { btnPointerDown = false; return; }
      grab();
    });
  }

  // ================= 装饰（墙面贴花） =================
  // 图案在独立游戏 draw.html（墙面绘图）里摆放（位置/大小/颜色/填充都可调），
  // 数据存 localStorage 的 kidsapp.claw.decor.v2，这里只负责按数据渲染成纹理。
  // 数据模型：{ back: [ {id, shape, x, y, r, color, fill, strokeW, alpha, rot}, ... ], ... }
  //   x / y 为 0~1 归一化坐标（相对墙面宽高，原点左上角）
  //   r 为相对墙高的半径比例；strokeW 为相对墙高的线宽比例
  //   alpha 为透明度 0~1（缺省 1）；rot 为旋转角度（度，缺省 0）
  var DECOR_KEY = 'kidsapp.claw.decor.v2';
  var DECOR_KEY_V1 = 'kidsapp.claw.decor.v1';
  var DECOR_SHAPES = ['star', 'ring', 'dot', 'heart', 'triangle', 'flower',
    'square', 'diamond', 'cross', 'moon', 'cloud', 'note'];
  // 每面墙的宽高比（用于把归一化坐标映射到纹理画布）
  var WALL_ASPECT = {
    back:  BOX_W / BOX_H,   // 10 : 7
    front: BOX_W / BOX_H,
    left:  BOX_D / BOX_H,   // 7 : 7
    right: BOX_D / BOX_H
  };
  var decorData = loadDecor();

  function loadDecor() {
    var out = { back: [], left: [], right: [], front: [] };
    try {
      var raw = localStorage.getItem(DECOR_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (var w in out) {
            if (Array.isArray(parsed[w])) out[w] = parsed[w];
          }
        }
        return out;
      }
      // 兼容旧版 v1（{ wall: { cellIndex: color } }）：转成新模型
      var raw1 = localStorage.getItem(DECOR_KEY_V1);
      if (raw1) {
        var p1 = JSON.parse(raw1);
        if (p1 && typeof p1 === 'object') {
          var cols = 8, rows = 6;
          for (var w1 in out) {
            var cells = p1[w1];
            if (!cells || typeof cells !== 'object') continue;
            for (var k in cells) {
              if (!cells[k]) continue;
              var idx = Number(k);
              if (isNaN(idx)) continue;
              out[w1].push({
                id: 'm' + idx,
                shape: DECOR_SHAPES[Math.abs(idx * 7) % DECOR_SHAPES.length],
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

  // 画一个形状（与 draw.js 的 drawShape 完全一致）
  // rot 为旋转角度（度），alpha 为透明度 0~1
  function drawDecorShape(g, shape, cx, cy, r, color, fill, strokeW, rot, alpha) {
    g.save();
    g.translate(cx, cy);
    if (rot) g.rotate(rot * Math.PI / 180);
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
      g.fillStyle = col;
      for (var f = 0; f < 5; f++) {
        var fa = -Math.PI / 2 + f * Math.PI * 2 / 5;
        g.beginPath();
        g.arc(Math.cos(fa) * r * 0.52, Math.sin(fa) * r * 0.52, r * 0.42, 0, Math.PI * 2);
        g.fill();
      }
      g.beginPath();
      g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      g.fillStyle = hexToRgba('#FFFFFF', (typeof alpha === 'number' ? alpha : 1) * 0.85);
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
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.arc(r * 0.42, -r * 0.16, r * 0.86, 0, Math.PI * 2, true);
      g.closePath();
      if (fill) { g.fillStyle = col; g.fill('evenodd'); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
    } else if (shape === 'cloud') {
      g.beginPath();
      g.arc(-r * 0.42, r * 0.1, r * 0.46, 0, Math.PI * 2);
      g.arc(0, -r * 0.22, r * 0.56, 0, Math.PI * 2);
      g.arc(r * 0.46, r * 0.12, r * 0.44, 0, Math.PI * 2);
      g.rect(-r * 0.42, r * 0.1, r * 0.88, r * 0.46);
      if (fill) { g.fillStyle = col; g.fill(); }
      else { g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); }
    } else if (shape === 'note') {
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

  // 把某面墙的自定义数据画成纹理（透明底 + 彩色形状）
  function makeDecorTexture(wall) {
    var aspect = WALL_ASPECT[wall] || 1;
    var H = 512;
    var W = Math.round(H * aspect);
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);

    var arr = decorData[wall] || [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it || typeof it.x !== 'number' || typeof it.y !== 'number') continue;
      drawDecorShape(g, it.shape, it.x * W, it.y * H, it.r * H,
        it.color, it.fill !== false, it.strokeW,
        it.rot || 0, it.alpha === undefined ? 1 : it.alpha);
    }

    var tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  // 空纹理：全透明，什么都不画。
  // 默认状态下墙面就是空的（透明），只有用户涂了格子才出现图案。
  function makeEmptyTexture() {
    var cv = document.createElement('canvas');
    cv.width = 8; cv.height = 8;
    var g = cv.getContext('2d');
    g.clearRect(0, 0, 8, 8);
    var tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // 把某面墙的纹理应用到材质上（无自定义数据时用空纹理 = 墙面透明）
  function applyWallTexture(wall) {
    var mat = wallDecalMats[wall];
    if (!mat) return;
    var arr = decorData[wall] || [];
    var hasAny = arr.length > 0;
    if (mat.map && mat.map !== wallDefaultTex[wall] && mat.map.dispose) {
      try { mat.map.dispose(); } catch (e) {}
    }
    mat.map = hasAny ? makeDecorTexture(wall) : wallDefaultTex[wall];
    mat.needsUpdate = true;
  }

  // 启动时把已保存的自定义贴花应用到四面墙
  function applyAllDecor() {
    for (var w in wallDecalMats) applyWallTexture(w);
  }

  // 从绘图游戏返回时刷新：WebView 若走页面缓存（bfcache）不会重新执行 boot，
  // 这里重新读一次 localStorage 并重绘四面墙纹理，保证绘图结果立刻生效。
  function reloadDecor() {
    decorData = loadDecor();
    applyAllDecor();
  }
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) reloadDecor();   // 仅页面缓存恢复时刷新，首次加载由 boot 负责
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') reloadDecor();
  });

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
    // 初始视角直接到位，不做过渡
    applyCameraView();
    applyAllDecor();
    setTip('用摇杆移动爪子，按「抓」下爪');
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
        // 弧形爪指的尖端在 pivot 本地 (0.06, -0.98, 0)
        var tip = new THREE.Vector3(0.06, -0.98, 0);
        tip.applyMatrix4(a.pivot.matrixWorld);
        var cx = clawGroup.position.x, cz = clawGroup.position.z;
        out.push(Math.sqrt(Math.pow(tip.x - cx, 2) + Math.pow(tip.z - cz, 2)));
      }
      return out;
    },
    setOpen: function (v) { clawOpen = v; updateClawVisual(); },
    // 把爪子移到某个娃娃旁边指定偏移处（测试「越偏越难夹」用）
    aimOffset: function (i, dx, dz) {
      var d = dolls[i];
      if (!d) return false;
      clawX = d.x + (dx || 0); clawZ = d.z + (dz || 0);
      updateClawVisual();
      return true;
    },
    grab: grab
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
