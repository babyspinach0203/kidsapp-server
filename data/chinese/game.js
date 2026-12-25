/* 通用答题游戏引擎：随机出题 -> 若干选项 -> 判定 -> 答对播放数学庆祝特效。
   依赖：chinese/app.js（遥控器焦点）、chinese/fx.js（庆祝特效）、chinese/game.css（样式）。
   页面只需提供静态 DOM + 配置，不重建选项 DOM（避免焦点系统拿到旧列表）。 */
(function () {
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = a[i];
      a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /**
   * cfg = {
   *   bank: 题库数组，默认每项 [分组, 显示文本, 音频路径]
   *   textOf / audioOf / groupOf / keyOf: 自定义字段读取（默认取 [1]/[2]/[0]/[2]）
   *   audioBase: 音频路径前缀
   *   optsSelector / tipSelector / scoreSelector / replaySelector: DOM 选择器
   *   distractor: 'sameGroup'（默认，优先同组干扰）| 'any'
   *   optionCount: 选项数，默认按 .opt 元素个数
   *   tip / wrongTip / rightTip / cheerText: 文案（wrongTip 可为 function(所选文本, 正确文本)）
   *   scorePrefix / scoreSuffix: 计分文案
   *   autoPlayDelay / wrongDelay / celebrateDuration: 毫秒
   *   voiceHint: 答错是否播「你选的是 xxx」，默认 true；也可直接给引导句音频路径
   *   voiceHintSelectedAudio: 「你选的是」引导音（默认 ../chinese/audio/hint-selected.m4a）
   *   voiceHintSelected: 是否播引导句，默认 true
   *   selectedAudio: 是否接着读出孩子选错的那个拼音，默认 true
   *   答错只播「你选的是 / <选错的拼音>」，不教正确读音、不重播考题；
   *   想再听题目按「再听一次」。
   *   nextFocusSelector: 换题后焦点落点，默认「再听一次」按钮
   *   replayFeedback: 读音时是否让「再听一次」显示播放态，默认 true
   *   onCorrect(item): 答对回调
   * }
   */
  function start(cfg) {
    cfg = cfg || {};
    var bank = cfg.bank || [];
    var optsEl = document.querySelector(cfg.optsSelector || '#opts');
    var optEls = optsEl ? [].slice.call(optsEl.querySelectorAll('.opt')) : [];
    var tipEl = document.querySelector(cfg.tipSelector || '#tip');
    var scoreEl = document.querySelector(cfg.scoreSelector || '#score');
    var replayEl = document.querySelector(cfg.replaySelector || '#replay');
    var count = cfg.optionCount || optEls.length;
    var textOf = cfg.textOf || function (x) { return x[1]; };
    var audioOf = cfg.audioOf || function (x) { return x[2]; };
    var groupOf = cfg.groupOf || function (x) { return x[0]; };
    var keyOf = cfg.keyOf || audioOf;
    var audioEl = null, cur = null, lastKey = '', score = 0, celebrating = false;
    var currentOpts = [], playTimer = null, lastAnswerAt = 0;

    function play(src, el, noFeedback) {
      try {
        if (audioEl) { try { audioEl.pause(); } catch (e) {} }
        if (replayEl) replayEl.classList.remove('playing');
        audioEl = new Audio((cfg.audioBase || '') + src);
        // 读音时让「再听一次」呈现播放态（放大 + 黄圈），孩子看得到正在发音。
        el = el || (noFeedback || cfg.replayFeedback === false ? null : replayEl);
        if (el) {
          el.classList.add('playing');
          audioEl.onended = function () { el.classList.remove('playing'); };
          audioEl.onerror = function () { el.classList.remove('playing'); };
          // 兜底：个别 WebView 既不派发 ended 也不派发 error，避免播放态一直挂着。
          setTimeout(function () { el.classList.remove('playing'); }, 2200);
        }
        var p = audioEl.play(); if (p && p.catch) p.catch(function () {});
      } catch (e) {}
    }
    // 答错只播「你选的是 / <选错的拼音>」：明确告诉孩子刚才按的是哪个，
    // 不再教正确读音、也不重播考题；想再听题目按「再听一次」。
    // 任一段 ended 不派发时用兜底超时推进；换题或答对后立即中断。
    function playWrongVoice(selSrc, c0) {
      if (cfg.voiceHint === false) return;
      var lead = cfg.voiceHintSelected === false ? null
        : (typeof cfg.voiceHint === 'string' ? cfg.voiceHint
          : (cfg.voiceHintSelectedAudio || '../chinese/audio/hint-selected.m4a'));
      var chain = [];
      if (lead) chain.push({ src: lead, timeout: 1500, gap: 120 });
      if (cfg.selectedAudio !== false) chain.push({ src: selSrc, timeout: 1400, gap: 0 });
      var step = 0;
      var runStep = function () {
        if (celebrating || cur !== c0 || step >= chain.length) return;
        var it = chain[step++];
        try {
          if (audioEl) { try { audioEl.pause(); } catch (e) {} }
          if (replayEl) replayEl.classList.remove('playing');
          var a = new Audio((cfg.audioBase || '') + it.src);
          audioEl = a;
          var p = a.play(); if (p && p.catch) p.catch(function () {});
          var fired = false;
          var follow = function () {
            if (fired) return; fired = true;
            if (celebrating || cur !== c0) return;
            if (it.gap) setTimeout(runStep, it.gap); else runStep();
          };
          a.onended = follow;
          a.onerror = follow;                   // 某段音频缺失时仍把后面的读完
          setTimeout(follow, it.timeout);      // WebView 不派发 ended 的兜底
        } catch (e) { runStep(); }
      };
      runStep();
    }
    function setTip(text, cls) {
      if (tipEl) { tipEl.textContent = text; tipEl.className = 'tip' + (cls ? ' ' + cls : ''); }
    }
    function renderScore() {
      if (scoreEl) scoreEl.textContent = (cfg.scorePrefix || '答对 ') + score + (cfg.scoreSuffix || ' 题');
    }

    function next() {
      if (!bank.length || !optEls.length) return;
      var pool = bank.filter(function (x) { return keyOf(x) !== lastKey; });
      if (!pool.length) pool = bank;
      var target = pool[Math.floor(Math.random() * pool.length)];
      lastKey = keyOf(target); cur = target;
      var others = bank.filter(function (x) { return keyOf(x) !== keyOf(target); });
      // 干扰项优先同组（声母配声母、韵母配韵母），更有辨识度；不足再跨组补。
      var same = cfg.distractor === 'any' ? [] : others.filter(function (x) { return groupOf(x) === groupOf(target); });
      shuffle(same);
      var opts = same.slice(0, count - 1);
      if (opts.length < count - 1) {
        var rest = shuffle(others.filter(function (x) { return opts.indexOf(x) < 0 && same.indexOf(x) < 0; }));
        while (opts.length < count - 1 && rest.length) opts.push(rest.pop());
      }
      opts.push(target); shuffle(opts);
      currentOpts = opts;
      lastAnswerAt = 0;
      optEls.forEach(function (d, i) {
        d._last = 0;                 // 清掉上一题残留的去重时间戳
        if (i < opts.length) d.textContent = textOf(opts[i]);
        d.classList.remove('right', 'wrong');
      });
      setTip(cfg.tip || '听一听，选出正确答案');
      // 进入下一题：焦点落在「再听一次」，方便孩子立刻重听；随后自动读题。
      // 必须走公共焦点 API（标记为主动 focus），否则 app.js 会把它当成
      // WebView 的原生空间导航而拒绝。
      var focusEl = cfg.nextFocusSelector ? document.querySelector(cfg.nextFocusSelector) : replayEl;
      if (!focusEl) focusEl = optEls[0];
      if (window.KidsFocus) window.KidsFocus.focus(focusEl);
      else { try { focusEl.focus(); } catch (e) {} }
      clearTimeout(playTimer);
      playTimer = setTimeout(function () { if (cur === target) play(audioOf(target)); },
        cfg.autoPlayDelay == null ? 200 : cfg.autoPlayDelay);
    }

    function answer(d, o) {
      if (celebrating || !cur || !o) return;
      // 全局节流：一次确定键只判定一次。部分电视 WebView 会同时派发
      // app.js 的 els[fi].click() 与原生按钮 click，且可能落在不同卡片上，
      // 造成「选 c 却判 s / 两张卡同时响应 / 计分跳两格」。
      var now = Date.now();
      if (now - lastAnswerAt < 260) return;
      lastAnswerAt = now;
      // 单卡片去重：部分 WebView 在 app.js 转发 click 之外还会再派发一次原生 click。
      if (d._last && now - d._last < 180) return;
      d._last = now;
      if (keyOf(o) === keyOf(cur)) {
        celebrating = true;
        d.classList.add('right');
        score++; renderScore();
        setTip(cfg.rightTip || '答对啦！', 'good');
        if (cfg.onCorrect) cfg.onCorrect(o);
        // 悬浮学习窗里答题时，把答对事件上报给原生层累计进度。
        if (window.KidsOverlay && window.KidsOverlay.onCorrect) {
          try { window.KidsOverlay.onCorrect(); } catch (e) {}
        }
        var done = function () {
          celebrating = false; d.classList.remove('right'); next();
        };
        if (window.KidsFX) {
          window.KidsFX.celebrate(cfg.cheerText || '太棒了！', done, cfg.celebrateDuration || 2400);
        } else {
          setTimeout(done, 1200);
        }
      } else {
        d.classList.add('wrong');
        var selText = textOf(o), rightText = textOf(cur), c0 = cur;
        var msg;
        if (typeof cfg.wrongTip === 'function') msg = cfg.wrongTip(selText, rightText, o, c0);
        else if (cfg.wrongTip) msg = cfg.wrongTip;
        else msg = '答错啦！你选的是 ' + selText;
        setTip(msg, 'bad');
        // 不再高亮正确答案：答错只告诉孩子「你选的是哪个」，答案由自己再听再辨。
        var wd = cfg.wrongDelay == null ? 3400 : cfg.wrongDelay;
        setTimeout(function () {
          d.classList.remove('wrong');
          if (!celebrating && cur === c0) setTip(cfg.tip || '听一听，选出正确答案');
        }, wd);
        if (cfg.voiceHint !== false) playWrongVoice(audioOf(o), c0);
      }
    }

    optEls.forEach(function (d, i) {
      d.addEventListener('click', function () { answer(d, currentOpts[i]); });
    });
    if (replayEl) {
      replayEl.addEventListener('click', function () {
        if (cur && !celebrating) play(audioOf(cur));
        replayEl.classList.add('pressed');
        setTimeout(function () { replayEl.classList.remove('pressed'); }, 260);
      });
    }
    renderScore();
    // app.js 的 DOMContentLoaded 监听先注册，先完成 .focusable 扫描；这里再出第一题。
    var boot = function () { next(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
    return { next: next, score: function () { return score; } };
  }

  window.KidsGame = { start: start };
})();
