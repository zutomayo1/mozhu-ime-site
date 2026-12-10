(function () {
  "use strict";

  var root = document.documentElement;
  var header = document.querySelector("[data-header]");
  var nav = document.querySelector(".nav");
  var menuToggle = document.querySelector("[data-menu-toggle]");
  var themeToggle = document.querySelector("[data-theme-toggle]");
  var toast = document.querySelector("[data-toast]");
  var toastTimer = null;

  function setTheme(theme, persist) {
    var next = theme === "dark" ? "dark" : "light";
    root.dataset.theme = next;
    if (persist) {
      try {
        localStorage.setItem("mozhu-theme", next);
      } catch (error) {
        /* localStorage can be unavailable in private modes. */
      }
    }
    if (themeToggle) {
      themeToggle.setAttribute("aria-label", next === "dark" ? "切换浅色模式" : "切换深色模式");
      themeToggle.setAttribute("title", next === "dark" ? "切换浅色模式" : "切换深色模式");
    }
    var meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = next === "dark" ? "#070b13" : "#f4f7fb";
  }

  setTheme(root.dataset.theme || "light", false);

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      setTheme(root.dataset.theme === "dark" ? "light" : "dark", true);
    });
  }

  function closeMenu() {
    if (!nav) return;
    nav.classList.remove("nav-open");
    if (menuToggle) {
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "打开导航菜单");
    }
  }

  if (menuToggle && nav) {
    menuToggle.addEventListener("click", function () {
      var open = nav.classList.toggle("nav-open");
      menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
      menuToggle.setAttribute("aria-label", open ? "关闭导航菜单" : "打开导航菜单");
    });

    nav.addEventListener("click", function (event) {
      if (event.target.closest("a")) closeMenu();
    });

    document.addEventListener("click", function (event) {
      if (!nav.classList.contains("nav-open")) return;
      if (!header || !header.contains(event.target)) closeMenu();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeMenu();
    });
  }

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toast.classList.remove("is-visible");
    }, 2200);
  }

  function copyText(value) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value);
    }
    return new Promise(function (resolve, reject) {
      var input = document.createElement("textarea");
      input.value = value;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      try {
        var ok = document.execCommand("copy");
        if (ok) resolve();
        else reject(new Error("copy command was rejected"));
      } catch (error) {
        reject(error);
      } finally {
        input.remove();
      }
    });
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 1) return "—";
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "") + " MB";
    }
    if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  function setReleaseText(selector, value) {
    if (!value) return;
    document.querySelectorAll(selector).forEach(function (element) {
      element.textContent = value;
    });
  }

  function applyRelease(release, link) {
    setReleaseText("[data-release-version]", release.version);
    setReleaseText("[data-release-size]", formatSize(link.size));
    setReleaseText("[data-release-date]", release.released);

    document.querySelectorAll("[data-release-date]").forEach(function (element) {
      if (element.tagName === "TIME") element.dateTime = release.released;
    });

    var sha = document.querySelector("[data-release-sha]");
    if (sha) {
      sha.textContent = link.sha256;
      sha.setAttribute("title", link.sha256);
    }

    document.querySelectorAll("[data-download-link]").forEach(function (anchor) {
      anchor.href = link.url;
    });
  }

  function isValidRelease(release) {
    if (!release || typeof release !== "object") return false;
    if (!/^\d+\.\d+\.\d+$/.test(String(release.version || ""))) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(release.released || ""))) return false;
    if (typeof release.notes !== "string" || /[\r\n]/.test(release.notes)) return false;
    if (!/^\d+\.\d+\.\d+$/.test(String(release.min_version || ""))) return false;
    if (!Array.isArray(release.downloads)) return false;

    return release.downloads.some(function (item) {
      return (
        item &&
        item.arch === "x64" &&
        /^[a-f0-9]{64}$/.test(String(item.sha256 || "")) &&
        Number.isInteger(item.size) &&
        item.size > 0 &&
        /^https?:\/\//.test(String(item.url || ""))
      );
    });
  }

  var releaseUrl = new URL("update.json", document.baseURI);
  var controller = "AbortController" in window ? new AbortController() : null;
  var timeout = window.setTimeout(function () {
    if (controller) controller.abort();
  }, 6000);

  fetch(releaseUrl, {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: controller ? controller.signal : undefined
  })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then(function (release) {
      if (!isValidRelease(release)) throw new Error("Invalid update manifest");
      var link = release.downloads.find(function (item) {
        return item.arch === "x64";
      });
      applyRelease(release, link);
    })
    .catch(function () {
      // Static fallback values in the HTML keep the page useful offline.
      var sha = document.querySelector("[data-release-sha]");
      if (sha && /正在读取/.test(sha.textContent)) {
        sha.textContent = "暂时无法读取更新清单";
      }
    })
    .finally(function () {
      window.clearTimeout(timeout);
    });

  var copyButton = document.querySelector("[data-copy-sha]");
  if (copyButton) {
    copyButton.addEventListener("click", function () {
      var sha = document.querySelector("[data-release-sha]");
      var value = sha ? sha.textContent.trim() : "";
      if (!/^[a-f0-9]{64}$/.test(value)) {
        showToast("SHA256 尚未读取，请稍后再试");
        return;
      }

      function copied() {
        var label = copyButton.querySelector("span");
        var previous = label ? label.textContent : "";
        copyButton.classList.add("is-copied");
        if (label) label.textContent = "已复制";
        showToast("SHA256 已复制到剪贴板");
        window.setTimeout(function () {
          copyButton.classList.remove("is-copied");
          if (label) label.textContent = previous;
        }, 1800);
      }

      function fallbackCopy() {
        var input = document.createElement("textarea");
        input.value = value;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        try {
          document.execCommand("copy");
          copied();
        } catch (error) {
          showToast("复制失败，请手动选择校验值");
        } finally {
          input.remove();
        }
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(copied).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }
    });
  }

  if (header) {
    var ticking = false;
    function updateHeader() {
      header.classList.toggle("is-scrolled", window.scrollY > 8);
      ticking = false;
    }
    window.addEventListener(
      "scroll",
      function () {
        if (!ticking) {
          window.requestAnimationFrame(updateHeader);
          ticking = true;
        }
      },
      { passive: true }
    );
    updateHeader();
  }

  /* Interactive input lab ------------------------------------------------ */

  var demo = document.querySelector("[data-ime-demo]");
  if (demo) {
    var demoInput = demo.querySelector("#demo-input");
    var demoCandidates = demo.querySelector("[data-demo-candidates]");
    var demoCount = demo.querySelector("[data-demo-count]");
    var demoOutput = demo.querySelector("[data-demo-output]");
    var demoSamples = demo.querySelector("[data-demo-samples]");
    var demoModes = Array.prototype.slice.call(demo.querySelectorAll("[data-demo-mode]"));
    var demoClear = demo.querySelector("[data-demo-clear]");

    var DEMO_DATA = {
      full: {
        nihao: ["你好", "你号", "拟好", "泥嚎"],
        mozhu: ["墨竹", "莫逐", "默祝", "墨主"],
        shurufa: ["输入法", "输入发", "书儒法", "输汝法"],
        xiexie: ["谢谢", "些些", "写写", "斜斜"],
        zhongguo: ["中国", "中过", "终国", "种果"]
      },
      double: {
        nihc: ["你好", "你号", "拟好", "泥嚎"],
        movu: ["墨竹", "莫逐", "默祝", "墨主"]
      }
    };

    var demoState = {
      mode: "full",
      items: [],
      code: ""
    };

    function demoKey(value) {
      return String(value || "").toLowerCase().replace(/['\s]/g, "");
    }

    function demoLookup(value) {
      var key = demoKey(value);
      if (!key) return [];
      var dict = DEMO_DATA[demoState.mode] || {};
      return dict[key] ? dict[key].slice() : [String(value).trim()];
    }

    function renderDemoCandidates() {
      if (!demoCandidates) return;
      demoCandidates.textContent = "";
      demoState.items = demoLookup(demoInput ? demoInput.value : "");

      if (!demoState.items.length) {
        var empty = document.createElement("span");
        empty.className = "demo-empty";
        empty.textContent = "输入拼音开始 · 或点上方示例";
        demoCandidates.appendChild(empty);
        if (demoCount) demoCount.textContent = "0 / 0";
        return;
      }

      demoState.items.forEach(function (text, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "demo-candidate" + (index === 0 ? " is-active" : "");
        button.setAttribute("data-index", String(index));
        button.appendChild(document.createTextNode(text));

        var key = document.createElement("kbd");
        key.textContent = String(index + 1);
        button.appendChild(key);
        demoCandidates.appendChild(button);
      });

      if (demoCount) demoCount.textContent = "1 / " + demoState.items.length;
    }

    function renderDemoSamples() {
      if (!demoSamples) return;
      demoSamples.textContent = "";
      var label = document.createElement("span");
      label.className = "demo-samples-label";
      label.textContent = "试一试";
      demoSamples.appendChild(label);

      var samples = demoState.mode === "full"
        ? ["nihao", "mozhu", "shurufa", "xiexie"]
        : ["nihc", "movu"];

      samples.forEach(function (sample) {
        var button = document.createElement("button");
        button.type = "button";
        button.setAttribute("data-demo-sample", sample);
        button.textContent = sample;
        demoSamples.appendChild(button);
      });
    }

    function commitDemo(index) {
      if (!demoState.items.length) return;
      var text = demoState.items[index] || demoState.items[0];
      if (demoOutput) {
        demoOutput.textContent = text;
        demoOutput.classList.remove("is-pulsing");
        void demoOutput.offsetWidth;
        demoOutput.classList.add("is-pulsing");
      }
      if (demoInput) {
        demoInput.value = "";
        renderDemoCandidates();
        demoInput.focus();
      }
    }

    demoModes.forEach(function (button) {
      button.addEventListener("click", function () {
        demoState.mode = button.getAttribute("data-demo-mode") || "full";
        demoModes.forEach(function (item) {
          var selected = item === button;
          item.classList.toggle("is-active", selected);
          item.setAttribute("aria-pressed", selected ? "true" : "false");
        });
        if (demoInput) {
          demoInput.value = demoState.mode === "full" ? "nihao" : "nihc";
          demoInput.placeholder = demoState.mode === "full" ? "输入拼音，如 nihao" : "输入小鹤双拼，如 nihc";
          demoInput.focus();
        }
        renderDemoSamples();
        renderDemoCandidates();
      });
    });

    if (demoInput) {
      demoInput.addEventListener("input", renderDemoCandidates);
      demoInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          commitDemo(0);
          return;
        }
        if (/^[1-9]$/.test(event.key)) {
          event.preventDefault();
          commitDemo(Number(event.key) - 1);
        }
        if (event.key === "Escape") {
          demoInput.value = "";
          renderDemoCandidates();
        }
      });
    }

    if (demoCandidates) {
      demoCandidates.addEventListener("click", function (event) {
        var button = event.target.closest("[data-index]");
        if (button) commitDemo(Number(button.getAttribute("data-index")));
      });
    }

    if (demoSamples) {
      demoSamples.addEventListener("click", function (event) {
        var button = event.target.closest("[data-demo-sample]");
        if (!button || !demoInput) return;
        demoInput.value = button.getAttribute("data-demo-sample");
        renderDemoCandidates();
        demoInput.focus();
      });
    }

    if (demoClear) {
      demoClear.addEventListener("click", function () {
        if (demoOutput) demoOutput.textContent = "—";
        if (demoInput) {
          demoInput.value = "";
          renderDemoCandidates();
          demoInput.focus();
        }
      });
    }

    demoState.items = DEMO_DATA.full[demoKey(demoInput ? demoInput.value : "")] || [];
  }

  /* Interactive skin studio --------------------------------------------- */

  var skinStudio = document.querySelector("[data-skin-studio]");
  if (skinStudio) {
    var skinStage = skinStudio.querySelector("[data-skin-stage]");
    var skinName = skinStudio.querySelector("[data-skin-name]");
    var skinDesc = skinStudio.querySelector("[data-skin-desc]");
    var skinCode = skinStudio.querySelector("[data-skin-code]");
    var skinOptions = Array.prototype.slice.call(skinStudio.querySelectorAll("[data-skin]"));
    var skinFlashTimer = null;

    skinOptions.forEach(function (button) {
      button.addEventListener("click", function () {
        var key = button.getAttribute("data-skin");
        var accent = button.getAttribute("data-accent");
        var name = button.getAttribute("data-name");
        var desc = button.getAttribute("data-desc");

        if (skinStage) {
          skinStage.className = "studio-stage skin-" + key;
          skinStage.classList.remove("is-changing");
          void skinStage.offsetWidth;
          skinStage.classList.add("is-changing");
          window.clearTimeout(skinFlashTimer);
          skinFlashTimer = window.setTimeout(function () {
            skinStage.classList.remove("is-changing");
          }, 380);
        }
        if (skinName) skinName.textContent = name;
        if (skinDesc) skinDesc.textContent = desc;
        if (skinCode) {
          skinCode.textContent = '{"theme":"' + key + '","accent":"' + accent + '"}';
        }
        skinOptions.forEach(function (item) {
          item.setAttribute("aria-pressed", item === button ? "true" : "false");
        });
      });
    });
  }

  /* Settings tabs and controls ------------------------------------------ */

  var settings = document.querySelector("[data-settings]");
  if (settings) {
    var tabs = Array.prototype.slice.call(settings.querySelectorAll("[data-settings-tab]"));
    var panels = Array.prototype.slice.call(settings.querySelectorAll("[data-settings-panel]"));

    function activateSettingsTab(id) {
      tabs.forEach(function (tab) {
        var selected = tab.getAttribute("data-settings-tab") === id;
        tab.setAttribute("aria-selected", selected ? "true" : "false");
        tab.tabIndex = selected ? 0 : -1;
        tab.classList.toggle("is-active", selected);
      });
      panels.forEach(function (panel) {
        panel.hidden = panel.getAttribute("data-settings-panel") !== id;
      });
    }

    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        activateSettingsTab(tab.getAttribute("data-settings-tab"));
      });
      tab.addEventListener("keydown", function (event) {
        var next = null;
        if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        if (next === null) return;
        event.preventDefault();
        var target = tabs[next];
        activateSettingsTab(target.getAttribute("data-settings-tab"));
        target.focus();
      });
    });

    settings.querySelectorAll("[data-toggle]").forEach(function (button) {
      button.addEventListener("click", function () {
        var next = button.getAttribute("aria-pressed") !== "true";
        button.setAttribute("aria-pressed", next ? "true" : "false");
        button.classList.toggle("is-on", next);
      });
    });

    settings.querySelectorAll(".segmented-control").forEach(function (group) {
      group.querySelectorAll("button").forEach(function (button) {
        button.addEventListener("click", function () {
          group.querySelectorAll("button").forEach(function (item) {
            item.classList.toggle("is-active", item === button);
          });
        });
      });
    });

    var settingsPreview = settings.querySelector(".settings-preview");
    settings.querySelectorAll(".slider-row input[type='range']").forEach(function (input) {
      var label = input.closest(".slider-row").querySelector("b");
      input.addEventListener("input", function () {
        if (label) label.textContent = input.value + (input.max === "100" ? "%" : "");
        if (settingsPreview && input.getAttribute("aria-label") === "候选窗圆角") {
          settingsPreview.style.borderRadius = input.value + "px";
        }
        if (settingsPreview && input.getAttribute("aria-label") === "候选窗不透明度") {
          settingsPreview.style.opacity = String(Number(input.value) / 100);
        }
      });
    });

    settings.querySelectorAll("[data-check-update]").forEach(function (button) {
      button.addEventListener("click", function () {
        var version = document.querySelector("[data-release-version]");
        showToast("已是最新版本 " + (version ? version.textContent.trim() : "1.1.0"));
      });
    });
  }

  /* Copy install command ------------------------------------------------- */

  var commandButton = document.querySelector("[data-copy-command]");
  if (commandButton) {
    var installCommand = "powershell -ExecutionPolicy Bypass -File .\\install.ps1";
    commandButton.addEventListener("click", function () {
      copyText(installCommand)
        .then(function () {
          var previous = commandButton.textContent;
          commandButton.textContent = "已复制";
          commandButton.classList.add("is-copied");
          showToast("安装命令已复制到剪贴板");
          window.setTimeout(function () {
            commandButton.textContent = previous;
            commandButton.classList.remove("is-copied");
          }, 1800);
        })
        .catch(function () {
          showToast("复制失败，请手动选择命令");
        });
    });
  }

  /* Demo video ----------------------------------------------------------- */

  var demoVideo = document.querySelector("[data-video-player]");
  var videoCover = document.querySelector("[data-video-play]");
  if (demoVideo && videoCover) {
    videoCover.addEventListener("click", function (event) {
      event.preventDefault();
      demoVideo.controls = true;
      if (demoVideo.ended) demoVideo.currentTime = 0;
      var playing = demoVideo.play();
      if (playing && playing.catch) {
        playing.catch(function () {
          showToast("浏览器阻止了播放，请使用播放器控制条");
        });
      }
    });

    demoVideo.addEventListener("play", function () {
      videoCover.classList.add("is-hidden");
    });

    demoVideo.addEventListener("ended", function () {
      demoVideo.controls = false;
      videoCover.classList.remove("is-hidden");
    });

    demoVideo.addEventListener("error", function () {
      showToast("演示视频加载失败，请稍后再试");
    });
  }

  /* Counters ------------------------------------------------------------- */

  var counters = Array.prototype.slice.call(document.querySelectorAll("[data-count]"));
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function animateCounter(element) {
    var target = Number(element.getAttribute("data-count"));
    if (!Number.isFinite(target) || reduceMotion) {
      element.textContent = Number.isFinite(target) ? target.toLocaleString("en-US") : element.textContent;
      return;
    }
    var started = performance.now();
    var duration = 900;
    function frame(now) {
      var progress = Math.min(1, (now - started) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = Math.round(target * eased).toLocaleString("en-US");
      if (progress < 1) window.requestAnimationFrame(frame);
    }
    element.textContent = "0";
    window.requestAnimationFrame(frame);
  }

  if (counters.length && "IntersectionObserver" in window) {
    var counterObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        animateCounter(entry.target);
        counterObserver.unobserve(entry.target);
      });
    }, { threshold: 0.65 });
    counters.forEach(function (counter) {
      counterObserver.observe(counter);
    });
  }

  /* Pointer spotlight ---------------------------------------------------- */

  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    document.querySelectorAll("[data-spotlight]").forEach(function (card) {
      card.addEventListener("pointermove", function (event) {
        var rect = card.getBoundingClientRect();
        card.style.setProperty("--spot-x", ((event.clientX - rect.left) / rect.width) * 100 + "%");
        card.style.setProperty("--spot-y", ((event.clientY - rect.top) / rect.height) * 100 + "%");
      }, { passive: true });
    });
  }

  var year = new Date().getFullYear();
  document.querySelectorAll("[data-year]").forEach(function (element) {
    element.textContent = String(year);
  });
})();
