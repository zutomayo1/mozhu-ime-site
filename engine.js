/*
 * Mozhu IME demo engine.
 *
 * A browser port of the shipping C++ core (src/core): syllable segmentation,
 * fuzzy-pinyin variants, dictionary prefix matching, candidate scoring,
 * two-word composition, long-sentence beam search, hot words, pinned words,
 * special shortcuts (sz / dw / rq / sj ...), double pinyin, user learning,
 * simplified -> traditional output and the key state machine.
 *
 * It runs against a subset of the real dictionary (see scripts/build-lexicon.mjs),
 * so the playground on this page types like the client, not like a canned demo.
 */
(function (global) {
  "use strict";

  var LOG10 = Math.LN10;

  function log10(value) {
    return Math.log(value) / LOG10;
  }

  function isLetter(ch) {
    return ch >= "a" && ch <= "z";
  }

  function isInitialLetter(ch) {
    return "bcdfghjklmnpqrstwxyz".indexOf(ch) >= 0;
  }

  function endsWith(text, suffix) {
    return text.length >= suffix.length && text.slice(text.length - suffix.length) === suffix;
  }

  function allLetters(text) {
    if (!text) return false;
    for (var i = 0; i < text.length; i += 1) if (!isLetter(text[i])) return false;
    return true;
  }

  function allDigits(text) {
    if (!text) return false;
    for (var i = 0; i < text.length; i += 1) if (text[i] < "0" || text[i] > "9") return false;
    return true;
  }

  // ---------------------------------------------------------------- numbers --
  var CN_DIGITS = "零一二三四五六七八九";
  var CN_UNITS = ["千", "百", "十", ""];

  function chineseSection(value) {
    var out = "";
    var pendingZero = false;
    var divisor = 1000;
    for (var index = 0; index < 4; index += 1, divisor /= 10) {
      var digit = Math.floor(value / divisor) % 10;
      if (digit === 0) {
        if (out) pendingZero = true;
        continue;
      }
      if (pendingZero) {
        out += "零";
        pendingZero = false;
      }
      out += CN_DIGITS[digit];
      if (CN_UNITS[index]) out += CN_UNITS[index];
    }
    return out;
  }

  function chineseNumber(value) {
    if (value === 0) return "零";
    var high = Math.floor(value / 100000000);
    var mid = Math.floor(value / 10000) % 10000;
    var low = value % 10000;
    var out = "";
    if (high > 0) {
      out += chineseSection(high) + "亿";
    }
    if (mid > 0) {
      if (high > 0 && mid < 1000) out += "零";
      out += chineseSection(mid) + "万";
    }
    if (low > 0) {
      if ((high > 0 || mid > 0) && low < 1000) out += "零";
      out += chineseSection(low);
    }
    if (out.length >= 2 && out[0] === "一" && out[1] === "十") out = out.slice(1);
    return out;
  }

  function formatNumber(value) {
    if (Math.abs(value) < 0.0005) value = 0;
    var text = value.toFixed(3);
    var dot = text.indexOf(".");
    if (dot >= 0) {
      var end = text.length;
      while (end > dot + 1 && text[end - 1] === "0") end -= 1;
      if (end === dot + 1) end -= 1;
      text = text.slice(0, end);
    }
    return text;
  }

  var UNIT_TABLE = {
    km: ["公里", "英里", function (n) { return n * 0.621371; }],
    kg: ["公斤", "磅", function (n) { return n * 2.204623; }],
    cm: ["厘米", "英寸", function (n) { return n / 2.54; }],
    m: ["米", "英尺", function (n) { return n * 3.28084; }],
    c: ["摄氏度", "华氏度", function (n) { return (n * 9) / 5 + 32; }],
    f: ["华氏度", "摄氏度", function (n) { return ((n - 32) * 5) / 9; }],
    l: ["升", "美制加仑", function (n) { return n * 0.264172; }],
    g: ["克", "盎司", function (n) { return n * 0.035274; }]
  };

  function makeUnitConversion(unit, number) {
    var row = UNIT_TABLE[unit];
    if (!row) return null;
    return number + " " + row[0] + " = " + formatNumber(row[2](number)) + " " + row[1];
  }

  function recencyBonus(lastUsed) {
    if (!lastUsed) return 0;
    var now = Math.floor(Date.now() / 1000);
    if (lastUsed >= now) return 0.8;
    var age = now - lastUsed;
    if (age < 3600) return 0.8;
    if (age < 86400) return 0.4;
    if (age < 604800) return 0.15;
    return 0;
  }

  // -------------------------------------------------------------- syllables --
  function SyllableSet(list) {
    this.list = list;
    this.index = new Map();
    this.byInitial = new Map();
    for (var i = 0; i < list.length; i += 1) {
      this.index.set(list[i], i);
      var first = list[i][0];
      if (!this.byInitial.has(first)) this.byInitial.set(first, []);
      this.byInitial.get(first).push(i);
    }
  }

  SyllableSet.prototype.idOf = function (syllable) {
    var canonical = syllable;
    if (syllable === "lue") canonical = "lve";
    if (syllable === "nue") canonical = "nve";
    var id = this.index.get(canonical);
    return id === undefined ? -1 : id;
  };

  SyllableSet.prototype.isValid = function (syllable) {
    return this.idOf(syllable) >= 0;
  };

  SyllableSet.prototype.idsForInitial = function (letter) {
    return this.byInitial.get(letter) || [];
  };

  function samePath(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i += 1) {
      if (a[i].text !== b[i].text || a[i].initial !== b[i].initial) return false;
    }
    return true;
  }

  function normalizeCode(code) {
    var out = "";
    for (var i = 0; i < code.length; i += 1) {
      var ch = code[i].toLowerCase();
      if (isLetter(ch)) out += ch;
      else if (ch === "'") out += ch;
    }
    if (out.length > 24) out = out.slice(out.length - 24);
    while (out && out[0] === "'") out = out.slice(1);
    return out;
  }

  SyllableSet.prototype.split = function (code) {
    var normalized = normalizeCode(code);
    var out = [];
    var current = [];
    var self = this;

    function dfs(pos) {
      if (out.length >= 16) return;
      if (pos >= normalized.length) {
        if (!current.length) return;
        for (var i = 0; i < out.length; i += 1) if (samePath(out[i], current)) return;
        out.push(current.slice());
        return;
      }
      if (normalized[pos] === "'") {
        dfs(pos + 1);
        return;
      }
      var maxLen = Math.min(6, normalized.length - pos);
      for (var len = maxLen; len >= 1; len -= 1) {
        if (out.length >= 16) return;
        var sub = normalized.substr(pos, len);
        if (self.isValid(sub)) {
          current.push({ text: sub, initial: false });
          dfs(pos + len);
          current.pop();
        }
        if (len === 1 && isInitialLetter(sub[0])) {
          current.push({ text: sub, initial: true });
          dfs(pos + 1);
          current.pop();
        }
      }
    }

    dfs(0);
    out.sort(function (a, b) {
      return a.length - b.length;
    });
    return out;
  };

  // ------------------------------------------------------------- dictionary --
  function Lexicon(data) {
    this.data = data;
    this.syllables = new SyllableSet(data.syllables);
    this.buckets = data.buckets;
    this.s2t = data.s2t || {};
    this.hotwords = (data.hotwords || []).map(function (row) {
      return { text: row[0], freq: row[1], ids: row.slice(2) };
    });
    this.abbreviations = data.abbreviations || {};
    this.stats = data.stats || {};
    this.hotwordBuckets = new Map();
    for (var i = 0; i < this.hotwords.length; i += 1) {
      var entry = this.hotwords[i];
      var key = entry.ids[0];
      if (!this.hotwordBuckets.has(key)) this.hotwordBuckets.set(key, []);
      this.hotwordBuckets.get(key).push(entry);
    }
  }

  Lexicon.prototype.lookupPrefix = function (ids, exactOnly) {
    var bucket = this.buckets[String(ids[0])];
    var result = [];
    if (!bucket) return result;
    for (var i = 0; i < bucket.length; i += 1) {
      var row = bucket[i];
      var rest = row.length - 2;
      if (exactOnly ? rest !== ids.length - 1 : rest < ids.length - 1) continue;
      var match = true;
      for (var k = 0; k < ids.length - 1; k += 1) {
        if (row[2 + k] !== ids[k + 1]) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      var entryIds = [ids[0]];
      for (var j = 2; j < row.length; j += 1) entryIds.push(row[j]);
      result.push({ text: row[0], freq: row[1], ids: entryIds });
    }
    return result;
  };

  Lexicon.prototype.lookup = function (ids) {
    return this.lookupPrefix(ids, true);
  };

  Lexicon.prototype.hotwordPrefix = function (ids, limit) {
    var bucket = this.hotwordBuckets.get(ids[0]);
    var result = [];
    if (!bucket) return result;
    for (var i = 0; i < bucket.length && result.length < (limit || 16); i += 1) {
      var entry = bucket[i];
      if (entry.ids.length < ids.length) continue;
      var match = true;
      for (var k = 0; k < ids.length; k += 1) {
        if (entry.ids[k] !== ids[k]) {
          match = false;
          break;
        }
      }
      if (match) result.push(entry);
    }
    return result;
  };

  Lexicon.prototype.toTraditional = function (text) {
    var out = "";
    for (var i = 0; i < text.length; i += 1) {
      var ch = text[i];
      out += this.s2t[ch] || ch;
    }
    return out;
  };

  // ------------------------------------------------------------- user words --
  function UserDictionary(storageKey) {
    this.storageKey = storageKey || "mozhu-demo-userdict";
    this.entries = new Map();
    this.version = 0;
    this.load();
  }

  UserDictionary.prototype.load = function () {
    try {
      var raw = global.localStorage.getItem(this.storageKey);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      for (var key in parsed) {
        if (Object.prototype.hasOwnProperty.call(parsed, key)) this.entries.set(key, parsed[key]);
      }
    } catch (error) {
      /* Private mode or blocked storage: the demo simply stops learning. */
    }
  };

  UserDictionary.prototype.save = function () {
    try {
      var plain = {};
      this.entries.forEach(function (value, key) {
        plain[key] = value;
      });
      global.localStorage.setItem(this.storageKey, JSON.stringify(plain));
    } catch (error) {
      /* Ignore: learning is a bonus, never a requirement. */
    }
  };

  UserDictionary.prototype.key = function (pinyin, text) {
    return pinyin + "\t" + text;
  };

  UserDictionary.prototype.frequency = function (pinyin, text) {
    var entry = this.entries.get(this.key(pinyin, text));
    return entry ? entry.count : 0;
  };

  UserDictionary.prototype.lastUsed = function (pinyin, text) {
    var entry = this.entries.get(this.key(pinyin, text));
    return entry ? entry.lastUsed : 0;
  };

  UserDictionary.prototype.record = function (pinyin, text) {
    if (!pinyin || !text) return;
    var key = this.key(pinyin, text);
    var entry = this.entries.get(key);
    if (entry) {
      entry.count += 1;
      entry.lastUsed = Math.floor(Date.now() / 1000);
    } else {
      this.entries.set(key, { pinyin: pinyin, text: text, count: 1, lastUsed: Math.floor(Date.now() / 1000) });
      this.version += 1;
    }
    this.save();
  };

  UserDictionary.prototype.clear = function () {
    this.entries.clear();
    this.version += 1;
    try {
      global.localStorage.removeItem(this.storageKey);
    } catch (error) {
      /* Ignore. */
    }
  };

  UserDictionary.prototype.list = function () {
    var out = [];
    this.entries.forEach(function (entry) {
      out.push(entry);
    });
    return out;
  };

  // ----------------------------------------------------------------- engine --
  var DEFAULT_CONFIG = {
    candidate_page_size: 5,
    chinese: true,
    chinese_punctuation: true,
    full_width: true,
    traditional: false,
    input_mode: "full",
    shuangpin_scheme: "flypy",
    learning: true,
    dynamic_frequency: true,
    fixed_candidate_order: false,
    auto_complete: true,
    long_sentence: true,
    smart_phrase: true,
    auto_english: true,
    system_dict: true,
    number_convert: true,
    unit_convert: true,
    special_date: true,
    special_time: true,
    special_week: true,
    special_symbols: true,
    url_input: true,
    email_input: true,
    quick_url: "https://mozhu.app",
    quick_email: "hi@mozhu.app",
    punctuation_auto_pair: false,
    punctuation_auto_switch: true,
    candidate_page_keys: 0,
    space_selects_first: true,
    enter_commits: true,
    number_selects_candidate: true,
    pinned_words: "",
    punctuation_map: "",
    fuzzy: {
      zh_z: true,
      ch_c: true,
      sh_s: true,
      n_l: true,
      r_l: false,
      in_ing: true,
      en_eng: true,
      an_ang: true,
      ian_iang: true,
      uan_uang: true,
      custom: []
    }
  };

  function mergeConfig(base, extra) {
    var out = {};
    var key;
    for (key in base) if (Object.prototype.hasOwnProperty.call(base, key)) out[key] = base[key];
    if (extra) {
      for (key in extra) {
        if (!Object.prototype.hasOwnProperty.call(extra, key)) continue;
        if (key === "fuzzy") {
          out.fuzzy = {};
          for (var f in base.fuzzy) out.fuzzy[f] = base.fuzzy[f];
          for (var g in extra.fuzzy) out.fuzzy[g] = extra.fuzzy[g];
        } else {
          out[key] = extra[key];
        }
      }
    }
    return out;
  }

  function Engine(options) {
    options = options || {};
    this.lexicon = options.lexicon || null;
    this.user = options.user || null;
    this.config = mergeConfig(DEFAULT_CONFIG, options.config);
    this.cache = new Map();
    this.pinned = [];
    this.parsePinned();
  }

  Engine.prototype.setConfig = function (partial) {
    this.config = mergeConfig(this.config, partial);
    this.parsePinned();
    this.cache.clear();
  };

  Engine.prototype.syllables = function () {
    return this.lexicon ? this.lexicon.syllables : null;
  };

  Engine.prototype.parsePinned = function () {
    this.pinned = [];
    var source = this.config.pinned_words || "";
    var lines = source.split(/\r?\n/);
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (!line || line[0] === "#") continue;
      var tab = line.indexOf("\t");
      if (tab < 0) continue;
      var code = "";
      for (var k = 0; k < tab; k += 1) {
        var ch = line[k].toLowerCase();
        if (isLetter(ch) || ch === "'") code += ch;
      }
      var text = line.slice(tab + 1);
      if (!code || !text) continue;
      this.pinned.push({ code: code, text: text });
    }
  };

  Engine.prototype.joinSyllables = function (ids) {
    if (!this.lexicon) return "";
    var list = this.lexicon.syllables.list;
    var parts = [];
    for (var i = 0; i < ids.length; i += 1) parts.push(list[ids[i]]);
    return parts.join(" ");
  };

  Engine.prototype.variants = function (syllable) {
    var fuzzy = this.config.fuzzy;
    var out = [syllable];
    var self = this;
    function add(candidate) {
      if (self.lexicon && self.lexicon.syllables.idOf(candidate) >= 0 && out.indexOf(candidate) < 0) {
        out.push(candidate);
      }
    }
    var base = syllable;
    if (base.length >= 2) {
      if (fuzzy.zh_z) {
        if (base.substr(0, 2) === "zh") add("z" + base.substr(2));
        else if (base[0] === "z") add("zh" + base.substr(1));
      }
      if (fuzzy.ch_c) {
        if (base.substr(0, 2) === "ch") add("c" + base.substr(2));
        else if (base[0] === "c") add("ch" + base.substr(1));
      }
      if (fuzzy.sh_s) {
        if (base.substr(0, 2) === "sh") add("s" + base.substr(2));
        else if (base[0] === "s") add("sh" + base.substr(1));
      }
    }
    if (base) {
      if (fuzzy.n_l) {
        if (base[0] === "n") add("l" + base.substr(1));
        else if (base[0] === "l") add("n" + base.substr(1));
      }
      if (fuzzy.r_l && base[0] === "r") add("l" + base.substr(1));
    }
    if (endsWith(base, "ing")) {
      if (fuzzy.in_ing) add(base.slice(0, -1));
    } else if (endsWith(base, "in") && fuzzy.in_ing) {
      add(base + "g");
    }
    if (endsWith(base, "eng")) {
      if (fuzzy.en_eng) add(base.slice(0, -1));
    } else if (endsWith(base, "en") && fuzzy.en_eng) {
      add(base + "g");
    }
    if (endsWith(base, "uang") && fuzzy.uan_uang) {
      add(base.slice(0, -1));
    } else if (endsWith(base, "iang") && fuzzy.ian_iang) {
      add(base.slice(0, -1));
    } else if (endsWith(base, "ang")) {
      if (fuzzy.an_ang) add(base.slice(0, -1));
    } else if (endsWith(base, "an") && fuzzy.an_ang) {
      add(base + "g");
    }
    var custom = fuzzy.custom || [];
    for (var i = 0; i < Math.min(custom.length, 16); i += 1) {
      var arrow = custom[i].indexOf("->");
      if (arrow < 0) continue;
      var from = custom[i].slice(0, arrow);
      var to = custom[i].slice(arrow + 2);
      if (!allLetters(from) || !allLetters(to) || from.length < 2 || from.length > 8 ||
          to.length < 2 || to.length > 8 || from === to) continue;
      if (base.substr(0, from.length) === from) add(to + base.substr(from.length));
      if (base.substr(0, to.length) === to) add(from + base.substr(to.length));
      if (endsWith(base, from)) add(base.slice(0, base.length - from.length) + to);
      if (endsWith(base, to)) add(base.slice(0, base.length - to.length) + from);
    }
    return out;
  };

  Engine.prototype.collectSpecial = function (out, code) {
    if (!code) return;
    var key = "";
    for (var i = 0; i < code.length; i += 1) {
      var ch = code[i].toLowerCase();
      if (isLetter(ch) || (ch >= "0" && ch <= "9")) key += ch;
      else return;
    }
    function push(text, score) {
      out.push({ text: text, pinyin: code, words: text.length, score: score, display: "" });
    }
    if (key === "wz") {
      if (!this.config.url_input || !this.config.quick_url) return;
      push(this.config.quick_url, 1100);
      return;
    }
    if (key === "yx") {
      if (!this.config.email_input || !this.config.quick_email) return;
      push(this.config.quick_email, 1100);
      return;
    }
    if (key.length > 2 && key.substr(0, 2) === "sz") {
      var digits = key.slice(2);
      if (!allDigits(digits) || digits.length > 9 || !this.config.number_convert) return;
      push(chineseNumber(parseInt(digits, 10)), 1000);
      return;
    }
    if (key.length > 3 && key.substr(0, 2) === "dw") {
      var digitsEnd = 2;
      while (digitsEnd < key.length && key[digitsEnd] >= "0" && key[digitsEnd] <= "9") digitsEnd += 1;
      if (digitsEnd === 2 || digitsEnd === key.length || digitsEnd - 2 > 9) return;
      if (!this.config.unit_convert) return;
      var text = makeUnitConversion(key.slice(digitsEnd), parseInt(key.slice(2, digitsEnd), 10));
      if (!text) return;
      push(text, 1000);
      return;
    }
    if (key.length < 2 || key.length > 4 || !allLetters(key)) return;

    var now = new Date();
    var score = 900;
    var value = null;
    if (key === "rq") {
      if (!this.config.special_date) return;
      value = now.getFullYear() + "年" + (now.getMonth() + 1) + "月" + now.getDate() + "日";
    } else if (key === "sj") {
      if (!this.config.special_time) return;
      value = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    } else if (key === "xq") {
      if (!this.config.special_week) return;
      value = "星期" + "日一二三四五六".charAt(now.getDay());
    } else if (key === "rqt") {
      if (!this.config.special_date || !this.config.special_time) return;
      value = now.getFullYear() + "年" + (now.getMonth() + 1) + "月" + now.getDate() + "日 " +
        pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    } else if (key === "fh") {
      if (!this.config.special_symbols) return;
      value = "，。！？；：“”‘’（）《》【】…—～·、";
      score = 1000;
    } else if (key === "sm") {
      if (!this.config.special_symbols) return;
      value = "＋－×÷＝≠≈≤≥∞";
      score = 1000;
    } else if (key === "hb") {
      if (!this.config.special_symbols) return;
      value = "￥＄€£";
      score = 1000;
    } else if (key === "yd") {
      if (!this.config.special_symbols) return;
      value = "·•●○◎";
      score = 1000;
    } else {
      return;
    }
    push(value, score);
  };

  function pad2(value) {
    return value < 10 ? "0" + value : String(value);
  }

  Engine.prototype.collectPinned = function (out, code) {
    if (!this.pinned.length) return;
    var normalized = "";
    for (var i = 0; i < code.length; i += 1) {
      var ch = code[i].toLowerCase();
      if (isLetter(ch) || ch === "'") normalized += ch;
    }
    if (!normalized) return;
    var current = normalized.replace(/'/g, "");
    for (var k = 0; k < this.pinned.length; k += 1) {
      if (this.pinned[k].code.replace(/'/g, "") !== current) continue;
      out.push({
        text: this.pinned[k].text,
        pinyin: code,
        words: this.pinned[k].text.length,
        score: 1300,
        display: "",
        pinned: true
      });
    }
  };

  Engine.prototype.collectDictMatches = function (out, ids, penalty) {
    if (!this.config.system_dict || !this.lexicon || !ids.length) return;
    var entries = this.config.auto_complete
      ? this.lexicon.lookupPrefix(ids, false)
      : this.lexicon.lookup(ids);
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      var pinyin = this.joinSyllables(entry.ids);
      var words = entry.text.length;
      var score = 5 * log10(1 + entry.freq) + 0.6 * (words - 1) - penalty;
      if (entry.ids.length === ids.length) score += 1;
      var userWord = false;
      if (this.user && this.config.learning && !this.config.fixed_candidate_order) {
        var userFreq = this.user.frequency(pinyin, entry.text);
        if (userFreq >= 2) {
          userWord = true;
          score += 3 * log10(1 + userFreq);
        }
      }
      if (this.user && this.config.dynamic_frequency && !this.config.fixed_candidate_order) {
        score += recencyBonus(this.user.lastUsed(pinyin, entry.text));
      }
      out.push({
        text: entry.text,
        pinyin: pinyin,
        words: words,
        score: score,
        display: "",
        userWord: userWord
      });
    }
  };

  Engine.prototype.collectUserMatches = function (out, ids) {
    if (!this.user || !ids.length || !this.lexicon) return;
    var entries = this.user.list();
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      var parts = entry.pinyin.split(/\s+/);
      if (parts.length < ids.length) continue;
      var entryIds = [];
      var ok = true;
      for (var k = 0; k < parts.length; k += 1) {
        var id = this.lexicon.syllables.idOf(parts[k]);
        if (id < 0) {
          ok = false;
          break;
        }
        entryIds.push(id);
      }
      if (!ok) continue;
      var match = true;
      for (var m = 0; m < ids.length; m += 1) {
        if (entryIds[m] !== ids[m]) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      var score = 4 + 3 * log10(1 + entry.count) + 0.6 * (entry.text.length - 1);
      if (entryIds.length === ids.length) score += 1;
      if (this.config.dynamic_frequency && !this.config.fixed_candidate_order) {
        score += recencyBonus(entry.lastUsed);
      }
      out.push({
        text: entry.text,
        pinyin: entry.pinyin,
        words: entry.text.length,
        score: score,
        display: "",
        userWord: true
      });
    }
  };

  Engine.prototype.collectHotwordMatches = function (out, ids, penalty) {
    if (!this.lexicon || !this.config.system_dict) return;
    var entries = this.lexicon.hotwordPrefix(ids, 16);
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      var pinyin = this.joinSyllables(entry.ids);
      var score = 5 * log10(1 + entry.freq) + 2 - penalty;
      if (this.user && this.config.dynamic_frequency && !this.config.fixed_candidate_order) {
        score += recencyBonus(this.user.lastUsed(pinyin, entry.text));
      }
      out.push({
        text: entry.text,
        pinyin: pinyin,
        words: entry.text.length,
        score: score,
        display: "",
        hotword: true
      });
    }
  };

  Engine.prototype.collectCompositions = function (out, ids) {
    if (!this.config.smart_phrase || !this.config.system_dict || !this.lexicon) return;
    if (ids.length < 2) return;
    var limit = Math.min(ids.length, 6);
    var added = 0;
    for (var split = 1; split < limit; split += 1) {
      var left = this.lexicon.lookup(ids.slice(0, split));
      if (!left.length) continue;
      var right = this.lexicon.lookup(ids.slice(split));
      if (!right.length) continue;
      for (var a = 0; a < left.length; a += 1) {
        if (left[a].text.length > 4) continue;
        for (var b = 0; b < right.length; b += 1) {
          if (right[b].text.length > 4) continue;
          added += 1;
          if (added > 8) return;
          var text = left[a].text + right[b].text;
          out.push({
            text: text,
            pinyin: this.joinSyllables(left[a].ids) + " " + this.joinSyllables(right[b].ids),
            words: text.length,
            score: 5 * log10(1 + Math.min(left[a].freq, right[b].freq)) + 0.6 * (text.length - 1) - 1,
            display: "",
            composed: true
          });
        }
      }
    }
  };

  var SENTENCE_LIMIT = 3;
  var SENTENCE_BEAM = 16;
  var SENTENCE_WORD_LIMIT = 4;
  var SENTENCE_ENTRIES_PER_SLICE = 2;
  var SENTENCE_WORD_PENALTY = 23.5;
  var SENTENCE_SINGLE_CHAR_PENALTY = 4.0;
  var SENTENCE_LENGTH_BONUS = 3.0;

  Engine.prototype.buildSentencePaths = function (ids) {
    if (ids.length < 3 || !this.lexicon) return [];
    var slices = [];
    for (var index = 0; index < ids.length; index += 1) {
      var maxLen = Math.min(SENTENCE_WORD_LIMIT, ids.length - index);
      var row = [];
      for (var len = 1; len <= maxLen; len += 1) {
        var entries = this.lexicon.lookup(ids.slice(index, index + len));
        row.push(entries.slice(0, SENTENCE_ENTRIES_PER_SLICE));
      }
      slices.push(row);
    }

    var layers = [];
    for (var l = 0; l <= ids.length; l += 1) layers.push([]);
    layers[0].push({ text: "", score: 0, words: 0 });

    for (var position = 0; position < ids.length; position += 1) {
      if (!layers[position].length) continue;
      var maxWord = Math.min(SENTENCE_WORD_LIMIT, ids.length - position);
      for (var s = 0; s < layers[position].length; s += 1) {
        var state = layers[position][s];
        for (var wordLen = 1; wordLen <= maxWord; wordLen += 1) {
          var slice = slices[position][wordLen - 1];
          for (var e = 0; e < slice.length; e += 1) {
            var entry = slice[e];
            layers[position + wordLen].push({
              text: state.text + entry.text,
              score: state.score + 5 * log10(1 + entry.freq) +
                SENTENCE_LENGTH_BONUS * (wordLen - 1) -
                SENTENCE_WORD_PENALTY -
                (wordLen === 1 ? SENTENCE_SINGLE_CHAR_PENALTY : 0),
              words: state.words + 1
            });
          }
        }
      }
      var next = layers[position + 1];
      next.sort(function (x, y) {
        return y.score - x.score;
      });
      var pruned = [];
      for (var n = 0; n < next.length; n += 1) {
        var candidate = next[n];
        var duplicate = false;
        for (var p = 0; p < pruned.length; p += 1) {
          if (pruned[p].text === candidate.text) {
            duplicate = true;
            break;
          }
        }
        if (duplicate) continue;
        pruned.push(candidate);
        if (pruned.length >= SENTENCE_BEAM) break;
      }
      layers[position + 1] = pruned;
    }

    var paths = [];
    var last = layers[ids.length];
    for (var i = 0; i < last.length && paths.length < SENTENCE_LIMIT; i += 1) {
      if (last[i].text.length <= 1) continue;
      paths.push(last[i]);
    }
    return paths;
  };

  Engine.prototype.build = function (code) {
    var candidates = [];
    var self = this;
    var bestIndex = new Map();

    function add(candidate) {
      var existing = bestIndex.get(candidate.text);
      if (existing === undefined) {
        bestIndex.set(candidate.text, candidates.length);
        candidates.push(candidate);
      } else if (candidate.score > candidates[existing].score) {
        candidates[existing] = candidate;
      }
    }

    // Hot-word abbreviations behave like phrases.
    if (this.lexicon && code) {
      var abbreviation = this.lexicon.abbreviations[code.toLowerCase()];
      if (abbreviation) {
        candidates.push({
          text: abbreviation,
          pinyin: code,
          words: abbreviation.length,
          score: 1100,
          display: "",
          hotword: true
        });
      }
    }
    this.collectSpecial(candidates, code);
    this.collectPinned(candidates, code);
    for (var c = 0; c < candidates.length; c += 1) bestIndex.set(candidates[c].text, c);

    var normalized = normalizeCode(code);
    var syllables = this.syllables();
    if (normalized && this.lexicon && this.config.system_dict && syllables) {
      var paths = syllables.split(normalized);
      for (var pathIndex = 0; pathIndex < paths.length && pathIndex < 8; pathIndex += 1) {
        var path = paths[pathIndex];
        var options = [];
        var valid = true;
        for (var s = 0; s < path.length; s += 1) {
          var segment = path[s];
          var segmentOptions = [];
          if (segment.initial) {
            var initialIds = syllables.idsForInitial(segment.text[0]);
            for (var q = 0; q < initialIds.length; q += 1) {
              segmentOptions.push({ id: initialIds[q], exact: true });
            }
          } else {
            var variants = this.variants(segment.text);
            var first = true;
            for (var v = 0; v < variants.length; v += 1) {
              var id = syllables.idOf(variants[v]);
              if (id >= 0) {
                segmentOptions.push({ id: id, exact: first });
                first = false;
              }
            }
          }
          if (!segmentOptions.length) {
            valid = false;
            break;
          }
          options.push(segmentOptions);
        }
        if (!valid) continue;

        var ids = options.map(function (option) {
          return option[0].id;
        });
        var exactIds = ids.slice();
        var local = [];
        var combos = 0;

        var enumerate = function (depth, penalty) {
          if (combos >= 512) return;
          if (depth === options.length) {
            combos += 1;
            self.collectDictMatches(local, ids, penalty);
            self.collectUserMatches(local, ids);
            self.collectHotwordMatches(local, ids, penalty);
            return;
          }
          for (var o = 0; o < options[depth].length; o += 1) {
            var option = options[depth][o];
            ids[depth] = option.id;
            enumerate(depth + 1, penalty + (option.exact ? 0 : 2));
            if (combos >= 512) return;
          }
        };
        enumerate(0, 0);

        var before = candidates.length;
        for (var l = 0; l < local.length; l += 1) add(local[l]);
        if (candidates.length === before) {
          var composed = [];
          this.collectCompositions(composed, exactIds);
          for (var m = 0; m < composed.length; m += 1) add(composed[m]);
        }
      }

      if (!candidates.length && paths.length) {
        for (var f = 0; f < paths[0].length; f += 1) {
          var fallbackSegment = paths[0][f];
          var fallbackIds = [];
          if (fallbackSegment.initial) {
            fallbackIds = syllables.idsForInitial(fallbackSegment.text[0]);
          } else {
            var fallbackId = syllables.idOf(fallbackSegment.text);
            if (fallbackId >= 0) fallbackIds = [fallbackId];
          }
          for (var g = 0; g < fallbackIds.length; g += 1) {
            var chars = this.lexicon.lookup([fallbackIds[g]]);
            for (var h = 0; h < chars.length; h += 1) {
              if (chars[h].text.length !== 1) continue;
              add({
                text: chars[h].text,
                pinyin: this.joinSyllables([fallbackIds[g]]),
                words: 1,
                score: 2 * log10(1 + chars[h].freq),
                display: ""
              });
              break;
            }
          }
        }
      }

      if (this.config.long_sentence && paths.length && paths[0].length >= 3) {
        var sentenceIds = [];
        var resolved = true;
        for (var r = 0; r < paths[0].length; r += 1) {
          var seg = paths[0][r];
          var segId = -1;
          if (seg.initial) {
            var list = syllables.idsForInitial(seg.text[0]);
            if (list.length) segId = list[0];
          } else {
            segId = syllables.idOf(seg.text);
          }
          if (segId < 0) {
            resolved = false;
            break;
          }
          sentenceIds.push(segId);
        }
        if (resolved) {
          var onlySingleCharacters = true;
          var bestWord = -1;
          var bestComposition = -1;
          for (var x = 0; x < candidates.length; x += 1) {
            if (candidates[x].text.length <= 1) continue;
            onlySingleCharacters = false;
            if (candidates[x].composed) bestComposition = Math.max(bestComposition, candidates[x].score);
            else bestWord = Math.max(bestWord, candidates[x].score);
          }
          var sentenceScore = onlySingleCharacters ? 100 : 4;
          if (!onlySingleCharacters && bestComposition > 0) {
            sentenceScore = Math.max(sentenceScore, bestComposition + 1);
          }
          if (!onlySingleCharacters && bestWord > 0) {
            sentenceScore = Math.min(sentenceScore, bestWord - 0.5);
          }
          var sentencePaths = this.buildSentencePaths(sentenceIds);
          for (var y = 0; y < sentencePaths.length; y += 1) {
            add({
              text: sentencePaths[y].text,
              pinyin: this.joinSyllables(sentenceIds),
              words: sentenceIds.length,
              score: sentenceScore,
              display: "",
              sentence: true
            });
            sentenceScore -= 0.5;
          }
        }
      }
    }

    if (!candidates.length && this.config.auto_english && code.length >= 2 && allLetters(code)) {
      candidates.push({ text: code, pinyin: code, words: 1, score: 0, display: "", raw: true });
    }

    candidates.sort(function (a, b) {
      return b.score - a.score;
    });

    if (this.config.traditional && this.lexicon) {
      for (var t = 0; t < candidates.length; t += 1) {
        candidates[t].display = this.lexicon.toTraditional(candidates[t].text);
      }
    }
    return candidates;
  };

  Engine.prototype.query = function (code, page, pageSize) {
    var all = this.build(code);
    var size = pageSize || this.config.candidate_page_size;
    var start = (page || 0) * size;
    return {
      candidates: all.slice(start, start + size),
      total: all.length,
      all: all
    };
  };

  Engine.prototype.onCommit = function (candidate) {
    if (!this.user || !this.config.learning) return;
    if (!candidate || !candidate.text || !candidate.pinyin) return;
    if (candidate.raw) return;
    this.user.record(candidate.pinyin, candidate.text);
    this.cache.clear();
  };

  Engine.prototype.outputText = function (candidate) {
    if (!candidate) return "";
    if (this.config.traditional && this.lexicon) return this.lexicon.toTraditional(candidate.text);
    return candidate.text;
  };

  // ------------------------------------------------------------ double pinyin --
  var FLYPY_FINALS = {
    a: ["a"], b: ["in"], c: ["ao"], d: ["ai"], e: ["e"], f: ["en"], g: ["eng"], h: ["ang"],
    i: ["i"], j: ["an"], k: ["ing", "uai"], l: ["iang", "uang"], m: ["ian"], n: ["iao"],
    o: ["o", "uo"], p: ["ie"], q: ["iu"], r: ["uan", "er"], s: ["iong", "ong"],
    t: ["ue", "ve"], u: ["u"], v: ["v", "ui"], w: ["ei"], x: ["ia", "ua"], y: ["un", "vn"],
    z: ["ou"]
  };

  var ZIRANMA_FINALS = {
    a: ["a"], b: ["ou"], c: ["iao"], d: ["uang", "iang"], e: ["e"], f: ["en"], g: ["eng"],
    h: ["ang"], i: ["i"], j: ["an"], k: ["ao"], l: ["ai"], m: ["ian"], n: ["in"],
    o: ["o", "uo"], p: ["ie"], q: ["iu"], r: ["uan", "er"], s: ["ong", "iong"],
    t: ["ue", "ve"], u: ["u"], v: ["v"], w: ["ei"], x: ["ia", "ua"], y: ["un", "vn"],
    z: ["ui"]
  };

  function initialOf(key) {
    if (key === "v") return "zh";
    if (key === "i") return "ch";
    if (key === "u") return "sh";
    return key;
  }

  function isInitialKey(key) {
    return key >= "a" && key <= "z" && key !== "a" && key !== "e" && key !== "o";
  }

  function Shuangpin(scheme) {
    this.scheme = scheme || "flypy";
  }

  Shuangpin.prototype.finals = function (key) {
    var table = this.scheme === "flypy" ? FLYPY_FINALS : ZIRANMA_FINALS;
    return table[key] || [];
  };

  Shuangpin.prototype.convertPair = function (first, second, syllables) {
    var finals = this.finals(second);
    var initial = isInitialKey(first) ? initialOf(first) : "";
    var i;
    if (initial) {
      for (i = 0; i < finals.length; i += 1) {
        var syllable = initial + finals[i];
        if (syllables.isValid(syllable)) return syllable;
      }
    }
    if (first === "a" || first === "o" || first === "e") {
      for (i = 0; i < finals.length; i += 1) {
        if (finals[i] && finals[i][0] === first && syllables.isValid(finals[i])) return finals[i];
      }
    }
    return first + second;
  };

  Shuangpin.prototype.convert = function (keys, syllables) {
    var out = [];
    var index = 0;
    while (index < keys.length) {
      var first = keys[index];
      if (first === "'") {
        index += 1;
        continue;
      }
      if (!isLetter(first)) {
        index += 1;
        continue;
      }
      if (index + 1 >= keys.length || !isLetter(keys[index + 1])) {
        out.push(keys.substr(index, 1));
        index += 1;
        continue;
      }
      out.push(this.convertPair(first, keys[index + 1], syllables));
      index += 2;
    }
    return out.join(" ");
  };

  // ---------------------------------------------------------------- session --
  var CHINESE_PUNCTUATION = {
    ",": "，", ".": "。", "?": "？", "!": "！", ":": "：", ";": "；",
    "(": "（", ")": "）", '"': "“", "'": "‘", "<": "《", ">": "》", "[": "【", "]": "】"
  };

  function fullWidthOf(ch) {
    if (ch === " ") return "　";
    var code = ch.charCodeAt(0);
    if (code >= 0x21 && code <= 0x7e) return String.fromCharCode(code - 0x21 + 0xff01);
    return ch;
  }

  function punctuationText(ascii, chinese, fullWidth) {
    if (chinese && CHINESE_PUNCTUATION[ascii]) return CHINESE_PUNCTUATION[ascii];
    return fullWidth ? fullWidthOf(ascii) : ascii;
  }

  function Session(engine, config) {
    this.engine = engine;
    this.config = engine.config;
    if (config) engine.setConfig(config);
    this.code = "";
    this.raw = "";
    this.page = 0;
    this.total = 0;
    this.candidates = [];
    this.chinese = engine.config.chinese !== false;
    this.chinesePunctuation = engine.config.chinese_punctuation !== false;
    this.fullWidth = engine.config.full_width !== false;
    this.shuangpin = new Shuangpin(engine.config.shuangpin_scheme);
    this.suggestions = [];
    this.lastCommit = "";
    this.refresh();
  }

  Session.prototype.doubleMode = function () {
    return this.config.input_mode === "double";
  };

  Session.prototype.display = function () {
    if (this.doubleMode()) return this.raw;
    if (!this.code) return "";
    var syllables = this.engine.syllables();
    var result = "";
    var chunks = this.code.split("'");
    for (var i = 0; i < chunks.length; i += 1) {
      var chunk = chunks[i];
      if (chunk) {
        var segmented = false;
        if (syllables) {
          var splits = syllables.split(chunk);
          if (splits.length) {
            segmented = true;
            var first = true;
            var previousComplete = false;
            for (var s = 0; s < splits[0].length; s += 1) {
              var segment = splits[0][s];
              if (!first && previousComplete) result += "'";
              first = false;
              previousComplete = !segment.initial;
              result += segment.text;
            }
          }
        }
        if (!segmented) result += chunk;
      }
      if (i < chunks.length - 1) result += "'";
    }
    return result;
  };

  Session.prototype.composition = function () {
    return this.code;
  };

  Session.prototype.pageCount = function () {
    var size = this.config.candidate_page_size;
    return Math.max(1, Math.ceil(this.total / size));
  };

  Session.prototype.refresh = function () {
    if (!this.code) {
      this.candidates = [];
      this.total = 0;
      this.page = 0;
      return;
    }
    var result = this.engine.query(this.code, this.page, this.config.candidate_page_size);
    this.candidates = result.candidates;
    this.total = result.total;
    if (this.page >= this.pageCount()) {
      this.page = this.pageCount() - 1;
      result = this.engine.query(this.code, this.page, this.config.candidate_page_size);
      this.candidates = result.candidates;
    }
  };

  Session.prototype.reconvert = function () {
    var syllables = this.engine.syllables();
    if (!syllables) {
      this.code = this.raw;
      return;
    }
    this.code = this.shuangpin.convert(this.raw, syllables);
  };

  Session.prototype.clearCode = function () {
    this.code = "";
    this.raw = "";
    this.page = 0;
  };

  Session.prototype.update = function () {
    this.refresh();
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.onLetter = function (letter) {
    if (!this.chinese) {
      return { eaten: false, commit: "", composition: "" };
    }
    var ch = letter.toLowerCase();
    if (!isLetter(ch)) return { eaten: false, commit: "", composition: "" };
    if (this.doubleMode()) {
      this.raw += ch;
      this.reconvert();
    } else {
      if (this.code.length >= 24) return { eaten: true, commit: "", composition: this.display() };
      this.code += ch;
    }
    this.page = 0;
    this.suggestions = [];
    return this.update();
  };

  Session.prototype.onBackspace = function () {
    if (!this.code && !this.raw) return { eaten: false, commit: "", composition: "" };
    if (this.doubleMode()) {
      this.raw = this.raw.slice(0, -1);
      this.reconvert();
    } else {
      this.code = this.code.slice(0, -1);
    }
    this.page = 0;
    return this.update();
  };

  Session.prototype.commitCandidate = function (candidate) {
    var text = this.engine.outputText(candidate);
    this.engine.onCommit(candidate);
    this.clearCode();
    this.candidates = [];
    this.total = 0;
    this.lastCommit = text;
    return { eaten: true, commit: text, composition: "" };
  };

  Session.prototype.onSpace = function () {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    if (!this.candidates.length) {
      var raw = this.display();
      this.clearCode();
      return { eaten: true, commit: raw, composition: "" };
    }
    if (!this.config.space_selects_first) return { eaten: true, commit: "", composition: this.display() };
    return this.commitCandidate(this.candidates[0]);
  };

  Session.prototype.onDigit = function (digit) {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    if (this.appendConversionDigit(digit)) return this.update();
    if (!this.config.number_selects_candidate) return { eaten: false, commit: "", composition: "" };
    var index = digit - 1;
    if (index < 0 || index >= this.candidates.length) {
      return { eaten: true, commit: "", composition: this.display() };
    }
    return this.commitCandidate(this.candidates[index]);
  };

  Session.prototype.appendConversionDigit = function (digit) {
    var current = this.doubleMode() ? this.raw : this.code;
    var numberPrefix = this.config.number_convert && /^sz[0-9]*$/.test(current);
    var unitPrefix = this.config.unit_convert && /^dw[0-9]*$/.test(current);
    if (!numberPrefix && !unitPrefix) return false;
    if (current.length < 11) {
      if (this.doubleMode()) {
        this.raw += String(digit);
        this.code = this.raw;
      } else {
        this.code += String(digit);
      }
      this.page = 0;
    }
    return true;
  };

  Session.prototype.onEnter = function () {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    if (!this.config.enter_commits) return { eaten: true, commit: "", composition: this.display() };
    var raw = this.doubleMode() ? this.raw : this.code;
    this.clearCode();
    this.candidates = [];
    this.total = 0;
    return { eaten: true, commit: raw, composition: "" };
  };

  Session.prototype.onEscape = function () {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    this.clearCode();
    this.candidates = [];
    this.total = 0;
    return { eaten: true, commit: "", composition: "" };
  };

  Session.prototype.onPage = function (delta) {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    var target = this.page + delta;
    if (target >= 0 && target < this.pageCount()) {
      this.page = target;
      this.refresh();
    }
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.selectCandidate = function (indexInPage) {
    if (!this.code) return { eaten: false, commit: "", composition: "" };
    var candidate = this.candidates[indexInPage];
    if (!candidate) return { eaten: true, commit: "", composition: this.display() };
    return this.commitCandidate(candidate);
  };

  Session.prototype.onPunctuation = function (ascii, shift) {
    if (!this.chinese) return { eaten: false, commit: "", composition: "" };
    if (!this.code && !shift && ascii === "'") return { eaten: false, commit: "", composition: "" };

    if (this.code && !shift && ascii === "'") {
      if (this.doubleMode()) {
        this.raw += "'";
        this.reconvert();
      } else {
        this.code += "'";
      }
      this.refresh();
      return { eaten: true, commit: "", composition: this.display() };
    }

    if (this.code && !shift && (ascii === "," || ascii === ".") && this.config.candidate_page_keys === 0) {
      return this.onPage(ascii === "." ? 1 : -1);
    }

    var text = punctuationText(ascii, this.chinesePunctuation, this.fullWidth);
    var commit = "";
    if (this.code) {
      if (this.candidates.length) {
        commit = this.engine.outputText(this.candidates[0]);
        this.engine.onCommit(this.candidates[0]);
      } else {
        commit = this.display();
      }
      this.clearCode();
      this.candidates = [];
      this.total = 0;
    }
    return { eaten: true, commit: commit + text, composition: "" };
  };

  Session.prototype.toggleChinese = function () {
    this.chinese = !this.chinese;
    if (!this.chinese) {
      this.clearCode();
      this.candidates = [];
      this.total = 0;
    }
    if (this.config.punctuation_auto_switch) this.chinesePunctuation = this.chinese;
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.togglePunctuation = function () {
    this.chinesePunctuation = !this.chinesePunctuation;
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.toggleFullWidth = function () {
    this.fullWidth = !this.fullWidth;
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.toggleTraditional = function () {
    this.engine.setConfig({ traditional: !this.config.traditional });
    this.config = this.engine.config;
    this.refresh();
    return { eaten: true, commit: "", composition: this.display() };
  };

  Session.prototype.setMode = function (mode) {
    var code = this.doubleMode() ? this.raw : this.code;
    this.engine.setConfig({ input_mode: mode });
    this.config = this.engine.config;
    this.clearCode();
    if (mode === "double") {
      this.raw = code;
      this.reconvert();
    } else {
      this.code = code;
    }
    this.refresh();
    return { eaten: true, commit: "", composition: this.display() };
  };

  // --------------------------------------------------- next-word suggestions --
  var SEED_BIGRAMS = {
    "你好": ["世界", "呀", "吗", "，"],
    "我们": ["一起", "今天", "明天", "的"],
    "今天": ["天气", "很好", "下午", "的"],
    "谢谢": ["你", "大家", "了"],
    "墨竹": ["输入法", "很好用", "的"],
    "输入法": ["的", "设置", "皮肤"],
    "世界": ["，", "你好"],
    "工作": ["顺利", "的", "中"],
    "学习": ["的", "一下"],
    "时间": ["的", "是"],
    "中国": ["的", "人"],
    "明天": ["见", "的", "天气"]
  };

  function Suggestions(storageKey) {
    this.storageKey = storageKey || "mozhu-demo-bigrams";
    this.table = {};
    try {
      var raw = global.localStorage.getItem(this.storageKey);
      if (raw) this.table = JSON.parse(raw) || {};
    } catch (error) {
      this.table = {};
    }
  }

  Suggestions.prototype.record = function (previous, next) {
    if (!previous || !next) return;
    if (!this.table[previous]) this.table[previous] = {};
    this.table[previous][next] = (this.table[previous][next] || 0) + 1;
    try {
      global.localStorage.setItem(this.storageKey, JSON.stringify(this.table));
    } catch (error) {
      /* Ignore. */
    }
  };

  Suggestions.prototype.after = function (text, limit) {
    if (!text) return [];
    var key = text.slice(-2);
    var learned = this.table[key] || this.table[text] || {};
    var seed = SEED_BIGRAMS[text] || SEED_BIGRAMS[key] || [];
    var merged = new Map();
    seed.forEach(function (word, index) {
      merged.set(word, 100 - index);
    });
    Object.keys(learned).forEach(function (word) {
      merged.set(word, (merged.get(word) || 0) + learned[word] * 10);
    });
    return Array.from(merged.entries())
      .sort(function (a, b) {
        return b[1] - a[1];
      })
      .slice(0, limit || 5)
      .map(function (row) {
        return row[0];
      });
  };

  global.Mozhu = {
    SyllableSet: SyllableSet,
    Lexicon: Lexicon,
    UserDictionary: UserDictionary,
    Engine: Engine,
    Session: Session,
    Shuangpin: Shuangpin,
    Suggestions: Suggestions,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    chineseNumber: chineseNumber,
    makeUnitConversion: makeUnitConversion
  };
})(typeof window !== "undefined" ? window : globalThis);
