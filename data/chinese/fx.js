/* 共用庆祝特效：与 math/practice.html（算数练习答对时）完全同一套
   —— canvas 彩带粒子 + 「太棒了！」弹字 + 上行音阶音效。
   用法：KidsFX.celebrate('太棒了！', doneCallback); */
(function () {
  var cv = null, ctx = null, cheerEl = null, parts = [], raf = null, last = 0;
  var COLORS = ['#FF5252', '#FFD740', '#69F0AE', '#40C4FF', '#E040FB',
                '#FF6E40', '#B2FF59', '#FFFFFF'];

  function injectStyle() {
    if (document.getElementById('kidsfx-style')) return;
    var st = document.createElement('style');
    st.id = 'kidsfx-style';
    st.textContent =
      '#fx{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:50}' +
      '#cheer{position:fixed;left:0;top:0;width:100%;height:100%;display:none;' +
      'align-items:center;justify-content:center;z-index:60;pointer-events:none;' +
      'font-size:16vh;font-weight:900;color:#FFC107;' +
      'text-shadow:0 0 24px #FFEB3B,0 0 52px #FF9800}' +
      '#cheer.go{display:flex;animation:kidsfxPop .5s ease-out both}' +
      '@keyframes kidsfxPop{0%{transform:scale(.2) rotate(-12deg);opacity:0}' +
      '60%{transform:scale(1.25) rotate(8deg);opacity:1}' +
      '100%{transform:scale(1.05) rotate(0);opacity:1}}';
    document.head.appendChild(st);
  }

  function ensure() {
    if (cv) return;
    injectStyle();
    cv = document.createElement('canvas');
    cv.id = 'fx';
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    cheerEl = document.createElement('div');
    cheerEl.id = 'cheer';
    document.body.appendChild(cheerEl);
    window.addEventListener('resize', resize);
    resize();
  }
  function resize() { if (cv) { cv.width = window.innerWidth; cv.height = window.innerHeight; } }

  function burst() {
    var cx = window.innerWidth / 2, cy = window.innerHeight / 2;
    for (var i = 0; i < 180; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 200 + Math.random() * 650;
      var max = 1.1 + Math.random() * 1.0;
      parts.push({
        x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        size: 6 + Math.random() * 13,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14,
        life: max, max: max, g: 500 + Math.random() * 500,
        shape: Math.floor(Math.random() * 3)
      });
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); }
  }

  function loop(now) {
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i]; p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.vy += p.g * dt; p.vx *= 0.992; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      ctx.globalAlpha = Math.min(1, p.life / (p.max * 0.6));
      ctx.fillStyle = p.color; ctx.strokeStyle = p.color;
      if (p.shape === 0) {
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size / 2, 0, 6.28); ctx.fill();
      } else if (p.shape === 1) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6); ctx.restore();
      } else {
        ctx.lineWidth = p.size * 0.35; ctx.lineCap = 'round'; ctx.beginPath();
        var dx = Math.cos(p.rot) * p.size, dy = Math.sin(p.rot) * p.size;
        ctx.moveTo(p.x - dx, p.y - dy); ctx.lineTo(p.x + dx, p.y + dy); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (parts.length) { raf = requestAnimationFrame(loop); } else { raf = null; }
  }

  var actx = null;
  function playCheer() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      var t0 = actx.currentTime;
      var seq = [[523.25, 0], [659.25, 0.11], [783.99, 0.22], [1046.5, 0.33], [1567.98, 0.46]];
      seq.forEach(function (s) {
        var o = actx.createOscillator(), g = actx.createGain(), t = t0 + s[1];
        o.type = 'triangle'; o.frequency.value = s[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.6);
      });
    } catch (e) {}
  }

  /** 播放庆祝特效；duration 毫秒后调用 done。 */
  function celebrate(text, done, duration) {
    ensure();
    cheerEl.textContent = text || '太棒了！';
    cheerEl.style.display = 'flex';
    cheerEl.classList.remove('go');
    void cheerEl.offsetWidth;          // 强制重排，重播动画
    cheerEl.classList.add('go');
    playCheer();
    burst();
    setTimeout(function () {
      cheerEl.classList.remove('go');
      cheerEl.style.display = 'none';
      if (done) done();
    }, duration || 2400);
  }

  window.KidsFX = { celebrate: celebrate, burst: burst };
})();
