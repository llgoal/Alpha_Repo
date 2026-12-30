/* Times Tables Trainer
 * A small offline web app that helps a child learn and memorize the
 * multiplication table. Progress is stored in localStorage on the device.
 *
 * Memory model: each fact (for example 3 x 7, same as 7 x 3) lives in a
 * Leitner box 0..5. Box 0 means "not seen yet". A fast correct answer moves
 * the fact up one box, a wrong answer sends it back to box 1, and each box
 * has a waiting time before the fact comes back in "Daily Review".
 */
(function () {
  "use strict";

  const STORE_KEY = "timesTables.v1";
  const INTERVAL_DAYS = [0, 0, 1, 3, 7, 21];
  const SLOW_MS = 6000;
  const REVIEW_SIZE = 15;
  const NEW_PER_REVIEW = 5;
  const SPEED_SECONDS = 60;
  // Order that is usually easiest for kids to learn.
  const LEARN_ORDER = [1, 2, 10, 5, 11, 3, 4, 9, 6, 8, 7, 12];

  const app = document.getElementById("app");
  const titleEl = document.getElementById("title");
  const starEl = document.getElementById("starCount");
  document.getElementById("homeBtn").addEventListener("click", () => goHome());
  document.getElementById("syncDot").addEventListener("click", () => showSettings());

  /* ---------- storage ---------- */

  function defaultState() {
    return {
      settings: { name: "Brandon", maxFactor: 12, sound: true, voice: false },
      settingsT: 0,
      resetAt: 0,
      facts: {},
      days: {},
      stars: 0,
      bestSpeed: 0,
      lastTables: [2, 5, 10],
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      return sanitize(JSON.parse(raw));
    } catch (e) {
      return defaultState();
    }
  }

  // Accept only well-formed values, so a pasted backup code or a server reply
  // cannot inject markup. 
  function sanitize(data) {
    const base = defaultState();
    if (!data || typeof data !== "object") return base;
    const num = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
    const date = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const s = data.settings || {};
    if (typeof s.name === "string" && s.name.trim()) base.settings.name = s.name.trim().slice(0, 20);
    base.settings.maxFactor = s.maxFactor === 10 ? 10 : 12;
    base.settings.sound = s.sound !== false;
    base.settings.voice = s.voice === true;
    base.settingsT = num(data.settingsT, 0, 1e14, 0);
    base.resetAt = num(data.resetAt, 0, 1e14, 0);
    Object.keys(data.facts || {}).forEach((k) => {
      const f = data.facts[k];
      if (!/^\d{1,2}x\d{1,2}$/.test(k) || !f || !date(f.due)) return;
      base.facts[k] = {
        box: num(f.box, 0, 5, 0),
        due: f.due,
        right: num(f.right, 0, 1e7, 0),
        wrong: num(f.wrong, 0, 1e7, 0),
        t: num(f.t, 0, 1e14, 0),
      };
    });
    Object.keys(data.days || {}).forEach((k) => {
      const d = data.days[k];
      if (!date(k) || !d) return;
      base.days[k] = { answered: num(d.answered, 0, 1e7, 0), correct: num(d.correct, 0, 1e7, 0) };
    });
    base.stars = num(data.stars, 0, 1e7, 0);
    base.bestSpeed = num(data.bestSpeed, 0, 1e4, 0);
    if (Array.isArray(data.lastTables)) base.lastTables = data.lastTables.filter((t) => num(t, 1, 12, 0));
    return base;
  }

  // Combine two progress states: a newer reset wins, each fact keeps its most recently answered copy, days,
  // stars and best speed keep the larger numbers, settings the newest.
  function merge(a, b) {
    if (a.resetAt !== b.resetAt) {
      let newer = a.resetAt > b.resetAt ? a : b;
      let older = newer === a ? b : a;
      const kept = {};
      Object.keys(older.facts).forEach((k) => { if (older.facts[k].t > newer.resetAt) kept[k] = older.facts[k]; });
      older = Object.assign({}, older, { facts: kept, days: {}, stars: 0, bestSpeed: 0, settingsT: 0 });
      a = newer;
      b = older;
    }
    const facts = Object.assign({}, a.facts);
    Object.keys(b.facts).forEach((k) => {
      const f = b.facts[k];
      const g = facts[k];
      if (!g || f.t > g.t || (f.t === g.t && f.right + f.wrong > g.right + g.wrong)) facts[k] = f;
    });
    const days = Object.assign({}, a.days);
    Object.keys(b.days).forEach((k) => {
      const d = b.days[k];
      const e = days[k] || { answered: 0, correct: 0 };
      days[k] = { answered: Math.max(d.answered, e.answered), correct: Math.max(d.correct, e.correct) };
    });
    const newer = b.settingsT > a.settingsT ? b : a;
    return {
      settings: Object.assign({}, newer.settings),
      settingsT: newer.settingsT,
      lastTables: newer.lastTables.slice(),
      resetAt: a.resetAt,
      facts: facts,
      days: days,
      stars: Math.max(a.stars, b.stars),
      bestSpeed: Math.max(a.bestSpeed, b.bestSpeed),
    };
  }

  let state = load();

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      /* storage full or blocked: keep going in memory */
    }
    starEl.textContent = "\u2B50 " + state.stars;
    Sync.changed();
  }

  // Call after changing settings or the chosen tables, so the newest wins on other devices.
  function touchSettings() {
    state.settingsT = Date.now();
    save();
  }

  /* ---------- sync through a secret GitHub Gist ---------- */

  const Sync = (function () {
    // Progress is kept in a secret GitHub Gist (file below) on Leon's account.
    // Each device needs a GitHub token that may only read and write gists.
    const CONF_KEY = "timesTables.sync";
    const API = "https://api.github.com";
    const FILE = "times-tables-progress.json";
    let conf = null; // { token, gist, first }
    let timer = null;
    let busy = false;
    let dirty = false;
    let edits = 0;
    let status = "off"; // off | syncing | ok | offline | error | choose
    let lastOk = 0;
    let pendingChoice = null;
    let onChoose = null;
    let onSynced = null;

    try { conf = JSON.parse(localStorage.getItem(CONF_KEY) || "null"); } catch (e) { conf = null; }
    if (conf && !conf.token) conf = null;

    function storeConf() {
      localStorage.setItem(CONF_KEY, JSON.stringify(conf));
    }

    // A sync link looks like  index.html#token=<token>&gist=<gist id>
    function readLink() {
      const params = new URLSearchParams(location.hash.slice(1));
      const token = params.get("token");
      if (!token) return false;
      history.replaceState(null, "", location.pathname + location.search);
      return connect(token, params.get("gist") || "");
    }

    function connect(token, gist) {
      token = String(token).trim();
      gist = String(gist || "").trim();
      if (!/^[A-Za-z0-9_]{20,255}$/.test(token) || (gist && !/^[0-9a-f]{20,40}$/.test(gist))) return false;
      if (conf && conf.token === token && (!gist || conf.gist === gist)) return false;
      conf = { token: token, gist: gist, first: true };
      storeConf();
      status = "off";
      return true;
    }

    function setStatus(s) {
      status = s;
      const el = document.getElementById("syncDot");
      if (el) {
        const map = { off: "", syncing: "\u21BB", ok: "\u2601\uFE0F", offline: "\u26A0\uFE0F", error: "\u26A0\uFE0F", choose: "\u2753" };
        el.textContent = map[s] || "";
        el.title = describe();
      }
    }

    function describe() {
      if (!conf) return "Not connected. Progress is saved on this device only.";
      if (status === "ok") return "Synced with GitHub" + (lastOk ? " at " + new Date(lastOk).toLocaleTimeString() : "") + ".";
      if (status === "syncing") return "Syncing...";
      if (status === "offline") return "Cannot reach GitHub right now. Progress is kept on this device and will sync later.";
      if (status === "error") return "GitHub refused the token (it may have expired). Connect again with a new token.";
      if (status === "choose") return "Choose which progress to keep.";
      return "";
    }

    async function gh(method, path, body) {
      const res = await fetch(API + path, {
        method: method,
        headers: Object.assign(
          { Authorization: "Bearer " + conf.token, Accept: "application/vnd.github+json" },
          body ? { "Content-Type": "application/json" } : {}
        ),
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) throw new Error("auth");
      if (res.status === 404 && path.indexOf("/gists/") === 0) throw new Error("gone");
      if (!res.ok) throw new Error("http " + res.status);
      return res.json();
    }

    async function fileState(gist) {
      const f = gist.files && gist.files[FILE];
      if (!f) return null;
      let text = f.content;
      if (f.truncated) {
        const res = await fetch(f.raw_url, { cache: "no-store" });
        text = await res.text();
      }
      try { return sanitize(JSON.parse(text)); } catch (e) { return null; }
    }

    // Find the progress gist on this account, or make one.
    async function findGist() {
      for (let page = 1; page <= 10; page++) {
        const list = await gh("GET", "/gists?per_page=100&page=" + page);
        const hit = list.find((g) => g.files && g.files[FILE]);
        if (hit) return hit.id;
        if (list.length < 100) break;
      }
      const made = await gh("POST", "/gists", {
        description: "Times Tables Trainer progress",
        public: false,
        files: { [FILE]: { content: JSON.stringify(state) } },
      });
      return made.id;
    }

    function hasProgress(s) {
      return Object.keys(s.facts).length > 0 || s.stars > 0;
    }

    async function run() {
      if (!conf || busy || status === "choose") return;
      busy = true;
      setStatus("syncing");
      try {
        if (!conf.gist) {
          conf.gist = await findGist();
          storeConf();
        }
        const sent = edits;
        let remote;
        try {
          remote = await fileState(await gh("GET", "/gists/" + conf.gist));
        } catch (e) {
          if (e.message !== "gone") throw e;
          conf.gist = await findGist();
          storeConf();
          remote = await fileState(await gh("GET", "/gists/" + conf.gist));
        }
        if (conf.first && remote && hasProgress(remote) && hasProgress(state) && JSON.stringify(remote) !== JSON.stringify(state)) {
          // First time on this device and both sides already have progress: ask.
          pendingChoice = remote;
          busy = false;
          setStatus("choose");
          if (onChoose) onChoose();
          return;
        }
        if (conf.first) {
          conf.first = false;
          storeConf();
        }
        const merged = remote ? merge(state, remote) : state;
        if (!remote || JSON.stringify(merged) !== JSON.stringify(remote)) {
          await gh("PATCH", "/gists/" + conf.gist, { files: { [FILE]: { content: JSON.stringify(merged) } } });
        }
        // Merge again, so answers given while the requests were out are kept.
        state = merge(state, merged);
        try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
        starEl.textContent = "\u2B50 " + state.stars;
        if (edits === sent) dirty = false;
        lastOk = Date.now();
        setStatus("ok");
      } catch (e) {
        setStatus(e.message === "auth" ? "error" : "offline");
      }
      busy = false;
      if (dirty && status === "ok") schedule(1000);
      if (onSynced) onSynced();
    }

    function schedule(ms) {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    }

    readLink();

    return {
      start(chooseCb, syncedCb) {
        onChoose = chooseCb;
        onSynced = syncedCb;
        setStatus(conf ? "syncing" : "off");
        if (conf) run();
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") schedule(100);
          else if (dirty) run();
        });
        window.addEventListener("online", () => schedule(100));
        window.addEventListener("hashchange", () => { if (readLink()) schedule(0); });
        setInterval(() => { if (document.visibilityState === "visible" && (dirty || status !== "ok")) run(); }, 60000);
      },
      changed() {
        edits++;
        dirty = true;
        if (conf) schedule(4000);
      },
      connect(token, gist) {
        const ok = connect(token, gist);
        if (ok) schedule(0);
        return ok;
      },
      link() {
        if (!conf || !conf.gist) return "";
        return location.origin + location.pathname + "#token=" + encodeURIComponent(conf.token) + "&gist=" + conf.gist;
      },
      connected() { return !!conf; },
      describe: describe,
      status() { return status; },
      choice() { return pendingChoice; },
      // how: "server" keeps the saved copy, "device" keeps this device's, "both" combines them.
      resolve(how) {
        const remote = pendingChoice;
        if (!remote) return;
        const keep = sanitize(JSON.parse(JSON.stringify(state)));
        try { localStorage.setItem(STORE_KEY + ".beforeSync", JSON.stringify(keep)); } catch (e) { /* ignore */ }
        if (how === "server") {
          state = remote;
        } else if (how === "device") {
          // A reset stamp newer than everything saved makes this copy win everywhere.
          state.resetAt = Date.now();
          Object.keys(state.facts).forEach((k) => { state.facts[k].t = state.resetAt + 1; });
        } else {
          state = merge(state, remote);
        }
        pendingChoice = null;
        conf.first = false;
        storeConf();
        status = "syncing";
        save();
        schedule(0);
      },
      disconnect() {
        conf = null;
        pendingChoice = null;
        localStorage.removeItem(CONF_KEY);
        setStatus("off");
      },
    };
  })();

  /* ---------- helpers ---------- */

  function todayStr(offsetDays) {
    const d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function factKey(a, b) {
    return Math.min(a, b) + "x" + Math.max(a, b);
  }

  function getFact(a, b) {
    const key = factKey(a, b);
    if (!state.facts[key]) {
      state.facts[key] = { box: 0, due: todayStr(), right: 0, wrong: 0, t: 0 };
    }
    return state.facts[key];
  }

  function peekBox(a, b) {
    const f = state.facts[factKey(a, b)];
    return f ? f.box : 0;
  }

  function allFacts() {
    const max = state.settings.maxFactor;
    const list = [];
    for (let a = 1; a <= max; a++) {
      for (let b = a; b <= max; b++) list.push([a, b]);
    }
    return list;
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function randomOrder(pair) {
    return Math.random() < 0.5 ? [pair[0], pair[1]] : [pair[1], pair[0]];
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function h(html) {
    app.innerHTML = html;
    window.scrollTo(0, 0);
  }

  function dueFacts() {
    const today = todayStr();
    return allFacts().filter(([a, b]) => {
      const f = state.facts[factKey(a, b)];
      return f && f.box > 0 && f.due <= today;
    });
  }

  /* ---------- sound and voice ---------- */

  let audioCtx = null;
  function beep(good) {
    if (!state.settings.sound) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const notes = good ? [660, 880] : [220, 180];
      notes.forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = good ? "triangle" : "sawtooth";
        o.frequency.value = freq;
        const t = audioCtx.currentTime + i * 0.11;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(good ? 0.25 : 0.12, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.connect(g).connect(audioCtx.destination);
        o.start(t);
        o.stop(t + 0.2);
      });
    } catch (e) {
      /* audio not available */
    }
  }

  function say(text) {
    if (!state.settings.voice || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  }

  function confetti() {
    const box = document.getElementById("confetti");
    const colors = ["#f43f5e", "#facc15", "#22c55e", "#3b82f6", "#a855f7", "#fb923c"];
    for (let i = 0; i < 70; i++) {
      const p = document.createElement("div");
      p.className = "confetto";
      p.style.left = Math.random() * 100 + "vw";
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = Math.random() * 0.5 + "s";
      box.appendChild(p);
      setTimeout(() => p.remove(), 2400);
    }
  }

  /* ---------- tips ---------- */

  const TABLE_TIPS = {
    1: "Anything times 1 stays the same: 1 x 7 = 7.",
    2: "Times 2 means double it: 2 x 8 = 8 + 8 = 16.",
    3: "Times 3 is double it, then add one more: 3 x 6 = 12 + 6 = 18.",
    4: "Times 4 is double, then double again: 4 x 7 -> 14 -> 28.",
    5: "Times 5 always ends in 0 or 5. It is half of times 10: 5 x 8 = 80 / 2 = 40.",
    6: "Times 6 is times 5 plus one more: 6 x 7 = 35 + 7 = 42.",
    7: "Times 7 is times 5 plus times 2: 7 x 8 = 40 + 16 = 56. Remember 5, 6, 7, 8: 56 = 7 x 8.",
    8: "Times 8 is double, double, double: 8 x 6 -> 12 -> 24 -> 48.",
    9: "Times 9 is times 10 minus one group: 9 x 7 = 70 - 7 = 63. The digits always add up to 9 (6 + 3).",
    10: "Times 10 just adds a zero: 10 x 6 = 60.",
    11: "Up to 9, times 11 repeats the digit: 11 x 4 = 44. Then 11 x 10 = 110, 11 x 11 = 121, 11 x 12 = 132.",
    12: "Times 12 is times 10 plus times 2: 12 x 7 = 70 + 14 = 84.",
  };

  function hintFor(a, b) {
    const x = Math.min(a, b);
    const y = Math.max(a, b);
    // Use the friendliest factor for the hint.
    const friendly = [1, 10, 2, 5, 11, 9, 4, 3, 6, 8, 12, 7];
    const t = friendly.find((n) => n === x || n === y);
    const o = t === x ? y : x;
    const p = t * o;
    switch (t) {
      case 1: return "Times 1 stays the same.";
      case 10: return o + " with a zero on the end: " + p + ".";
      case 2: return "Double " + o + ": " + o + " + " + o + " = " + p + ".";
      case 5: return "Half of 10 x " + o + " (" + 10 * o + ") is " + p + ".";
      case 11: return o <= 9 ? "Repeat the digit: " + p + "." : "11 x " + o + " = 10 x " + o + " + " + o + " = " + p + ".";
      case 9: return "10 x " + o + " = " + 10 * o + ", take away " + o + " = " + p + ".";
      case 4: return "Double " + o + " is " + 2 * o + ", double again is " + p + ".";
      case 3: return "Double " + o + " is " + 2 * o + ", plus " + o + " more = " + p + ".";
      case 6: return "5 x " + o + " = " + 5 * o + ", plus " + o + " more = " + p + ".";
      case 8: return "Double three times: " + o + " -> " + 2 * o + " -> " + 4 * o + " -> " + p + ".";
      case 12: return "10 x " + o + " = " + 10 * o + ", plus 2 x " + o + " = " + 2 * o + ", makes " + p + ".";
      default: return "5 x " + o + " = " + 5 * o + ", plus 2 x " + o + " = " + 2 * o + ", makes " + p + ".";
    }
  }

  function dotsHtml(a, b) {
    if (a * b > 144) return "";
    let html = '<div class="dots" style="grid-template-columns: repeat(' + b + ', 14px)">';
    for (let r = 0; r < a; r++) {
      for (let c = 0; c < b; c++) html += '<span class="dot' + (r % 2 ? " alt" : "") + '"></span>';
    }
    return html + "</div>";
  }

  /* ---------- home ---------- */

  function goHome() {
    stopTimers();
    titleEl.textContent = "Times Tables";
    const due = dueFacts().length;
    const today = state.days[todayStr()] || { answered: 0, correct: 0 };
    const mastered = allFacts().filter(([a, b]) => peekBox(a, b) >= 4).length;
    const total = allFacts().length;
    h(
      '<section class="card">' +
        '<p class="hello">Hi ' + esc(state.settings.name) + "! 👋</p>" +
        '<p class="sub">Today: ' + today.answered + " answered, " + today.correct + " correct. " +
        "Facts mastered: " + mastered + " / " + total + ". Streak: " + streakDays() + " day(s).</p>" +
      "</section>" +
      '<nav class="menu">' +
        '<button class="c-review" data-go="review"><span class="emoji">🧠</span><span class="label">Daily Review' +
          (due ? '<span class="badge">' + due + "</span>" : "") + '</span><span class="hint">Best way to remember. Do it every day!</span></button>' +
        '<button class="c-learn" data-go="learn"><span class="emoji">📖</span><span class="label">Learn</span><span class="hint">Study one table with tips and pictures</span></button>' +
        '<button class="c-practice" data-go="practice"><span class="emoji">✏️</span><span class="label">Practice</span><span class="hint">Pick tables and answer questions</span></button>' +
        '<button class="c-speed" data-go="speed"><span class="emoji">⚡</span><span class="label">Speed Round</span><span class="hint">How many in ' + SPEED_SECONDS + " seconds? Best: " + state.bestSpeed + '</span></button>' +
        '<button class="c-progress" data-go="progress"><span class="emoji">🏆</span><span class="label">My Progress</span><span class="hint">See which facts you know</span></button>' +
        '<button class="c-settings" data-go="settings"><span class="emoji">⚙️</span><span class="label">Settings</span><span class="hint">Name, sound, backup</span></button>' +
      "</nav>"
    );
    app.querySelectorAll("[data-go]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const go = btn.dataset.go;
        if (go === "review") startReview();
        else if (go === "learn") showLearnPicker();
        else if (go === "practice") showTablePicker("practice");
        else if (go === "speed") showTablePicker("speed");
        else if (go === "progress") showProgress();
        else if (go === "settings") showSettings();
      })
    );
  }

  function streakDays() {
    let n = 0;
    for (let i = 0; ; i--) {
      const d = state.days[todayStr(i)];
      if (d && d.answered > 0) n++;
      else if (i === 0) continue;
      else break;
    }
    return n;
  }

  /* ---------- learn ---------- */

  function tableButtons(selected, multi) {
    const max = state.settings.maxFactor;
    let html = '<div class="table-picker">';
    for (let n = 1; n <= max; n++) {
      let known = 0;
      for (let b = 1; b <= max; b++) if (peekBox(n, b) >= 4) known++;
      html +=
        '<button data-t="' + n + '" class="' + (selected.includes(n) ? "on" : "") + '">' + n +
        '<span class="mini">' + (multi ? known + "/" + max : "x" + n) + "</span></button>";
    }
    return html + "</div>";
  }

  function showLearnPicker() {
    titleEl.textContent = "Learn";
    h('<section class="card"><h2>Which table do you want to learn?</h2>' + tableButtons([], false) + "</section>");
    app.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => showLearn(+b.dataset.t)));
  }

  function showLearn(n) {
    titleEl.textContent = "The " + n + " Times Table";
    const max = state.settings.maxFactor;
    let skip = "";
    for (let i = 1; i <= max; i++) skip += "<span>" + n * i + "</span>";
    let rows = "";
    for (let i = 1; i <= max; i++) {
      rows += '<button class="fact-row" data-i="' + i + '">' + n + " × " + i + ' <span class="ans">' + n * i + "</span></button>";
    }
    h(
      '<section class="card"><p class="tip">💡 ' + esc(TABLE_TIPS[n]) + "</p>" +
        "<h3>Count by " + n + "s</h3><div class=\"skip\">" + skip + "</div></section>" +
      '<section class="card"><div class="row"><h2>Tap a fact to see it</h2><span class="spacer"></span>' +
        '<button class="btn ghost" id="cover">Hide answers</button></div>' +
        '<div id="picture" style="text-align:center"></div>' +
        '<div class="fact-list" id="facts">' + rows + "</div></section>" +
      '<button class="btn big" id="practiceThis">Practice the ' + n + " table →</button>"
    );
    const list = document.getElementById("facts");
    const cover = document.getElementById("cover");
    cover.addEventListener("click", () => {
      const hidden = list.classList.toggle("covered");
      list.querySelectorAll(".fact-row").forEach((r) => r.classList.toggle("hidden-ans", hidden));
      cover.textContent = hidden ? "Show answers" : "Hide answers";
    });
    list.querySelectorAll(".fact-row").forEach((r) =>
      r.addEventListener("click", () => {
        const i = +r.dataset.i;
        r.classList.remove("hidden-ans");
        document.getElementById("picture").innerHTML =
          dotsHtml(n, i) + "<p><b>" + n + " rows of " + i + " = " + n * i + "</b><br>" + esc(hintFor(n, i)) + "</p>";
        say(n + " times " + i + " is " + n * i);
      })
    );
    document.getElementById("practiceThis").addEventListener("click", () => {
      state.lastTables = [n];
      touchSettings();
      startPractice([n], 12);
    });
  }

  /* ---------- table picker for practice / speed ---------- */

  function showTablePicker(mode) {
    titleEl.textContent = mode === "speed" ? "Speed Round" : "Practice";
    let selected = state.lastTables.filter((t) => t <= state.settings.maxFactor);
    let count = 20;
    function render() {
      h(
        '<section class="card"><h2>Pick the tables</h2>' + tableButtons(selected, true) +
          '<div class="row" style="margin-top:12px">' +
          '<button class="btn ghost" id="all">All</button><button class="btn ghost" id="none">None</button></div></section>' +
        (mode === "practice"
          ? '<section class="card"><h2>How many questions?</h2><div class="row">' +
            [10, 20, 30].map((c) => '<button class="btn ' + (c === count ? "" : "ghost") + '" data-c="' + c + '">' + c + "</button>").join("") +
            "</div></section>"
          : "") +
        '<button class="btn big" id="start" ' + (selected.length ? "" : "disabled") + ">Start →</button>" +
        (mode === "practice" && trickiestFacts(1).length
          ? '<button class="btn big ghost" id="tricky" style="margin-top:12px">\uD83C\uDFAF Practice my trickiest facts</button>'
          : "")
      );
      const trickyBtn = document.getElementById("tricky");
      if (trickyBtn) trickyBtn.addEventListener("click", () => startTricky(count));
      app.querySelectorAll("[data-t]").forEach((b) =>
        b.addEventListener("click", () => {
          const t = +b.dataset.t;
          selected = selected.includes(t) ? selected.filter((x) => x !== t) : selected.concat(t).sort((x, y) => x - y);
          render();
        })
      );
      app.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => { count = +b.dataset.c; render(); }));
      document.getElementById("all").addEventListener("click", () => {
        selected = [];
        for (let i = 1; i <= state.settings.maxFactor; i++) selected.push(i);
        render();
      });
      document.getElementById("none").addEventListener("click", () => { selected = []; render(); });
      document.getElementById("start").addEventListener("click", () => {
        state.lastTables = selected;
        touchSettings();
        if (mode === "speed") startSpeed(selected);
        else startPractice(selected, count);
      });
    }
    render();
  }

  /* ---------- building question lists ---------- */

  function factsForTables(tables) {
    const max = state.settings.maxFactor;
    const seen = new Set();
    const out = [];
    tables.forEach((t) => {
      for (let b = 1; b <= max; b++) {
        const k = factKey(t, b);
        if (!seen.has(k)) {
          seen.add(k);
          out.push([t, b]);
        }
      }
    });
    return out;
  }

  // How often a fact should come up in Practice and Speed Round. Weaker facts
  // (low box) come up more, and facts that are often answered wrong (the
  // "trickiest facts") much more: a fact missed half the time weighs about
  // 15 times as much as a mastered one.
  function factWeight(a, b) {
    const f = state.facts[factKey(a, b)];
    if (!f) return 6;
    const base = 6 - f.box;
    const tries = f.right + f.wrong;
    const errRate = tries ? f.wrong / tries : 0;
    return Math.max(1, Math.round(base * (1 + 3 * errRate) + (f.wrong > 0 ? 3 : 0)));
  }

  // The facts missed most often, worst first.
  function trickiestFacts(limit) {
    return allFacts()
      .map(([a, b]) => ({ a, b, f: state.facts[factKey(a, b)] }))
      .filter((x) => x.f && x.f.wrong > 0)
      .sort((x, y) => y.f.wrong / (y.f.right + y.f.wrong) - x.f.wrong / (x.f.right + x.f.wrong) || y.f.wrong - x.f.wrong || x.f.box - y.f.box)
      .slice(0, limit);
  }

  // Weighted pick. No fact twice in a row, and no fact more than a few times.
  function pickWeighted(pool, count) {
    const out = [];
    const used = {};
    const cap = Math.max(3, Math.ceil(count / pool.length) + 1);
    let bag = [];
    let guard = 0;
    while (out.length < count && guard++ < count * 50) {
      if (!bag.length) {
        pool.forEach((p) => {
          const w = factWeight(p[0], p[1]);
          for (let i = 0; i < w; i++) bag.push(p);
        });
        shuffle(bag);
      }
      const p = bag.pop();
      const k = factKey(p[0], p[1]);
      const last = out[out.length - 1];
      if (pool.length > 1 && last && factKey(last[0], last[1]) === k) continue;
      if ((used[k] || 0) >= cap) continue;
      used[k] = (used[k] || 0) + 1;
      out.push(randomOrder(p));
    }
    return out;
  }

  function buildReview() {
    const today = todayStr();
    const due = allFacts()
      .filter(([a, b]) => {
        const f = state.facts[factKey(a, b)];
        return f && f.box > 0 && f.due <= today;
      })
      .sort((p, q) => peekBox(p[0], p[1]) - peekBox(q[0], q[1]));
    const list = due.slice(0, REVIEW_SIZE);
    if (list.length < REVIEW_SIZE) {
      const fresh = [];
      LEARN_ORDER.filter((t) => t <= state.settings.maxFactor).forEach((t) => {
        for (let b = 1; b <= state.settings.maxFactor; b++) {
          const k = factKey(t, b);
          if (peekBox(t, b) === 0 && !fresh.some((p) => factKey(p[0], p[1]) === k)) fresh.push([t, b]);
        }
      });
      // Few facts due (for example on the first day): bring in more new ones.
      const room = REVIEW_SIZE - list.length;
      list.push(...fresh.slice(0, due.length < NEW_PER_REVIEW ? room : Math.min(NEW_PER_REVIEW, room)));
    }
    if (list.length < REVIEW_SIZE) {
      // Top up with the weakest facts already seen.
      const keys = new Set(list.map((p) => factKey(p[0], p[1])));
      const rest = shuffle(allFacts().filter((p) => !keys.has(factKey(p[0], p[1])) && peekBox(p[0], p[1]) > 0))
        .sort((p, q) => peekBox(p[0], p[1]) - peekBox(q[0], q[1]));
      list.push(...rest.slice(0, REVIEW_SIZE - list.length));
    }
    return shuffle(list).map(randomOrder);
  }

  /* ---------- quiz engine ---------- */

  let timers = [];
  let timeouts = [];
  function later(fn, ms) {
    timeouts.push(setTimeout(fn, ms));
  }
  function stopTimers() {
    timers.forEach((t) => clearInterval(t));
    timeouts.forEach((t) => clearTimeout(t));
    timers = [];
    timeouts = [];
    document.onkeydown = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }

  function record(a, b, correct, ms) {
    const f = getFact(a, b);
    const before = f.box + "|" + f.due;
    if (correct) {
      f.right++;
      // A fact moves up at most once per due date, so a long practice
      // session cannot rush it to "mastered" in one day.
      if (f.due <= todayStr()) {
        if (ms <= SLOW_MS) {
          f.box = Math.min(5, f.box + 1);
          f.due = todayStr(INTERVAL_DAYS[f.box]);
        } else {
          f.box = Math.max(1, f.box);
          f.due = todayStr(1);
        }
      }
    } else {
      f.wrong++;
      f.box = 1;
      f.due = todayStr();
    }
    // Only a change of box or due date stamps the fact, so an extra correct
    // answer on a device with an old copy cannot win the merge over newer progress.
    if (f.box + "|" + f.due !== before || !correct) f.t = Date.now();
    const d = state.days[todayStr()] || (state.days[todayStr()] = { answered: 0, correct: 0 });
    d.answered++;
    if (correct) d.correct++;
    save();
  }

  function startReview() {
    startQuiz({ title: "Daily Review", questions: buildReview(), retryWrong: true });
  }

  function startPractice(tables, count) {
    startQuiz({ title: "Practice", questions: pickWeighted(factsForTables(tables), count), retryWrong: true, again: () => startPractice(tables, count) });
  }

  function startTricky(count) {
    const pool = trickiestFacts(12).map((x) => [x.a, x.b]);
    if (!pool.length) return;
    if (pool.length < 8) {
      // Too few for a good round: add the weakest other facts already started.
      const have = new Set(pool.map((p) => factKey(p[0], p[1])));
      allFacts()
        .filter((p) => !have.has(factKey(p[0], p[1])) && peekBox(p[0], p[1]) > 0)
        .sort((p, q) => factWeight(q[0], q[1]) - factWeight(p[0], p[1]))
        .slice(0, 8 - pool.length)
        .forEach((p) => pool.push(p));
    }
    startQuiz({ title: "Trickiest Facts", questions: pickWeighted(pool, count), retryWrong: true, again: () => startTricky(count) });
  }

  function startSpeed(tables) {
    startQuiz({ title: "Speed Round", questions: pickWeighted(factsForTables(tables), 400), seconds: SPEED_SECONDS, again: () => startSpeed(tables) });
  }

  function startQuiz(opts) {
    stopTimers();
    titleEl.textContent = opts.title;
    const queue = opts.questions.slice();
    const plannedTotal = opts.seconds ? 0 : queue.length;
    let index = 0;
    let typed = "";
    let phase = "ask"; // ask | fix | wait
    let shownAt = 0;
    let firstTry = 0;
    let answered = 0;
    let correctCount = 0;
    const misses = [];
    const missedKeys = new Set();
    let timeLeft = opts.seconds || 0;
    let finished = false;

    h(
      '<section class="card">' +
        '<div class="quiz-top"><div class="bar"><div id="bar" style="width:0%"></div></div><div class="timer" id="timer"></div></div>' +
        '<div class="question" id="q"></div>' +
        '<div class="answer-box" id="ans"></div>' +
        '<div class="feedback" id="fb"></div>' +
        '<div class="pad" id="pad">' +
          [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => '<button data-k="' + n + '">' + n + "</button>").join("") +
          '<button class="del" data-k="del" aria-label="Delete">⌫</button>' +
          '<button data-k="0">0</button>' +
          '<button class="go" data-k="ok" aria-label="Check">✔</button>' +
        "</div></section>"
    );
    const qEl = document.getElementById("q");
    const ansEl = document.getElementById("ans");
    const fbEl = document.getElementById("fb");
    const barEl = document.getElementById("bar");
    const timerEl = document.getElementById("timer");

    function current() { return queue[index]; }

    function showQuestion() {
      const [a, b] = current();
      typed = "";
      phase = "ask";
      qEl.textContent = a + " × " + b;
      ansEl.textContent = "";
      ansEl.className = "answer-box";
      fbEl.textContent = "";
      fbEl.className = "feedback";
      shownAt = performance.now();
      if (!opts.seconds) {
        barEl.style.width = Math.round((answered / Math.max(plannedTotal, 1)) * 100) + "%";
        timerEl.textContent = Math.min(answered + 1, queue.length) + "/" + queue.length;
      }
      say(a + " times " + b);
    }

    function press(k) {
      if (finished || phase === "wait") return;
      if (k === "del") typed = typed.slice(0, -1);
      else if (k === "ok") return submit();
      else if (typed.length < 3) typed += k;
      ansEl.textContent = typed;
      ansEl.className = "answer-box";
    }

    function next() {
      if (finished) return;
      index++;
      if (index >= queue.length) return finish();
      showQuestion();
    }

    function submit() {
      if (!typed) return;
      const [a, b] = current();
      const correct = +typed === a * b;
      if (phase === "fix") {
        // Child retypes the right answer after a mistake.
        if (correct) {
          ansEl.className = "answer-box good";
          phase = "wait";
          later(next, 500);
        } else {
          typed = "";
          ansEl.textContent = "";
          ansEl.className = "answer-box bad";
        }
        return;
      }
      const ms = performance.now() - shownAt;
      record(a, b, correct, ms);
      answered++;
      if (correct) {
        correctCount++;
        if (!missedKeys.has(factKey(a, b))) firstTry++;
        ansEl.className = "answer-box good";
        fbEl.className = "feedback good";
        fbEl.textContent = ms > SLOW_MS && !opts.seconds ? "Correct! Try to be a bit faster next time." : pick(["Great!", "Yes!", "Awesome!", "Correct!", "Nice one!", "You got it!"]);
        beep(true);
        phase = "wait";
        later(next, opts.seconds ? 250 : 650);
      } else {
        beep(false);
        const k = factKey(a, b);
        if (!missedKeys.has(k)) {
          missedKeys.add(k);
          misses.push([a, b]);
        }
        ansEl.className = "answer-box bad";
        fbEl.className = "feedback bad";
        if (opts.seconds) {
          fbEl.textContent = a + " × " + b + " = " + a * b;
          phase = "wait";
          later(next, 1200);
          return;
        }
        fbEl.innerHTML =
          a + " × " + b + " = " + a * b + '<span class="help">' + esc(hintFor(a, b)) + " Type " + a * b + " to keep going.</span>";
        say(a + " times " + b + " is " + a * b);
        typed = "";
        later(() => { if (phase === "fix") { ansEl.textContent = ""; ansEl.className = "answer-box"; } }, 600);
        phase = "fix";
        if (opts.retryWrong) {
          // Ask the same fact again a few questions later.
          const pos = Math.min(queue.length, index + 4);
          queue.splice(pos, 0, [b, a]);
        }
      }
    }

    function finish() {
      finished = true;
      stopTimers();
      const total = opts.seconds ? answered : plannedTotal;
      const score = opts.seconds ? correctCount : firstTry;
      const pct = total ? score / total : 0;
      let earned = pct >= 0.95 ? 3 : pct >= 0.8 ? 2 : pct >= 0.5 ? 1 : 0;
      let headline = score + " / " + total;
      let newBest = false;
      if (opts.seconds) {
        headline = score + " correct";
        earned = score >= 30 ? 3 : score >= 20 ? 2 : score >= 10 ? 1 : 0;
        if (score > state.bestSpeed) {
          state.bestSpeed = score;
          newBest = true;
        }
      }
      state.stars += earned;
      save();
      if (earned >= 2 || newBest) confetti();
      const msg = newBest
        ? "New best score!"
        : earned === 3 ? "Amazing work, " + esc(state.settings.name) + "!" : earned === 2 ? "Great job!" : earned === 1 ? "Good effort! Keep practicing." : "Every try makes your brain stronger!";
      h(
        '<section class="card">' +
          '<div class="result-stars">' + "⭐".repeat(earned) + "☆".repeat(3 - earned) + "</div>" +
          '<div class="result-big">' + headline + "</div>" +
          '<p style="text-align:center;font-weight:700">' + msg + "</p>" +
        "</section>" +
        (misses.length
          ? '<section class="card"><h3>Facts to keep working on</h3><div class="miss-list">' +
            misses.map(([a, b]) => "<span>" + a + " × " + b + " = " + a * b + "</span>").join("") +
            '</div><p class="sub" style="margin-top:8px">These will come back in Daily Review.</p></section>'
          : "") +
        '<div class="row">' +
          (opts.again ? '<button class="btn" id="again">Play again</button>' : "") +
          '<button class="btn ghost" id="home">Home</button></div>'
      );
      if (opts.again) document.getElementById("again").addEventListener("click", opts.again);
      document.getElementById("home").addEventListener("click", goHome);
    }

    if (!queue.length) {
      finished = true;
      h('<section class="card"><h2>Nothing to review right now!</h2><p class="sub">Come back tomorrow, or try Practice.</p></section>' +
        '<button class="btn big" id="home">Home</button>');
      document.getElementById("home").addEventListener("click", goHome);
      return;
    }

    // React on pointerdown, not click: fast taps like 2, 2 for 22 then never
    // turn into a double-tap zoom or a lost tap on phones.
    const pad = document.getElementById("pad");
    pad.addEventListener("pointerdown", (e) => {
      const btn = e.target.closest("[data-k]");
      if (!btn) return;
      e.preventDefault();
      btn.classList.add("pressed");
      later(() => btn.classList.remove("pressed"), 120);
      press(btn.dataset.k);
    });
    pad.addEventListener("click", (e) => {
      // Only clicks without a pointer (keyboard or screen reader) get here as real presses.
      const btn = e.target.closest("[data-k]");
      if (btn && e.detail === 0) press(btn.dataset.k);
    });
    document.onkeydown = (e) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("del");
      else if (e.key === "Enter") press("ok");
      else return;
      e.preventDefault();
    };

    if (opts.seconds) {
      timerEl.textContent = timeLeft + "s";
      const started = Date.now();
      timers.push(
        setInterval(() => {
          const left = Math.max(0, opts.seconds - Math.floor((Date.now() - started) / 1000));
          timerEl.textContent = left + "s";
          barEl.style.width = Math.round(((opts.seconds - left) / opts.seconds) * 100) + "%";
          if (left <= 0 && !finished) finish();
        }, 200)
      );
    }
    showQuestion();
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  /* ---------- progress ---------- */

  function showProgress() {
    titleEl.textContent = "My Progress";
    const max = state.settings.maxFactor;
    let grid = '<table class="mgrid"><tr><th>×</th>';
    for (let b = 1; b <= max; b++) grid += "<th>" + b + "</th>";
    grid += "</tr>";
    for (let a = 1; a <= max; a++) {
      grid += "<tr><th>" + a + "</th>";
      for (let b = 1; b <= max; b++) {
        grid += '<td class="lv' + peekBox(a, b) + '" title="' + a + " x " + b + '">' + a * b + "</td>";
      }
      grid += "</tr>";
    }
    grid += "</table>";
    const facts = allFacts();
    const mastered = facts.filter(([a, b]) => peekBox(a, b) >= 4).length;
    const seen = facts.filter(([a, b]) => peekBox(a, b) > 0).length;
    const tricky = trickiestFacts(10);
    let days = "";
    for (let i = -6; i <= 0; i++) {
      const d = state.days[todayStr(i)];
      days += "<span>" + todayStr(i).slice(5) + ": " + (d ? d.correct + "/" + d.answered : "-") + "</span>";
    }
    h(
      '<section class="card"><div class="stats">' +
        "<div><b>" + mastered + "</b><small>mastered of " + facts.length + "</small></div>" +
        "<div><b>" + seen + "</b><small>facts started</small></div>" +
        "<div><b>" + streakDays() + "</b><small>day streak</small></div>" +
      "</div></section>" +
      '<section class="card"><h2>Times table map</h2><div class="grid-wrap">' + grid + "</div>" +
        '<div class="legend"><span class="lv0">Not yet</span><span class="lv1">Learning</span><span class="lv2">Getting it</span>' +
        '<span class="lv3">Good</span><span class="lv4">Strong</span><span class="lv5">Mastered</span></div></section>' +
      (tricky.length
        ? '<section class="card"><h2>Trickiest facts</h2><div class="miss-list">' +
          tricky.map((x) => "<span>" + x.a + " × " + x.b + " = " + x.a * x.b + " (missed " + x.f.wrong + ")</span>").join("") +
          '</div><button class="btn" id="practiceTricky" style="margin-top:12px">Practice these →</button></section>'
        : "") +
      '<section class="card"><h2>Last 7 days</h2><div class="skip">' + days + "</div></section>"
    );
    const pt = document.getElementById("practiceTricky");
    if (pt) pt.addEventListener("click", () => startTricky(20));
  }

  /* ---------- settings ---------- */

  function showSettings() {
    stopTimers();
    titleEl.textContent = "Settings";
    const s = state.settings;
    h(
      '<section class="card">' +
        '<div class="setting"><label for="sName">Name</label><input type="text" id="sName" maxlength="20" value="' + esc(s.name) + '"></div>' +
        '<div class="setting"><label for="sMax">Tables up to</label><select id="sMax">' +
          '<option value="10"' + (s.maxFactor === 10 ? " selected" : "") + ">10 × 10</option>" +
          '<option value="12"' + (s.maxFactor === 12 ? " selected" : "") + ">12 × 12</option></select></div>" +
        '<div class="setting"><label for="sSound">Sound effects</label><input type="checkbox" id="sSound"' + (s.sound ? " checked" : "") + "></div>" +
        '<div class="setting"><label for="sVoice">Read questions out loud</label><input type="checkbox" id="sVoice"' + (s.voice ? " checked" : "") + "></div>" +
      "</section>" +
      syncCardHtml() +
      '<section class="card"><h2>Backup</h2><p class="sub">' + (Sync.connected() ? "A backup code is a copy of the progress you can keep or paste on another device." : "Progress is saved on this device only. Copy the backup code to move it to another device.") + "</p>" +
        '<textarea id="backup"></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="btn ghost" id="export">Show backup code</button>' +
        '<button class="btn ghost" id="import">Load backup code</button></div><p class="sub" id="bMsg"></p></section>' +
      '<section class="card"><h2>Start over</h2><button class="btn ghost" id="reset">Reset all progress</button><p class="sub" id="rMsg"></p></section>'
    );
    const nameEl = document.getElementById("sName");
    nameEl.addEventListener("input", () => { state.settings.name = nameEl.value.trim() || "Friend"; touchSettings(); });
    document.getElementById("sMax").addEventListener("change", (e) => { state.settings.maxFactor = +e.target.value; touchSettings(); });
    document.getElementById("sSound").addEventListener("change", (e) => { state.settings.sound = e.target.checked; touchSettings(); });
    document.getElementById("sVoice").addEventListener("change", (e) => { state.settings.voice = e.target.checked; touchSettings(); say("Hello " + state.settings.name); });
    const disc = document.getElementById("syncOff");
    if (disc) disc.addEventListener("click", () => { Sync.disconnect(); showSettings(); });
    const conn = document.getElementById("syncConnect");
    if (conn) conn.addEventListener("click", () => {
      if (Sync.connect(document.getElementById("syncToken").value, "")) {
        showSettings();
      } else {
        document.getElementById("syncMsg").textContent = "That does not look like a GitHub token.";
      }
    });
    const linkBox = document.getElementById("syncLink");
    if (linkBox) linkBox.addEventListener("focus", () => linkBox.select());
    const choose = document.getElementById("syncChoose");
    if (choose) choose.addEventListener("click", showSyncChoice);
    const box = document.getElementById("backup");
    const msg = document.getElementById("bMsg");
    document.getElementById("export").addEventListener("click", () => {
      box.value = JSON.stringify(state);
      box.select();
      msg.textContent = "Copy this text and paste it on the other device.";
    });
    document.getElementById("import").addEventListener("click", () => {
      try {
        const data = JSON.parse(box.value);
        if (!data || typeof data.facts !== "object") throw new Error("bad");
        state = sanitize(data);
        save();
        msg.textContent = "Backup loaded!";
      } catch (e) {
        msg.textContent = "That backup code does not look right.";
      }
    });
    let armed = false;
    document.getElementById("reset").addEventListener("click", (e) => {
      if (!armed) {
        armed = true;
        e.target.textContent = "Tap again to really reset";
        document.getElementById("rMsg").textContent = Sync.connected()
          ? "This deletes all stars and progress on every synced device."
          : "This deletes all stars and progress on this device.";
        return;
      }
      const keepName = state.settings.name;
      state = defaultState();
      state.settings.name = keepName;
      state.resetAt = Date.now();
      state.settingsT = state.resetAt;
      save();
      goHome();
    });
  }

  /* ---------- sync screens ---------- */

  function syncCardHtml() {
    if (!Sync.connected()) {
      return (
        '<section class="card"><h2>Sync</h2><p class="sub">' + esc(Sync.describe()) +
        " To keep progress on GitHub and share it between devices, paste a GitHub token that can read and write gists.</p>" +
        '<div class="setting"><input type="text" id="syncToken" placeholder="GitHub token" autocomplete="off" autocapitalize="off" spellcheck="false" style="flex:1"></div>' +
        '<div class="row" style="margin-top:8px"><button class="btn" id="syncConnect">Connect</button></div><p class="sub" id="syncMsg"></p></section>'
      );
    }
    return (
      '<section class="card"><h2>Sync</h2><p class="sub">' + esc(Sync.describe()) + "</p>" +
      (Sync.link()
        ? '<p class="sub">Sync link for another device (keep it private, it contains the token):</p><textarea id="syncLink" readonly>' + esc(Sync.link()) + "</textarea>"
        : "") +
      '<div class="row" style="margin-top:8px">' +
        (Sync.status() === "choose" ? '<button class="btn" id="syncChoose">Choose progress</button>' : "") +
        '<button class="btn ghost" id="syncOff">Stop syncing on this device</button></div></section>'
    );
  }

  function summary(s) {
    const facts = Object.keys(s.facts).filter((k) => s.facts[k].box > 0).length;
    const mastered = Object.keys(s.facts).filter((k) => s.facts[k].box >= 4).length;
    return facts + " facts started, " + mastered + " mastered, " + s.stars + " stars";
  }

  function showSyncChoice() {
    const server = Sync.choice();
    if (!server) return;
    stopTimers();
    titleEl.textContent = "Sync";
    h(
      '<section class="card"><h2>Which progress should we keep?</h2>' +
        '<p class="sub">This device and GitHub both have progress.</p>' +
        '<p><b>This device:</b> ' + summary(state) + "<br><b>On GitHub:</b> " + summary(server) + "</p>" +
        '<div class="fact-list">' +
          '<button class="btn" data-how="both">Combine both</button>' +
          '<button class="btn ghost" data-how="server">Use the progress on GitHub</button>' +
          '<button class="btn ghost" data-how="device">Use this device\'s progress</button>' +
        "</div></section>"
    );
    app.querySelectorAll("[data-how]").forEach((b) =>
      b.addEventListener("click", () => {
        Sync.resolve(b.dataset.how);
        goHome();
      })
    );
  }

  function afterSync() {
    if (app.querySelector(".menu")) goHome();
    else if (document.getElementById("syncOff") && !document.getElementById("syncLink") && Sync.link()) showSettings();
  }

  starEl.textContent = "\u2B50 " + state.stars;
  Sync.start(showSyncChoice, afterSync);
  goHome();
})();
