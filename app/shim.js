// Standalone host-runtime bridge for Media Relay client.js.
// Provides the small set of Magpie globals client.js expects, backed by the
// plugin's own loopback HTTP service and window.magpie bridge messages.

(function () {
  "use strict";
  const _dirBase = location.pathname.endsWith("/") ? location.pathname : location.pathname.replace(/[^/]*$/, "");
  window.__MR_API_BASE__ = _dirBase;
  window.__MR_APP_BASE__ = _dirBase + "app/";

  // ---- safe storage (sandboxed opaque-origin frames lack localStorage) ----
  const memStore = new Map();
  function storeGet(k) {
    try { const v = window.localStorage.getItem(k); if (v !== null) return v; } catch {}
    return memStore.has(k) ? memStore.get(k) : null;
  }
  function storeSet(k, v) {
    memStore.set(k, String(v));
    try { window.localStorage.setItem(k, String(v)); } catch {}
  }
  window.__mrStore = { get: storeGet, set: storeSet };

  // ---- locale & i18n ----
  const boot = window.__MR_BOOT__ || {};
  const initialLang = storeGet("magpie.mr.lang") || boot.lang || navigator.language || "zh-CN";
  function normalizeLocale(l) {
    const s = String(l || "en");
    if (s === "zh" || s === "zh-CN" || s === "zh-Hans" || s.startsWith("zh-Hans-")) return "zh";
    if (s === "zh-TW" || s === "zh-HK" || s === "zh-MO" || s === "zh-Hant" || s.startsWith("zh-Hant-")) return "zh-TW";
    const p = s.split("-")[0].toLowerCase();
    if (["zh", "zh-TW", "ja", "de", "ko"].includes(s)) return s;
    if (["ja", "de", "ko", "en"].includes(p)) return p;
    return p === "zh" ? "zh" : "en";
  }
  window.locale = normalizeLocale(initialLang);
  window.__lang = window.locale;
  window.providers = null;
  window.web = false;
  window.rebuildTabCache = "";
  window.heroKindPick = "";
  window.riskMark = window.riskMark || function () {};
  window.__MR_I18N = window.__MR_I18N || {};
  try { document.documentElement.lang = window.locale === "zh" ? "zh-CN" : window.locale; } catch {}

  function t(s, vars) {
    const key = String(s);
    const dicts = (window.__MR_I18N || {})[window.locale] || (window.__MR_I18N || {}).en || {};
    let out = Object.prototype.hasOwnProperty.call(dicts, key) ? dicts[key] : key;
    if (vars) {
      for (const k in vars) {
        out = out.split("{" + k + "}").join(String(vars[k]));
      }
    }
    return out;
  }
  window.t = t;

  function inLang(by, fallback) {
    const lg = window.locale || "en";
    if (by && typeof by === "object") {
      return by[lg] || by[lg.split("-")[0]] || by.en || fallback;
    }
    return fallback;
  }
  window.inLang = inLang;

  // ---- DOM helpers ----
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text instanceof Node) e.append(text);
    else if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  window.el = el;
  window.CHEV_R = "m6.5 4.5 3 3.5-3 3.5";
  const CHECK_PATH = "m3.5 8.5 3 3 6-7";
  const COPY_ICON = "M5.5 5.5V3.5h7v7h-2M3.5 5.5h7v7h-7z";

  function svg(d, size = 12, stroke = 1.6) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 16 16");
    s.setAttribute("width", String(size));
    s.setAttribute("height", String(size));
    s.innerHTML = `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
    return s;
  }
  window.svg = svg;

  // ---- Icons (local /app/icons/<name>.svg|png served by the plugin service) ----
  const PNG_ICONS = new Set(["aigocode", "crush", "zcode", "alma", "hanako", "cindy", "lody", "typesafe", "atomcode", "snow", "mlx-serve", "gpustack", "mothx", "zoo-code", "catpaw", "openbot", "avibe", "kun", "nowledge-mem", "orca", "pi-desktop", "popagent", "hindsight", "copilot-app", "lody"]);
  function icon(name, lazy) {
    const e = el("span", "ic");
    e.dataset.icon = name || "";
    if (!name || name === "generic") {
      e.classList.add("generic");
      e.append(svg("M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9", 16, 1.4));
      return e;
    }
    if (name.startsWith("file:") || /^(data:image\/|https?:\/\/)/i.test(name)) {
      const img = el("img");
      if (lazy) img.loading = "lazy";
      img.alt = ""; img.draggable = false;
      img.src = name.startsWith("file:") ? ("/api/file-icon?p=" + encodeURIComponent(name.slice(5))) : name;
      img.onerror = () => { e.classList.add("generic"); e.replaceChildren(svg("M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9", 16, 1.4)); };
      e.append(img);
      return e;
    }
    if (/[:/]/.test(name)) return icon("generic");
    if (name.endsWith("-color") || PNG_ICONS.has(name)) {
      const img = el("img");
      if (lazy) img.loading = "lazy";
      img.src = `/app/icons/${encodeURIComponent(name)}.${PNG_ICONS.has(name) ? "png" : "svg"}`;
      img.alt = ""; img.draggable = false;
      img.onerror = () => {
        e.classList.add("generic");
        e.replaceChildren(svg("M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9", 16, 1.4));
      };
      e.append(img);
    } else {
      const m = el("span", "mask");
      const u = new URL(`/app/icons/${encodeURIComponent(name)}.svg`, location.href).href;
      m.style.setProperty("--i", `url("${u}")`);
      const probe = new Image();
      probe.onerror = () => {
        if (!m.isConnected) return;
        e.classList.add("generic");
        e.replaceChildren(svg("M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9", 16, 1.4));
      };
      probe.src = u;
      e.append(m);
    }
    return e;
  }
  window.icon = icon;

  // ---- status toast ----
  let statusTimer = null;
  function ensureStatusEl() {
    let s = document.getElementById("status");
    if (!s) {
      s = el("div", "status");
      s.id = "status";
      document.body.append(s);
    }
    return s;
  }
  function status(msg, kind = "", ms) {
    const s = ensureStatusEl();
    s.textContent = msg || "";
    s.className = "status" + (kind ? " " + kind : "");
    s.setAttribute("role", kind === "err" ? "alert" : "status");
    clearTimeout(statusTimer);
    if (!msg) return;
    const dur = ms || (kind === "err" ? 8000 : 3500);
    statusTimer = setTimeout(() => { s.textContent = ""; s.className = "status"; }, Math.min(15000, dur));
  }
  window.status = status;

  // ---- time helpers ----
  function pad2(n) { return String(n).padStart(2, "0"); }
  function restBack(d) {
    const dt = new Date(d);
    if (isNaN(dt)) return "";
    const sameDay = dt.toDateString() === new Date().toDateString();
    const time = pad2(dt.getHours()) + ":" + pad2(dt.getMinutes());
    if (sameDay) return time;
    return pad2(dt.getMonth() + 1) + "-" + pad2(dt.getDate()) + " " + time;
  }
  window.restBack = restBack;

  // ---- API client ----
  // All requests go to our own service on same origin; every request carries the per-process token.
  async function api(path, body, heads, signal) {
    path = String(path || "").replace(/#/g, "%23");
    const method = body === undefined ? "GET" : "POST";
    const headers = Object.assign({ "X-MR-Token": window.__MR_TOKEN__ || "" }, heads || {});
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const base = (window.__MR_API_BASE__ || (location.pathname.endsWith("/") ? location.pathname : location.pathname.replace(/[^/]*$/, "")));
    const res = await fetch(base + "api/" + path.replace(/^api\//, ""), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || undefined,
      cache: method === "GET" ? "no-store" : "default",
    });
    const ct = res.headers.get("content-type") || "";
    let data = null;
    if (ct.includes("application/json")) {
      data = await res.json().catch(() => null);
    } else {
      const txt = await res.text();
      data = txt;
    }
    if (!res.ok) {
      const msg = (data && typeof data === "object" && data.error) ? data.error : (typeof data === "string" && data.trim() ? data.trim() : `HTTP ${res.status}`);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  window.api = api;
  window.web = false;

  // ---- Clipboard ----
  function copyByCommand(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.append(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return ok;
  }

  async function copyQuietly(text) {
    try {
      const base = (window.__MR_API_BASE__ || (location.pathname.endsWith("/") ? location.pathname : location.pathname.replace(/[^/]*$/, "")));
      const res = await fetch(base + "api/mr/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MR-Token": window.__MR_TOKEN__ || "" },
        body: JSON.stringify({ text: String(text ?? "") }),
      });
      if (res.ok) return true;
    } catch {}
    try { await navigator.clipboard.writeText(String(text)); return true; } catch {}
    return copyByCommand(String(text));
  }
  window.copyQuietly = copyQuietly;

  async function copy(text, what, btn, message) {
    const ok = await copyQuietly(text);
    if (ok) {
      if (btn) {
        btn.classList.add("copied-ok");
        setTimeout(() => btn.classList.remove("copied-ok"), 1200);
      }
      status(message || t("{what} copied", { what: what || "" }), "ok");
    } else {
      status(t("Couldn't copy. Select it here and copy it yourself: {text}", { text: String(text) }), "err");
    }
  }
  window.copy = copy;

  function copyBtn(text, what, message) {
    const b = el("button", "copy");
    b.type = "button";
    b.title = t("Copy");
    b.append(svg(COPY_ICON, 12, 1.5));
    b.onclick = (ev) => { ev.stopPropagation(); copy(text, what, b, message); };
    return b;
  }
  window.copyBtn = copyBtn;

  // ---- Native-style dropdown menu (port of openProtoMenu) ----
  let protoMenu = null;
  let pointerAt = "";
  document.addEventListener("mousemove", (e) => { pointerAt = e.screenX + "," + e.screenY; }, { passive: true });

  function closeProtoMenu() {
    if (!protoMenu) return;
    const pm = protoMenu;
    protoMenu = null;
    try {
      pm.anchor.classList.remove("open");
      if (pm.anchor.hasAttribute("aria-expanded")) pm.anchor.setAttribute("aria-expanded", "false");
      pm.box.remove();
      document.removeEventListener("mousedown", pm.outside, true);
      document.removeEventListener("keydown", pm.keys, true);
      document.removeEventListener("scroll", pm.scroll, true);
      window.removeEventListener("resize", pm.resize);
      pm.done && pm.done();
    } catch {}
  }
  window.closeProtoMenu = closeProtoMenu;
  window.addEventListener("blur", closeProtoMenu);

  function placeMenu(box, anchor, align = "left") {
    const r = anchor.getBoundingClientRect();
    const pad = 8;
    let h = box.offsetHeight;
    let y = r.bottom + 5;
    const below = window.innerHeight - pad - y;
    const above = r.top - 5 - pad;
    if (h > below && above >= h) { y = r.top - 5 - h; box.classList.add("up"); }
    else if (h > below && above > below) { box.style.maxHeight = above + "px"; y = pad; box.classList.add("up"); }
    else if (h > below) { box.style.maxHeight = Math.max(below, 60) + "px"; }
    const w = box.offsetWidth;
    const left = (align === "right" ? r.right - w : r.left);
    box.style.left = Math.max(pad, Math.min(left, window.innerWidth - w - pad)) + "px";
    box.style.top = Math.max(pad, y) + "px";
    box.placed = () => { box.classList.remove("up"); box.style.maxHeight = ""; placeMenu(box, anchor, align); };
  }

  function openProtoMenu(anchor, opts, value, choose, head = "Protocol this key speaks", cls = "", align = "left", live = false, search = "") {
    closeProtoMenu();
    opts = Array.isArray(opts) ? opts : [];
    const multi = Array.isArray(value);
    const go = multi && opts.some((o) => o.go);
    let picked = multi ? [...value] : null;
    const isOn = (v, o) => o?.group
      ? o.group.every((g) => picked.includes(g))
      : typeof o?.ticked === "boolean"
        ? o.ticked
        : !multi ? v === value : (v === "" ? !picked.length : picked.includes(v));

    const box = el("div", "pop proto-menu mr-native-proto-menu" + (cls ? " " + cls : ""));
    box.setAttribute("role", "menu");
    // Force opaque surface immediately before measuring (never translucent, no purple glow)
    box.style.background = "var(--card)";
    box.style.backdropFilter = "none";
    box.style.webkitBackdropFilter = "none";

    const headText = head && head !== "Protocol this key speaks" ? t(head) : t(head);
    box.append(el("div", "pm-head", headText));

    let filter = null;
    if (search) {
      const top = el("div", "sc-top");
      filter = el("input", "sc-q");
      filter.placeholder = t(search);
      filter.setAttribute("aria-label", t(search));
      top.append(filter);
      box.append(top);
    }

    const tick = (b, o) => {
      b.classList.toggle("on", isOn(o.v, o));
      if (o.group) b.classList.toggle("mixed", !isOn(o.v, o) && o.group.some((g) => picked.includes(g)));
      b.setAttribute("aria-checked", String(isOn(o.v, o)));
      const tEl = b.querySelector(".pm-tick");
      if (tEl) tEl.replaceChildren(...(isOn(o.v, o) ? [svg(CHECK_PATH, 12, 1.9)] : []));
    };

    const items = opts.map((o) => {
      const b = el("button", "pm-item" + (o.group ? " pm-group" : o.go ? " pm-go" : ""));
      b.type = "button";
      b.dataset.val = o.v;
      b.disabled = !!o.off;
      if (o.title) b.title = o.title;
      b.setAttribute("role", o.go ? "menuitem" : o.group || multi && o.v && o.v !== "\x00" || typeof o.ticked === "boolean" ? "menuitemcheckbox" : "menuitemradio");
      const words = el("span", "pm-words");
      words.append(el("span", "pm-name", o.literalName ? o.name : t(o.name)));
      if (o.note) words.append(el("span", "pm-note", t(o.note)));
      b.append(el("span", "pm-tick"), words);
      tick(b, o);
      b.onclick = (e) => {
        e.stopPropagation();
        if (!multi || o.go) {
          closeProtoMenu();
          choose(o.go ? opts.map((o) => o.v).filter((v) => picked.includes(v)) : o.v, e);
          return;
        }
        if (o.group) {
          picked = isOn(o.v, o) ? picked.filter((v) => !o.group.includes(v)) : [...new Set([...picked, ...o.group])];
          items.forEach((it, i) => tick(it, opts[i]));
          if (live) choose(opts.map((o) => o.v).filter((v) => picked.includes(v)));
          return;
        }
        if (o.v === "\x00") return;
        if (!o.v) {
          picked = [];
          closeProtoMenu();
          if (live) choose([]);
          return;
        }
        picked = picked.includes(o.v) ? picked.filter((v) => v !== o.v) : [...picked, o.v];
        items.forEach((it, i) => tick(it, opts[i]));
        if (live) choose(opts.map((o) => o.v).filter((v) => picked.includes(v)));
      };
      b.onmouseenter = (e) => { if (e.screenX + "," + e.screenY !== pointerAt) b.focus({ preventScroll: true }); };
      box.append(b);
      return b;
    });

    if (filter) {
      filter.oninput = () => {
        const q = filter.value.trim().toLowerCase();
        items.forEach((b, i) => {
          if (!opts[i].group) b.hidden = !opts[i].always && !((opts[i].name || "") + " " + (opts[i].find || "") + " " + (opts[i].note || "")).toLowerCase().includes(q);
        });
        items.forEach((b, i) => {
          if (opts[i].group) b.hidden = !opts[i].group.some((v) => items.some((m, j) => opts[j].v === v && !m.hidden));
        });
      };
    }

    document.body.append(box);
    placeMenu(box, anchor, align);
    anchor.classList.add("open");
    if (anchor.hasAttribute("aria-expanded")) anchor.setAttribute("aria-expanded", "true");

    const outside = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) closeProtoMenu(); };
    const resize = () => { if (anchor.isConnected) placeMenu(box, anchor, align); else closeProtoMenu(); };
    const scroll = (e) => {
      if (box.contains(e.target)) return;
      if (e.target && e.target.matches && e.target.matches("input, textarea")) return;
      closeProtoMenu();
    };
    const keys = (e) => {
      const shown = items.filter((b) => !b.hidden && !b.disabled);
      const i = shown.indexOf(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeProtoMenu(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        const n = shown.length, down = e.key === "ArrowDown";
        if (n) shown[((i < 0 ? (down ? n - 1 : 0) : i) + (down ? 1 : n - 1)) % n].focus({ preventScroll: true });
      } else if (filter && e.key === "Enter" && document.activeElement === filter) {
        e.preventDefault();
        const first = shown.find((b) => !opts[items.indexOf(b)].group);
        if (first) first.click();
      }
    };
    const done = multi && !live && !go ? () => {
      if (picked.length === value.length && picked.every((v) => value.includes(v))) return;
      choose(opts.map((o) => o.v).filter((v) => picked.includes(v)));
    } : null;

    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", keys, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    protoMenu = { box, anchor, outside, keys, scroll, resize, done };

    const first = (filter || items.find((b) => b.classList.contains("on")) || items[0]);
    if (first) first.focus({ preventScroll: true });
  }
  window.openProtoMenu = openProtoMenu;

  // ---- Promise-based confirm modal (replaces host confirmAction) ----
  function confirmAction(title, message, actionLabel) {
    return new Promise((resolve) => {
      const back = el("div", "mr-modal-backdrop mr-confirm-backdrop");
      back.style.zIndex = "25000";
      const card = el("div", "mr-modal-card mr-confirm-card");
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");
      card.tabIndex = -1;
      card.append(el("div", "mr-modal-t", title || t("Confirm")));
      const p = el("p", "mr-modal-msg", message || "");
      p.style.margin = "10px 0 16px";
      p.style.color = "var(--fg-2)";
      p.style.lineHeight = "1.55";
      card.append(p);
      const bar = el("div", "mr-form");
      bar.style.justifyContent = "flex-end";
      bar.style.display = "flex";
      bar.style.gap = "8px";
      const no = el("button", "text", t("Cancel"));
      no.type = "button";
      const yes = el("button", "text primary", actionLabel || t("Confirm"));
      yes.type = "button";
      let done = false;
      const finish = (v) => {
        if (done) return; done = true;
        document.removeEventListener("keydown", onKey, true);
        back.remove();
        resolve(v);
      };
      no.onclick = () => finish(false);
      yes.onclick = () => finish(true);
      back.onclick = (e) => { if (e.target === back) finish(false); };
      const onKey = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); finish(false); }
        else if (ev.key === "Tab") {
          const f = [no, yes];
          const i = f.indexOf(document.activeElement);
          if (ev.shiftKey) { ev.preventDefault(); ev.stopImmediatePropagation(); f[(i <= 0 ? f.length : i) - 1].focus(); }
          else { ev.preventDefault(); ev.stopImmediatePropagation(); f[(i + 1) % f.length].focus(); }
        }
      };
      bar.append(no, yes);
      card.append(bar);
      back.append(card);
      document.body.append(back);
      document.addEventListener("keydown", onKey, true);
      yes.focus({ preventScroll: true });
    });
  }
  function confirmRemoval(name, consequence) {
    return confirmAction(t("Remove {name}?", { name }), t(consequence || "This removes the selected item. Continue?"), t("Remove"));
  }
  window.confirmRemoval = confirmRemoval;

  // ---- Theme & bridge sync with Magpie host window ----
  const bridgeState = { port: window.parent !== window };

  function applyTheme(theme) {
    if (!theme || typeof theme !== "object") return;
    const root = document.documentElement;
    if (typeof theme.dark === "boolean") {
      root.dataset.theme = theme.dark ? "dark" : "light";
      root.style.colorScheme = theme.dark ? "dark" : "light only";
    }
    if (theme.wall) root.setAttribute("data-magpie-wall", "");
    else root.removeAttribute("data-magpie-wall");

    const toks = theme.tokens || {};
    // Set both --magpie-* (bridge convention) and native --* variables client.css uses
    const nativeMap = {
      bg: "--bg", card: "--card", fg: "--fg", "fg-2": "--fg-2", muted: "--muted",
      faint: "--faint", line: "--line", accent: "--accent", "accent-soft": "--accent-soft",
      "accent-fg": "--accent-fg", green: "--green", red: "--red", amber: "--amber",
      font: "--font", code: "--mono-font", pane: "--card-2",
    };
    for (const [k, v] of Object.entries(toks)) {
      const s = String(v || "").trim();
      if (!s) continue;
      root.style.setProperty("--magpie-" + k, s);
      if (nativeMap[k]) root.style.setProperty(nativeMap[k], s);
      if (k === "font") {
        root.style.fontFamily = s;
        if (!s.includes("system-ui")) root.style.setProperty("--font", s);
      }
      if (k === "code") root.style.setProperty("--mono", s);
    }
    // Derive pill / track / card-2 shades that bridge TOKENS doesn't send explicitly, matching native app.css.
    const dark = root.dataset.theme === "dark";
    const hexToRgb = (c) => {
      const m = String(c).trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (!m) return null;
      let h = m[1];
      if (h.length === 3) h = h.split("").map((x) => x + x).join("");
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const cardRgb = hexToRgb(toks.card || "");
    const fgRgb = hexToRgb(toks.fg || "");
    if (!getComputedStyle(root).getPropertyValue("--pill").trim() || toks.__fromBridge !== false) {
      // Compute native pill relative to card surface
      if (cardRgb && fgRgb) {
        const mix = (alpha) => `rgba(${fgRgb[0]},${fgRgb[1]},${fgRgb[2]},${alpha})`;
        // Only override --pill if bridge supplied tokens (so custom accent/look themes stay coherent)
        if (toks.card || toks.pane) {
          root.style.setProperty("--pill", dark ? "rgba(255,255,255,.06)" : "#f1f1f4");
          root.style.setProperty("--pill-hover", dark ? "rgba(255,255,255,.1)" : "#e9e9ee");
          root.style.setProperty("--seg-track", dark ? "rgba(255,255,255,.04)" : "#e6e6eb");
          root.style.setProperty("--seg-thumb", dark ? "rgba(255,255,255,.15)" : "var(--card)");
          root.style.setProperty("--seg-edge", dark ? "inset 0 .5px 0 rgba(255,255,255,.08), 0 1px 2px rgba(0,0,0,.3)" : "0 1px 2px rgba(0,0,0,.14), 0 0 0 .5px rgba(0,0,0,.08)");
        }
      }
    }
    if (theme.lang) {
      const next = normalizeLocale(theme.lang);
      if (next !== window.locale) {
        window.locale = next;
        window.__lang = next;
      }
      root.lang = window.locale === "zh" ? "zh-CN" : window.locale;
    }
  }

  // Listen to parent window messages (theme push, visibility, action, hello reply)
  const pending = new Map();
  let nextRpcId = 1;
  function bridgeCall(method, params) {
    return new Promise((resolve, reject) => {
      if (window.parent === window) return resolve(null);
      const id = "mr" + (nextRpcId++) + "_" + Date.now();
      const timer = setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error("magpie bridge timeout")); }
      }, 6000);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      try { window.parent.postMessage({ magpie: 1, id, method, params }, "*"); } catch (e) { pending.delete(id); reject(e); }
    });
  }
  window.__mrBridgeCall = bridgeCall;

  window.addEventListener("message", (ev) => {
    if (window.parent !== window || ev.source !== window.parent) return;
    const m = ev.data;
    if (!m || typeof m !== "object" || m.magpie !== 1) return;
    if (m.event === "theme") {
      applyTheme(m.data);
      window.__mrRelang?.();
      return;
    }
    if (m.event === "visibility") {
      window.__mrVisible = m.data?.visible !== false;
      return;
    }
    if (m.event === "action") {
      // Row context menu -> open in Media Relay: switch to Providers and open that channel/provider
      const d = m.data || {};
      if (d.id === "open-relay" && d.provider && window.__mrJumpToProvider) {
        window.__mrJumpToProvider(d.provider.id || d.provider);
      }
      return;
    }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(Object.assign(new Error(m.error), m.code ? { code: m.code } : {}));
      else p.resolve(m.result);
    }
  });

  // Say hello to host on boot (clears host's 10s broken-page timer if still armed, and pulls fresh theme/options)
  (async function helloHost() {
    try {
      const info = await bridgeCall("hello");
      if (info && typeof info === "object") {
        applyTheme(info);
        window.__MR_HOST_OPTS__ = await bridgeCall("options.get").catch(() => ({}));
      }
    } catch {}
  })();

  // ---- Dual-form bootstrap ----
  // Form 1 (sidebar native page plugin container, magpie.page):
  //   host iframe loads page/index.html -> boot.js navigates to local HTTP service -> standalone page runs.
  // Form 2 (native in-window slot/tab container, e.g. a native `magpie` kernel slot host or embedded shell):
  //   client.js still calls `magpie.plugin("mediarelay", ctx => ctx.slots.add("page", part))` verbatim.
  //   Here we provide `magpie.plugin` so the very same registration contract also works when hosted in a
  //   native DOM tab container, AND in standalone HTTP page mode we run the captured part against #mr-view.
  let registeredPart = null;
  const nativeMagpie = window.magpie;
  if (nativeMagpie && typeof nativeMagpie.plugin === "function" && nativeMagpie.__isKernel) {
    // Running inside the real Magpie window kernel (native slot container): delegate straight to it.
    window.__MR_NATIVE_SLOT_MODE__ = true;
  } else {
    window.magpie = {
      plugin(id, setup) {
        const ctx = {
          config: {},
          onConfig() {},
          onDispose() {},
          slots: {
            add(slot, part) {
              if (slot === "page") registeredPart = part;
            },
          },
          ui: { el, button(label, onClick, cls = "text") { const b = el("button", cls, label); b.type = "button"; b.onclick = onClick; return b; } },
        };
        try { setup(ctx); } catch (e) { console.error("[media-relay] setup error:", e); }
      },
    };
  }

  // Jump from native provider context menu ("Open in Media Relay"): switch to Providers tab & filter/highlight
  window.__mrJumpToProvider = function (pid) {
    pid = String(pid || "").trim();
    if (!pid) return;
    const opts = Array.from(document.querySelectorAll(".opt[data-seg]"));
    const target = opts.find((o) => o.dataset.seg === "providers") || opts.find((o) => o.dataset.seg === "models");
    if (target) target.click();
    setTimeout(() => {
      const host = document.getElementById("mr-view") || document;
      const inp = host.querySelector('.mr-search-wrap input[type="search"], input[type="search"]');
      if (inp) {
        inp.value = pid;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      }
      setTimeout(() => {
        const rows = Array.from(host.querySelectorAll("[data-provider-id], .mr-r, .row"));
        const row = rows.find((r) => (r.getAttribute("data-provider-id") === pid) || (r.textContent || "").includes(pid));
        if (row) {
          row.scrollIntoView({ block: "center", behavior: "smooth" });
          row.classList.add("mr-flash-focus");
          setTimeout(() => row.classList.remove("mr-flash-focus"), 1800);
        }
      }, 350);
    }, 250);
  };

  window.__MR_START__ = function (mountEl) {
    const host = mountEl || document.getElementById("mr-view") || document.body;
    if (!registeredPart) {
      host.textContent = "Media Relay failed to initialize (no page part registered).";
      return null;
    }
    host.classList.add("mr-native-host");
    registeredPart.mount(host);
    // Initial providers read (native app.js provides `providers` via loads: "providers"; here we read it ourselves)
    api("providers").then((p) => { window.providers = p; }).catch(() => {}).finally(() => {
      try { registeredPart.open && registeredPart.open(); } catch (e) { console.error("[media-relay] open error:", e); }
    });
    // Keep `providers` fresh lightly when returning to the tab (so provider on/off states stay right)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) api("providers").then((p) => { window.providers = p; }).catch(() => {});
    });
    return registeredPart;
  };
})();
