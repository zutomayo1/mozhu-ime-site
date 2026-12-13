/* 墨竹输入法 · 官网交互
 * 无依赖。输入演示不是动画：按键直接交给 engine.js（客户端引擎的浏览器移植），
 * 候选由 lexicon.js 里的真实词条算出；屏幕键盘的起落与真实按键同步。
 * 皮肤色值与 src/tip/candidate_window.cpp 一致，设置清单来自 settings-data.js。
 */
(function () {
  "use strict";

  var M = window.Mozhu;
  var DATA = window.MOZHU_DATA;
  var SETTINGS = window.MOZHU_SETTINGS;

  /* ------------------------------------------------------------- helpers */
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }
  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }
  function setText(node, text) {
    if (node) node.textContent = text;
  }
  function show(node, on) {
    if (node) node.hidden = !on;
  }
  function formatCount(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function whenVisible(node, callback) {
    if (!("IntersectionObserver" in window)) {
      callback(true);
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) { callback(entry.isIntersecting); });
    }, { threshold: 0.05 });
    observer.observe(node);
  }
  function hexToRgb(hex) {
    var match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return match ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] : [47, 124, 246];
  }
  function mixHex(a, b, ratio) {
    var from = hexToRgb(a);
    var to = hexToRgb(b);
    return "#" + [0, 1, 2].map(function (index) {
      var value = Math.round(from[index] + (to[index] - from[index]) * ratio);
      return value.toString(16).padStart(2, "0");
    }).join("");
  }

  /* -------------------------------------------------------------- engine */
  var lexicon = null;

  function getLexicon() {
    if (lexicon === null && M && DATA) {
      try {
        lexicon = new M.Lexicon(DATA);
      } catch (error) {
        lexicon = false;
      }
    }
    return lexicon || null;
  }

  function createEngine(config, storageKey) {
    var source = getLexicon();
    if (!M || !source) return null;
    var user = null;
    if (storageKey) {
      try {
        user = new M.UserDictionary(storageKey);
      } catch (error) {
        user = null;
      }
    }
    return new M.Engine({ lexicon: source, user: user, config: config || {} });
  }

  /* ------------------------------------------------------------ keyboard */
  var KEY_ROWS = [
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"]
  ];
  var keyNodes = {};

  function buildKeyboard(host) {
    if (!host) return;
    KEY_ROWS.forEach(function (row) {
      var line = document.createElement("div");
      line.className = "krow";
      row.forEach(function (name) {
        var key = document.createElement("span");
        key.className = "key";
        key.setAttribute("data-key", name);
        key.textContent = name.toUpperCase();
        line.appendChild(key);
        keyNodes[name] = key;
      });
      host.appendChild(line);
    });
    var spaceRow = document.createElement("div");
    spaceRow.className = "krow";
    var space = document.createElement("span");
    space.className = "key key-space";
    space.setAttribute("data-key", " ");
    space.textContent = "空格";
    spaceRow.appendChild(space);
    host.appendChild(spaceRow);
    keyNodes[" "] = space;
  }

  function pressKey(name) {
    var node = keyNodes[name];
    if (!node) return;
    node.classList.add("is-down", "is-lit");
    clearTimeout(node._down);
    clearTimeout(node._lit);
    node._down = setTimeout(function () { node.classList.remove("is-down"); }, 130);
    node._lit = setTimeout(function () { node.classList.remove("is-lit"); }, 620);
  }

  /* ------------------------------------------------------------ surfaces */
  function createSurface(name, engine, elements) {
    return {
      name: name,
      engine: engine,
      session: engine ? new M.Session(engine) : null,
      text: "",
      els: elements,
      onCommit: null,
      beforeInput: null
    };
  }

  function stateLabel(surface) {
    var session = surface.session;
    var parts = [session.chinese ? "中" : "英"];
    parts.push(session.doubleMode() ? "双拼" : "全拼");
    parts.push(surface.engine.config.traditional ? "繁体" : "简体");
    return parts.join(" · ");
  }

  function renderSurface(surface) {
    var session = surface.session;
    if (!session) return;
    var display = session.display();
    var els = surface.els;

    setText(els.out, surface.text);
    if (els.line) els.line.setAttribute("data-empty", display ? "0" : "1");
    setText(els.comp, display);
    setText(els.py, display);

    // 自动演示：组字完整时显示对应代码的客户端真实截图。
    var shotCode = surface.shotCode || null;
    var useShot = !!(els.shot && shotCode && session.code === shotCode);
    if (els.shot) {
      if (useShot && els.shot.getAttribute("data-code") !== shotCode) {
        els.shot.src = HERO_SHOTS[shotCode];
        els.shot.setAttribute("data-code", shotCode);
      }
      show(els.shot, useShot);
    }
    show(els.cand, !useShot && !!(session.code || session.raw));

    var row = els.row;
    row.textContent = "";
    session.candidates.forEach(function (candidate, index) {
      var item = document.createElement("button");
      item.type = "button";
      item.className = "cand-item" + (index === 0 ? " is-active" : "");
      item.setAttribute("data-index", String(index));
      var number = document.createElement("span");
      number.className = "n";
      number.textContent = String(index + 1);
      var text = document.createElement("span");
      text.className = "t";
      text.textContent = surface.engine.outputText(candidate);
      item.appendChild(number);
      item.appendChild(text);
      row.appendChild(item);
    });

    setText(els.page, session.page + 1 + " / " + session.pageCount());
    setText(els.state, stateLabel(surface));

    if (els.code) {
      setText(els.code, (session.doubleMode() ? session.raw : session.code) || "—");
      setText(els.split, display || "—");
      setText(els.total, String(session.total));
      setText(els.pageno, session.page + 1 + " / " + session.pageCount());
    }
  }

  function applyResult(surface, result) {
    if (!result) return;
    if (result.commit) {
      surface.text += result.commit;
      if (surface.onCommit) surface.onCommit(result.commit);
    }
    renderSurface(surface);
  }

  function routeKey(surface, key, shift) {
    var session = surface.session;
    if (!session) return null;
    if (/^[a-z]$/i.test(key)) return session.onLetter(key.toLowerCase());
    if (/^[0-9]$/.test(key)) return session.onDigit(Number(key));
    if (key === " ") return session.onSpace();
    if (key === "Backspace") return session.onBackspace();
    if (key === "Enter") return session.onEnter();
    if (key === "Escape") return session.onEscape();
    if (key === "-" || key === "PageUp") return session.onPage(-1);
    if (key === "=" || key === "PageDown") return session.onPage(1);
    if (key.length === 1) return session.onPunctuation(key, !!shift);
    return null;
  }

  function feed(surface, key, shift) {
    if (surface === hero) pressKey(key.length === 1 ? key.toLowerCase() : key);
    return routeKey(surface, key, shift);
  }

  function bindCandidates(surface) {
    surface.els.row.addEventListener("click", function (event) {
      var item = event.target.closest ? event.target.closest(".cand-item") : null;
      if (!item || !surface.session) return;
      if (surface.beforeInput) surface.beforeInput();
      applyResult(surface, surface.session.selectCandidate(Number(item.getAttribute("data-index"))));
    });
  }

  /* ---------------------------------------------------------------- hero */
  var heroStage = $("[data-hero-stage]") || $("[data-scene]");
  var labStage = $("[data-lab-stage]");
  var hero = null;
  var lab = null;
  var preferred = "hero";

  var demo = { timer: 0, stopped: false, restart: null, visible: true };

  // 自动演示用的客户端真实截图（tests/window_preview.cpp 渲染）。
  var HERO_SHOTS = {
    nihao: "shots/cand-nihao.png",
    shurufa: "shots/cand-shurufa.png"
  };

  var DEMO_STEPS = [
    { type: "nihao" }, { key: " " },
    { key: "," },
    { type: "shurufa" }, { key: " " },
    { wait: 1900 },
    { reset: true }
  ];

  function stopDemo(showRestart) {
    demo.stopped = true;
    if (demo.timer) clearTimeout(demo.timer);
    demo.timer = 0;
    if (showRestart && demo.restart) show(demo.restart, true);
  }

  function stopDemoForInput() {
    if (demo.stopped || !hero) return;
    stopDemo(true);
  }

  function resetHeroForTyping() {
    if (demo.stopped || !hero) return;
    stopDemo(true);
    hero.session = new M.Session(hero.engine);
    hero.text = "";
    hero.shotCode = null;
    renderSurface(hero);
  }

  function isTypingKey(key) {
    return key.length === 1 || key === "Backspace" || key === "Enter" ||
      key === "Escape" || key === "PageUp" || key === "PageDown";
  }

  function runDemo(index) {
    if (demo.stopped || !hero || !hero.session) return;
    if (!demo.visible) {
      demo.timer = setTimeout(function () { runDemo(index); }, 600);
      return;
    }
    var step = DEMO_STEPS[index % DEMO_STEPS.length];

    if (step.type) {
      hero.shotCode = HERO_SHOTS[step.type] ? step.type : null;
      var chars = step.type.split("");
      var cursor = 0;
      var typeNext = function () {
        if (demo.stopped) return;
        if (cursor >= chars.length) {
          demo.timer = setTimeout(function () { runDemo(index + 1); }, 300);
          return;
        }
        var character = chars[cursor];
        cursor += 1;
        applyResult(hero, feed(hero, character, false));
        demo.timer = setTimeout(typeNext, 150);
      };
      typeNext();
      return;
    }

    if (step.key) {
      applyResult(hero, feed(hero, step.key, false));
      demo.timer = setTimeout(function () { runDemo(index + 1); }, 460);
      return;
    }

    if (step.reset) {
      hero.shotCode = null;
      hero.text = "";
      hero.session = new M.Session(hero.engine);
      renderSurface(hero);
      demo.timer = setTimeout(function () { runDemo(index + 1); }, 520);
      return;
    }

    demo.timer = setTimeout(function () { runDemo(index + 1); }, step.wait || 400);
  }

  function initHero() {
    buildKeyboard($("[data-keyboard]"));
    var engine = createEngine({ learning: false }, null);
    hero = createSurface("hero", engine, {
      shot: $("[data-hero-shot]"),
      out: $("[data-hero-text]"),
      comp: $("[data-hero-comp]"),
      cand: $("[data-hero-cand]"),
      py: $("[data-hero-py]"),
      row: $("[data-hero-row]"),
      page: $("[data-hero-page]"),
      state: $("[data-hero-state]")
    });
    hero.beforeInput = stopDemoForInput;
    hero.shotCode = null;
    demo.restart = $("[data-demo-restart]");

    var state = $("[data-lexicon-state]");
    if (engine && DATA && DATA.stats) {
      setText(state, "演示词库 " + formatCount(DATA.stats.shipped) + " / " + formatCount(DATA.stats.entries) + " 条");
    }

    renderSurface(hero);
    if (!engine) return;
    bindCandidates(hero);

    if (heroStage) {
      heroStage.addEventListener("mousedown", function () { preferred = "hero"; });
      whenVisible(heroStage, function (visible) { demo.visible = visible; });
    }
    if (demo.restart) {
      demo.restart.addEventListener("click", function () {
        demo.stopped = false;
        show(demo.restart, false);
        hero.text = "";
        hero.session = new M.Session(hero.engine);
        renderSurface(hero);
        runDemo(0);
      });
    }
    demo.timer = setTimeout(function () { runDemo(0); }, 800);
  }

  /* ---------------------------------------------------------- 3D scene */
  function initScene() {
    var scene = $("[data-scene]");
    var inner = $("[data-scene-inner]");
    if (!scene || !inner) return;

    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var target = { rx: 12, ry: -10 };
    var current = { rx: 12, ry: -10 };
    var running = false;

    var apply = function () {
      inner.style.setProperty("--rx", current.rx.toFixed(2) + "deg");
      inner.style.setProperty("--ry", current.ry.toFixed(2) + "deg");
    };
    var step = function () {
      current.rx += (target.rx - current.rx) * 0.12;
      current.ry += (target.ry - current.ry) * 0.12;
      apply();
      if (Math.abs(target.rx - current.rx) > 0.02 || Math.abs(target.ry - current.ry) > 0.02) {
        requestAnimationFrame(step);
      } else {
        running = false;
      }
    };
    var kick = function () {
      if (running) return;
      running = true;
      requestAnimationFrame(step);
    };

    if (!reduce) {
      window.addEventListener("mousemove", function (event) {
        var x = (event.clientX / window.innerWidth) * 2 - 1;
        var y = (event.clientY / window.innerHeight) * 2 - 1;
        target.ry = -10 + x * 9;
        target.rx = 12 - y * 6;
        kick();
      }, { passive: true });

      window.addEventListener("scroll", function () {
        var ratio = Math.min(1, window.scrollY / 700);
        inner.style.setProperty("--sy", (-ratio * 40).toFixed(1) + "px");
      }, { passive: true });
    }

    apply();
  }

  /* --------------------------------------------------------------- stats */
  function initStats() {
    if (!("IntersectionObserver" in window)) return;
    $$("[data-count]").forEach(function (node) {
      var target = Number(node.getAttribute("data-count"));
      var first = node.firstChild;
      if (!target || !first || first.nodeType !== 3) return;
      var original = first.nodeValue;
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.disconnect();
          var start = performance.now();
          var frame = function (now) {
            var progress = Math.min(1, (now - start) / 1100);
            var eased = 1 - Math.pow(1 - progress, 3);
            first.nodeValue = String(Math.round(target * eased));
            if (progress < 1) requestAnimationFrame(frame);
            else first.nodeValue = original;
          };
          requestAnimationFrame(frame);
        });
      }, { threshold: 0.4 });
      observer.observe(node);
    });
  }

  /* -------------------------------------------------------- bento minis */
  function initCloud() {
    var host = $("[data-cloud]");
    if (!host) return;
    var words = ["你好", "输入法", "今天", "明天", "工作", "学习", "时间", "中国", "世界", "墨竹", "我们", "一起", "下午", "谢谢"];
    words.forEach(function (word, index) {
      var chip = document.createElement("span");
      chip.textContent = word;
      chip.style.left = (index % 7) * 13.5 + "%";
      chip.style.top = (index < 7 ? 4 : 66) + (index % 3) * 16 + "px";
      chip.style.setProperty("--d", -(index * 0.8) + "s");
      host.appendChild(chip);
    });
  }

  function initSentence() {
    var host = $("[data-sentence]");
    var engine = createEngine({ learning: false }, null);
    if (!host || !engine) return;

    var py = document.createElement("div");
    py.className = "py";
    var out = document.createElement("div");
    out.className = "out";
    host.appendChild(py);
    host.appendChild(out);

    var code = "jintiantianqihenhao";
    var session = new M.Session(engine);
    var index = 0;
    var ticks = 0;
    var visible = { on: true };
    whenVisible(host, function (value) { visible.on = value; });

    setInterval(function () {
      if (!visible.on) return;
      ticks += 1;
      if (index < code.length) {
        session.onLetter(code.charAt(index));
        index += 1;
      } else if (ticks > code.length + 16) {
        session = new M.Session(engine);
        index = 0;
        ticks = 0;
      }
      setText(py, session.display());
      var first = session.candidates[0];
      setText(out, first ? engine.outputText(first) : "");
    }, 120);
  }

  function initFuzzyLoop() {
    var host = $("[data-fuzzy-loop]");
    if (!host) return;
    var labels = ["zh = z", "ch = c", "sh = s", "n = l", "in = ing", "en = eng"];
    var nodes = labels.map(function (label) {
      var chip = document.createElement("span");
      chip.textContent = label;
      host.appendChild(chip);
      return chip;
    });
    var cursor = 0;
    var visible = { on: true };
    whenVisible(host, function (value) { visible.on = value; });
    var paint = function () {
      nodes.forEach(function (node, index) {
        node.classList.toggle("on", index === cursor || index === (cursor + 1) % nodes.length);
      });
    };
    paint();
    setInterval(function () {
      if (!visible.on) return;
      cursor = (cursor + 1) % nodes.length;
      paint();
    }, 900);
  }

  function initPair() {
    var host = $("[data-pair]");
    if (!host) return;
    var pairs = [["n", "i", "ni"], ["h", "c", "hao"], ["x", "i", "xi"], ["f", "a", "fa"]];
    var cursor = 0;
    var visible = { on: true };
    whenVisible(host, function (value) { visible.on = value; });
    var draw = function () {
      host.textContent = "";
      var pair = pairs[cursor];
      [pair[0], pair[1]].forEach(function (letter) {
        var key = document.createElement("span");
        key.className = "k";
        key.textContent = letter;
        host.appendChild(key);
      });
      var arrow = document.createElement("span");
      arrow.className = "arrow";
      arrow.textContent = "→";
      host.appendChild(arrow);
      var syllable = document.createElement("span");
      syllable.className = "syll";
      syllable.textContent = pair[2];
      host.appendChild(syllable);
      var note = document.createElement("span");
      note.className = "panel-note";
      note.textContent = "小鹤";
      host.appendChild(note);
    };
    draw();
    setInterval(function () {
      if (!visible.on) return;
      cursor = (cursor + 1) % pairs.length;
      draw();
    }, 1600);
  }

  function initSpecial() {
    var host = $("[data-special]");
    var engine = createEngine({ learning: false }, null);
    if (!host || !engine) return;

    var rows = ["rq", "sj", "xq", "sz2026", "dw1km", "fh"].map(function (code) {
      var session = new M.Session(engine);
      code.split("").forEach(function (character) {
        if (/[0-9]/.test(character)) session.onDigit(Number(character));
        else session.onLetter(character);
      });
      var first = session.candidates[0];
      return { code: code, text: first ? engine.outputText(first) : "—" };
    });

    var offset = 0;
    var visible = { on: true };
    whenVisible(host, function (value) { visible.on = value; });
    var draw = function () {
      host.textContent = "";
      for (var i = 0; i < 3; i += 1) {
        var row = rows[(offset + i) % rows.length];
        var line = document.createElement("div");
        var code = document.createElement("code");
        code.textContent = row.code;
        var result = document.createElement("span");
        result.className = "res";
        result.textContent = row.text;
        line.appendChild(code);
        line.appendChild(result);
        host.appendChild(line);
      }
    };
    draw();
    setInterval(function () {
      if (!visible.on) return;
      offset = (offset + 1) % rows.length;
      draw();
    }, 1900);
  }

  function initRank() {
    var host = $("[data-rank]");
    if (!host) return;
    var order = ["输入法", "输入发", "输入"];
    var visible = { on: true };
    whenVisible(host, function (value) { visible.on = value; });
    var draw = function (flash) {
      host.textContent = "";
      order.forEach(function (word, index) {
        var row = document.createElement("div");
        if (index === flash) row.className = "up";
        var left = document.createElement("span");
        left.textContent = (index + 1) + "　" + word;
        var right = document.createElement("span");
        right.textContent = index === flash ? "↑" : "";
        row.appendChild(left);
        row.appendChild(right);
        host.appendChild(row);
      });
    };
    draw(-1);
    setInterval(function () {
      if (!visible.on) return;
      var last = order.pop();
      order.unshift(last);
      draw(0);
    }, 2300);
  }

  function initDots(skins) {
    var host = $("[data-dots]");
    if (!host) return;
    skins.forEach(function (skin) {
      var dot = document.createElement("i");
      dot.style.background = skin.accent;
      host.appendChild(dot);
    });
  }

  /* ----------------------------------------------------------------- lab */
  var FUZZY = [
    ["zh_z", "zh = z"], ["ch_c", "ch = c"], ["sh_s", "sh = s"], ["n_l", "n = l"], ["r_l", "r = l"],
    ["in_ing", "in = ing"], ["en_eng", "en = eng"], ["an_ang", "an = ang"],
    ["ian_iang", "ian = iang"], ["uan_uang", "uan = uang"]
  ];

  var sampleToken = 0;

  function initLab() {
    if (!labStage) return;
    var engine = createEngine({}, "mozhu-site-lab");
    lab = createSurface("lab", engine, {
      line: $(".chat-line", labStage),
      out: $("[data-lab-out]"),
      comp: $("[data-lab-comp]"),
      cand: $("[data-lab-cand]"),
      py: $("[data-lab-py]"),
      row: $("[data-lab-row]"),
      page: $("[data-lab-page]"),
      state: $("[data-lab-state]"),
      code: $("[data-lab-code]"),
      split: $("[data-lab-split]"),
      total: $("[data-lab-total]"),
      pageno: $("[data-lab-pageno]")
    });
    if (!engine) return;

    var suggestions = null;
    try {
      suggestions = new M.Suggestions("mozhu-site-bigrams");
    } catch (error) {
      suggestions = null;
    }
    var lastCommit = "";
    var suggestBox = $("[data-lab-suggests]");

    var renderSuggests = function (words) {
      if (!suggestBox) return;
      suggestBox.textContent = "";
      if (!words || !words.length) {
        show(suggestBox, false);
        return;
      }
      var label = document.createElement("span");
      label.textContent = "下一个词";
      suggestBox.appendChild(label);
      words.forEach(function (word) {
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = word;
        button.addEventListener("click", function () {
          if (suggestions && lastCommit) suggestions.record(lastCommit, word);
          lastCommit = word;
          lab.text += word;
          renderSurface(lab);
          renderSuggests(suggestions ? suggestions.after(word, 3) : []);
        });
        suggestBox.appendChild(button);
      });
      show(suggestBox, true);
    };

    lab.onCommit = function (commit) {
      if (suggestions && lastCommit) suggestions.record(lastCommit, commit);
      lastCommit = commit;
      renderSuggests(suggestions ? suggestions.after(commit, 3) : []);
    };

    bindCandidates(lab);
    labStage.addEventListener("mousedown", function () { preferred = "lab"; });

    var updateConfig = function (partial, keepCode) {
      lab.engine.setConfig(partial);
      if (keepCode && lab.session) {
        lab.session.config = lab.engine.config;
        lab.session.refresh();
      } else {
        lab.session = new M.Session(lab.engine);
      }
      renderSurface(lab);
    };

    var modeSeg = $("[data-lab-mode]");
    if (modeSeg) {
      modeSeg.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-value]");
        if (!button) return;
        var value = button.getAttribute("data-value");
        $$("button", modeSeg).forEach(function (node) {
          node.classList.toggle("is-on", node === button);
        });
        if (value === "full") {
          updateConfig({ input_mode: "full" }, false);
        } else {
          updateConfig({ input_mode: "double", shuangpin_scheme: value }, false);
        }
      });
    }

    var scriptSeg = $("[data-lab-script]");
    if (scriptSeg) {
      scriptSeg.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-value]");
        if (!button) return;
        $$("button", scriptSeg).forEach(function (node) {
          node.classList.toggle("is-on", node === button);
        });
        updateConfig({ traditional: button.getAttribute("data-value") === "1" }, true);
      });
    }

    var fuzzyBox = $("[data-lab-fuzzy]");
    if (fuzzyBox) {
      FUZZY.forEach(function (pair) {
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip is-on";
        chip.setAttribute("data-fuzzy", pair[0]);
        chip.textContent = pair[1];
        fuzzyBox.appendChild(chip);
      });
      fuzzyBox.addEventListener("click", function (event) {
        var chip = event.target.closest("[data-fuzzy]");
        if (!chip) return;
        var key = chip.getAttribute("data-fuzzy");
        var next = !lab.engine.config.fuzzy[key];
        chip.classList.toggle("is-on", next);
        var fuzzy = {};
        Object.keys(lab.engine.config.fuzzy).forEach(function (name) {
          fuzzy[name] = lab.engine.config.fuzzy[name];
        });
        fuzzy[key] = next;
        updateConfig({ fuzzy: fuzzy }, true);
      });
    }

    $$("[data-sample]").forEach(function (button) {
      button.addEventListener("click", function () {
        var code = button.getAttribute("data-sample") || "";
        sampleToken += 1;
        var token = sampleToken;
        lab.session = new M.Session(lab.engine);
        renderSurface(lab);
        var chars = code.split("");
        var cursor = 0;
        var step = function () {
          if (token !== sampleToken) return;
          if (cursor < chars.length) {
            var character = chars[cursor];
            cursor += 1;
            applyResult(lab, routeKey(lab, character, false));
            setTimeout(step, 90);
            return;
          }
          setTimeout(function () {
            if (token !== sampleToken) return;
            applyResult(lab, routeKey(lab, " ", false));
          }, 420);
        };
        step();
      });
    });

    renderSurface(lab);
  }

  /* --------------------------------------------------------------- skins */
  var SKINS = [
    { id: "default", name: "默认", bg: "#ffffff", text: "#1f2329", sec: "#8a9099", hl: "#e8f0fe", hlText: "#1a73e8", border: "rgba(0, 0, 0, 0.09)", accent: "#1a73e8" },
    { id: "sakura", name: "樱花", bg: "#fff1f6", text: "#5a2a3c", sec: "#b87c92", hl: "#ffddea", hlText: "#d63c78", border: "#d63c78", accent: "#d63c78" },
    { id: "midnight", name: "午夜", bg: "#121c33", text: "#e6eeff", sec: "#8da4c8", hl: "#1d2e52", hlText: "#7fb4ff", border: "#7fb4ff", accent: "#7fb4ff" },
    { id: "bamboo", name: "竹青", bg: "#f0f7ec", text: "#2c3b26", sec: "#6f8a63", hl: "#dfefd4", hlText: "#3f7d3a", border: "#4f8f4a", accent: "#3f7d3a" },
    { id: "aurora", name: "极光", bg: "#f4f1ff", text: "#2b2350", sec: "#7b6f9e", hl: "#ede8ff", hlText: "#7c5cff", border: "#ded4ff", accent: "#7c5cff" },
    { id: "coffee", name: "咖啡", bg: "#f8f2e9", text: "#3b2a20", sec: "#8f7564", hl: "#f1e5d7", hlText: "#a9714b", border: "#e6d6c4", accent: "#a9714b" },
    { id: "ocean", name: "海盐", bg: "#eef8fa", text: "#12343b", sec: "#5f8790", hl: "#ddf2f6", hlText: "#1d8fa8", border: "#c7e6ec", accent: "#1d8fa8" },
    { id: "graphite", name: "石墨", bg: "#f2f3f5", text: "#20242b", sec: "#6f7885", hl: "#e6e8ec", hlText: "#4a5568", border: "#dadee4", accent: "#4a5568" },
    { id: "moyu", name: "墨玉", bg: "#f2f7f5", text: "#16241f", sec: "#5f7a70", hl: "#1f8a70", hlText: "#c9e3d8", border: "#c9e3d8", accent: "#1f8a70" },
    { id: "mushan", name: "暮山", bg: "#eef0fa", text: "#232a4a", sec: "#6b7398", hl: "#4a5ec9", hlText: "#d2d8f2", border: "#d2d8f2", accent: "#4a5ec9" },
    { id: "chenwu", name: "晨雾", bg: "#f4f6f6", text: "#26312f", sec: "#6d7d79", hl: "#5a8a80", hlText: "#d6e0dd", border: "#d6e0dd", accent: "#5a8a80" },
    { id: "qingning", name: "青柠", bg: "#f7fbef", text: "#2c3a16", sec: "#74875a", hl: "#6aa32c", hlText: "#dcebc0", border: "#dcebc0", accent: "#6aa32c" },
    { id: "yinhe", name: "银河", bg: "#eef0f8", text: "#1c2038", sec: "#6a7192", hl: "#5b6cff", hlText: "#d4d9f0", border: "#d4d9f0", accent: "#5b6cff" },
    { id: "xuanzhi", name: "宣纸", bg: "#faf6ec", text: "#3a332a", sec: "#8a7f6e", hl: "#b07a3c", hlText: "#eadfc9", border: "#eadfc9", accent: "#b07a3c" }
  ];

  var PAGE_THEME = { accent: "#2f7cf6", accent2: "#7c5cff", accent3: "#19c39c" };

  function applySkin(node, skin) {
    node.style.setProperty("--c-bg", skin.bg);
    node.style.setProperty("--c-text", skin.text);
    node.style.setProperty("--c-sec", skin.sec);
    node.style.setProperty("--c-hl", skin.hl);
    node.style.setProperty("--c-hl-text", skin.hlText);
    node.style.setProperty("--c-border", skin.border);
    node.style.setProperty("--c-accent", skin.accent);
  }

  function applyPageTheme(skin) {
    var root = document.documentElement;
    if (!skin || skin.id === "default") {
      root.style.setProperty("--accent", PAGE_THEME.accent);
      root.style.setProperty("--accent-rgb", hexToRgb(PAGE_THEME.accent).join(", "));
      root.style.setProperty("--accent-2", PAGE_THEME.accent2);
      root.style.setProperty("--accent-3", PAGE_THEME.accent3);
      root.style.setProperty("--accent-soft", "#e8f0ff");
      return;
    }
    root.style.setProperty("--accent", skin.accent);
    root.style.setProperty("--accent-rgb", hexToRgb(skin.accent).join(", "));
    root.style.setProperty("--accent-2", mixHex(skin.accent, "#7c5cff", 0.4));
    root.style.setProperty("--accent-3", mixHex(skin.accent, "#19c39c", 0.55));
    root.style.setProperty("--accent-soft", mixHex(skin.accent, "#ffffff", 0.86));
  }

  var KNOBS = {
    highlight: [["0", "底色"], ["1", "描边"], ["2", "下划线"], ["3", "竖条"]],
    radius: [["0", "0 px"], ["13", "13 px"], ["30", "30 px"]],
    font: [["12", "12 px"], ["16", "16 px"], ["24", "24 px"]]
  };

  function initSkins() {
    var grid = $("[data-skin-grid]");
    var shot = $("[data-studio-shot]");
    if (!grid || !shot) return;

    var state = { skin: "default", vertical: false };
    var nameLabel = $("[data-skin-name]");
    var heroCand = $("[data-hero-cand]");

    var sync = function () {
      var skin = SKINS.filter(function (item) { return item.id === state.skin; })[0] || SKINS[0];
      var file = "shots/skin-" + skin.id + (state.vertical ? "-vertical" : "") + ".png";
      if (shot.getAttribute("data-src") !== file) {
        shot.src = file;
        shot.setAttribute("data-src", file);
        shot.alt = skin.name + "皮肤候选窗" + (state.vertical ? "（竖排）" : "") + "，客户端真实截图";
      }
      if (heroCand) applySkin(heroCand, skin);
      setText(nameLabel, skin.name);
      $$(".mini", grid).forEach(function (node) {
        node.classList.toggle("is-on", node.getAttribute("data-skin") === state.skin);
      });
    };

    SKINS.forEach(function (skin) {
      var mini = document.createElement("button");
      mini.type = "button";
      mini.className = "mini";
      mini.setAttribute("data-skin", skin.id);

      var image = document.createElement("img");
      image.src = "shots/skin-" + skin.id + ".png";
      image.alt = skin.name + "皮肤候选窗，客户端真实截图";
      image.loading = "lazy";

      var label = document.createElement("span");
      label.className = "mini-name";
      label.textContent = skin.name;

      mini.appendChild(image);
      mini.appendChild(label);
      grid.appendChild(mini);
    });

    grid.addEventListener("click", function (event) {
      var mini = event.target.closest("[data-skin]");
      if (!mini) return;
      state.skin = mini.getAttribute("data-skin");
      applyPageTheme(SKINS.filter(function (item) { return item.id === state.skin; })[0]);
      sync();
    });

    var directionSeg = $("[data-studio-seg=\"direction\"]");
    if (directionSeg) {
      directionSeg.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-value]");
        if (!button) return;
        $$("button", directionSeg).forEach(function (node) {
          node.classList.toggle("is-on", node === button);
        });
        state.vertical = button.getAttribute("data-value") === "1";
        sync();
      });
    }

    $$("[data-knobs]").forEach(function (host) {
      var kind = host.getAttribute("data-knobs");
      (KNOBS[kind] || []).forEach(function (pair) {
        var image = document.createElement("img");
        image.src = "shots/knob-" + kind + "-" + pair[0] + ".png";
        image.alt = kind + " " + pair[1] + " 真实截图";
        image.title = pair[1];
        image.style.borderRadius = (kind === "radius" ? pair[0] : "13") + "px";
        image.loading = "lazy";
        host.appendChild(image);
      });
    });

    var exportButton = $("#exportTheme");
    var exportBox = $("[data-theme-json]");
    if (exportButton && exportBox) {
      exportButton.addEventListener("click", function () {
        exportBox.textContent = JSON.stringify({
          skin: state.skin,
          candidate_vertical: state.vertical
        }, null, 2);
        show(exportBox, true);
      });
    }

    var resetButton = $("#resetTheme");
    if (resetButton) {
      resetButton.addEventListener("click", function () {
        state.skin = "default";
        state.vertical = false;
        applyPageTheme(null);
        if (directionSeg) {
          $$("button", directionSeg).forEach(function (node) {
            node.classList.toggle("is-on", node.getAttribute("data-value") === "0");
          });
        }
        sync();
      });
    }

    initDots(SKINS);
    sync();
  }

  /* ------------------------------------------------------------ settings */
  var TYPE_NAMES = {
    toggle: "开关",
    seg: "选择",
    select: "下拉",
    range: "滑块",
    step: "步进",
    stepper: "步进",
    number: "数字",
    color: "颜色",
    act: "操作",
    input: "文本",
    textarea: "文本",
    text: "文本"
  };

  function formatValue(row) {
    if (row.type === "act") return "—";
    var value = row.value;
    if (value === undefined || value === null) return "—";
    if (row.type === "toggle") return value ? "开" : "关";
    if (row.type === "color") return value === "" ? "跟随皮肤" : String(value);
    if (row.options && row.options.length) {
      var hit = row.options.filter(function (option) {
        return String(option.value) === String(value);
      })[0];
      if (hit) return hit.label;
    }
    if (row.type === "range" || row.type === "step" || row.type === "stepper" || row.type === "number") {
      return row.range ? value + "（" + row.range[0] + "–" + row.range[1] + "）" : String(value);
    }
    return value === "" ? "—" : String(value);
  }

  function initSettings() {
    var tabs = $("[data-settings-tabs]");
    var body = $("#settingsContent");
    var search = $("#settingsSearch");
    var note = $("[data-settings-note]");
    var counter = $("[data-settings-count]");
    if (!tabs || !body) return;

    if (!SETTINGS || !SETTINGS.rows || !SETTINGS.rows.length) {
      setText(note, "设置清单未加载。");
      return;
    }

    var pages = SETTINGS.pages;
    var rows = SETTINGS.rows;
    var active = pages[0].id;
    var query = "";

    setText(counter, String(rows.length));

    pages.forEach(function (page) {
      var count = rows.filter(function (row) { return row.page === page.id; }).length;
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-tab", page.id);
      button.setAttribute("role", "tab");
      button.textContent = page.name;
      var badge = document.createElement("span");
      badge.className = "count";
      badge.textContent = String(count);
      button.appendChild(badge);
      tabs.appendChild(button);
    });

    var render = function () {
      var keyword = query.trim().toLowerCase();
      var list = rows.filter(function (row) {
        if (keyword) {
          return (row.label + " " + row.hint + " " + row.key).toLowerCase().indexOf(keyword) >= 0;
        }
        return row.page === active;
      });

      $$("button", tabs).forEach(function (node) {
        var on = node.getAttribute("data-tab") === active;
        node.classList.toggle("is-on", on);
        node.setAttribute("aria-selected", on ? "true" : "false");
      });

      if (keyword) {
        setText(note, "搜索「" + query.trim() + "」：在七个设置页里命中 " + list.length + " 项");
      } else {
        var page = pages.filter(function (item) { return item.id === active; })[0];
        setText(note, page.name + "：" + page.note + "（共 " + list.length + " 项）");
      }

      body.textContent = "";
      if (!list.length) {
        var empty = document.createElement("tr");
        var cell = document.createElement("td");
        cell.className = "empty";
        cell.colSpan = 4;
        cell.textContent = "没有匹配的设置项";
        empty.appendChild(cell);
        body.appendChild(empty);
        return;
      }

      list.forEach(function (row) {
        var tr = document.createElement("tr");

        var nameCell = document.createElement("td");
        var name = document.createElement("span");
        name.className = "name";
        name.textContent = row.label;
        var key = document.createElement("span");
        key.className = "key";
        key.textContent = row.key;
        nameCell.appendChild(name);
        nameCell.appendChild(key);

        var hintCell = document.createElement("td");
        hintCell.className = "hint";
        hintCell.textContent = row.hint || "—";

        var typeCell = document.createElement("td");
        typeCell.className = "type";
        typeCell.textContent = TYPE_NAMES[row.type] || row.type;

        var valueCell = document.createElement("td");
        valueCell.className = "val";
        valueCell.textContent = formatValue(row);

        tr.appendChild(nameCell);
        tr.appendChild(hintCell);
        tr.appendChild(typeCell);
        tr.appendChild(valueCell);
        body.appendChild(tr);
      });
    };

    tabs.addEventListener("click", function (event) {
      var button = event.target.closest("button[data-tab]");
      if (!button) return;
      active = button.getAttribute("data-tab");
      query = "";
      if (search) search.value = "";
      render();
    });

    if (search) {
      search.addEventListener("input", function () {
        query = search.value || "";
        render();
      });
    }

    render();
  }

  /* ----------------------------------------------------------- keyboard */
  function pickSurface() {
    if (!hero) return lab;
    if (!lab) return hero;
    var height = window.innerHeight;
    var middle = height / 2;
    var heroRect = heroStage.getBoundingClientRect();
    var labRect = labStage.getBoundingClientRect();
    var heroVisible = heroRect.bottom > 0 && heroRect.top < height;
    var labVisible = labRect.bottom > 0 && labRect.top < height;
    if (preferred === "lab" && labVisible) return lab;
    if (preferred === "hero" && heroVisible) return hero;
    if (labRect.top <= middle && labRect.bottom >= middle) return lab;
    if (heroRect.top <= middle && heroRect.bottom >= middle) return hero;
    if (heroVisible) return hero;
    return labVisible ? lab : hero;
  }

  document.addEventListener("keydown", function (event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    var target = event.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" || target.isContentEditable)) return;

    var surface = pickSurface();
    if (!surface || !surface.session) return;

    if (surface === hero && isTypingKey(event.key)) resetHeroForTyping();

    var result = feed(surface, event.key, event.shiftKey);
    if (!result || !result.eaten) return;

    event.preventDefault();
    applyResult(surface, result);
  });

  /* --------------------------------------------------------------- shell */
  function initNav() {
    var toggle = $("#navToggle");
    var nav = $("#siteNav");
    if (!toggle || !nav) return;
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    $$("a", nav).forEach(function (link) {
      link.addEventListener("click", function () {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  function copyText(text, button) {
    var done = function () {
      var original = button.textContent;
      button.textContent = "已复制";
      setTimeout(function () { button.textContent = original; }, 1600);
    };
    var fallback = function () {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        done();
      } catch (error) {
        /* 复制失败时保持原样 */
      }
      document.body.removeChild(area);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  function initCopy() {
    var hash = $("#copyHash");
    var command = $("#copyCommand");
    if (hash) {
      hash.addEventListener("click", function () {
        var source = $("[data-release-sha]");
        if (source) copyText(source.textContent.trim(), hash);
      });
    }
    if (command) {
      command.addEventListener("click", function () {
        var source = $("[data-command]");
        if (source) copyText(source.textContent.trim(), command);
      });
    }
  }

  function initSpotlight() {
    document.addEventListener("mousemove", function (event) {
      var card = event.target.closest ? event.target.closest(".card") : null;
      if (!card) return;
      var rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", (event.clientX - rect.left) + "px");
      card.style.setProperty("--my", (event.clientY - rect.top) + "px");
    }, { passive: true });
  }

  function initReveal() {
    if (!("IntersectionObserver" in window)) return;
    var nodes = $$(".head, .stage-hint, .stats, .steps li, .card, .lab, .skin-wall, .studio, " +
      ".settings-panel, .tech, .download, .log-item, .faq, .footer-inner");
    if (!nodes.length) return;
    nodes.forEach(function (node, index) {
      node.classList.add("reveal");
      node.style.setProperty("--d", ((index % 3) * 70) + "ms");
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var node = entry.target;
        node.classList.add("is-in");
        observer.unobserve(node);
        setTimeout(function () {
          node.classList.remove("reveal", "is-in");
          node.style.removeProperty("--d");
        }, 900);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    nodes.forEach(function (node) { observer.observe(node); });
  }

  function init() {
    initReveal();
    initNav();
    initCopy();
    initSpotlight();
    initHero();
    initScene();
    initStats();
    initCloud();
    initSentence();
    initFuzzyLoop();
    initPair();
    initSpecial();
    initRank();
    initLab();
    initSkins();
    initSettings();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
