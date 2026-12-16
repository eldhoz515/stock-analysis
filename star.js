/*
 * Stars for the stock-analysis reports.
 *
 * - On a report page: adds a Star button to every concall / announcement card,
 *   "s" toggles the star on the card in view, and a floating link opens starred.html.
 * - Saves a copy of each starred card in localStorage, so starred.html can list
 *   them without reopening old reports.
 * - Optional sync across devices through a private GitHub Gist (token with only
 *   the "gist" scope, kept in this browser's localStorage).
 * - Exposes window.SAStars for starred.html.
 */
(() => {
  const STORE_KEY = "sa-stars-v1";
  const SYNC_KEY = "sa-stars-sync";
  const GIST_FILE = "stock-analysis-stars.json";
  const SITE_BASE = new URL(".", document.currentScript.src).href;
  const DEFAULT_SECTIONS = [
    { id: "todo", name: "To research" },
    { id: "done", name: "Analyzed" },
  ];

  // ---------- state ----------

  function emptyState() {
    return { v: 1, sections: DEFAULT_SECTIONS.slice(), sectionsUpdatedAt: 0, items: {} };
  }

  function readState() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.items && Array.isArray(s.sections) && s.sections.length) return s;
    } catch (e) {}
    return emptyState();
  }

  let state = readState();
  const listeners = new Set();

  function emit() {
    listeners.forEach((fn) => {
      try {
        fn(state);
      } catch (e) {
        console.error(e);
      }
    });
  }

  function commit({ sync = true } = {}) {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    emit();
    if (sync) schedulePush();
  }

  // Another tab changed the stars
  window.addEventListener("storage", (e) => {
    if (e.key === STORE_KEY) {
      state = readState();
      emit();
    }
  });

  // Per item: newest updatedAt wins (deletes are kept as tombstones so they sync).
  // Sections: the newer list wins as a whole.
  function merge(a, b) {
    const out = {
      v: 1,
      sections: (b.sectionsUpdatedAt || 0) > (a.sectionsUpdatedAt || 0) ? b.sections : a.sections,
      sectionsUpdatedAt: Math.max(a.sectionsUpdatedAt || 0, b.sectionsUpdatedAt || 0),
      items: { ...a.items },
    };
    for (const [id, item] of Object.entries(b.items || {})) {
      const mine = out.items[id];
      if (!mine || (item.updatedAt || 0) > (mine.updatedAt || 0)) out.items[id] = item;
    }
    return out;
  }

  function sectionOf(item) {
    return state.sections.some((s) => s.id === item.section) ? item.section : state.sections[0].id;
  }

  function liveItems() {
    return Object.values(state.items).filter((i) => !i.deleted);
  }

  function itemsIn(sectionId) {
    return liveItems()
      .filter((i) => sectionOf(i) === sectionId)
      .sort((x, y) => x.order - y.order || x.starredAt - y.starredAt);
  }

  function nextOrder(sectionId) {
    const list = itemsIn(sectionId);
    return list.length ? list[list.length - 1].order + 1 : 0;
  }

  function touch(item, changes) {
    Object.assign(item, changes, { updatedAt: Date.now() });
  }

  // ---------- item operations (used by starred.html) ----------

  const api = {
    get state() {
      return state;
    },
    siteBase: SITE_BASE,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    sections: () => state.sections,
    itemsIn,
    count: () => liveItems().length,
    isStarred: (id) => !!(state.items[id] && !state.items[id].deleted),

    star(data) {
      const old = state.items[data.id];
      const section = old && old.deleted ? sectionOf(old) : state.sections[0].id;
      state.items[data.id] = {
        ...data,
        notes: (old && old.notes) || "",
        section,
        order: nextOrder(section),
        starredAt: Date.now(),
        updatedAt: Date.now(),
      };
      commit();
    },

    unstar(id) {
      const item = state.items[id];
      if (!item) return;
      touch(item, { deleted: true });
      commit();
    },

    restore(id) {
      const item = state.items[id];
      if (!item) return;
      const section = sectionOf(item);
      touch(item, { deleted: false, section, order: nextOrder(section) });
      commit();
    },

    setNotes(id, notes) {
      const item = state.items[id];
      if (!item || item.notes === notes) return;
      touch(item, { notes });
      commit();
    },

    moveToSection(id, sectionId) {
      const item = state.items[id];
      if (!item || sectionOf(item) === sectionId) return;
      touch(item, { section: sectionId, order: nextOrder(sectionId) });
      commit();
    },

    // Move one step up (-1) or down (+1) within its section
    shift(id, delta) {
      const item = state.items[id];
      const list = itemsIn(sectionOf(item));
      const i = list.findIndex((x) => x.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return;
      const other = list[j];
      const a = item.order;
      const b = other.order;
      touch(item, { order: b });
      touch(other, { order: a === b ? a - delta : a });
      commit();
    },

    // Put an item at position `index` of a section (drag and drop)
    placeAt(id, sectionId, index) {
      const item = state.items[id];
      if (!item) return;
      const list = itemsIn(sectionId).filter((x) => x.id !== id);
      index = Math.max(0, Math.min(index, list.length));
      const before = list[index - 1];
      const after = list[index];
      let order;
      if (!before && !after) order = 0;
      else if (!before) order = after.order - 1;
      else if (!after) order = before.order + 1;
      else order = (before.order + after.order) / 2;
      touch(item, { section: sectionId, order });
      commit();
    },

    addSection(name) {
      name = (name || "").trim();
      if (!name) return;
      state.sections = [...state.sections, { id: "s" + Date.now().toString(36), name }];
      state.sectionsUpdatedAt = Date.now();
      commit();
    },

    renameSection(sectionId, name) {
      name = (name || "").trim();
      if (!name) return;
      state.sections = state.sections.map((s) => (s.id === sectionId ? { ...s, name } : s));
      state.sectionsUpdatedAt = Date.now();
      commit();
    },

    moveSection(sectionId, delta) {
      const list = state.sections.slice();
      const i = list.findIndex((s) => s.id === sectionId);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      state.sections = list;
      state.sectionsUpdatedAt = Date.now();
      commit();
    },

    // Only empty sections, and never the last one
    removeSection(sectionId) {
      if (state.sections.length <= 1 || itemsIn(sectionId).length) return false;
      state.sections = state.sections.filter((s) => s.id !== sectionId);
      state.sectionsUpdatedAt = Date.now();
      commit();
      return true;
    },

    exportJson: () => JSON.stringify(state, null, 1),

    importJson(text) {
      const incoming = JSON.parse(text);
      if (!incoming || !incoming.items || !Array.isArray(incoming.sections)) {
        throw new Error("Not a stars export");
      }
      state = merge(state, incoming);
      commit();
    },
  };

  // ---------- GitHub Gist sync ----------

  function readSyncCfg() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_KEY)) || {};
    } catch (e) {
      return {};
    }
  }

  let syncCfg = readSyncCfg();
  let syncStatus = syncCfg.token ? "Not synced yet" : "Local only";
  let pushTimer = null;
  let syncing = Promise.resolve();
  const syncListeners = new Set();

  function setSyncStatus(s) {
    syncStatus = s;
    syncListeners.forEach((fn) => fn(s));
  }

  async function gh(path, options = {}) {
    const res = await fetch("https://api.github.com" + path, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${syncCfg.token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const msg = res.status === 401 ? "token rejected" : `GitHub ${res.status}`;
      throw new Error(msg);
    }
    return res.json();
  }

  async function readGist() {
    const gist = await gh(`/gists/${syncCfg.gistId}`);
    const file = gist.files && gist.files[GIST_FILE];
    if (!file) return emptyState();
    let content = file.content;
    if (file.truncated) content = await (await fetch(file.raw_url)).text();
    return JSON.parse(content || "{}");
  }

  // Pull, merge, and write back if the gist is missing anything we have
  function syncNow() {
    if (!syncCfg.token || !syncCfg.gistId) return Promise.resolve();
    syncing = syncing.then(async () => {
      setSyncStatus("Syncing…");
      try {
        const remote = await readGist();
        const merged = merge(state, remote.items ? remote : emptyState());
        const mergedText = JSON.stringify(merged);
        if (mergedText !== JSON.stringify(state)) {
          state = merged;
          localStorage.setItem(STORE_KEY, mergedText);
          emit();
        }
        if (mergedText !== JSON.stringify(remote)) {
          await gh(`/gists/${syncCfg.gistId}`, {
            method: "PATCH",
            body: JSON.stringify({ files: { [GIST_FILE]: { content: JSON.stringify(merged, null, 1) } } }),
          });
        }
        setSyncStatus("Synced " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      } catch (e) {
        console.error("Star sync failed", e);
        setSyncStatus("Sync failed: " + e.message);
      }
    });
    return syncing;
  }

  function schedulePush() {
    if (!syncCfg.token) return;
    clearTimeout(pushTimer);
    setSyncStatus("Unsynced changes");
    pushTimer = setTimeout(syncNow, 1500);
  }

  Object.assign(api, {
    syncStatus: () => syncStatus,
    syncConnected: () => !!syncCfg.token,
    onSyncStatus(fn) {
      syncListeners.add(fn);
      return () => syncListeners.delete(fn);
    },
    syncNow,

    // Uses the gist that already holds the stars file (another device set it up),
    // or creates a new private one.
    async connectSync(token) {
      syncCfg = { token: token.trim() };
      try {
        setSyncStatus("Connecting…");
        let gistId = null;
        for (let page = 1; page <= 10 && !gistId; page++) {
          const gists = await gh(`/gists?per_page=100&page=${page}`);
          const found = gists.find((g) => g.files && g.files[GIST_FILE]);
          if (found) gistId = found.id;
          if (gists.length < 100) break;
        }
        if (!gistId) {
          const created = await gh("/gists", {
            method: "POST",
            body: JSON.stringify({
              description: "Starred items from the stock-analysis reports",
              public: false,
              files: { [GIST_FILE]: { content: JSON.stringify(state, null, 1) } },
            }),
          });
          gistId = created.id;
        }
        syncCfg.gistId = gistId;
        localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
        await syncNow();
      } catch (e) {
        syncCfg = {};
        localStorage.removeItem(SYNC_KEY);
        setSyncStatus("Connect failed: " + e.message);
        throw e;
      }
    },

    disconnectSync() {
      syncCfg = {};
      localStorage.removeItem(SYNC_KEY);
      setSyncStatus("Local only");
    },
  });

  window.SAStars = api;

  // ---------- report pages ----------

  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  // The date the report covers: from the file name, else the "Generated for …" line
  function reportInfo() {
    const file = location.pathname.split("/").pop();
    const m = file.match(/(\d{4}-\d{2}-\d{2})/);
    if (m) return { date: m[1], url: location.origin + location.pathname };
    const lead = text(document.querySelector(".hero-section .lead"));
    const d = new Date(lead.replace(/^.*Generated for\s*/i, "").replace(/^.*-\s*/, ""));
    if (isNaN(d)) return { date: "", url: location.origin + location.pathname };
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    // yesterday.html gets overwritten daily; point at the dated copy instead
    return { date, url: new URL(`${date}_${date}.html`, location.href).href };
  }

  function cardData(card, report) {
    const kind = card.classList.contains("company-card") ? "concall" : "announcement";
    const company = text(card.querySelector(".company-name"));
    const links = Array.from(card.querySelectorAll("a[href]")).map((a) => a.href);
    const screenerUrl = links.find((h) => h.includes("screener.in")) || "";
    const docUrl = links.find((h) => !h.includes("screener.in") && !h.includes("github.io")) || "";
    const summary = text(card.querySelector(".summary-text"));
    const metrics = {};
    card.querySelectorAll(".metric-item").forEach((mi) => {
      const label = text(mi.querySelector(".metric-label"));
      if (label) metrics[label] = text(mi.querySelector(".metric-value"));
    });
    const id = `${report.date}|${kind}|${company}|${hash(summary || docUrl)}`;
    const anchor = "c-" + hash(id);
    return {
      id,
      anchor,
      kind,
      company,
      date: report.date,
      reportUrl: report.url + "#" + anchor,
      screenerUrl,
      docUrl,
      ret: text(card.querySelector(".price-change")),
      growth: text(card.querySelector(".growth-indicator")),
      metrics,
      summary,
    };
  }

  function injectStyles() {
    const css = `
      .sa-star-btn { display:inline-flex; align-items:center; gap:8px; color:#d4d4d4; font-weight:600;
        padding:12px 20px; border-radius:12px; background:#1a1a1a; border:1px solid #222; margin-top:10px;
        cursor:pointer; font:inherit; font-weight:600; transition:all .2s ease; }
      .sa-star-btn:hover { background:#222; }
      .sa-star-btn.on { color:#fbbf24; border-color:#5c4613; background:#1f1a0d; }
      .sa-fab { position:fixed; right:20px; bottom:20px; z-index:1000; display:flex; align-items:center; gap:8px;
        background:#1f1a0d; color:#fbbf24; border:1px solid #5c4613; border-radius:999px; padding:10px 16px;
        font-weight:600; text-decoration:none; box-shadow:0 4px 16px rgba(0,0,0,.6); }
      .sa-fab:hover { color:#fde68a; background:#2a2312; }
      .sa-toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); z-index:1001; background:#1a1a1a;
        color:#d4d4d4; border:1px solid #333; border-radius:10px; padding:10px 16px; font-size:.95rem;
        opacity:0; transition:opacity .2s ease; pointer-events:none; }
      .sa-toast.show { opacity:1; }
      .sa-flash { box-shadow:0 0 0 2px #fbbf24 !important; }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
  }

  let toastTimer;
  function toast(msg) {
    let el = document.querySelector(".sa-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "sa-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function enhanceReport(cards) {
    injectStyles();
    const report = reportInfo();
    const entries = cards.map((card) => {
      const data = cardData(card, report);
      card.id = data.anchor;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sa-star-btn";
      btn.title = "Star (s)";
      const row = card.querySelector(".company-header .d-flex") || card.querySelector(".company-header > div");
      (row || card).appendChild(btn);
      btn.addEventListener("click", (e) => {
        e.stopPropagation(); // the report scrolls to any clicked card
        toggle(data);
      });
      return { card, data, btn };
    });

    function toggle(data) {
      if (api.isStarred(data.id)) {
        api.unstar(data.id);
        toast(`Unstarred ${data.company}`);
      } else {
        api.star(data);
        toast(`Starred ${data.company}`);
      }
    }

    const fab = document.createElement("a");
    fab.className = "sa-fab";
    fab.href = SITE_BASE + "starred.html";
    fab.title = "Starred items";
    document.body.appendChild(fab);

    function render() {
      entries.forEach(({ data, btn }) => {
        const on = api.isStarred(data.id);
        btn.classList.toggle("on", on);
        btn.innerHTML = on ? '<i class="fas fa-star"></i> Starred' : '<i class="far fa-star"></i> Star';
      });
      fab.innerHTML = `<i class="fas fa-star"></i> ${api.count()}`;
    }
    api.subscribe(render);
    render();

    // "s" stars the card nearest the middle of the screen
    document.addEventListener("keydown", (e) => {
      if (e.key !== "s" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
      const mid = window.innerHeight / 2;
      let best = null;
      let bestDist = Infinity;
      entries.forEach((entry) => {
        const r = entry.card.getBoundingClientRect();
        const dist = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (dist < bestDist) {
          bestDist = dist;
          best = entry;
        }
      });
      if (best) {
        e.preventDefault();
        toggle(best.data);
      }
    });

    // Opened from the starred page: jump to the card
    if (location.hash.startsWith("#c-")) {
      const target = document.getElementById(location.hash.slice(1));
      if (target) {
        setTimeout(() => {
          target.scrollIntoView({ block: "start" });
          target.classList.add("sa-flash");
          setTimeout(() => target.classList.remove("sa-flash"), 2500);
        }, 50);
      }
    }
  }

  function init() {
    const cards = Array.from(document.querySelectorAll(".company-card, .announcement-card"));
    if (cards.length) enhanceReport(cards);
    // Any element with data-star-count shows the number of starred items
    const counters = () =>
      document.querySelectorAll("[data-star-count]").forEach((el) => (el.textContent = api.count()));
    api.subscribe(counters);
    counters();
    syncNow();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") syncNow();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
