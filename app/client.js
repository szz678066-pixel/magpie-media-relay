// Auto-bundled from Magpie Media Relay client.js (verbatim UI logic).
// Built-in media console in the shape of a relay dashboard, visually aligned
// with Magpie's own pages: same palette, badges, rows and segmented controls.
// It reads the window's caller-keys API and this page's own small media API;
// it never starts a second relay or writes to disk. Everything runs on the
// Magpie gateway.
//
// The Providers tab is this page's OWN channel list: key channels created
// here (id prefix "mr-") and signed-in accounts moved in from the Plugins
// tab. They are real Magpie providers marked with a MediaRelay profile, so
// Magpie's own Providers page, pickers and automatic choices leave them out
// and their models serve only the gateway's image/video routes. The Plugins
// tab installs Magpie plugins through the window's own plugins API (the
// same checks the Plugins page runs), signs in to their accounts through
// the same plugin-signin flow, and moves an account in or out of the relay.
magpie.plugin("mediarelay", (ctx) => {
  let page, tab = "overview", query = "", keys = null, keysErr = "", creating = false, busy = false;
  let addingProv = false, provBusy = false, editingProv = null, openedChan = null;
  let channels = [], tasks = null, prefs = null, dataDir = "", mediaErr = "", movableAccs = [];
  let openedPlug = null, mktKindFilter = "prov", showOtherAccts = false, chanQuery = "", chanFilter = "", skippedPlugs = 0, plugTab = "installed", marketItems = null, marketBusy = false, marketQuery = "", onlyMediaAccts = false, acctFilter = "",
  testCache = {},
  plugs = null, accts = null, plugsErr = "", plugBusy = "", installing = false, specDraft = "";
  let held = null; // an install the plugin check held back: {spec, report}
  let sign = null; // a plugin sign-in under way on this page (own small flow)
  // This page's own channels, from /api/media/overview: native providers
  // carrying the relay profile. Magpie's own providers stay on the native
  // Providers page until their account is moved here.
  const media = () => (channels || []).flatMap((ch) => [
    ...(ch.imageModels || []).map((m) => ({ id: ch.id + "/" + m, kind: "image", provider: ch.id, path: "/v1/images/generations" })),
    ...(ch.videoModels || []).map((m) => ({ id: ch.id + "/" + m, kind: "video", provider: ch.id, path: "/v1/videos" })),
  ]);
  const gw = () => providers?.gateway || {};
  const base = () => (gw().url || "http://127.0.0.1:3425") + "/v1";
  const mediaIds = () => media().map((m) => m.id);
  const routeOf = (m) => "POST " + (m.path || (m.kind === "image" ? "/v1/images/generations" : "/v1/videos"));
  const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

  async function loadKeys() {
    const before = JSON.stringify([keys, keysErr]);
    try { const out = await api("caller-keys"); keys = out.keys || []; keysErr = ""; }
    catch (e) { keysErr = e.message; keys = keys || []; }
    if (page && !page.hidden && JSON.stringify([keys, keysErr]) !== before) draw();
  }

  // The console's own small API: channel metadata, tasks, settings.
  const mediaDataSig = () => JSON.stringify([channels, movableAccs, prefs, dataDir, mediaErr, taskSig(tasks)]);
  const taskSig = (list) => JSON.stringify((list || []).map((t) => [t.id, t.status, t.finishedAt, t.progress, t.output, t.error]));
  async function loadMedia() {
    const before = mediaDataSig();
    try {
      const out = await api("media/overview");
      channels = out.channels || [];
      movableAccs = out.movableAccounts || [];
      tasks = out.tasks || [];
      prefs = out.settings || null;
      dataDir = out.dataDir || "";
      mediaErr = out.dataError || out.channelsError || out.settingsError || "";
    } catch (e) { mediaErr = e.message; tasks = tasks || []; }
    if (page && !page.hidden && mediaDataSig() !== before) draw();
  }
  async function loadPlugs() {
    const before = JSON.stringify([plugs, accts, plugsErr]);
    try { const out = await api("media/plugins"); plugs = out.plugins || []; accts = out.accounts || []; skippedPlugs = out.skippedNonProvider || 0; plugsErr = ""; }
    catch (e) { plugsErr = e.message; plugs = plugs || []; }
    if (page && !page.hidden && JSON.stringify([plugs, accts, plugsErr]) !== before) draw();
  }

  // Kind badge in the window's own token-badge language.
  const badge = (kind) => el("span", "mr-badge " + (kind === "image" ? "img" : "vid"), t(kind === "image" ? "Image" : "Video"));
  // A code sample: compact, scrolls both ways, never stretches the page.
  // ---- studio console shared primitives (p14) ----
  const ICON_S = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    term: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
    dl: '<path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    ext: '<path d="M14 4h6v6M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    layers: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    video: '<rect x="2" y="5" width="14" height="14" rx="2.5"/><path d="m16 10 6-3v10l-6-3"/>',
    plug: '<rect x="2" y="3" width="20" height="6" rx="2"/><rect x="2" y="15" width="20" height="6" rx="2"/><path d="M6 6h.01M6 18h.01"/>',
    key: '<circle cx="8" cy="16" r="4"/><path d="m10.8 13.2 8.2-8.2M17 7l2.5 2.5M14.5 9.5 17 12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
  };
  const introBar = (title, sub, rightNodes) => {
    const d = el("div", "mr-pintro");
    const l = el("div", "mr-pintro-l");
    l.append(el("div", "mr-pintro-t", title));
    if (sub) l.append(el("div", "mr-pintro-s", sub));
    const r = el("div", "mr-pintro-r");
    for (const n of rightNodes || []) if (n) r.append(n);
    d.append(l, r);
    return d;
  };
  const btn = (label, opts) => {
    const b = el("button", "mr-btn" + (opts?.pri ? " pri text primary" : opts?.soft ? " mr-btn-plain text action" : " text action"));
    b.type = "button";
    if (opts?.title) b.title = opts.title;
    b.style.display = "inline-flex";
    b.style.alignItems = "center";
    b.style.justifyContent = "center";
    b.style.gap = "5px";
    b.style.whiteSpace = "nowrap";
    if (opts?.icon) b.append(lineIcon(opts.icon, 13));
    if (label !== undefined && label !== null && label !== "") b.append(document.createTextNode(String(label)));
    if (opts?.onClick) b.onclick = opts.onClick;
    return b;
  };
  const qlink = (label, onClick, cls) => {
    const b = el("button", "mr-qlink" + (cls ? " " + cls : ""), label);
    b.type = "button";
    if (onClick) b.onclick = (e) => { e.stopPropagation(); onClick(e, b); };
    return b;
  };
  const kpiStrip = (items) => {
    const g = el("div", "mr-kpis");
    for (const it of items) {
      const c = el("button", "mr-kpi");
      c.type = "button";
      const k = el("div", "mr-kpi-k");
      if (it.icon) k.append(lineIcon(it.icon, 12));
      k.append(el("span", "", it.label));
      const v = el("div", "mr-kpi-v");
      if (it.htmlVal) v.append(it.htmlVal); else v.append(document.createTextNode(String(it.val)));
      if (it.unit) v.append(el("span", "unit", it.unit));
      const sub = el("div", "mr-kpi-s");
      if (it.subNode) sub.append(it.subNode); else if (it.sub) sub.textContent = it.sub;
      c.append(k, v, sub);
      c.onclick = () => { if (it.onClick) it.onClick(); };
      g.append(c);
    }
    return g;
  };
  // Clean native-look segmented control: selection shown via .opt.on itself (no floating .thumb JS slider
  // that could ever misposition, ghost, or replay motion). Zero host segs() dependency.
  const segBar = (items, current, onPick) => {
    const g = el("div", "segs mr-seg-clean");
    const updateOn = (id) => {
      for (const b of g.querySelectorAll(":scope > .opt")) {
        const on = b.dataset.seg === id;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      }
    };
    for (const it of items) {
      const b = el("button", "opt" + (current === it.id ? " on" : ""));
      b.type = "button";
      b.dataset.seg = it.id;
      b.setAttribute("aria-pressed", String(current === it.id));
      b.append(el("span", "opt-txt", it.label));
      if (it.n != null) b.append(el("span", "n", String(it.n)));
      b.onclick = (e) => {
        if (e) e.stopPropagation();
        updateOn(it.id);
        onPick(it.id);
        try { b.blur(); } catch (_) {}
      };
      g.append(b);
    }
    return g;
  };
  // membershipSeg: Native only / Shared / Relay only segmented control for an account
  const setMembershipMode = async (id, mode) => {
    const r = await api("media/channels/move", { id, in: mode !== "out", shared: mode === "shared" });
    channels = r.channels || channels; plugs = r.plugins || plugs; accts = r.accounts || accts;
    try { providers = await api("providers"); } catch (_) {}
    try { const ov = await api("media/overview"); movableAccs = ov.movableAccounts || movableAccs; } catch (_) {}
    status(t(mode === "out" ? "Moved back" : mode === "shared" ? "Shared on both sides" : "Moved to the relay"), "ok");
  };
  const membershipSeg = (id, inRelay, shared, name) => {
    const ids = ["out", "shared", "relay"];
    let lastCur = inRelay ? (shared ? "shared" : "relay") : "out";
    const seg = segBar([
      { id: "out", label: t("Native only") },
      { id: "shared", label: t("Shared here too") },
      { id: "relay", label: t("Relay only") },
    ], lastCur, async (mode) => {
      if (mode === lastCur) return;
      try {
        await setMembershipMode(id, mode);
        lastCur = mode;
        syncSegUI(seg, ids.indexOf(lastCur));
        const row = seg.closest(".mr-r");
        const titleEl = row ? row.querySelector(".mr-r-title") : null;
        if (titleEl) {
          const tIn = t("In the relay");
          const tSh = t("Shared here too");
          const tags = [...titleEl.querySelectorAll(".mr-tag")];
          const hasIn = tags.some((tg) => (tg.textContent || "").trim() === tIn);
          for (const tg of tags) {
            const txt = (tg.textContent || "").trim();
            if (mode === "out" && (txt === tIn || txt === tSh)) tg.remove();
            if (txt === tSh && mode !== "shared") tg.remove();
          }
          if (mode !== "out" && !hasIn) titleEl.append(el("span", "mr-tag", tIn));
          if (mode === "shared" && !tags.some((tg) => tg.isConnected && (tg.textContent || "").trim() === tSh)) {
            titleEl.append(el("span", "mr-tag", tSh));
          }
        }
      } catch (e) { status(t(e.message), "err"); }
    });
    return seg;
  };
  const syncSegUI = (seg, activeIdx) => {
    if (!seg) return;
    seg.classList.add("mr-seg-clean");
    const opts = [...seg.querySelectorAll(".opt")];
    opts.forEach((o, i) => {
      const on = i === activeIdx;
      o.classList.toggle("on", on);
      o.setAttribute("aria-pressed", String(on));
    });
    const th = seg.querySelector(".thumb");
    const onOpt = opts[activeIdx];
    if (th && onOpt && onOpt.offsetWidth) {
      th.style.width = onOpt.offsetWidth + "px";
      th.style.transform = "translateX(" + (onOpt.offsetLeft - 2) + "px)";
    }
  };
  const searchInput = (placeholder, value, onInput) => {
    const w = el("div", "mr-search-wrap");
    w.append(lineIcon(ICON_S.search, 13));
    const i = el("input", "mr-input2");
    i.type = "search";
    i.placeholder = placeholder;
    i.value = value || "";
    i.oninput = () => onInput(i.value, i);
    w.append(i);
    return [w, i];
  };
  const surface = (title, rightNodes, sub) => {
    const card = el("div", "mr-surface");
    const h = el("div", "mr-surface-h");
    const ht = el("div", "mr-surface-h-t");
    ht.append(el("span", "", title));
    if (sub) ht.append(el("span", "mr-surface-h-s", sub));
    const hr = el("div", "mr-pintro-r");
    for (const n of rightNodes || []) if (n) hr.append(n);
    h.append(ht, hr);
    card.append(h);
    return card;
  };
  const codeCard = (title, raw, codeHtmlLines) => {
    const c = el("div", "mr-cb");
    const h = el("div", "mr-cb-h");
    h.append(el("span", "mr-cb-t", title));
    const cb = el("button", "mr-cb-copy", t("Copy"));
    cb.type = "button";
    cb.onclick = async () => {
      await copyQuietly(raw);
      const old = cb.textContent;
      cb.textContent = t("Copied");
      setTimeout(() => { cb.textContent = old; }, 1200);
    };
    h.append(cb);
    const b = el("div", "mr-cb-b");
    for (const html of codeHtmlLines) {
      const ln = el("div");
      ln.innerHTML = html;
      b.append(ln);
    }
    c.append(h, b);
    return c;
  };
  const escHtml = (str) => String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const modelCurl = (m) => {
    const b = base();
    if (m.kind === "video") {
      return `curl ${b}/videos \\\n  -H "Authorization: Bearer magpie" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${m.id}","prompt":"a red panda surfing","seconds":"5"}'`;
    }
    return `curl ${b}/images/generations \\\n  -H "Authorization: Bearer magpie" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${m.id}","prompt":"a red panda surfing","size":"1024x1024"}'`;
  };
  const taskCurl = (tk) => {
    const kind = tk.kind === "video" ? "video" : "image";
    const model = (tk.model || (kind === "video" ? "sora-2" : "gpt-image-1")).replace(/"/g, "");
    const promptJson = JSON.stringify(tk.prompt || "a red panda surfing").replace(/^"|"$/g, "").replace(/'/g, "'\\''");
    const auth = `-H "Authorization: Bearer magpie"`;
    const b = base();
    if (kind === "video") {
      return `curl ${b}/videos \\\n  ${auth} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","prompt":"${prompt}","seconds":"5"}'`;
    }
    return `curl ${b}/images/generations \\\n  ${auth} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","prompt":"${prompt}"}'`;
  };
  const copyText = async (txt, what, btnEl) => {
    try {
      if (await copyQuietly(txt)) {
        if (btnEl) {
          const prev = btnEl.textContent;
          btnEl.textContent = t("Copied");
          btnEl.classList.add("copied");
          setTimeout(() => { btnEl.textContent = prev; btnEl.classList.remove("copied"); }, 1200);
        } else status(t("{what} copied", { what: what || t("Copy") }), "ok");
      } else {
        await copy(txt, what || t("Copy"));
      }
    } catch (e) { status(t(e.message), "err"); }
  };
  const fmtDur = (a, b) => {
    if (!a || !b) return "";
    const ms = new Date(b).getTime() - new Date(a).getTime();
    if (isNaN(ms) || ms < 0) return "";
    if (ms < 1000) return ms + " ms";
    const s = ms / 1000;
    if (s < 60) return (Math.round(s * 10) / 10) + "s";
    return Math.floor(s / 60) + "m " + Math.round(s % 60) + "s";
  };

  // ---- studio playground (p15) ----
  let pgKind = "image", pgModel = "", pgSize = "1024x1024", pgN = 1, pgSecs = "5";
  let pgPrompt = "", pgBusy = false, pgResults = [], pgModelTouched = false;

  const pgModelsOf = (kind) => {
    const out = [];
    for (const ch of channels || []) {
      const pool = kind === "video" ? (ch.videoModels || []) : (ch.imageModels || []);
      for (const m of pool) out.push({ id: ch.id + "/" + m, bare: m, chName: ch.name || ch.id, ch });
    }
    return out;
  };
  const pgEnsureModel = () => {
    const pool = pgModelsOf(pgKind);
    if (!pool.length) { pgModel = ""; return; }
    if (!pgModel || !pool.some((x) => x.id === pgModel)) pgModel = pool[0].id;
    if (pgKind === "image") {
      const okS = ["1024x1024", "1024x1536", "1536x1024", "auto"];
      if (!okS.includes(pgSize)) pgSize = "1024x1024";
    } else {
      const okS = ["1280x720", "1920x1080", "720x1280"];
      if (!okS.includes(pgSize)) pgSize = "1280x720";
    }
  };
  const pgPickInStudio = (kind, id, promptText) => {
    pgKind = kind || "image";
    pgModel = id || "";
    pgModelTouched = true;
    if (promptText != null) pgPrompt = promptText;
    if (pgKind === "image" && !["1024x1024", "1024x1536", "1536x1024", "auto"].includes(pgSize)) pgSize = "1024x1024";
    if (pgKind === "video" && !["1280x720", "1920x1080", "720x1280"].includes(pgSize)) pgSize = "1280x720";
    pgEnsureModel();
    if (tab === "studio") { rebuildTabCache = ""; refreshBody(true); fitTabsThumb(); }
    else switchToTab("studio");
  };
  const imgSrcOf = (item) => {
    if (item.url) return item.url;
    if (item.b64) return "data:" + (item.mime || "image/png") + ";base64," + item.b64;
    return "";
  };

  const openLightbox = (opts) => {
    document.querySelectorAll(".mr-lb").forEach((x) => x.remove());
    const prevFocus = document.activeElement;
    const lb = el("div", "mr-lb");
    lb.setAttribute("role", "dialog");
    lb.setAttribute("aria-modal", "true");
    lb.tabIndex = -1;
    const box = el("div", "mr-lb-box");
    const h = el("div", "mr-lb-h");
    h.append(el("span", "mr-surface-h-t", opts.title || (opts.kind === "video" ? t("Video") : t("Image"))));
    const hActs = el("div", "mr-pintro-r");
    if (opts.download) {
      const a = el("a", "mr-btn", t("Download original"));
      a.href = opts.download;
      a.setAttribute("download", opts.kind === "video" ? "video.mp4" : "image.png");
      hActs.append(a);
    }
    const closeB = btn(t("Close preview"), { onClick: () => closeLb() });
    hActs.append(closeB);
    h.append(hActs);
    const body = el("div", "mr-lb-b");
    if (opts.kind === "video") {
      const v = el("video");
      v.controls = true; v.autoplay = true; v.loop = true; v.playsInline = true;
      v.src = opts.src;
      body.append(v);
    } else {
      const im = el("img");
      im.src = opts.src; im.alt = opts.prompt || "";
      body.append(im);
    }
    box.append(h, body);
    if (opts.prompt) {
      const f = el("div", "mr-lb-f");
      const pt = el("div", "mr-res-prompt", opts.prompt); pt.style.webkitLineClamp = "unset";
      f.append(pt, qlink(t("Copy"), (e, b) => copyText(opts.prompt, t("Prompt"), b), "accent"));
      box.append(f);
    }
    lb.append(box);
    let closed = false;
    const closeLb = () => {
      if (closed) return;
      closed = true;
      lastModalCloseAt = Date.now();
      lb.remove();
      setBodySiblingsInert(lb, false);
      document.removeEventListener("keydown", onKey, true);
      restoreSafeFocus();
      if (sign || held) syncModalOverlays();
    };
    lb._mrClose = closeLb;
    lb.onclick = (e) => { if (e.target === lb) closeLb(); };
    document.body.append(lb);
    setBodySiblingsInert(lb, true);
    const onKey = (ev) => {
      if (!lb.isConnected) { document.removeEventListener("keydown", onKey, true); setBodySiblingsInert(lb, false); return; }
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); closeLb(); }
    };
    document.addEventListener("keydown", onKey, true);
    try { closeB.focus({ preventScroll: true }); } catch (_) { lb.focus({ preventScroll: true }); }
  };

  const buildResCard = (item) => {
    const card = el("div", "mr-res-card");
    if (item.taskId) card.dataset.tid = item.taskId;
    if (item.status === "failed" || (item.kind === "video" && item.status !== "completed")) {
      const b = el("div", "mr-gen-card");
      b.style.margin = "10px";
      b.style.borderColor = item.status === "failed" ? "rgba(220,38,38,.3)" : "";
      const top = el("div", "mr-gen-top");
      if (item.status !== "failed") top.append(el("span", "mr-spin"));
      const lbl = item.status === "failed" ? t("Failed") : item.progress ? `${t("Task running")} ${item.progress}%` : t("Processing video…");
      top.append(el("span", "", lbl));
      b.append(top, el("div", "mr-res-prompt", item.prompt || item.model));
      if (item.error) { const eb = el("div", "mr-errbox2", item.error); eb.style.marginBottom = "0"; b.append(eb); }
      if (item.status === "failed") {
        b.append(qlink(t("Copy curl"), (e, btnEl) => copyText(taskCurl({ kind: item.kind, model: item.model, prompt: item.prompt }), "curl", btnEl), "accent"));
      }
      card.append(b);
      return card;
    }
    const mbox = el("div", "mr-res-media");
    const src = item.kind === "video" ? item.videoUrl : imgSrcOf(item);
    if (item.kind === "video") {
      // show play poster badge overlay so clicking opens full player cleanly without restarting on redraw
      const vid = el("video");
      vid.muted = true; vid.preload = "metadata"; vid.playsInline = true;
      vid.onerror = () => {
        vid.style.display = "none";
        mbox.style.background = "var(--pill)";
      };
      vid.src = src;
      const pb = el("div", "mr-play-badge");
      const circle = el("span");
      circle.append(svg("M8 5v14l11-7z", 18, 1.5));
      pb.append(circle);
      mbox.append(vid, pb);
      mbox.onclick = () => openLightbox({ kind: "video", src, prompt: item.prompt, title: item.model, download: item.downloadUrl });
    } else {
      const im = el("img");
      im.loading = "lazy"; im.src = src; im.alt = item.prompt || "";
      im.onerror = () => {
        if (im.dataset.fbk) return;
        im.dataset.fbk = "1";
        im.remove();
        const fb = el("div", "mr-res-fallback");
        fb.style.cssText = "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:var(--pill);color:var(--muted);padding:14px;text-align:center;";
        fb.append(lineIcon(item.kind === "video" ? ICON_S.video : ICON_S.image, 24));
        fb.append(el("span", "", (item.prompt || item.model || "").slice(0, 42)));
        mbox.style.position = "relative";
        mbox.prepend(fb);
      };
      mbox.append(im);
      mbox.onclick = () => openLightbox({ kind: "image", src, prompt: item.prompt, title: item.model, download: item.downloadUrl || src });
    }
    card.append(mbox);
    const f = el("div", "mr-res-foot");
    f.append(el("div", "mr-res-prompt", item.prompt || "—"));
    const meta = el("div", "mr-res-meta");
    const left = el("span", "", [item.ms ? (item.ms / 1000).toFixed(1) + "s" : "", item.size || ""].filter(Boolean).join(" · ") || (item.kind === "video" ? t("Video") : t("Image")));
    meta.append(left);
    const rActs = el("div", "mr-pintro-r");
    rActs.append(qlink(t("Copy"), (e, b) => copyText(item.prompt || "", t("Prompt"), b)));
    if (item.kind === "image" && (item.downloadUrl || item.url || item.b64)) {
      const dl = el("a", "mr-qlink accent", t("Download"));
      dl.href = item.downloadUrl || src; dl.setAttribute("download", "image.png");
      rActs.append(dl);
    }
    meta.append(rActs);
    f.append(meta);
    card.append(f);
    return card;
  };

  const pollStudioVideo = (item) => {
    const started = Date.now();
    const tick = async () => {
      // stop polling if task is removed from results or stale > 12min
      if (!pgResults.includes(item) || Date.now() - started > 12 * 60 * 1000) return;
      let obj;
      try {
        obj = await api("media/play/video/" + encodeURIComponent(item.taskId));
      } catch (e) {
        // transient poll errors: retry gently unless 404/4xx hard error
        setTimeout(tick, 6000);
        return;
      }
      item.status = obj.status || item.status;
      item.progress = obj.progress || 0;
      if (obj.error) item.error = typeof obj.error === "string" ? obj.error : (obj.error.message || JSON.stringify(obj.error));
      if (item.status === "completed" || item.status === "succeeded") {
        item.status = "completed";
        item.videoUrl = "api/media/play/video/" + encodeURIComponent(item.taskId) + "/content";
        item.downloadUrl = item.videoUrl;
        item.ms = Date.now() - item.ts;
      } else if (item.status === "failed" || item.status === "expired" || item.status === "cancelled") {
        item.status = "failed";
        item.ms = Date.now() - item.ts;
      }
      // update card in place if mounted
      const mount = document.querySelector(`.mr-res-card[data-tid="${CSS.escape(item.taskId)}"]`);
      if (mount) mount.replaceWith(buildResCard(item));
      try { tasks = (await api("media/tasks")).tasks || tasks; } catch (_) {}
      if (item.status === "completed" || item.status === "failed") {
        renderPgStage();
        renderPgRecent();
        return;
      }
      setTimeout(tick, 3500);
    };
    setTimeout(tick, 3000);
  };

  let pgStageBodyRef = null, pgRecentRef = null;
  const renderPgStage = () => {
    const b = pgStageBodyRef;
    if (!b || !b.isConnected) return;
    let node;
    if (!pgResults.length) {
      const empty = el("div", "mr-pg-empty");
      const orb = el("div", "mr-pg-empty-orb mr-pg-empty-quiet");
      orb.append(lineIcon(pgKind === "video" ? ICON_S.video : ICON_S.image, 24));
      empty.append(orb, el("div", "mr-pg-empty-t", pgKind === "video" ? t("Your video will appear here") : t("Your image will appear here")));
      empty.append(el("div", "mr-pg-empty-s", t("Type a prompt on the left to start creating")));
      node = empty;
    } else {
      const grid = el("div", "mr-res-grid");
      for (const item of pgResults) {
        const cardNode = buildResCard(item);
        const k = item.taskId || item.url || item.b64 || item.prompt;
        if (k) cardNode.dataset.mkey = String(k).slice(0, 120);
        grid.append(cardNode);
      }
      node = grid;
    }
    b.replaceChildren(node);
  };

  const renderPgRecent = () => {
    const r = pgRecentRef;
    if (!r) return;
    r.replaceChildren();
    const outs = (tasks || []).filter((tk) => tk.output && (statusTone(tk.status) === "ok" || statusTone(tk.status) === "run")).slice(0, 8);
    if (!outs.length) return;
    r.append(secTitleWithAct(t("Recent relay outputs"), "", qlink(t("View all tasks") + " →", () => { if (tab === "tasks") { draw(); } else switchToTab("tasks"); }, "accent")));
    const grid = el("div", "mr-res-grid");
    for (const tk of outs) {
      const isVid = tk.kind === "video";
      const localUrl = "api/media/tasks/" + encodeURIComponent(tk.id) + "/download?inline=1";
      const dlUrl = "api/media/tasks/" + encodeURIComponent(tk.id) + "/download";
      const item = {
        kind: isVid ? "video" : "image",
        prompt: tk.prompt || tk.model,
        model: tk.model,
        downloadUrl: dlUrl,
      };
      if (isVid) item.videoUrl = localUrl;
      else item.url = localUrl;
      grid.append(buildResCard(item));
    }
    r.append(grid);
  };

  const runStudio = async () => {
    if (pgBusy) return;
    pgEnsureModel();
    if (!pgModel) return status(t(pgKind === "video" ? "No video models available" : "No image models available"), "err");
    const promptVal = pgPrompt.trim();
    if (!promptVal) return status(t("Type a prompt on the left to start creating"), "err");
    if (pgKind === "image") {
      pgBusy = true;
      const item = { kind: "image", prompt: promptVal, model: pgModel, size: pgSize === "auto" ? "" : pgSize, status: "loading" };
      // insert a placeholder shimmer while loading
      renderPgStage();
      if (pgStageBodyRef) {
        const ph = el("div", "mr-gen-card");
        const top = el("div", "mr-gen-top");
        top.append(el("span", "mr-spin"), el("span", "", t("Generating image…")));
        ph.append(top, el("div", "mr-shimmer"), el("div", "mr-res-prompt", promptVal));
        pgStageBodyRef.prepend(ph);
      }
      const t0 = performance.now();
      try {
        const body = { model: pgModel, prompt: promptVal, n: pgN };
        if (pgSize && pgSize !== "auto") body.size = pgSize;
        const out = await api("media/play/image", body);
        const arr = (out && out.data) || [];
        if (!arr.length) throw new Error(t("Failed"));
        item.ms = Math.round(performance.now() - t0);
        // multiple results get their own cards
        const created = arr.map((d, idx) => ({
          kind: "image", prompt: item.prompt, model: item.model, size: item.size, ms: item.ms,
          url: d.url || "", b64: d.b64_json || "", mime: d.mime_type || d.mime || "image/png",
          ts: Date.now(),
        }));
        pgResults = [...created, ...pgResults];
        try { tasks = (await api("media/tasks")).tasks || tasks; } catch (_) {}
        renderPgStage();
        renderPgRecent();
      } catch (e) {
        pgResults.unshift({ kind: "image", prompt: promptVal, model: pgModel, status: "failed", error: e.message, ms: Math.round(performance.now() - t0) });
        renderPgStage();
      } finally {
        pgBusy = false;
        const goB = document.querySelector(".mr-pg-go");
        if (goB) { goB.disabled = false; }
      }
      return;
    }

    // video flow
    pgBusy = true;
    const goB = document.querySelector(".mr-pg-go");
    if (goB) goB.disabled = true;
    try {
      const out = await api("media/play/video", { model: pgModel, prompt: promptVal, size: pgSize, seconds: pgSecs });
      const taskId = out && (out.id || out.task_id);
      if (!taskId) throw new Error((out && out.error && out.error.message) || t("Failed"));
      const item = { kind: "video", taskId, prompt: promptVal, model: pgModel, size: pgSize, status: "in_progress", progress: 0, ts: Date.now() };
      pgResults.unshift(item);
      renderPgStage();
      pgBusy = false;
      if (goB && goB.isConnected) goB.disabled = false;
      pollStudioVideo(item);
    } catch (e) {
      status(t(e.message), "err");
      pgBusy = false;
      if (goB && goB.isConnected) goB.disabled = false;
    }
  };

  const studioPane = () => {
    pgEnsureModel();
    const box = el("div", "mr-pane");
    box.append(introBar(t("Studio playground"), t("Only image and video gateway routes, never in chat model lists"), [
      qlink(t("Connect") + " →", () => { if (tab === "connect") { draw(); } else switchToTab("connect"); }, "accent"),
    ]));
    { const mb = buildMovableBanner(null); if (mb) box.append(mb); }

    const wrap = el("div", "mr-pg");
    // Left control panel
    const side = el("div", "mr-pg-side");
    const modeBar = segBar([
      { id: "image", label: t("Image") },
      { id: "video", label: t("Video") },
    ], pgKind, (k) => {
      if (pgKind === k) return;
      pgKind = k;
      pgSize = k === "image" ? "1024x1024" : "1280x720";
      pgModel = "";
      pgEnsureModel();
      refreshBody(true);
    });
    modeBar.classList.add("mr-pg-mode-seg", "mr-pg-mode");
    side.append(modeBar);

    // Model selector
    const mf = el("div", "mr-pg-field");
    mf.append(el("div", "mr-pg-lab", t("Model")));
    const pool = pgModelsOf(pgKind);
    const mItems = pool.length ? pool.map((it) => [it.id, it.chName + " · " + it.bare]) : [["", t(pgKind === "video" ? "No video models available" : "No image models available")]];
    const msel = nativeSelect("mr-pg-select-wrap", mItems, pool.length ? (pgModel || pool[0].id) : "", (v) => { pgModel = v; pgModelTouched = true; }, { head: t("Model") });
    msel.classList.add("mr-pg-select-native");
    const realSel = msel.querySelector("select");
    realSel.className = "mr-pg-select mr-native-sel";
    realSel.value = msel.value;
    realSel.onchange = () => { pgModel = realSel.value; pgModelTouched = true; };
    mf.append(msel);
    side.append(mf);

    // Prompt area
    const pf = el("div", "mr-pg-field");
    pf.append(el("div", "mr-pg-lab", t("Prompt"), el("span", "mr-surface-h-s", "Ctrl+Enter")));
    const ta = el("textarea", "mr-pg-ta");
    ta.placeholder = t(pgKind === "video" ? "Describe the video scene, motion and camera…" : "Describe what you want to draw…");
    ta.value = pgPrompt;
    ta.oninput = () => { pgPrompt = ta.value; };
    ta.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runStudio(); } };
    pf.append(ta);
    side.append(pf);

    // Inspiration presets (only fill prompt, never auto-spend)
    const insWrap = el("div", "mr-pg-field");
    insWrap.append(el("div", "mr-pg-lab", t("Inspiration")));
    const insList = el("div", "mr-pg-insp");
    const iKeys = pgKind === "video" ? ["Inspiration video 1", "Inspiration video 2", "Inspiration video 3"] : ["Inspiration preset 1", "Inspiration preset 2", "Inspiration preset 3"];
    for (const ik of iKeys) {
      const txt = t(ik);
      const b = el("button", "mr-pg-insp-btn", txt);
      b.type = "button"; b.title = txt;
      b.onclick = () => { pgPrompt = txt; ta.value = txt; ta.focus({ preventScroll: true }); };
      insList.append(b);
    }
    insWrap.append(insList);
    side.append(insWrap);

    // Size / ratio
    const sf = el("div", "mr-pg-field");
    sf.append(el("div", "mr-pg-lab", t("Aspect ratio")));
    const sp = el("div", "mr-pg-pills");
    const sizeOpts = pgKind === "video"
      ? [["1280x720", "16:9 · 720P"], ["1920x1080", "16:9 · 1080P"], ["720x1280", "9:16 · 720P"]]
      : [["1024x1024", "1:1 · 1024"], ["1536x1024", "3:2"], ["1024x1536", "2:3"], ["auto", "Auto"]];
    for (const [val, lab] of sizeOpts) {
      const b = el("button", "mr-pg-pill" + (pgSize === val ? " on" : ""), lab);
      b.type = "button";
      b.onclick = () => { pgSize = val; for (const sib of sp.children) sib.classList.remove("on"); b.classList.add("on"); };
      sp.append(b);
    }
    sf.append(sp);
    side.append(sf);

    if (pgKind === "image") {
      const nf = el("div", "mr-pg-field");
      nf.append(el("div", "mr-pg-lab", t("Quantity")));
      const np = el("div", "mr-pg-pills");
      for (const n of [1, 2, 3, 4]) {
        const b = el("button", "mr-pg-pill" + (pgN === n ? " on" : ""), String(n));
        b.type = "button";
        b.onclick = () => { pgN = n; for (const sib of np.children) sib.classList.remove("on"); b.classList.add("on"); };
        np.append(b);
      }
      nf.append(np);
      side.append(nf);
    } else {
      const df = el("div", "mr-pg-field");
      df.append(el("div", "mr-pg-lab", t("Duration (s)")));
      const dp = el("div", "mr-pg-pills");
      for (const s of ["4", "5", "6", "10"]) {
        const b = el("button", "mr-pg-pill" + (pgSecs === s ? " on" : ""), s + "s");
        b.type = "button";
        b.onclick = () => { pgSecs = s; for (const sib of dp.children) sib.classList.remove("on"); b.classList.add("on"); };
        dp.append(b);
      }
      df.append(dp);
      side.append(df);
    }

    const go = el("button", "mr-pg-go" + (pgKind === "video" ? " vid" : ""));
    go.type = "button";
    go.disabled = pgBusy || !pool.length;
    go.append(lineIcon(pgKind === "video" ? ICON_S.video : ICON_S.image, 15), el("span", "", pgBusy ? t("Generating image…") : (pgKind === "video" ? t("Run video generation") : t("Run image generation"))));
    go.onclick = runStudio;
    side.append(go);

    // Right stage
    const main = el("div", "mr-pg-main");
    const stage = el("div", "mr-pg-stage");
    const sh = el("div", "mr-pg-stage-h");
    const st = el("div", "mr-pg-stage-t");
    const dot = el("span", "mr-dotline" + (pgBusy ? " a" : " g"));
    dot.append(el("i"), document.createTextNode(pgBusy ? t("Generating image…") : t("Studio ready")));
    st.append(dot);
    sh.append(st);
    if (pgResults.length) {
      sh.append(qlink(t("Clear finished"), () => { pgResults = []; renderPgStage(); }));
    }
    const sb = el("div", "mr-pg-stage-b");
    pgStageBodyRef = sb;
    stage.append(sh, sb);
    main.append(stage);
    const recentHost = el("div", "");
    recentHost.style.display = "flex"; recentHost.style.flexDirection = "column"; recentHost.style.gap = "10px";
    pgRecentRef = recentHost;
    main.append(recentHost);
    wrap.append(side, main);
    box.append(wrap);

    // re-render after box mounts into the live page tree so results persist across tab switches
    setTimeout(() => { if (pgStageBodyRef && pgStageBodyRef.isConnected) { renderPgStage(); renderPgRecent(); } }, 0);
    return box;
  };


  // ---- overview (VoAPI / New API console × local media gallery, native skin) ----
  const fmtAgo = (s) => {
    if (!s) return "";
    const sec = Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 1000));
    if (isNaN(sec)) return "";
    if (sec < 60) return t("Just now");
    if (sec < 3600) return t("{n} min ago", { n: Math.floor(sec / 60) });
    if (sec < 86400) return t("{n} hours ago", { n: Math.floor(sec / 3600) });
    return fmtTime(s);
  };
  const isPicName = (n) => /\.(png|jpe?g|webp|gif)$/i.test(n || "");

  const lineIcon = (paths, size) => {
    const ns = "http://www.w3.org/2000/svg";
    const elSvg = document.createElementNS(ns, "svg");
    elSvg.setAttribute("width", String(size || 14));
    elSvg.setAttribute("height", String(size || 14));
    elSvg.setAttribute("viewBox", "0 0 24 24");
    elSvg.setAttribute("fill", "none");
    elSvg.setAttribute("stroke", "currentColor");
    elSvg.setAttribute("stroke-width", "1.75");
    elSvg.setAttribute("stroke-linecap", "round");
    elSvg.setAttribute("stroke-linejoin", "round");
    elSvg.innerHTML = paths;
    return elSvg;
  };

  const copyFeedback = (b) => {
    if (!b) return;
    const old = b.textContent;
    b.classList.add("copied-ok");
    b.textContent = t("Copied");
    clearTimeout(b._ct);
    b._ct = setTimeout(() => { b.classList.remove("copied-ok"); b.textContent = old; }, 1300);
  };
  const TAB_ICONS = {
    studio: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>',
    overview: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    providers: '<rect x="2" y="3" width="20" height="6" rx="2"/><rect x="2" y="15" width="20" height="6" rx="2"/><path d="M6 6h.01M6 18h.01"/>',
    plugins: '<path d="M12 2v6m0 8v6M2 12h6m8 0h6"/><rect x="8" y="8" width="8" height="8" rx="2"/>',
    models: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
    keys: '<circle cx="8" cy="16" r="4"/><path d="m10.8 13.2 8.2-8.2M17 7l2.5 2.5M14.5 9.5 17 12"/>',
    tasks: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    connect: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  };

  const secTitleWithAct = (title, sub, actNode) => {
    const d = el("div", "mr-pintro");
    const l = el("div", "mr-pintro-l");
    l.append(el("div", "mr-pintro-t", title));
    if (sub) l.append(el("div", "mr-pintro-s", sub));
    const r = el("div", "mr-pintro-r");
    if (actNode) r.append(actNode);
    d.append(l, r);
    return d;
  };
  let bannerMoveShared = true; // default suggestion: keep on both sides (user can switch before clicking)
  let movPickSel = null, movPickUserCleared = false; // null = default all candidates on first draw
  const buildMovableBanner = (afterMove) => {
    if (!movableAccs.length) return null;
    const curIds = new Set(movableAccs.map((a) => a.id));
    if (movPickSel === null) { movPickSel = new Set(curIds); }
    else {
      // Newly appeared candidates default to checked (unless user explicitly cleared all)
      if (!movPickUserCleared) for (const id of curIds) movPickSel.add(id);
      for (const id of [...movPickSel]) if (!curIds.has(id)) movPickSel.delete(id);
    }
    if (movPickSel.size === 0 && !movPickUserCleared && curIds.size > 0) movPickSel = new Set(curIds);
    const selCount = movPickSel.size;

    const card = el("div", "mr-mov-panel");
    // header: title + count badge + select-all/none quiet links
    const top = el("div", "mr-movp-top");
    const tl = el("div", "mr-movp-tl");
    tl.append(el("span", "mr-movp-title", t("Add your signed-in media accounts")), el("span", "mr-movp-count", t("{n} accounts", { n: movableAccs.length })));
    const tr = el("div", "mr-movp-links");
    const refreshPickerUI = () => {
      for (const c of grid.querySelectorAll(".mr-mov-chip")) {
        const on = movPickSel.has(c.dataset.mid);
        c.classList.toggle("on", on);
        c.setAttribute("aria-pressed", String(on));
        const ck = c.querySelector(".mr-mov-ck");
        if (ck) ck.innerHTML = on ? '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5 6.5 12 13 4.5"/></svg>' : "";
      }
      const n = movPickSel.size;
      goBtn.textContent = n ? t("Add selected") + ` (${n})` : t("Pick at least one account");
      goBtn.disabled = n === 0;
      modeHint.textContent = t(bannerMoveShared ? "Shown on both Providers and Media Relay" : "Hidden from Providers, Media Relay only");
      const curMode = bannerMoveShared ? "shared" : "relay";
      for (const o of modeWrap.querySelectorAll(".segs .opt")) {
        const want = o.dataset.seg === curMode;
        o.classList.toggle("on", want);
        o.setAttribute("aria-pressed", String(want));
      }
    };
    tr.append(
      qlink(t("Select all"), () => { movPickUserCleared = false; movPickSel = new Set(movableAccs.map((a) => a.id)); refreshPickerUI(); }),
      qlink(t("Clear"), () => { movPickUserCleared = true; movPickSel = new Set(); refreshPickerUI(); }, "muted"),
    );
    top.append(tl, tr);

    // account chips grid: every account gets its own clickable check-card
    const grid = el("div", "mr-movp-grid");
    for (const a of movableAccs) {
      const on = movPickSel.has(a.id);
      const chip = el("button", "mr-mov-chip" + (on ? " on" : ""));
      chip.type = "button";
      chip.dataset.mid = a.id;
      chip.dataset.mkey = a.id;
      chip.setAttribute("aria-pressed", String(on));
      const ck = el("span", "mr-mov-ck");
      if (on) ck.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5 6.5 12 13 4.5"/></svg>';
      chip.append(ck);
      const av = avatarTile({ icon: a.icon, name: a.name || a.id });
      chip.append(av);
      const body = el("div", "mr-mov-cb");
      body.append(el("div", "mr-mov-cn", a.name || a.id));
      const meta = [];
      if (a.imageN) meta.push(t("Image") + " " + a.imageN);
      if (a.videoN) meta.push(t("Video") + " " + a.videoN);
      body.append(el("div", "mr-mov-cm", meta.join(" · ")));
      chip.append(body);
      chip.onclick = () => {
        if (movPickSel.has(a.id)) movPickSel.delete(a.id); else { movPickSel.add(a.id); movPickUserCleared = false; }
        refreshPickerUI();
      };
      grid.append(chip);
    }

    // bottom action bar: mode segmented + single primary CTA showing selected count
    const foot = el("div", "mr-movp-foot");
    const modeWrap = el("div", "mr-movp-mode");
    modeWrap.append(el("span", "mr-movp-mlabel", t("Where to show")));
    modeWrap.append(segBar([
      { id: "shared", label: t("Shared here too") },
      { id: "relay", label: t("Relay only") },
    ], bannerMoveShared ? "shared" : "relay", (m) => { bannerMoveShared = m === "shared"; refreshPickerUI(); }));
    const modeHint = el("span", "mr-movp-hint", t(bannerMoveShared ? "Shown on both Providers and Media Relay" : "Hidden from Providers, Media Relay only"));

    const goBtn = btn(selCount ? t("Add selected") + ` (${selCount})` : t("Pick at least one account"), {
      pri: true,
      onClick: async () => {
        if (!selCount || goBtn.disabled) return;
        goBtn.disabled = true;
        const ids = [...movPickSel];
        for (const id of ids) {
          try {
            const r = await api("media/channels/move", { id, in: true, shared: bannerMoveShared });
            channels = r.channels || channels; plugs = r.plugins || plugs; accts = r.accounts || accts;
            movableAccs = (movableAccs || []).filter((x) => x.id !== id);
            providers = await api("providers");
          } catch (e) { status(t(e.message), "err"); }
        }
        movableAccs = movableAccs || [];
        movPickSel = new Set(movableAccs.map((a) => a.id)); // remaining default to checked for next batch
        await loadMedia();
        status(t("Moved to the relay"), "ok");
        draw();
        if (afterMove) afterMove();
      },
    });
    if (!selCount) goBtn.disabled = true;

    const rightAct = el("div", "mr-movp-act");
    rightAct.append(modeHint, goBtn);
    foot.append(modeWrap, rightAct);
    refreshPickerUI();
    card.append(top, grid, foot);
    return card;
  };
  const moveOneMovable = async (id, inRelay, afterMove, shared) => {
    try {
      const r = await api("media/channels/move", { id, in: inRelay, shared: inRelay && !!shared });
      channels = r.channels || channels; plugs = r.plugins || plugs; accts = r.accounts || accts;
      movableAccs = (movableAccs || []).filter((x) => x.id !== id);
      providers = await api("providers");
      try { const ov = await api("media/overview"); movableAccs = ov.movableAccounts || movableAccs; } catch (_) {}
      status(t(inRelay ? "Moved to the relay" : "Moved back"), "ok");
      draw();
      if (afterMove) afterMove();
    } catch (e) { status(t(e.message), "err"); }
  };

  const overview = () => {
    const box = el("div", "mr-pane");
    const ms = media();
    const nImg = ms.filter((m) => m.kind === "image").length;
    const nVid = ms.filter((m) => m.kind === "video").length;
    const nChan = channels.length;
    const activeChan = channels.filter((c) => !c.off).length;
    const all = tasks || [];
    const runN = runningCount(all);

    box.append(introBar(t("Overview"), t("Only image and video gateway routes, never in chat model lists"), null));

    // Quick composer strip: type once -> opens Studio pre-filled (never auto-spends)
    const hero = el("div", "mr-hero-c");
    const ht = el("div", "mr-hero-c-top");
    ht.append(el("span", "mr-hero-c-title", t("What do you want to create today?")));
    ht.append(segBar([
      { id: "image", label: t("Image") },
      { id: "video", label: t("Video") },
    ], pgKind === "video" ? "video" : "image", (k) => { heroKindPick = k; for (const sib of ht.querySelectorAll(".mr-seg button")) sib.classList.remove("on"); }));
    // simpler: two small mode pills bound cleanly
    ht.lastChild.remove();
    let heroMode = pgKind === "video" ? "video" : "image";
    const hmode = segBar([
      { id: "image", label: t("Image") },
      { id: "video", label: t("Video") },
    ], heroMode, (k) => {
      heroMode = k;
      const btns = hmode.querySelectorAll("button");
      btns.forEach((x) => x.classList.toggle("on", (x === btns[0] && k === "image") || (x === btns[1] && k === "video")));
      hin.placeholder = t(k === "video" ? "Describe the video scene, motion and camera…" : "Describe what you want to draw…");
    });
    ht.append(hmode);
    const hbar = el("div", "mr-hero-c-bar");
    const hin = el("input", "mr-hero-c-in");
    hin.placeholder = t(heroMode === "video" ? "Describe the video scene, motion and camera…" : "Describe what you want to draw…");
    const goCreate = () => {
      pgPrompt = hin.value;
      pgPickInStudio(heroMode, "", hin.value);
    };
    hin.onkeydown = (e) => { if (e.key === "Enter") goCreate(); };
    hbar.append(hin, btn(t("Start creating"), { pri: true, icon: '<path d="M5 12h14M13 5l7 7-7 7"/>', onClick: goCreate }));
    const hfoot = el("div", "mr-hero-c-foot");
    hfoot.append(el("span", "mr-r-sub", t("Press Enter to open Studio with this prompt")));
    hero.append(ht, hbar, hfoot);
    box.append(hero);
    { const mb = buildMovableBanner(null); if (mb) box.append(mb); }

    if (nChan > 0 || movableAccs.length === 0) box.append(kpiStrip([
      { icon: ICON_S.image, label: t("Image models"), val: nImg, sub: "POST /v1/images/generations", onClick: () => { modelKindFilter = "image"; if (tab === "models") { draw(); } else switchToTab("models"); } },
      { icon: ICON_S.video, label: t("Video models"), val: nVid, sub: "POST /v1/videos", onClick: () => { modelKindFilter = "video"; if (tab === "models") { draw(); } else switchToTab("models"); } },
      { icon: ICON_S.plug, label: t("Connected channels"), val: nChan, subNode: (() => { const sp = el("span"); const a = el("span", "ok", t("{n} online", { n: activeChan })); sp.append(a, document.createTextNode(" · " + t("Channel status"))); return sp; })(), onClick: () => { if (tab === "providers") { draw(); } else switchToTab("providers"); } },
      { icon: ICON_S.clock, label: t("Media tasks"), val: all.length, subNode: runN ? (() => { const sp = el("span", "warn", t("{n} running", { n: runN })); return sp; })() : (all.length ? t("Task succeeded") : t("No tasks yet")), onClick: () => { if (tab === "tasks") { draw(); } else switchToTab("tasks"); } },
    ]));

    // Channels surface
    const chCard = surface(t("Channel status"), [
      qlink(t("All channels") + " →", () => { if (tab === "providers") { draw(); } else switchToTab("providers"); }, "accent"),
    ], t("{n} online", { n: activeChan }));
    if (!channels.length && movableAccs.length) {
      // picker above already guides move-in: omit the tall empty card (keep Connect strip below)
    } else if (!channels.length) {
      const em = el("div", "mr-tempty");
      em.append(el("div", "mr-empty-title", t("No media providers yet")));
      em.append(el("p", "usage-note mr-conn-note", t("Add an OpenAI-compatible upstream to serve its image and video models through the gateway.")));
      em.append(btn(t("Add media provider"), { pri: true, onClick: () => { tab = "providers"; addingProv = true; draw(); } }));
      chCard.append(em);
    } else {
      const rows = el("div", "mr-rows");
      for (const ch of channels.slice(0, 6)) {
        const r = el("div", "mr-r" + (ch.off ? " off" : ""));
        r.dataset.mkey = ch.id;
        const av = avatarTile(ch);r.append(av);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("span", "", ch.name || ch.id), el("span", "mr-tag", ch.account ? t("Account type badge") : t("Relay key")));
        who.append(ti, el("div", "mr-r-sub", ch.account ? t("signed in as {user}", { user: ch.user || ch.id }) : (ch.baseURL || ch.id)));
        r.append(who);

        const ni = (ch.imageModels || []).length, nv = (ch.videoModels || []).length;
        const kinds = el("div", "mr-kindchips");
        if (ni) kinds.append(el("span", "mr-kchip", t("Image") + " " + ni));
        if (nv) kinds.append(el("span", "mr-kchip", t("Video") + " " + nv));
        r.append(kinds);

        const st = el("span", "mr-dotline" + (ch.off ? "" : " g"));
        st.append(el("i"), document.createTextNode(ch.off ? t("Off") : (ch.account ? t("Account ready") : t("On"))));
        r.append(st);
        if (!ch.account) {
          r.append(qlink(t("Test"), async (e, b) => {
            b.textContent = "…";
            try {
              const res = await api("media/channels/test", { id: ch.id });
              b.textContent = res.ok ? "✓" : "✗";
              b.classList.add(res.ok ? "accent" : "");
              status((res.ok ? t("Test passed") : t("Test failed")) + (res.detail ? " · " + res.detail : ""), res.ok ? "ok" : "warn");
            } catch (err) { b.textContent = t("Test"); status(t(err.message), "err"); }
          }, "mr-r-hoveract"));
        }
        r.append(switchBtn(!ch.off, t("Use {name}", { name: ch.name || ch.id }), async (sw) => {
          try {
            await api("provider/" + (ch.off ? "on" : "off"), { id: ch.id });
            ch.off = !ch.off;
            sw.classList.toggle("on", !ch.off);
            sw.setAttribute("aria-checked", String(!ch.off));
            r.classList.toggle("off", ch.off);
            const dl = r.querySelector(".mr-dotline");
            if (dl) {
              dl.classList.toggle("g", !ch.off);
              const tnode = [...dl.childNodes].find((n) => n.nodeType === 3);
              if (tnode) tnode.textContent = ch.off ? t("Off") : (ch.account ? t("Account ready") : t("On"));
            }
          } catch (err) { status(t(err.message), "err"); }
        }));
        r.style.cursor = "pointer";
        r.onclick = (e) => { if (e.target.closest("button, a")) return; tab = "providers"; openedChan = ch.id; draw(); };
        rows.append(r);
      }
      chCard.append(rows);
      if (channels.length > 6) {
        const foot = el("div", "mr-kvrow");
        foot.append(el("span", "k", (channels.length + " · " + t("Channel status"))), qlink(t("All channels") + " →", () => { if (tab === "providers") { draw(); } else switchToTab("providers"); }, "accent"));
        chCard.append(foot);
      }
    }
    box.append(chCard);

    // Recent tasks surface
    if (all.length) {
      const tCard = surface(t("Recent tasks"), [
        qlink(t("View all tasks") + " →", () => { if (tab === "tasks") { draw(); } else switchToTab("tasks"); }, "accent"),
      ], runN ? t("{n} running", { n: runN }) : t("{n} tasks", { n: all.length }));
      const rows = el("div", "mr-rows");
      for (const tk of all.slice(0, 4)) {
        const tone = statusTone(tk.status);
        const r = el("div", "mr-r" + (tone === "off" ? " off" : ""));
        const tile = el("span", "mr-ric");
        tile.append(lineIcon(tk.kind === "video" ? ICON_S.video : ICON_S.image, 15));
        r.append(tile);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("code", "", tk.model || "—"), el("span", "mr-tag", statusLabel(tk.status)));
        who.append(ti, el("div", "mr-r-sub", tk.prompt || [tk.channel || "", fmtAgo(tk.finishedAt || tk.createdAt)].filter(Boolean).join(" · ")));
        if (tone === "run" && tk.progress != null) {
          const pg = el("div", "mr-progline");
          const bar = el("i"); bar.style.width = Math.max(4, Math.min(100, Number(tk.progress) || 5)) + "%";
          pg.append(bar); who.append(pg);
        }
        r.append(who);
        const acts = el("div", "mr-r-acts");
        acts.append(qlink(t("Copy curl"), (e, b) => copyText(taskCurl(tk), "curl", b), "mr-r-hoveract"));
        if (tk.output) {
          const dl = el("a", "mr-qlink accent", t("Download"));
          dl.href = "api/media/tasks/" + encodeURIComponent(tk.id) + "/download";
          dl.setAttribute("download", tk.output);
          dl.onclick = (e) => e.stopPropagation();
          acts.append(dl);
        }
        r.append(acts);
        r.style.cursor = "pointer";
        r.onclick = (e) => { if (e.target.closest("a, button")) return; openedTask = tk.id; taskFilter = ""; taskQuery = ""; if (tab === "tasks") { draw(); } else switchToTab("tasks"); };
        rows.append(r);
      }
      tCard.append(rows);
      box.append(tCard);
    }

    // Connect strip
    const b = base();
    const connText = `Base URL: ${b}\nAPI key: magpie`;
    const connectBtn = btn(t("Connect") + " →", { soft: true, onClick: () => { if (tab === "connect") { draw(); } else switchToTab("connect"); } });
    const strip = el("div", "mr-cols2");
    const c1 = codeCard(t("What your agent needs"), connText, [
      '<span class="cm"># WorkBuddy · Claude Code · OpenCode · Cherry Studio</span>',
      'Base URL: <span class="v">' + escHtml(b) + '</span>',
      'API key: <span class="v">magpie</span>',
    ]);
    const c2 = surface(t("Generation preferences"), [qlink(t("Settings") + " →", () => { if (tab === "settings") { draw(); } else switchToTab("settings"); })]);
    const kv = el("div", "mr-kvlist");
    const addKv = (k, v, action) => {
      const r = el("div", "mr-kvrow");
      const val = el("div", "v");
      val.append(el("span", "", v));
      if (action) val.append(action);
      r.append(el("span", "k", k), val);
      kv.append(r);
    };
    const curP = prefs || { concurrency: 2, imageTimeoutSeconds: 300, retainDays: 14 };
    addKv(t("Concurrency / timeout / retention"), `${curP.concurrency} · ${curP.imageTimeoutSeconds}s · ${curP.retainDays}${t("days short")}`);
    addKv(t("Images") + " / " + t("Video"), `${nImg} / ${nVid}`);
    addKv(t("Data directory"), dataDir || "D:\\MagpieData", dataDir ? qlink(t("Open"), () => api("media/data/reveal", {}).catch(() => {})) : null);
    c2.append(kv);
    strip.append(c1, c2);
    box.append(secTitleWithAct(t("Connect"), t("Works with any OpenAI-compatible client (WorkBuddy, OpenCode, Cherry Studio)"), connectBtn));
    box.append(strip);
    return box;
  };

  // ---- models ----
  let modelKindFilter = "", modelQuery = "", modelChanFilter = "", modelViewMode = "grid", modelViewSegRef = null;
  const syncModelViewSeg = () => {
    const idx = modelViewMode === "list" ? 1 : 0;
    if (modelViewSegRef) {
      modelViewSegRef.querySelectorAll(".opt").forEach((o, i) => {
        o.classList.toggle("on", i === idx);
        o.setAttribute("aria-pressed", String(i === idx));
      });
      syncSegUI(modelViewSegRef, idx);
    }
  };
  const modelsPane = () => {
    const box = el("div", "mr-pane");
    const allRows = media();
    const chMap = {};
    for (const ch of channels || []) chMap[ch.id] = ch;

    box.append(introBar(t("Models"), t("Only image and video gateway routes, never in chat model lists"), [
      (() => {
        const mseg = segBar([{ id: "grid", label: t("Card view") }, { id: "list", label: t("List view") }], modelViewMode, (id) => { modelViewMode = id; fill(); });
        modelViewSegRef = mseg;
        return mseg;
      })(),
      btn(t("Connect") + " →", { onClick: () => { if (tab === "connect") { draw(); } else switchToTab("connect"); } }),
    ]));
    { const mb = buildMovableBanner(null); if (mb) box.append(mb); }

    const card = surface(t("Models"), [el("span", "mr-surface-h-s", t("{n} models", { n: 0 }))]);
    const countLabel = card.querySelector(".mr-surface-h .mr-surface-h-s");

    // filter bar inside surface header
    const fbar = el("div", "mr-filterbar");
    const [sw, search] = searchInput(t("Search models"), modelQuery, (v) => { modelQuery = v; fill(); });
    const chItems = [["", t("All channels")], ...(channels || []).map((ch) => [ch.id, ch.name || ch.id])];
    const sel = nativeSelect("mr-select2-native", chItems, modelChanFilter, (v) => { modelChanFilter = v; fill(); }, { head: t("Channel filter") });
    sel.querySelector("select").className = "mr-select2 mr-native-sel";
    sel.setAttribute("aria-label", t("Channel filter"));
    const segs = segBar([
      { id: "", label: t("All"), n: allRows.length },
      { id: "image", label: t("Image"), n: allRows.filter((m) => m.kind === "image").length },
      { id: "video", label: t("Video"), n: allRows.filter((m) => m.kind === "video").length },
    ], modelKindFilter, (id) => { modelKindFilter = id; fill(); });
    fbar.append(sw, sel, segs);

    const body = el("div");
    const tools = el("div", "mr-surface-h mr-tools-row");
    tools.style.background = "var(--card-2)";
    tools.append(fbar);
    card.append(tools, body);

    function fill() {
      const q = modelQuery.trim().toLowerCase();
      const rows = allRows.filter((m) =>
        (!modelKindFilter || m.kind === modelKindFilter) &&
        (!modelChanFilter || m.provider === modelChanFilter) &&
        (!q || m.id.toLowerCase().includes(q) || (chMap[m.provider]?.name || "").toLowerCase().includes(q))
      );
      if (countLabel) countLabel.textContent = t("{n} models", { n: rows.length });
      syncModelViewSeg();
      const frag = el('div');
      if (!rows.length) {
        frag.append(el("div", "mr-empty-plain mr-empty-inlist", t(allRows.length ? "No matching models" : "No media models yet")));
        body.replaceChildren(...Array.from(frag.childNodes));
        return;
      }
      if (modelViewMode === "grid") {
        const g = el("div", "mr-gwrap");
        const grid = el("div", "mr-gview mr-gview-native");
        for (const m of rows) {
          const ch = chMap[m.provider] || { id: m.provider, name: m.provider };
          const card = el("div", "mr-gcard mr-gcard-native");
          card.dataset.mkey = m.id;
          const topRow = el("div", "mr-gcard-n-top");
          topRow.append(lineIcon(m.kind === "video" ? ICON_S.video : ICON_S.image, 15));
          topRow.append(el("span", "mr-gcard-n-kind", t(m.kind === "video" ? "Video" : "Image")));
          topRow.append(el("span", "grow"));
          const chIc = avatarTile(ch);
          chIc.classList.add("mr-mini-ic");
          topRow.append(chIc);
          topRow.append(el("span", "mr-gcard-n-chan", ch.name || m.provider));
          const body2 = el("div", "mr-gcard-n-body");
          const idEl = el("div", "mr-gcard-id", m.id);
          idEl.title = m.id;
          body2.append(idEl);
          body2.append(el("div", "mr-gcard-route", m.kind === "video" ? "POST /v1/videos" : "POST /v1/images/generations"));
          const foot2 = el("div", "mr-gcard-n-foot mr-gcard-foot");
          foot2.append(btn(t("Use in studio"), { onClick: () => pgPickInStudio(m.kind, m.id, pgPrompt) }));
          foot2.append(qlink(t("Copy"), (e, b) => copyText(m.id, "Model ID", b)));
          body2.append(foot2);
          card.append(topRow, body2);
          card.onclick = (e) => { if (!e.target.closest("button")) pgPickInStudio(m.kind, m.id, pgPrompt); };
          grid.append(card);
        }
        g.append(grid);
        frag.append(g);
        body.replaceChildren(...Array.from(frag.childNodes));
        return;
      }
      const list = el("div", "mr-rows");
      for (const m of rows) {
        const ch = chMap[m.provider] || { id: m.provider, name: m.provider };
        const r = el("div", "mr-r");
        r.dataset.mkey = m.id;
        const tile = el("span", "mr-ric");
        tile.append(lineIcon(m.kind === "video" ? ICON_S.video : ICON_S.image, 15));
        r.append(tile);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("code", "mr-mid-txt", m.id), el("span", "mr-tag", t(m.kind === "video" ? "Video" : "Image")));
        who.append(ti);
        const sub = el("div", "mr-r-sub");
        sub.append(el("span", "", ch.name || m.provider), document.createTextNode(" · "), el("code", "", m.kind === "video" ? "POST /v1/videos" : "POST /v1/images/generations"));
        who.append(sub);
        r.append(who);
        const acts = el("div", "mr-r-acts");
        acts.append(qlink(t("Copy curl"), (e, b) => copyText(modelCurl(m), "curl", b), "mr-r-hoveract"));
        acts.append(qlink(t("Copy model ID"), (e, b) => copyText(m.id, "Model ID", b)));
        r.append(acts);
        list.append(r);
      }
      frag.append(list);
      body.replaceChildren(...Array.from(frag.childNodes));
    }
    fill();
    box.append(card);
    return box;
  };

  // ---- caller keys ----
  const keysPane = () => {
    const box = el("div", "mr-pane");
    const allKeys = keys || [];
    const mediaSet = new Set(mediaIds());
    const isMediaOnly = (k) => { const ms = k.models || []; return ms.length > 0 && ms.every((m) => mediaSet.has(m)); };

    box.append(introBar(t("Gateway keys"), t("Loopback only · the key can be anything"), [
      creating
        ? btn(t("Cancel"), { onClick: () => { creating = false; draw(); } })
        : btn(t("Create media key"), { pri: true, onClick: () => { creating = true; draw(); } }),
    ]));

    if (creating) {
      const card = surface(t("Create media key"), [], t("A key that may use only the image and video models."));
      const row = el("div", "mr-kvrow");
      const wrap = el("div"); wrap.style.cssText = "flex:1;min-width:200px;";
      const name = el("input", "mr-input2");
      name.style.paddingLeft = "11px !important";
      name.placeholder = t("e.g. Image client");
      wrap.append(name);
      const acts = el("div", "mr-pintro-r");
      const ok = btn(t("Create media key"), { pri: true });
      const submit = async () => {
        if (busy) return;
        if (!media().length) return status(t("No media models yet"), "err");
        busy = true; ok.disabled = true;
        try {
          const before = new Set((keys || []).map((k) => k.id));
          const out = await api("caller-keys/add-key", { name: name.value.trim() || "media" });
          const list = out.keys || [];
          const nk = list.find((k) => !before.has(k.id));
          if (nk) {
            await api("caller-keys/models-key", { key: nk.id, models: mediaIds() });
            await api("caller-keys/kinds-key", { key: nk.id, kinds: true });
          }
          keys = (await api("caller-keys")).keys || list;
          creating = false;
          status(t("Gateway key created. Use Copy on its row to connect a client."), "ok");
          draw();
        } catch (e) { status(t(e.message), "err"); }
        finally { busy = false; ok.disabled = false; }
      };
      ok.onclick = submit;
      name.onkeydown = (e) => { if (e.key === "Enter") submit(); };
      acts.append(ok);
      row.append(wrap, acts);
      card.append(row);
      box.append(card);
      setTimeout(() => name.focus({ preventScroll: true }), 0);
    }
    if (keysErr) box.append(el("p", "set-none", keysErr));

    const card = surface(t("Gateway keys"), [el("span", "mr-surface-h-s", "")]);
    // cleaner count subtitle: plain number + label
    const cnt = card.querySelector(".mr-surface-h .mr-surface-h-s");
    cnt.textContent = allKeys.length + " · " + t("Gateway keys");

    const rows = el("div", "mr-rows");
    const keyAction = async (action, body) => {
      try {
        const out = await api("caller-keys/" + action, body);
        keys = out.keys || keys;
        draw();
      } catch (e) { status(t(e.message), "err"); }
    };
    if (!keys) rows.append(el("p", "set-none", "…"));
    else if (!allKeys.length) rows.append(el("div", "mr-empty-plain mr-empty-inlist", t("No gateway keys yet")));
    else {
      for (const k of allKeys) {
        const r = el("div", "mr-r" + (k.off ? " off" : ""));
        const tile = el("span", "mr-tile");
        tile.append(lineIcon(ICON_S.key, 15));
        r.append(tile);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        const nameBtn = el("button", "mr-name-plain own-name", k.name || k.id);
        nameBtn.type = "button";
        nameBtn.title = t("Rename");
        nameBtn.onclick = (e) => {
          e.stopPropagation();
          if (who.querySelector(".mr-rename-in")) return;
          const inp = el("input", "mr-input2 mr-rename-in");
          inp.style.paddingLeft = "9px !important";
          inp.value = k.name || "";
          nameBtn.replaceWith(inp);
          inp.focus({ preventScroll: true }); inp.select();
          let fin = false;
          const done = async (save) => {
            if (fin) return; fin = true;
            inp.replaceWith(nameBtn);
            if (save && inp.value.trim() && inp.value.trim() !== k.name) await keyAction("rename-key", { key: k.id, name: inp.value.trim() });
          };
          inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === "Enter") done(true); else if (ev.key === "Escape") done(false); };
          inp.onblur = () => done(true);
        };
        ti.append(nameBtn, el("span", "mr-tag", k.off ? t("Off") : t("In use")));
        if (isMediaOnly(k)) ti.append(el("span", "mr-tag", t("Media only")));
        else if (!k.models || !k.models.length) ti.append(el("span", "mr-tag", t("All models")));
        if (k.lan) ti.append(el("span", "mr-tag", t("Default sharing key")));
        who.append(ti);
        const ksub = el("div", "mr-r-sub"); ksub.append(el("code", "", k.masked || "")); who.append(ksub);
        r.append(who);

        r.append(qlink(t("Copy"), async () => {
          try { const out = await api("caller-keys/copy-key", { key: k.id }); await copy(out.secret, t("Gateway key")); }
          catch (e) { status(t(e.message), "err"); }
        }, "accent"));
        if (!k.lan) {
          r.append(switchBtn(!k.off, t(k.off ? "Turn on" : "Off"), () => keyAction(k.off ? "on-key" : "off-key", { key: k.id })));
          r.append(qlink(t("Remove"), async () => {
            const okGo = typeof confirmRemoval === "function" ? await confirmRemoval(k.name || k.id, "Remove this key from the gateway. Clients that use it will stop working.") : true;
            if (okGo) await keyAction("remove-key", { key: k.id });
          }, "danger mr-r-hoveract"));
        }
        rows.append(r);
      }
    }
    card.append(rows);
    box.append(card);
    return box;
  };

  // ---- providers: this page's own channel list ----
  // Channel type presets: one click fills name / base URL / protocol so users
  // never have to memorise Ark or DashScope endpoints (New API style).
  const CHAN_PRESETS = [
    { id: "custom", label: "OpenAI compatible proto", url: "", proto: "openai_media", hint: "Any /v1-compatible relay or provider" },
    { id: "openai", label: "OpenAI", url: "https://api.openai.com/v1", proto: "openai_media", hint: "gpt-image, dall-e" },
    { id: "ark", label: "Volcengine Ark", url: "https://ark.cn-beijing.volces.com/api/v3", proto: "ark_media", hint: "Seedream, Doubao, Jimeng" },
    { id: "dashscope", label: "Alibaba Bailian", url: "https://dashscope.aliyuncs.com/compatible-mode/v1", proto: "openai_media", hint: "Qwen-image, Wanx" },
    { id: "siliconflow", label: "SiliconFlow", url: "https://api.siliconflow.cn/v1", proto: "openai_media", hint: "FLUX, Kolors, SDXL" },
    { id: "minimax", label: "MiniMax API", url: "https://api.minimaxi.com/v1", proto: "openai_media", hint: "Image-01, Hailuo video" },
  ];
  let presetDraft = "custom";

  const provForm = (ch) => {
    const form = el("div", "mr-provform mr-card-form studio-form");
    const titleRow = el("div", "mr-secbar");
    titleRow.append(el("span", "mr-secname", ch ? t("Edit channel") : t("Add media provider")), el("span", "grow"));
    form.append(titleRow);

    // preset cards (only when adding new, or switching template)
    if (!ch) {
      const pgrid = el("div", "mr-presets2");
      for (const pr of CHAN_PRESETS) {
        const b = el("button", "mr-pcard" + (presetDraft === pr.id ? " on" : ""));
        b.type = "button";
        const pt = el("div", "pt mr-preset-ic");
        const pIcon = { openai: "openai", ark: "volcengine-color", dashscope: "bailian-color", siliconflow: "siliconcloud-color", minimax: "minimax-color" }[pr.id];
        if (pIcon) pt.append(iconFromName(pIcon));
        else pt.append(lineIcon('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', 16));
        pt.dataset.pid = pr.id;
        const ptxt = el("div", "mr-preset-txt");
        ptxt.append(el("div", "mr-preset-name", t(pr.label)));
        b.append(pt, ptxt);
        b.onclick = () => {
          presetDraft = pr.id;
          if (pr.url) url.value = pr.url;
          proto.value = pr.proto;
          if (!name.value.trim()) name.value = pr.id === "custom" ? "" : t(pr.label);
          for (const sib of pgrid.children) sib.classList.remove("on");
          b.classList.add("on");
        };
        pgrid.append(b);
      }
      form.append(pgrid);
    }

    const inputRow = (label, ph, type, value, hint) => {
      const wrap = el("div", "mr-field");
      wrap.append(el("span", "mr-lbl", label));
      const i = el("input", "mr-input");
      i.type = type || "text";
      i.placeholder = ph || "";
      if (value != null) i.value = String(value);
      if (type === "password") i.autocomplete = "off";
      wrap.append(i);
      if (hint) wrap.append(el("div", "mr-field-hint", hint));
      return [wrap, i];
    };
    const fgrid = el("div", "mr-fgrid");
    const [wName, name] = inputRow(t("Name"), t("e.g. Seedream main line"), "text", ch?.name);
    const [wUrl, url] = inputRow(t("Base URL"), "https://api.example.com/v1", "url", ch?.baseURL);
    const [wKey, key] = inputRow(t("API key"), ch ? t("Leave empty to keep the stored key") : "sk-…", "password");
    wKey.classList.add("mr-fspan2");
    fgrid.append(wName, wUrl, wKey);
    form.append(fgrid);

    // protocol + priority/weight/timeout in one compact row
    const wProto = el("div", "mr-field");
    wProto.append(el("span", "mr-lbl", t("Protocol")));
    const proto = nativeSelect("mr-input-proto", [["openai_media", "OpenAI"], ["ark_media", "Ark"]], ch?.mediaAPI === "ark" ? "ark_media" : "openai_media", null, { head: t("Protocol") });
    proto.querySelector("select").className = "mr-native-sel";
    const smallNum = (label, val) => {
      const w = el("div", "mr-field");
      w.append(el("span", "mr-lbl", label));
      const i = el("input", "mr-input");
      i.type = "number";
      i.value = String(val);
      w.append(i);
      return [w, i];
    };
    wProto.classList.add("mr-adv-proto");
    wProto.append(proto);
    // protocol on its own or paired with base URL? Put protocol in top grid instead; keep reference via row3 below
    const advBar = el("button", "text mr-adv-toggle", "▾ " + t("Advanced options (priority, weight, timeout)"));
    advBar.type = "button";
    const advBody = el("div", "mr-adv-body");
    advBody.hidden = false;
    const [wPrio, priority] = smallNum(t("Channel priority"), ch?.priority ?? 0);
    const [wWeight, weight] = smallNum(t("Channel weight"), ch?.weight ?? 0);
    const [wTimeout, timeout] = smallNum(t("Timeout seconds"), ch?.timeoutSeconds || (prefs && prefs.imageTimeoutSeconds) || 300);
    advBar.onclick = () => {
      advBody.hidden = !advBody.hidden;
      advBar.textContent = (advBody.hidden ? "▸ " : "▾ ") + t("Advanced options (priority, weight, timeout)");
    };
    advBody.append(wProto, wPrio, wWeight, wTimeout);

    // Models picker: Fetch models from upstream -> clickable chips by kind
    const mHead = el("div", "mr-mhead");
    const mSelBadge = el("span", "mr-kindchips");
    mHead.append(el("span", "mr-lbl", t("Models")), mSelBadge, el("span", "grow"));
    const fetchBtn = el("button", "text mr-fetch-btn mr-soft-add", t("Fetch models"));
    fetchBtn.type = "button";
    fetchBtn.title = t("Ask the vendor for its model list with this URL and key (read-only)");
    mHead.append(fetchBtn);
    form.append(mHead);

    let imgSel = new Set((ch && Array.isArray(ch.imageModels)) ? ch.imageModels : []);
    let vidSel = new Set((ch && Array.isArray(ch.videoModels)) ? ch.videoModels : []);
    let fetchedImgs = [], fetchedVids = [], fetchedOther = [], fetchedOnce = false;
    const pickBox = el("div", "mr-pickbox");
    const selHint = el("div", "mr-sel-hint");

    const drawChips = () => {
      pickBox.replaceChildren();
      const mkChips = (kind, ids, pool, setOther) => {
        if (!ids.length) return;
        const wrap = el("div", "mr-chipgroup");
        const lab = el("div", "mr-chiplab");
        lab.append(el("span", "mr-kindtag" + (kind === "video" ? " vid" : ""), kind === "video" ? t("Video") : t("Image")), " ", el("span", "mr-muted", `${ids.length}`));
        wrap.append(lab);
        const cloud = el("div", "mr-chips");
        for (const id of ids) {
          const on = kind === "video" ? vidSel.has(id) : imgSel.has(id);
          const c = el("button", "mr-chip" + (on ? " on" : ""), id);
          c.type = "button";
          c.onclick = () => {
            if (kind === "video") { if (vidSel.has(id)) vidSel.delete(id); else { vidSel.add(id); imgSel.delete(id); } }
            else { if (imgSel.has(id)) imgSel.delete(id); else { imgSel.add(id); vidSel.delete(id); } }
            drawChips();
          };
          cloud.append(c);
        }
        wrap.append(cloud);
        pickBox.append(wrap);
      };
      // union of preset chips and fetched lists so manual ids remain visible
      const allImg = [...new Set([...imgSel, ...fetchedImgs])];
      const allVid = [...new Set([...vidSel, ...fetchedVids])];
      // include any manually typed extras not in these lists in a third group? handled by manual input below
      mkChips("image", allImg);
      mkChips("video", allVid);
      if (!allImg.length && !allVid.length) {
        pickBox.append(el("div", "mr-muted mr-pickempty", t("Type model ids below, or click Fetch models to pick from the vendor's list.")));
      }
      // manual entry line for custom names not in /models
      const man = el("div", "mr-manualrow");
      const minput = el("input", "mr-input mr-man-input");
      minput.placeholder = t("Add model id manually, press Enter");
      const mkind = nativeSelect("mr-man-kind-native", [["image", t("Image")], ["video", t("Video")]], "image", null, { head: t("Models") });
      mkind.querySelector("select").className = "mr-native-sel";
      const addB = el("button", "text mr-soft-add", t("Add"));
      addB.type = "button";
      const doAdd = () => {
        const v = minput.value.trim();
        if (!v) return;
        if (mkind.value === "video") { vidSel.add(v); imgSel.delete(v); } else { imgSel.add(v); vidSel.delete(v); }
        minput.value = "";
        drawChips();
      };
      addB.onclick = doAdd;
      minput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doAdd(); } };
      man.append(minput, mkind, addB);
      pickBox.append(man);
      selHint.textContent = t("Image") + " " + imgSel.size + " · " + t("Video") + " " + vidSel.size;
      selHint.dataset.count = String(imgSel.size + vidSel.size);
      mSelBadge.replaceChildren();
      if (imgSel.size) mSelBadge.append(el("span", "mr-kchip", t("Image") + " " + imgSel.size));
      if (vidSel.size) mSelBadge.append(el("span", "mr-kchip", t("Video") + " " + vidSel.size));
    };
    drawChips();
    form.append(pickBox, selHint);

    fetchBtn.onclick = async () => {
      if (fetchBtn.disabled) return;
      fetchBtn.disabled = true;
      fetchBtn.classList.add("busy");
      fetchBtn.textContent = t("Asking the vendor…");
      try {
        const r = await api("media/channels/models", {
          id: ch?.id || "", baseURL: url.value.trim(), key: key.value.trim(), protocol: proto.value,
        });
        fetchedImgs = r.images || []; fetchedVids = r.videos || []; fetchedOther = r.other || [];
        fetchedOnce = true;
        // auto-select pre-classified media models on first fetch when nothing chosen yet
        if (!imgSel.size && !vidSel.size) {
          for (const m of fetchedImgs) imgSel.add(m);
          for (const m of fetchedVids) vidSel.add(m);
        }
        drawChips();
        if (fetchedOther.length) {
          // offer "other" models via a foldout so user can add non-standard image/video ids
          const tog = el("button", "text mr-other-tog", t("Show {n} unclassified models from vendor", { n: fetchedOther.length }));
          tog.type = "button";
          const otherWrap = el("div", "mr-chips mr-other-cloud");
          otherWrap.hidden = true;
          for (const id of fetchedOther.slice(0, 400)) {
            const c = el("button", "mr-chip", id);
            c.type = "button";
            c.onclick = () => {
              if (imgSel.has(id)) { imgSel.delete(id); c.classList.remove("on"); }
              else if (vidSel.has(id)) { vidSel.delete(id); c.classList.remove("on"); }
              else {
                // add to unclassified pool and toggle image by default? Keep simple: toggle into image, shift-click for video
                if (window.event && window.event.shiftKey) { vidSel.add(id); } else { imgSel.add(id); }
                c.classList.add("on");
                drawChips();
              }
            };
            otherWrap.append(c);
          }
          tog.onclick = () => { otherWrap.hidden = !otherWrap.hidden; };
          // attach once inside a dedicated slot before manual row
          let slot = pickBox.querySelector(".mr-other-slot");
          if (!slot) {
            slot = el("div", "mr-other-slot");
            pickBox.prepend(slot);
            // move other-slot right above manual row
            const manR = pickBox.querySelector(".mr-manualrow");
            if (manR) pickBox.insertBefore(slot, manR);
          }
          slot.replaceChildren(tog, otherWrap);
        }
      } catch (e) { status(t(e.message), "err"); }
      finally { fetchBtn.disabled = false; fetchBtn.classList.remove("busy"); fetchBtn.textContent = t("Fetch models"); }
    };
    void fetchedOnce;

    const [wNote, note] = inputRow(t("Note"), t("Optional note, e.g. main account / backup"), "text", ch?.note || "");
    wNote.classList.add("mr-fspan-full");
    advBody.append(wNote);
    form.append(advBar, advBody);

    const bar = el("div", "mr-form mr-formfoot");
    const ok = el("button", "mr-btn pri", t("Save"));
    ok.type = "button";
    const cancel = el("button", "text", t("Cancel"));
    cancel.type = "button";
    cancel.onclick = () => { addingProv = false; editingProv = null; draw(); };
    ok.onclick = async () => {
      if (provBusy) return;
      const nm = name.value.trim();
      const bu = url.value.trim().replace(/\/+$/, "");
      if (!nm) return status(t("Enter a name first"), "err");
      if (!/^https?:\/\//i.test(bu)) return status(t("Base URL must start with http"), "err");
      const imgs = [...imgSel];
      const vids = [...vidSel];
      if (!imgs.length && !vids.length) return status(t("Pick at least one image or video model"), "err");
      provBusy = true; ok.classList.add("busy"); ok.textContent = t("Saving…");
      try {
        const out = await api("media/channels/save", {
          id: ch?.id || "", name: nm, baseURL: bu, key: key.value.trim(), protocol: proto.value,
          imageModels: imgs, videoModels: vids,
          priority: Number(priority.value) || 0, weight: Number(weight.value) || 0, note: note.value.trim(),
          timeoutSeconds: Number(timeout.value) || 300,
        });
        channels = out.channels || channels;
        addingProv = false; editingProv = null;
        status(t(ch ? "Channel updated" : "Media provider saved"), "ok");
        await loadMedia();
        draw();
      } catch (e) { status(t(e.message), "err"); }
      finally { provBusy = false; ok.classList.remove("busy"); ok.textContent = t("Save"); }
    };
    form.onkeydown = (e) => { if (e.key === "Escape") { addingProv = false; editingProv = null; draw(); } };
    bar.append(el("span", "grow"), cancel, ok);
    form.append(bar);
    return form;
  };

  const providersPane = () => {
    const box = el("div", "mr-pane");
    const allCh = channels || [];
    const nAcc = allCh.filter((c) => c.account).length;
    const nKey = allCh.length - nAcc;

    const addBtn = addingProv
      ? btn(t("Cancel"), { onClick: () => { addingProv = false; editingProv = null; draw(); } })
      : btn(t("Add media provider"), { pri: true, onClick: () => { addingProv = true; editingProv = null; draw(); } });

    box.append(introBar(t("Media providers"), t("Only providers with image or video models live here. Add a key channel, or move a media-capable account in from the Plugins tab."), [
      qlink(t("Find accounts in plugin market") + " →", () => { tab = "plugins"; plugTab = "discover"; loadMarket(); draw(); }, "accent"),
      addBtn,
    ]));

    if (addingProv) {
      box.append(provForm(null));
      return box;
    }
    if (mediaErr) box.append(el("p", "set-none", mediaErr));

    const countFor = (id) => allCh.filter((ch) => {
      if (id === "image") return !!(ch.imageModels || []).length;
      if (id === "video") return !!(ch.videoModels || []).length;
      if (id === "account") return !!ch.account;
      if (id === "key") return !ch.account;
      return true;
    }).length;

    const card = surface(t("Media providers"), [el("span", "mr-surface-h-s")]);
    const cnt = card.querySelector(".mr-surface-h .mr-surface-h-s");
    const [sw] = searchInput(t("Search channels by name or address"), chanQuery, (v) => { chanQuery = v; fill(); });
    const segs = segBar([
      { id: "", label: t("All"), n: allCh.length },
      { id: "image", label: t("Image"), n: countFor("image") },
      { id: "video", label: t("Video"), n: countFor("video") },
      { id: "account", label: t("Account"), n: nAcc },
      { id: "key", label: t("Key"), n: nKey },
    ], chanFilter, (id) => { chanFilter = id; fill(); });
    const tools = el("div", "mr-surface-h mr-tools-row");
    tools.style.background = "var(--card-2)";
    const fb = el("div", "mr-filterbar");
    fb.append(sw, segs);
    tools.append(fb);
    card.append(tools);

    const body = el("div");
    card.append(body);

    function fill() {
      const cq = chanQuery.trim().toLowerCase();
      const own = allCh.filter((ch) => {
        if (chanFilter === "image" && !(ch.imageModels || []).length) return false;
        if (chanFilter === "video" && !(ch.videoModels || []).length) return false;
        if (chanFilter === "account" && !ch.account) return false;
        if (chanFilter === "key" && ch.account) return false;
        if (cq && !((ch.name || "").toLowerCase().includes(cq) || (ch.baseURL || "").toLowerCase().includes(cq))) return false;
        return true;
      });
      cnt.textContent = own.length + " · " + t("Media providers");
      if (!own.length) {
        body.replaceChildren(el("div", "mr-empty-plain mr-empty-inlist", t(allCh.length ? "No matching channels" : "No media providers yet")));
        return;
      }
      const list = el("div", "mr-rows");
      for (const ch of own) {
        if (editingProv === ch.id) {
          list.append(provForm(ch));
          continue;
        }
        const open = openedChan === ch.id;
        const r = el("div", "mr-r mr-chan-r" + (open ? " selected" : "") + (ch.off ? " off" : ""));
        r.dataset.mkey = ch.id;
        const av = avatarTile(ch);r.append(av);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("span", "", ch.name || ch.id), el("span", "mr-tag", ch.account ? t("Account type badge") : t("Relay key")));
        if (ch.off) ti.append(el("span", "mr-tag", ch.offUntil ? t("Back at {time}", { time: restBack(ch.offUntil) }) : t("Switched off")));
        if (ch.priority) ti.append(el("span", "mr-tag", "P" + ch.priority));
        if (ch.account && ch.agent) riskOn(ti, ch.agent);
        who.append(ti);
        who.append(el("div", "mr-r-sub", ch.account ? t("signed in as {user}", { user: ch.user || ch.id }) : (ch.baseURL || ch.id)));
        r.append(who);

        const kb = el("div", "mr-kindchips");
        const nImg = (ch.imageModels || []).length, nVid = (ch.videoModels || []).length;
        if (nImg) kb.append(el("span", "mr-kchip", t("Image") + " " + nImg));
        if (nVid) kb.append(el("span", "mr-kchip", t("Video") + " " + nVid));
        r.append(kb);

        if (ch.account && ch.plan) r.append(acctPill({ plan: ch.plan, name: ch.name }));
        else if (!ch.account && ch.hasKey && ch.masked) r.append(el("code", "mr-masked2", ch.masked));

        r.append(switchBtn(!ch.off, t("Use {name}", { name: ch.name || ch.id }), async (swEl) => {
          swEl.disabled = true;
          try {
            await api("provider/" + (ch.off ? "on" : "off"), { id: ch.id });
            ch.off = !ch.off;
            r.classList.toggle("off", ch.off);
            swEl.classList.toggle("on", !ch.off);
            swEl.setAttribute("aria-checked", String(!ch.off));
          } catch (err) { status(t(err.message), "err"); }
          finally { swEl.disabled = false; }
        }));
        const chev = el("span", "chev");
        chev.append(svg(CHEV_R, 11, 1.7));
        chev.style.transform = open ? "rotate(90deg)" : "";
        r.append(chev);
        r.style.cursor = "pointer";
        r.onclick = (e) => {
          if (e.target.closest("button, a")) return;
          const next = !r.classList.contains("selected");
          for (const sib of list.querySelectorAll(".mr-exp, .mr-chanacts")) sib.remove();
          for (const r2 of list.querySelectorAll(".mr-r.selected")) r2.classList.remove("selected");
          for (const cv of list.querySelectorAll(".chev")) cv.style.transform = "";
          if (next) {
            r.classList.add("selected");
            chev.style.transform = "rotate(90deg)";
            r.after(buildChanActs(ch));
            openedChan = ch.id;
          } else openedChan = null;
        };
        list.append(r);
        if (open) { chev.style.transform = "rotate(90deg)"; r.after(buildChanActs(ch)); }
      }
      body.replaceChildren(list);
    }
    fill();
    box.append(card);
    return box;
  };

  // Inline channel action panel: priority/weight/timeout edit + read-only test + edit/move/delete
  const buildChanActs = (ch) => {
    const acts = el("div", "mr-exp");
    acts.dataset.expkey = "exp:" + ch.id;
    const row1 = el("div", "mr-exp-grid");
    row1.append(el("span", "mr-r-sub", t("Channel priority")));
    const prIn = el("input", "mr-inline-num");
    prIn.type = "number"; prIn.value = String(ch.priority || 0);
    row1.append(prIn);
    row1.append(el("span", "mr-r-sub", t("Channel weight")));
    const wIn = el("input", "mr-inline-num");
    wIn.type = "number"; wIn.value = String(ch.weight || 0);
    row1.append(wIn);
    row1.append(el("span", "mr-r-sub", t("Timeout seconds")));
    const toIn = el("input", "mr-inline-num");
    toIn.type = "number"; toIn.value = String(ch.timeoutSeconds || 300);
    row1.append(toIn);
    row1.append(btn(t("Save"), { soft: true, onClick: async () => {
      try {
        const r = await api("media/channels/priority", {
          id: ch.id, priority: Number(prIn.value) || 0, weight: Number(wIn.value) || 0, timeoutSeconds: Number(toIn.value) || 300,
        });
        channels = r.channels || channels;
        status(t("Channel updated"), "ok");
        draw();
      } catch (e) { status(t(e.message), "err"); }
    } }));
    acts.append(row1);

    const row2 = el("div", "mr-exp-grid");
    row2.style.marginBottom = "0";
    const meta = el("span", "mr-r-sub", ch.account ? t("Account moved from Providers") : [ch.baseURL || "", ch.mediaAPI === "ark" ? "Ark" : "OpenAI", ch.note || ""].filter(Boolean).join(" · "));
    meta.style.flex = "1 1 200px";
    row2.append(meta);
    const cached = testCache[ch.id];
    const result = el("span", "mr-testres" + (cached ? (cached.ok ? " ok" : " fail") : ""));
    if (cached) result.textContent = (cached.ok ? t("Test passed") : t("Test failed")) + " · " + cached.ms + "ms";
    if (!ch.account) {
      row2.append(result);
      const test = btn(t("Test"), { onClick: async () => {
        test.disabled = true;
        const t0 = performance.now();
        result.className = "mr-testres";
        result.textContent = t("Asking the vendor…");
        try {
          const out = await api("media/channels/test", { id: ch.id });
          const ms = Math.round(performance.now() - t0);
          testCache[ch.id] = { ok: !!out.ok, ms, detail: out.detail || "" };
          result.className = "mr-testres " + (out.ok ? "ok" : "fail");
          result.textContent = (out.ok ? t("Test passed") : t("Test failed")) + " · " + ms + "ms" + (out.models ? ` · ${out.models}` : "");
          status((out.ok ? t("Test passed") : t("Test failed")) + " · " + (out.detail || ""), out.ok ? "ok" : "warn");
        } catch (e) {
          testCache[ch.id] = { ok: false, ms: 0 };
          result.className = "mr-testres fail";
          result.textContent = t("Test failed");
          status(t(e.message), "err");
        } finally { test.disabled = false; }
      } });
      const edit = btn(t("Edit"), { onClick: () => { editingProv = ch.id; addingProv = false; openedChan = null; draw(); } });
      row2.append(test, edit);
    }
    if (ch.account) {
      const mrow = el("div", "mr-modes-row");
      mrow.append(el("span", "mr-r-sub", t("Where to show")));
      mrow.append(membershipSeg(ch.id, true, !!ch.shared, ch.name || ch.id));
      row1.after(mrow);
      row2.append(btn(t("Move out of relay"), { onClick: async () => {
        try {
          const r = await api("media/channels/move", { id: ch.id, in: false });
          channels = r.channels || channels; plugs = r.plugins || plugs; accts = r.accounts || accts;
          providers = await api("providers");
          openedChan = null;
          status(t("Moved back"), "ok");
          draw();
        } catch (e) { status(t(e.message), "err"); }
      } }));
    } else {
      row2.append(qlink(t("Delete"), async () => {
        if (!await confirmRemoval(ch.name || ch.id)) return;
        try {
          const out = await api("media/channels/delete", { id: ch.id });
          channels = out.channels || channels;
          if (openedChan === ch.id) openedChan = null;
          draw();
        } catch (e) { status(t(e.message), "err"); }
      }, "danger"));
    }
    acts.append(row2);
    return acts;
  };

  // ---- plugins: install, sign in, move accounts in or out ----
  // The window's own plugins API does the installing (with its plugin
  // check); this page only draws it. A held install shows what the check
  // found and installs past it only on the user's own click.
  const warnsOf = (rep) => (rep?.findings || []).filter((f) => f.level === "warn");

  async function plugAct(op, body, okMsg) {
    if (plugBusy) return;
    plugBusy = op + ":" + (body.spec || "");
    draw();
    try {
      const r = await api("plugins/" + op, body);
      if (r?.held) {
        held = { spec: r.held.spec, report: r.held.report };
      } else {
        held = null;
        if (okMsg) status(okMsg, "ok");
      }
      await loadPlugs();
      await loadMedia();
      providers = await api("providers");
    } catch (e) { status(t(e.message), "err"); }
    finally { plugBusy = ""; draw(); }
  }

  const heldBox = () => {
    const box = el("div", "mr-provform mr-held");
    const ws = warnsOf(held.report);
    box.append(el("div", "mr-keyname", t("The plugin check found {n} warnings", { n: ws.length })));
    box.append(el("p", "usage-note", t("Warnings from the plugin check")));
    const list = el("div", "mr-heldlist");
    for (const f of ws.slice(0, 8)) {
      const line = el("div", "mr-heldrow");
      line.append(el("code", "mr-masked", (f.file || "") + (f.line ? ":" + f.line : "")), el("span", "mr-heldtext", f.text || f.kind));
      list.append(line);
    }
    if (ws.length > 8) list.append(el("div", "mr-heldrow", "…"));
    box.append(list);
    const bar = el("div", "mr-form");
    const go = el("button", "text primary", t("Install anyway"));
    go.type = "button";
    go.onclick = () => plugAct("add", { spec: held.spec, seen: ws.length }, t("Plugin installed"));
    const no = el("button", "text", t("Cancel"));
    no.type = "button";
    no.onclick = () => { held = null; draw(); };
    bar.append(go, no);
    box.append(bar);
    return box;
  };

  // A plugin sign-in on this page: the same plugin-signin API the
  // Providers page uses — the way, its questions, then a key or a browser
  // page whose finish is polled here. On done the account is moved into
  // the relay at once (that is what signing in here is for).
  async function signStart(sub, method, inputs) {
    const ms = sub.methods || [];
    if (!ms.length) return status(t("The plugin has no way to sign in to {name}", { name: sub.name }), "err");
    if (method == null) {
      if (ms.length > 1) { sign = { sub, state: "method" }; return draw(); }
      method = 0;
    }
    sign = { sub, method, inputs: inputs || {}, state: "starting" };
    draw();
    try {
      const r = await api("plugin-signin/prompt", { provider: sub.pid, method, inputs: sign.inputs });
      if (sign?.sub !== sub) return;
      if (r.prompt) { sign = { ...sign, prompt: r.prompt, inputs: r.inputs || sign.inputs, state: "prompt" }; return draw(); }
      const m = ms[method];
      if (m.type === "api") {
        if (m.keyless || m.keyAsked) return signKey(sub, "");
        sign = { ...sign, state: "key" };
        return draw();
      }
      const st = await api("plugin-signin", { provider: sub.pid, method, inputs: sign.inputs });
      if (sign?.sub !== sub) return;
      sign = { ...sign, ...st, state: st.state || "waiting" };
      draw();
      // the desktop window's server opens the page itself (openSignIn);
      // only a browser session opens it from here, as app.js does
      if (web && sign.url && !sign.opened && !sign.linkOnly) api("open", { url: sign.url }).catch(() => {});
      signFollow(sub, sign.id);
    } catch (e) {
      if (sign?.sub === sub) { sign = { ...sign, state: "failed", error: e.message }; draw(); }
    }
  }

  async function signAnswer(sub, value) {
    const flow = sign;
    try {
      const r = await api("plugin-signin/prompt", { provider: sub.pid, method: flow.method, inputs: flow.inputs, key: flow.prompt.key, value });
      if (sign !== flow) return;
      if (r.error) { sign = { ...flow, error: r.error, value }; return draw(); }
      signStart(sub, flow.method, r.inputs);
    } catch (e) {
      if (sign === flow) { sign = { ...flow, error: e.message, value }; draw(); }
    }
  }

  async function signKey(sub, key) {
    const flow = sign;
    sign = { ...flow, busy: true };
    draw();
    try {
      const st = await api("plugin-signin", { provider: sub.pid, method: flow.method, inputs: flow.inputs, key });
      if (sign?.sub === sub) signDone(sub, st);
    } catch (e) {
      if (sign?.sub === sub) {
        // a key its own questions asked and the plugin turned away is asked
        // again on Try again, not sent again as it was (as app.js does)
        const again = flow.state === "starting" && sub.methods?.[flow.method]?.keyAsked === true ? { inputs: {} } : {};
        sign = { ...flow, ...again, busy: false, state: "failed", error: e.message };
        draw();
      }
    }
  }

  async function signFollow(sub, id) {
    while (sign?.id === id && sign?.sub === sub) {
      await new Promise((r) => setTimeout(r, 800));
      let st;
      try { st = await api("signin/" + id); }
      catch (e) {
        if (e.status != 404 || sign?.id !== id) continue;
        sign = { ...sign, state: "failed", error: t("magpie stopped waiting for this sign-in: it restarted, or another sign-in to this subscription took its place. Try again.") };
        return draw();
      }
      if (sign?.id !== id) continue;
      if (st.state === "waiting" || st.state === "installing") {
        // the CLI it needed is in: now the vendor's page can open (web only)
        if (web && sign.state === "installing" && st.state === "waiting" && st.url && !st.opened && !sign.linkOnly)
          api("open", { url: st.url }).catch(() => {});
        if (sign.state !== st.state || sign.url !== st.url || sign.code !== st.code) {
          sign = { ...sign, ...st };
          draw();
        }
        continue;
      }
      if (st.state === "done") return signDone(sub, st);
      sign = st.state === "canceled" ? null : { ...sign, ...st, state: st.state };
      return draw();
    }
  }

  async function signDone(sub, st) {
    sign = null;
    const who = st.user || sub.name;
    status(st.again ? t("{user} is already listed — its sign-in was renewed", { user: who }) : t("Signed in as {user}", { user: who }), "ok");
    providers = await api("providers?wait=1");
    // straight into the relay: the account signed in here serves here
    try {
      const r = await api("media/channels/move", { id: sub.id, in: true });
      channels = r.channels || channels;
      plugs = r.plugins || plugs;
      providers = await api("providers");
      status(t("Moved to the relay"), "ok");
    } catch (e) { status(t(e.message), "err"); }
    draw();
  }

  const signBox = () => {
    const box = el("div", "mr-provform mr-sign");
    const flow = sign;
    const sub = flow.sub;
    const close = el("button", "text", t("Cancel"));
    close.type = "button";
    close.onclick = async () => {
      if (flow.id) { try { await api("signin/" + flow.id + "/cancel", {}); } catch {} }
      sign = null; draw();
    };
    if (flow.state === "method") {
      box.append(el("div", "mr-keyname", t("How do you sign in to {name}?", { name: sub.name })));
      const ch = el("div", "mr-links");
      (sub.methods || []).forEach((m, i) => {
        const b = el("button", "mr-link", inLang(m.labels, m.label) || t(m.type === "api" ? "API key" : "Browser"));
        b.type = "button";
        b.onclick = () => signStart(sub, i, {});
        ch.append(b);
      });
      box.append(ch, close);
      return box;
    }
    if (flow.state === "prompt" && flow.prompt?.type === "select") {
      box.append(el("div", "mr-keyname", inLang(flow.prompt.messages, flow.prompt.message)));
      const ch = el("div", "mr-links");
      for (const o of flow.prompt.options || []) {
        const b = el("button", "mr-link", inLang(o.labels, o.label));
        b.type = "button";
        if (inLang(o.hints, o.hint)) b.title = inLang(o.hints, o.hint);
        b.onclick = () => signAnswer(sub, o.value);
        ch.append(b);
      }
      box.append(ch, close);
      return box;
    }
    if (flow.state === "prompt" || flow.state === "key") {
      const key = flow.state === "key";
      const way = key ? sub.methods?.[flow.method] || {} : {};
      const own = (way.label || "").trim();
      const label = key ? (own && own.toLowerCase() !== "api key" ? inLang(way.labels, own) : t("{name} API key", { name: sub.name })) : inLang(flow.prompt?.messages, flow.prompt?.message || t("API key"));
      box.append(el("div", "mr-keyname", label));
      if (flow.error) box.append(el("p", "set-none", flow.error));
      const form = el("div", "mr-form");
      const inp = el("input", "mr-input");
      inp.type = key || flow.prompt?.type === "password" ? "password" : "text";
      inp.placeholder = key ? (way.placeholder || "") : (flow.prompt?.placeholder || "");
      inp.value = flow.value || "";
      inp.setAttribute("aria-label", label);
      const ok = el("button", "text primary", t("Next"));
      ok.type = "button";
      if (flow.busy) ok.classList.add("busy");
      const go = () => {
        const v = inp.value;
        if (!v.trim()) return;
        if (key) signKey(sub, v);
        else signAnswer(sub, v);
      };
      ok.onclick = go;
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
      form.append(inp, ok, close);
      box.append(form);
      return box;
    }
    if (flow.state === "failed") {
      box.append(el("div", "mr-keyname", t("Sign-in failed")));
      box.append(el("p", "set-none", flow.error || ""));
      const bar = el("div", "mr-form");
      const again = el("button", "text primary", t("Try again"));
      again.type = "button";
      again.onclick = () => signStart(sub, null, {});
      bar.append(again, close);
      box.append(bar);
      return box;
    }
    // starting / installing / waiting: the browser page
    box.append(el("div", "mr-keyname", t("Finish signing in to {name} in your browser", { name: sub.name })));
    const note = flow.state === "installing" ? t("Installing {cli}…", { cli: flow.installing || "" })
      : flow.state === "starting" ? t("Starting the sign-in…")
      : flow.pasteCode ? t("magpie opened the sign-in page. Paste the code it shows below.")
      : t("magpie opened the sign-in page. The account shows up here as soon as you're done.");
    const spin = el("p", "usage-note mr-signwait");
    spin.append(el("span", "spinner"), " ", note);
    box.append(spin);
    if (flow.code) {
      const cr = el("div", "mr-url");
      cr.append(el("code", "mr-url-v", flow.code), copyBtn(flow.code, t("Code")));
      box.append(cr);
    }
    if (flow.url) {
      const cr = el("div", "mr-url");
      cr.append(el("code", "mr-url-v mr-signurl", flow.url), copyBtn(flow.url, t("Sign-in link")));
      const open = el("button", "text", t("Open again"));
      open.type = "button";
      open.onclick = () => api("open", { url: flow.url }).catch((e) => status(t(e.message), "err"));
      cr.append(open);
      box.append(cr);
    }
    if (flow.pasteCallback || flow.pasteCode || flow.pasteKey) {
      box.append(el("p", "usage-note", t("If the page the browser ends on won't load (magpie runs on a server or in Docker), copy its whole address and paste it here.")));
      const form = el("div", "mr-form");
      const inp = el("input", "mr-input");
      inp.type = flow.pasteKey ? "password" : "text";
      inp.placeholder = flow.pasteCode ? t("Code") : flow.pasteKey ? t("API key") : t("Callback URL");
      const ok = el("button", "text primary", t("Finish sign-in"));
      ok.type = "button";
      ok.onclick = async () => {
        if (!inp.value.trim()) return;
        ok.classList.add("busy");
        try { await api("signin/" + flow.id + "/callback", { url: inp.value }); }
        catch (e) { status(t(e.message), "err"); }
        finally { ok.classList.remove("busy"); }
      };
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); ok.click(); } };
      form.append(inp, ok);
      box.append(form);
    }
    box.append(close);
    return box;
  };

  // ---- True modal overlay manager: keyboard & focus isolation ----
  // Renders signBox()/heldBox() in a fixed full-screen overlay attached to document.body.
  // Applies `inert` to ALL top-level siblings of body (so background controls cannot receive
  // focus or clicks anywhere in the app), traps focus synchronously, and intercepts keys in
  // capture phase so Enter/Space/Esc/Tab never reach or close background elements.
  let modalHostRef = null, modalKindRef = "", modalKeyHandlerOn = false, focusGuardActive = false;
  let inertSiblingsSaved = [];

  const modalFocusables = (root) => [...root.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.hidden && el.getBoundingClientRect().width > 0);

  const focusIntoModal = (root, preferInput) => {
    if (!root || !root.isConnected || focusGuardActive) return;
    const card = root.querySelector(".mr-modal-card, .mr-lb-box") || root;
    let target = null;
    if (preferInput) target = card.querySelector("input:not(:disabled)");
    if (target) {
      // Input step: focus the text field so user can type/paste & Enter
      focusGuardActive = true;
      try { target.focus({ preventScroll: true }); } catch (_) {}
      focusGuardActive = false;
      return;
    }
    // Non-input step: focus the modal card container itself (inside modal, NOT on X or Cancel button).
    // Pressing Enter here is a deliberate no-op (card's bubble handler swallows Enter on non-inputs),
    // and Tab cycles through real buttons inside the modal.
    card.tabIndex = -1;
    focusGuardActive = true;
    try { card.focus({ preventScroll: true }); } catch (_) {}
    focusGuardActive = false;
  };
  let lastModalCloseAt = 0;

  const setBodySiblingsInert = (allowEl, on) => {
    if (on) {
      if (inertSiblingsSaved.length) return;
      for (const child of Array.from(document.body.children)) {
        if (child === allowEl) continue;
        inertSiblingsSaved.push({ el: child, prev: !!child.inert });
        child.inert = true;
      }
      // nested dialog inside another active dialog: track union so closing inner keeps outer inert
      modalInertAllowStack.push(allowEl);
    } else {
      modalInertAllowStack = modalInertAllowStack.filter((x) => x !== allowEl && x.isConnected);
      if (!modalInertAllowStack.length) {
        for (const rec of inertSiblingsSaved) {
          try { rec.el.inert = rec.prev; } catch (_) {}
        }
        inertSiblingsSaved = [];
      } else {
        const top = modalInertAllowStack[modalInertAllowStack.length - 1];
        for (const rec of inertSiblingsSaved) {
          rec.el.inert = true;
        }
        // re-apply stack allowances
        for (const allowed of modalInertAllowStack) allowed.inert = false;
      }
    }
  };
  let modalInertAllowStack = [];

  const closeSignModalFlow = () => {
    lastModalCloseAt = Date.now();
    const flow = sign;
    sign = null;
    draw();
    if (flow && flow.id) api("signin/" + flow.id + "/cancel", {}).catch(() => {});
  };
  const closeHeldModalFlow = () => { lastModalCloseAt = Date.now(); held = null; draw(); };

  const getActiveModalCtx = () => {
    const lb = document.querySelector("body > .mr-lb");
    if (lb && lb.isConnected) return { root: lb, kind: "lightbox" };
    if (modalHostRef && modalHostRef.isConnected) {
      if (modalKindRef === "sign" && sign) return { root: modalHostRef, kind: "sign" };
      if (modalKindRef === "held" && held) return { root: modalHostRef, kind: "held" };
    }
    return null;
  };

  const restoreSafeFocus = () => {
    const ae = document.activeElement;
    if (ae && ae !== document.body && ae.blur) { try { ae.blur(); } catch (_) {} }
    if (page && page.isConnected) {
      page.setAttribute("tabindex", "-1");
      focusGuardActive = true;
      try { page.focus({ preventScroll: true }); } catch (_) {}
      focusGuardActive = false;
    }
  };

  const ensureModalKeyHandler = () => {
    if (modalKeyHandlerOn) return;
    modalKeyHandlerOn = true;

    const onClickCapture = (ev) => {
      // Block synthetic keyboard click (detail === 0) on background right after a modal closes
      if (Date.now() - lastModalCloseAt < 250 && ev.detail === 0) {
        const m = getActiveModalCtx();
        if (!m || !m.root.contains(ev.target)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
      }
    };
    document.addEventListener("click", onClickCapture, true);

    const onPointerDownCapture = (ev) => {
      const m = getActiveModalCtx();
      if (!m) return;
      if (m.root.contains(ev.target)) return;
      // Block clicks outside modal from ever reaching background buttons
      ev.preventDefault();
      ev.stopImmediatePropagation();
      focusIntoModal(m.root);
    };

    const onKeyDownCapture = (ev) => {
      const m = getActiveModalCtx();
      if (!m) return;
      const card = m.root.querySelector(".mr-modal-card, .mr-lb-box") || m.root;
      const inside = m.root.contains(ev.target);

      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (m.kind === "lightbox") m.root._mrClose?.();
        else if (m.kind === "sign") closeSignModalFlow();
        else closeHeldModalFlow();
        return;
      }

      if (ev.key === "Tab") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const list = modalFocusables(m.root);
        if (!list.length) { focusIntoModal(m.root); return; }
        const cur = list.indexOf(document.activeElement);
        const next = cur < 0 ? 0 : (ev.shiftKey ? (cur <= 0 ? list.length - 1 : cur - 1) : (cur + 1) % list.length);
        focusGuardActive = true;
        try { list[next].focus({ preventScroll: true }); } catch (_) {}
        focusGuardActive = false;
        return;
      }

      if (ev.key === "Enter" || ev.key === " ") {
        // Post-close cooldown: right after a modal closes, any lingering Enter/Space from the user's
        // last keystroke must NEVER activate a background button.
        if (Date.now() - lastModalCloseAt < 250) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        // CRITICAL: If focus is outside the modal, ONLY block & pull focus back into modal. NEVER click anything.
        if (!inside) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          focusIntoModal(m.root);
          return;
        }
        // Inside modal: let real buttons/inputs handle it natively; swallow Enter/Space on non-interactive targets
        const tag = (ev.target && ev.target.tagName) || "";
        if (ev.key === "Enter" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "BUTTON" && tag !== "A" && !(ev.target && ev.target.closest && ev.target.closest("button"))) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        if (ev.key === " " && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "BUTTON" && tag !== "A" && !(ev.target && ev.target.closest && ev.target.closest("button"))) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        ev.stopPropagation();
      }

      if (!inside) {
        ev.stopImmediatePropagation();
      } else if (["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(ev.key) && ev.target.tagName !== "INPUT" && ev.target.tagName !== "TEXTAREA") {
        ev.stopPropagation();
      }
    };

    const onKeyUpCapture = (ev) => {
      if (Date.now() - lastModalCloseAt < 250 && (ev.key === "Enter" || ev.key === " ")) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      const m = getActiveModalCtx();
      if (!m) return;
      // Space activates buttons on keyup — block it if target is outside modal
      if (!m.root.contains(ev.target) && (ev.key === " " || ev.key === "Enter")) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        focusIntoModal(m.root);
        return;
      }
      if (m.root.contains(ev.target)) ev.stopPropagation();
    };

    const onFocusInCapture = (ev) => {
      if (focusGuardActive) return;
      const m = getActiveModalCtx();
      if (!m || m.root.contains(ev.target)) return;
      // Synchronous recapture: never let focus linger on a background control
      focusIntoModal(m.root);
    };

    document.addEventListener("pointerdown", onPointerDownCapture, true);
    document.addEventListener("mousedown", onPointerDownCapture, true);
    document.addEventListener("keydown", onKeyDownCapture, true);
    document.addEventListener("keyup", onKeyUpCapture, true);
    document.addEventListener("focusin", onFocusInCapture, true);
  };

  const syncModalOverlays = () => {
    ensureModalKeyHandler();
    if (!page || !page.isConnected) {
      sign = null; held = null;
      if (modalHostRef) {
        setBodySiblingsInert(modalHostRef, false);
        modalHostRef.remove();
        modalHostRef = null;
        modalKindRef = "";
      }
      document.querySelectorAll("body > .mr-lb").forEach((lb) => { lb._mrClose ? lb._mrClose() : lb.remove(); });
      return;
    }

    const want = sign ? "sign" : held ? "held" : "";

    if (want) {
      // Close any open preview lightbox first so dialogs never stack
      document.querySelectorAll("body > .mr-lb").forEach((lb) => { lb._mrClose ? lb._mrClose() : lb.remove(); });
    }

    if (!want) {
      if (modalHostRef) {
        lastModalCloseAt = Date.now();
        const oldHost = modalHostRef;
        modalHostRef = null;
        modalKindRef = "";
        setBodySiblingsInert(oldHost, false);
        oldHost.remove();
        restoreSafeFocus();
      }
      return;
    }

    const content = want === "sign" ? signBox() : heldBox();
    const keyInput = content.querySelector("input");

    const sigParts = [
      want,
      want === "sign" ? (sign.state || "") : "",
      want === "sign" ? (sign.id || "") : "",
      want === "sign" ? (sign.url || "") : "",
      want === "sign" ? (sign.code || "") : "",
      want === "sign" ? (sign.error || "") : "",
      want === "sign" ? (sign.busy ? "1" : "0") : "",
      want === "sign" ? String(sign.prompt?.key || "") : "",
      want === "sign" ? (sign.prompt?.message ? JSON.stringify(sign.prompt.message) : "") : "",
      want === "sign" ? String(subMethods(sign.sub).length) : "",
      want === "sign" ? String((sign.prompt?.options || []).length) : "",
      want === "held" ? String((held.report?.findings || []).length) : "",
    ];
    const sig = sigParts.join("|");
    const stepSig = sigParts.slice(0, 5).join("|");

    const prevHost = modalHostRef;
    const isSameStep = prevHost && prevHost.isConnected && prevHost.dataset.stepSig === stepSig && modalKindRef === want;
    const prevInput = isSameStep ? prevHost.querySelector("input") : null;
    const prevActive = prevHost && prevHost.isConnected && prevHost.contains(document.activeElement) ? document.activeElement : null;
    const preserveInput = !!(prevInput && prevActive === prevInput && keyInput);

    if (prevHost && prevHost.isConnected && prevHost.dataset.mkey === sig) return;

    if (!modalHostRef || !modalHostRef.isConnected) {
      const backdrop = el("div", "mr-modal-backdrop mr-modal-" + want);
      backdrop.addEventListener("mousedown", (ev) => { ev.stopPropagation(); }, false);
      const card = el("div", "mr-modal-card");
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");
      card.tabIndex = -1;
      backdrop.append(card);
      document.body.append(backdrop);
      modalHostRef = backdrop;
      modalKindRef = want;
    }

    const cardEl = modalHostRef.querySelector(".mr-modal-card");
    if (!cardEl._mrBubbleBound) {
      cardEl._mrBubbleBound = true;
      cardEl.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        const t = ev.target;
        const tag = t ? t.tagName : "";
        if (tag === "INPUT" || tag === "TEXTAREA") return; // input's own handler deals with it
        if (tag === "BUTTON" || tag === "A" || (t && t.closest && t.closest("button"))) return; // button handles it
        ev.preventDefault(); // focus on card/body/div: never implicitly activate Cancel or X
      });
    }
    cardEl.replaceChildren(...Array.from(content.childNodes));
    let xb = modalHostRef.querySelector(".mr-modal-x");
    if (!xb) {
      xb = el("button", "mr-modal-x", "×");
      xb.type = "button";
      xb.title = t("Cancel");
      xb.setAttribute("aria-label", t("Cancel"));
      xb.onclick = (ev) => { ev.stopPropagation(); if (modalKindRef === "sign") closeSignModalFlow(); else closeHeldModalFlow(); };
    }
    cardEl.prepend(xb);
    modalHostRef.dataset.mkey = sig;
    modalHostRef.dataset.stepSig = stepSig;

    setBodySiblingsInert(modalHostRef, true);

    if (preserveInput) {
      const newInp = cardEl.querySelector("input");
      if (newInp) {
        newInp.value = prevInput.value;
        focusGuardActive = true;
        try { newInp.focus({ preventScroll: true }); const l = newInp.value.length; newInp.setSelectionRange(l, l); } catch (_) {}
        focusGuardActive = false;
        return;
      }
    }

    const activeIsX = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("mr-modal-x");
    if (!isSameStep || !modalHostRef.contains(document.activeElement) || activeIsX) {
      // Input steps focus the input directly so user can paste & press Enter immediately
      focusIntoModal(modalHostRef, !!keyInput);
    }
  };

  function subMethods(sub) { return (sub && sub.methods) || []; }

  // One row shape for the whole Plugins tab, the Providers page's own:
  // icon, name + badges, one quiet sub line, a plan pill (when an account),
  // then the lib-switch or a quiet text button, then Remove. No purple
  // fill buttons stacked on the right and no borrowed sync strings.
  const switchBtn = (on, label, onclick) => {
    const b = el("button", "lib-switch pswitch" + (on ? " on" : ""));
    b.type = "button";
    b.setAttribute("role", "switch");
    b.setAttribute("aria-checked", String(on));
    b.setAttribute("aria-label", label);
    b.title = label;
    b.append(el("i"));
    b.onclick = (e) => { e.stopPropagation(); onclick(b); };
    return b;
  };
  const acctPill = (o) => {
    const label = o.plan || o.name || t("Signed in");
    const k = el("span", "key acct acct-plan");
    k.title = label;
    k.append(el("span", "", label));
    return k;
  };
  const billBadge = (kind) => {
    const w = { plan: t("Plan"), payg: t("Pay as you go"), mixed: t("Plan + pay as you go") }[kind] || "";
    return w ? el("span", "badge bill", w) : null;
  };
  // nativeSelect: Magpie-native dropdown. Uses the host's own openProtoMenu() / closeProtoMenu()
  // (identical to every native dropdown in Magpie) when available; falls back to an opaque
  // .mr-select-pop menu in offline sandboxes. Backed by a hidden <select class="mr-native-sel">
  // so `.value` reads/writes and `change` events keep working.
  const nativeSelect = (cls, items, value, onPick, opts) => {
    const wrap = el("div", "mr-select " + (cls || ""));
    const sel = el("select", "mr-native-sel");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");
    const buildOptions = (list, cur) => {
      sel.replaceChildren();
      for (const it of list) {
        const pair = Array.isArray(it) ? it : [it, it];
        const o = el("option", "", pair[1]);
        o.value = pair[0];
        sel.append(o);
      }
      sel.value = cur;
    };
    buildOptions(items, value);

    const btn = el("button", "mr-select-btn");
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    const lab = el("span", "mr-select-lab");
    const chev = el("span", "mr-select-chev");
    chev.append(lineIcon('<path d="m6 9 6 6 6-6"/>', 12));
    btn.append(lab, chev);
    wrap.append(sel, btn);

    let curPop = null;
    let cleanupFns = [];
    let hostMenuOpen = false;

    const renderBtnLabel = () => {
      const cur = sel.value;
      const found = items.find((it) => (Array.isArray(it) ? it[0] : it) === cur);
      lab.textContent = found ? (Array.isArray(found) ? found[1] : found) : (cur || (opts && opts.placeholder) || "");
      btn.classList.toggle("empty", !cur);
    };
    renderBtnLabel();

    const applyValue = (val) => {
      const changed = sel.value !== val;
      if (changed) {
        sel.value = val;
        renderBtnLabel();
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        if (onPick) onPick(val);
      }
    };

    const closePop = () => {
      for (const fn of cleanupFns) { try { fn(); } catch (_) {} }
      cleanupFns = [];
      if (hostMenuOpen) {
        hostMenuOpen = false;
        try { if (typeof closeProtoMenu === "function") closeProtoMenu(); } catch (_) {}
        btn.classList.remove("open");
        btn.setAttribute("aria-expanded", "false");
        wrap.classList.remove("open");
        return;
      }
      for (const fn of cleanupFns) { try { fn(); } catch (_) {} }
      cleanupFns = [];
      if (curPop) { curPop.remove(); curPop = null; }
      btn.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
      wrap.classList.remove("open");
    };

    const openHostMenu = () => {
      const norm = items.map((it) => {
        const v = Array.isArray(it) ? it[0] : it;
        const n = Array.isArray(it) ? it[1] : it;
        const note = opts && opts.noteOf ? (opts.noteOf(v) || "") : "";
        return { v, name: n, literalName: true, note };
      });
      openProtoMenu(btn, norm, sel.value, (v) => {
        hostMenuOpen = false;
        wrap.classList.remove("open");
        btn.classList.remove("open");
        btn.setAttribute("aria-expanded", "false");
        for (const fn of cleanupFns) { try { fn(); } catch (_) {} }
        cleanupFns = [];
        applyValue(v);
      }, opts && opts.head ? opts.head : "", "mr-native-proto-menu", "left", false,
         items.length > 8 && !(opts && opts.noSearch) ? t("Search models") : "");
      hostMenuOpen = true;
      wrap.classList.add("open");
      const onHostEsc = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); closePop(); }
      };
      document.addEventListener("keydown", onHostEsc, true);
      cleanupFns.push(() => document.removeEventListener("keydown", onHostEsc, true));
      const pollHostClosed = setInterval(() => {
        if (!document.body.querySelector(".mr-native-proto-menu")) {
          hostMenuOpen = false;
          wrap.classList.remove("open");
          btn.classList.remove("open");
          btn.setAttribute("aria-expanded", "false");
          for (const fn of cleanupFns) { try { fn(); } catch (_) {} }
          cleanupFns = [];
        }
      }, 200);
      cleanupFns.push(() => clearInterval(pollHostClosed));
      // Solid opaque background (never translucent blur) and width matched to trigger
      const boxes = document.querySelectorAll("body > .pop.proto-menu.mr-native-proto-menu");
      const box = boxes[boxes.length - 1];
      if (box) {
        const br = btn.getBoundingClientRect();
        box.style.background = "var(--card)";
        box.style.backdropFilter = "none";
        box.style.webkitBackdropFilter = "none";
        const w = Math.max(Math.round(br.width), 180);
        box.style.width = w + "px";
        box.style.maxWidth = Math.min(w + 40, Math.round(window.innerWidth - 16)) + "px";
        if (box.style.left) {
          let left = parseFloat(box.style.left);
          if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - w - 8);
          box.style.left = Math.round(left) + "px";
        }
      }
    };

    const openFallbackMenu = () => {
      for (const fn of cleanupFns) { try { fn(); } catch (_) {} }
      cleanupFns = [];
      const pop = el("div", "mr-select-pop proto-menu");
      pop.setAttribute("role", "menu");
      curPop = pop;

      let qIn = null;
      const listBox = el("div", "mr-select-items");
      if (items.length > 8) {
        qIn = el("input", "mr-select-filter");
        qIn.type = "text";
        qIn.placeholder = t("Search models");
        pop.append(qIn);
      }
      const fillItems = (q) => {
        const qq = (q || "").trim().toLowerCase();
        listBox.replaceChildren();
        for (const it of items) {
          const val = Array.isArray(it) ? it[0] : it;
          const text = Array.isArray(it) ? it[1] : it;
          if (qq && !(String(text).toLowerCase().includes(qq) || String(val).toLowerCase().includes(qq))) continue;
          const b = el("button", "pm-item" + (val === sel.value ? " on mr-cur" : ""));
          b.type = "button";
          b.setAttribute("role", "menuitemradio");
          b.setAttribute("aria-checked", String(val === sel.value));
          b.dataset.val = val;
          const tick = el("span", "pm-tick");
          if (val === sel.value) tick.append(lineIcon('<polyline points="20 6 9 17 4 12"/>', 12));
          const words = el("span", "pm-words");
          words.append(el("span", "pm-name", text));
          b.append(tick, words);
          b.onclick = (e) => {
            e.stopPropagation();
            closePop();
            applyValue(val);
          };
          listBox.append(b);
        }
        if (!listBox.childNodes.length) listBox.append(el("div", "mr-select-none", t("No matching models")));
      };
      fillItems("");
      pop.append(listBox);
      if (qIn) qIn.oninput = () => fillItems(qIn.value);

      document.body.append(pop);
      const br = btn.getBoundingClientRect();
      pop.style.minWidth = Math.round(br.width) + "px";
      pop.style.maxWidth = Math.round(Math.max(br.width, 320)) + "px";
      const pr = pop.getBoundingClientRect();
      let left = br.left;
      if (left + pr.width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - pr.width - 12);
      let top = br.bottom + 5;
      const below = window.innerHeight - 8 - top;
      const above = br.top - 5 - 8;
      if (pr.height > below) {
        if (above >= pr.height) top = br.top - 5 - pr.height;
        else if (above > below) { pop.style.maxHeight = above + "px"; top = 8; }
        else pop.style.maxHeight = Math.max(below, 0) + "px";
      }
      pop.style.left = Math.round(left) + "px";
      pop.style.top = Math.round(top) + "px";
      btn.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      wrap.classList.add("open");

      const onDocPointerDown = (e) => { if (!pop.contains(e.target) && !wrap.contains(e.target)) closePop(); };
      const onDocKeyDown = (e) => {
        if (!btn.isConnected) { closePop(); return; }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const optsList = [...listBox.querySelectorAll(".pm-item")];
          if (!optsList.length) return;
          let idx = optsList.indexOf(document.activeElement);
          idx = e.key === "ArrowDown" ? (idx + 1) % optsList.length : (idx <= 0 ? optsList.length - 1 : idx - 1);
          optsList[idx].focus({ preventScroll: true });
        }
      };
      const onWinChange = () => closePop();
      document.addEventListener("mousedown", onDocPointerDown, true);
      document.addEventListener("pointerdown", onDocPointerDown, true);
      document.addEventListener("keydown", onDocKeyDown, true);
      window.addEventListener("resize", onWinChange);
      window.addEventListener("scroll", onWinChange, true);
      cleanupFns.push(() => {
        document.removeEventListener("mousedown", onDocPointerDown, true);
        document.removeEventListener("pointerdown", onDocPointerDown, true);
        document.removeEventListener("keydown", onDocKeyDown, true);
        window.removeEventListener("resize", onWinChange);
        window.removeEventListener("scroll", onWinChange, true);
      });
      if (qIn) qIn.focus({ preventScroll: true });
    };

    Object.defineProperty(wrap, "value", {
      get() { return sel.value; },
      set(v) { sel.value = v; renderBtnLabel(); },
    });
    wrap._mrSel = sel;
    wrap._closePop = closePop;
    wrap._syncLabel = renderBtnLabel;

    btn.onclick = (e) => {
      e.stopPropagation();
      if (wrap.classList.contains("open") || btn.classList.contains("open")) { closePop(); return; }
      if (typeof openProtoMenu === "function" && typeof closeProtoMenu === "function") {
        try { openHostMenu(); return; } catch (err) { try { console.warn("[mr-select] openProtoMenu fallback:", err); } catch (_) {} hostMenuOpen = false; try { closeProtoMenu(); } catch (_) {} }
      }
      openFallbackMenu();
    };
    btn.onkeydown = (e) => {
      if (e.key === "ArrowDown" && !wrap.classList.contains("open")) { e.preventDefault(); btn.click(); }
    };
    // Do not auto-focus trigger button on close or rebuild: avoids lingering purple focus ring
    sel.addEventListener("change", () => renderBtnLabel());
    return wrap;
  };

  // Brand icon mapping: maps account/plugin/provider IDs & names to REAL files in Magpie's assets/icons/.
  // Known -color icons render as official colour logos; known mono icons (openai, trae, qoder, kimi, grok, xai, etc.)
  // render via native icon() mask so they match --fg (never black-on-dark or grey cube).
  const BRAND_ICON_ALIAS = {
    workbuddy: "workbuddy-color", "workbuddy-ai": "workbuddy-color", workbuddy_color: "workbuddy-color",
    minimax: "minimax-color", "minimax-code": "minimax-color", "minimax-1": "minimax-color",
    sensenova: "sensenova-color", sensetime: "sensenova-color", raccoon: "sensenova-color", "magpie-raccoon": "sensenova-color",
    qoder: "qoder", qoderwork: "qoder", "qoder-cn": "qoder", "qoder-global": "qoder",
    doubao: "doubao-color", "doubao-work": "doubao-color", "doubao-seedream": "doubao-color",
    trae: "trae", "trae-cn": "trae", "trae-global": "trae",
    deveco: "deveco-color", huawei: "huawei-color", "huawei-cloud": "huaweicloud-color",
    loomy: "iflytekcloud-color", iflytek: "iflytekcloud-color", spark: "spark-color", "xfyun": "iflytekcloud-color",
    openai: "openai", codex: "codex-color", chatgpt: "openai",
    claude: "claude-color", anthropic: "claude-color",
    gemini: "gemini-color", google: "google-color", "google-ai": "gemini-color",
    deepseek: "deepseek-color", qwen: "qwen-color", dashscope: "qwen-color", bailian: "bailian-color", alibaba: "alibaba-color", "aliyun": "alibabacloud-color",
    volc: "volcengine-color", volcengine: "volcengine-color", ark: "volcengine-color", bytedance: "bytedance-color",
    siliconflow: "siliconcloud-color", siliconcloud: "siliconcloud-color",
    kling: "kling-color", kuaishou: "kling-color",
    zhipu: "zhipu-color", glm: "zhipu-color", chatglm: "chatglm-color",
    kimi: "kimi", moonshot: "moonshot",
    grok: "grok", xai: "xai",
    hunyuan: "hunyuan-color", tencent: "tencent-color",
    stepfun: "stepfun-color", step: "stepfun-color",
    ppio: "ppio-color", modelscope: "modelscope-color", openrouter: "openai",
    cherry: "cherrystudio-color", cherrystudio: "cherrystudio-color",
    cursor: "cursor", copilot: "copilot-color", github: "github",
  };
  // Fix minimax-code alias entry (avoid wrong key string)
  BRAND_ICON_ALIAS["minimax-code"] = "minimax-color";

  const ICONS_AVAILABLE = new Set("ai21,ai302-color,ai360-color,aiand,aihubmix-color,aionui,air,alibaba-color,alibabacloud-color,amp-color,anthropic,antigravity-color,anyscale-color,aside,astrbot,aws,azure-color,azureai-color,baichuan-color,baidu-color,baiducloud-color,bailian-color,baseten,bedrock-color,bob-color,bub,burncloud-color,bytedance-color,cc-haha,cerebras,chatglm-color,cherryin-color,cherrystudio-color,chutes,claude-color,claudecode-color,cline,cloudflare-color,codebuddy-color,codex-color,cohere-color,cometapi-color,commandcode,copilot-color,coze,craft-agents-color,curl,cursor,deepinfra-color,deepmind-color,deepseek-color,deeptutor-color,deveco-color,devin,dim-color,doubao-color,empryo-color,factory,favicon,featherless-color,feynman,fireworks-color,flowdown-color,friendli,fx,gemini-color,geminicli-color,gemma-color,giteeai,github,githubcopilot,glama,gmicloud,google-color,googlecloud-color,goose,grok,groq,hermes,huawei-color,huaweicloud-color,huggingface-color,hunyuan-color,hyperbolic-color,iflytekcloud-color,inference,infinigence-color,infinitary-color,internlm-color,jcode,jina,juggler,kettu-color,kigi,kilo,kilocode,kimi,kiro-color,kling-color,lambda,leptonai-color,liquid,liveagent-color,llamacpp,llmapi,lmstudio,lobehub-color,longcat,magpie,memory,meta-color,metaai-color,microsoft-color,mimocode,minimax-color,miniq-color,mistermorph-color,mistral-color,modelscope-color,monica-color,moonshot,morph-color,mu,nanobot-color,nebius,newapi-color,nextai-translator,nousresearch,nova-color,novita-color,nvidia-color,obsidian,oi,ollama,omlx,omo,omp,open-code-review,openai,openchamber,openclaw,opencode,openmausbot-color,openrouter,openwebui,paimon,parasail,paseo,penguin-color,perplexity-color,phala-color,pi,pipellm-color,poe,ppio-color,prime-agent,proval-color,qiniu-color,qoder,qwen-color,qwenpaw,raycast,reasonix-color,reka,replicate,roocode,sambanova-color,sensenova-color,shelley-color,siliconcloud-color,snowflake-color,sophnet-color,spark-color,stepfun,stepfun-color,straico-color,submodel-color,synthetic,t3code,targon-color,teleai-color,tencent-color,tencentcloud-color,tiangong-color,tinycast,together-color,trae,tuanjie-cowork-color,upstage-color,venice-color,vercel,vertexai-color,vllm-color,volcengine-color,voyage-color,vscode,wenxin-color,windsurf,workbuddy-color,workersai-color,wox,xai,xiaomimimo,xinference-color,yi,yuanbao-color,yylx,zai,zed,zenmux,zeroone,zhipu-color".split(','));
  const ICONS_PNG = new Set("aigocode,crush,zcode,alma,hanako,cindy,lody,typesafe,atomcode,snow,mlx-serve,gpustack,mothx,zoo-code,kimi-code-desktop,catpaw,openbot,avibe,kun,nowledge-mem,orca,pi-desktop,popagent,hindsight,copilot-app".split(','));

  // Resolve a provider/plugin object {id, icon, name, plugin, agent, pid} to a native icon node:
  // - Official URL / data:image / file: custom icon -> <img> (on error falls back to generic icon)
  // - Known local icon (alias or exact filename present in icons/) -> native icon(name)
  // - Unknown -> native icon("generic") (quiet line cube, NEVER colored letter block)
  const resolveIconName = (obj) => {
    if (!obj) return "generic";
    const raw = String(obj.icon || "").trim();
    // 1. URL / data / file: handled by caller as <img>
    if (/^(https?:|data:image\/|file:)/i.test(raw)) return raw;
    // 2. exact icon file name match (strip .svg if given)
    const clean = raw.replace(/\.svg$/i, "");
    if (clean && ICONS_AVAILABLE.has(clean)) return clean;
    // 3. direct alias match on raw key
    const low = clean.toLowerCase();
    if (BRAND_ICON_ALIAS[low]) return BRAND_ICON_ALIAS[low];
    // 4. id / plugin / agent / name matching (ordered longest-first for specific matches)
    const hay = [obj.id, obj.pid, obj.agent, obj.plugin, obj.name].filter(Boolean).map((x) => String(x).toLowerCase()).join(" ");
    const keys = Object.keys(BRAND_ICON_ALIAS).sort((a, b) => b.length - a.length);
    for (const k of keys) {
      if (hay.includes(k) && ICONS_AVAILABLE.has(BRAND_ICON_ALIAS[k])) return BRAND_ICON_ALIAS[k];
    }
    return "generic";
  };

  const iconFromName = (iconName, cls) => {
    let node;
    if (/^(https?:|data:image\/)/i.test(iconName)) {
      const wrap = el("span", "ic mr-native-ic");
      const img = el("img");
      img.loading = "lazy"; img.alt = ""; img.draggable = false;
      img.src = iconName;
      img.onerror = () => {
        const g = nativeIconNode("generic");
        wrap.replaceWith(g);
      };
      wrap.append(img);
      node = wrap;
    } else if (iconName.startsWith("file:") && typeof icon === "function") {
      node = icon(iconName);
    } else {
      node = nativeIconNode(iconName);
    }
    node.classList.add("mr-ic-native");
    if (cls) node.classList.add(cls);
    return node;
  };

  // Native icon(name) from host when available; fallback creates identical markup (.ic + img for -color/png, mask span for mono)
  const nativeIconNode = (name) => {
    if (typeof icon === "function") {
      try { return icon(name || "generic", true); } catch (_) {}
    }
    const e = el("span", "ic" + (name === "generic" ? " generic" : ""));
    if (!name || name === "generic") {
      e.classList.add("generic");
      const s = lineIcon("M8 2.2 13.2 5.1v5.8L8 13.8 2.8 10.9V5.1Z M8 8v5.8 M2.8 5.1 8 8l5.2-2.9", 16);
      s.setAttribute("stroke-width", "1.4");
      e.append(s);
    } else if (name.endsWith("-color") || ICONS_PNG.has(name)) {
      const img = el("img");
      img.src = "icons/" + name + (ICONS_PNG.has(name) ? ".png" : ".svg");
      img.alt = ""; img.draggable = false;
      img.onerror = () => { e.classList.add("generic"); e.replaceChildren(nativeIconNode("generic").firstChild || el("i")); };
      e.append(img);
    } else {
      const m = el("span", "mask");
      m.style.setProperty("--i", 'url("icons/' + name + '.svg")');
      e.append(m);
    }
    return e;
  };

  // avatarTile(ch, sz): returns a clean 22px native icon (official logo or mono brand icon, no colored tile backgrounds).
  const avatarTile = (ch, sz) => {
    const ic = iconFromName(resolveIconName(ch), "mr-av-native");
    if (sz === "lg") ic.classList.add("lg");
    return ic;
  };
  const cleanNameJS = (n) => {
    let s = String(n || "").split("/").pop();
    for (const pre of ["magpie-plugin-", "magpie-", "opencode-"]) if (s.startsWith(pre)) s = s.slice(pre.length);
    for (const suf of ["-auth", "-plugin"]) if (s.endsWith(suf)) s = s.slice(0, -suf.length);
    return s.split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
  };
  const riskOn = (nameEl, agent) => {
    if (!agent) return;
    if (window.riskMark) window.riskMark(nameEl, agent);
    else if (window.riskMark) window.riskMark(nameEl, agent);
  };

  const pkgBase = (spec) => {
    const s0 = String(spec || "").trim();
    if (!s0) return "";
    const m = s0.match(/^((?:@[^/]+\/)?[^@]+)/);
    return m ? m[1] : s0;
  };
  const installedPkgNames = () => {
    const set = new Set();
    for (const p of (plugs || [])) set.add(pkgBase(p.spec));
    // also native non-provider plugins installed in Magpie (e.g. Qoder) via providers list
    for (const pr of (providers && providers.providers) || []) {
      if (pr.plugin && pr.plugin.pid) set.add(pr.plugin.pid);
    }
    return set;
  };
  const isPkgInstalled = (pkg) => {
    const want = pkgBase(pkg);
    if (!want) return false;
    for (const have of installedPkgNames()) {
      if (!have) continue;
      if (have === want) return true;
      // git specs match by repo suffix
      const hShort = have.replace(/^github:/, "").split("/").pop();
      const wShort = want.replace(/^github:/, "").split("/").pop();
      if (wShort && hShort === wShort && (want.startsWith("github:") || have.startsWith("github:") || want.startsWith(hShort))) {
        if (hShort.length >= 6) return true;
      }
    }
    return false;
  };

  const curLocale = () => (typeof locale === "string" && locale ? locale : (navigator.language || "zh-CN"));
  let marketTried = false;
  async function loadMarket(force) {
    if (marketBusy || (marketItems !== null && !force)) return;
    if (marketTried && !force) return;
    marketBusy = true;
    marketTried = true;
    refreshBody(true);
    try {
      const out = await api("plugins/listings");
      const all = out.listings || [];
      // Provider plugins (Kind == "") first, then other plugins; attach kind tags.
      const items = all.map((l) => {
        const kind = l.kind || "";
        const summary = (l.summary && (l.summary[curLocale()] || l.summary[curLocale().split("-")[0]] || l.summary.en || l.summary.zh)) || (l.npm && l.npm.description) || "";
        const weekly = (l.npm && l.npm.weekly) || 0;
        const isProv = !kind;
        return {
          pkg: l.package, name: l.name || l.package, icon: l.icon || "", summary, weekly, kind, isProv,
          providers: l.providers || [], community: !!l.community,
          spec: l.package + "@latest",
        };
      });
      // Media-flavoured or well-known vendor plugins float to the top of provider plugins.
      const rank = (x) => {
        let sc = x.isProv ? 100 : 0;
        if (/image|video|draw|sora|seedream|doubao|dream|silicon|volc|ark|openai|gemini|flux|kling|fal/i.test(x.pkg + " " + x.summary)) sc += 40;
        if (x.weekly > 5000) sc += 20;
        else if (x.weekly > 500) sc += 10;
        return -sc;
      };
      items.sort((a, b) => rank(a) - rank(b) || b.weekly - a.weekly);
      marketItems = items;
    } catch (e) { marketItems = []; status(t(e.message), "err"); }
    finally { marketBusy = false; if (page && !page.hidden && tab === "plugins" && plugTab === "discover") refreshBody(true); }
  }

  async function searchMarket(q) {
    if (marketBusy) return;
    marketBusy = true;
    marketQuery = q;
    refreshBody(true);
    try {
      if (!q.trim()) {
        marketBusy = false;
        await loadMarket(true);
        return;
      }
      const out = await api("plugins/search?q=" + encodeURIComponent(q.trim()));
      const hits = out.hits || [];
      marketItems = hits.map((h) => ({
        pkg: h.package, name: (h.name || h.package || "").replace(/^@[^/]+\//, ""),
        icon: h.icon || "", summary: h.description || "", weekly: h.weekly || 0,
        kind: h.kind || "", isProv: h.kind !== "tools" && h.kind !== "page" && h.kind !== "middleware",
        providers: [], community: false, spec: h.package,
        searchHit: true,
      }));
    } catch (e) { status(t(e.message), "err"); }
    finally { marketBusy = false; if (page && !page.hidden && tab === "plugins") refreshBody(true); }
  }

  const pluginsPane = () => {
    const box = el("div", "mr-pane");

    const instLabel = t("Installed") + (plugs ? ` (${plugs.length})` : "");
    const segs = segBar([
      { id: "discover", label: t("Discover plugins") },
      { id: "installed", label: instLabel },
    ], plugTab, (id) => { plugTab = id; ensureTabData("plugins"); refreshBody(true); });

    const addBtn = installing
      ? btn(t("Cancel"), { onClick: () => { installing = false; draw(); } })
      : btn(t("Install from address"), { onClick: () => { installing = true; held = null; draw(); } });
    box.append(introBar(t("Plugins"), t("Install a plugin, sign in, and move its accounts here."), [segs, addBtn]));

    if (installing) {
      const card = surface(t("Install from address"));
      const frow = el("div", "mr-kvrow");
      const inp = el("input", "mr-input2");
      inp.style.paddingLeft = "11px !important";
      inp.placeholder = t("npm package or git repository");
      inp.title = t("e.g. magpie-plugin-example or github:owner/repo");
      inp.value = specDraft;
      inp.oninput = () => { specDraft = inp.value; };
      const right = el("div", "mr-pintro-r");
      right.append(btn(t("Install"), { pri: true, onClick: () => {
        const spec = inp.value.trim();
        if (!spec) return;
        plugAct("add", { spec }, t("Plugin installed"));
        installing = false;
      } }));
      inp.onkeydown = (e) => { if (e.key === "Enter") right.firstChild.click(); };
      const wrap = el("div"); wrap.style.flex = "1"; wrap.append(inp);
      frow.append(wrap, right);
      card.append(frow);
      box.append(card);
      setTimeout(() => inp.focus({ preventScroll: true }), 0);
    }
    // heldBox() and signBox() render as top-level modal dialogs (see syncModalOverlays)
    if (plugsErr) box.append(el("p", "set-none", plugsErr));

    if (plugTab === "discover") {
      const card = surface(t("Discover plugins"), [el("span", "mr-surface-h-s", marketBusy ? t("Loading…") : (marketItems ? t("{n} plugins found", { n: marketItems.length }) : ""))]);
      const [sw] = searchInput(t("Search plugin market, e.g. image, doubao, flux, openai"), marketQuery, (val) => {
        window.__mrMktDeb = window.__mrMktDeb || {};
        marketQuery = val;
        clearTimeout(window.__mrMktDeb.t);
        window.__mrMktDeb.t = setTimeout(() => { searchMarket(val); }, 420);
      });
      const kbar = segBar([
        { id: "prov", label: t("Provider plugins only") },
        { id: "all", label: t("All plugins") },
      ], mktKindFilter, (kid) => {
        mktKindFilter = kid;
        refreshBody(true);
      });
      const tools = el("div", "mr-surface-h mr-tools-row");
      tools.style.background = "var(--card-2)";
      const fb = el("div", "mr-filterbar"); fb.style.width = "100%";
      fb.append(sw, el("span", "grow"), kbar);
      tools.append(fb);
      card.append(tools);

      const items = (marketItems || []).filter((m) => mktKindFilter === "all" || m.isProv);
      if (!items.length && !marketBusy) {
        const empty = el("div", "mr-empty-plain mr-empty-inlist", marketTried ? t("No plugins match this search.") : t("Loading…"));
        card.append(empty);
        if (marketTried && !marketItems?.length) {
          card.append(btn(t("Refresh"), { onClick: () => { marketTried = false; loadMarket(true); } }));
        }
      } else {
        const gridWrap = el("div");
        gridWrap.style.padding = "12px";
        const grid = el("div", "mr-mkt-grid2");
        for (const m of items.slice(0, 120)) {
          const c = el("div", "mr-mcard");
          const top = el("div", "mr-mcard-top");
          const av = avatarTile({ icon: m.icon, name: m.name }, "sm");
          av.style.width = "32px"; av.style.height = "32px";
          top.append(av);
          const who = el("div"); who.style.minWidth = "0"; who.style.flex = "1";
          const nm = el("div", "mr-mcard-name", m.name); nm.title = m.pkg;
          who.append(nm);
          const tags = el("div"); tags.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;";
          if (m.isProv) tags.append(el("span", "mr-tag", t("Plugin provider")));
          if (m.summary && /image|draw|video|sora|flux|seedream|dream|kling/i.test(m.summary + " " + m.pkg)) {
            tags.append(el("span", "mr-tag", t("Media support hint")));
          }
          if (m.community) tags.append(el("span", "mr-tag", t("Community")));
          if (tags.children.length) who.append(tags);
          top.append(who);
          c.append(top);
          const desc = el("div", "mr-mcard-desc", m.summary || m.pkg);
          desc.title = m.summary || m.pkg;
          c.append(desc);
          const foot = el("div", "mr-mcard-foot");
          const leftMeta = el("span", "", (m.weekly > 0 ? "↓ " + (m.weekly >= 1000 ? (m.weekly / 1000).toFixed(1) + "k" : m.weekly) + " · " : "") + (m.isProv ? t("Plugin provider") : t("Plugin extension")));
          foot.append(leftMeta);
          const ins = isPkgInstalled(m.pkg) || isPkgInstalled(m.spec);
          if (ins) foot.append(el("span", "mr-tag", t("Installed")));
          else foot.append(btn(plugBusy === "add:" + m.spec ? "…" : "+ " + t("Install"), { soft: true, onClick: () => {
            plugAct("add", { spec: m.spec }, t("Plugin installed")).then(() => { plugTab = "installed"; draw(); });
          } }));
          c.append(foot);
          grid.append(c);
        }
        gridWrap.append(grid);
        card.append(gridWrap);
      }
      box.append(card);
      return box;
    }

    // Installed tab
    const card = surface(t("Installed"), [], skippedPlugs > 0
      ? t("Only plugins that sign in to a provider are listed here; {n} non-provider tool/page plugins are managed on Magpie's Plugins page.", { n: skippedPlugs })
      : t("Click a plugin row to expand its accounts. Only signed-in accounts can be moved into the relay."));
    if (plugs === null) card.append(el("p", "set-none", "…"));
    else if (!plugs.length) {
      const em = el("div", "mr-tempty");
      em.append(el("div", "mr-empty-title", t("No provider plugins installed yet")));
      em.append(btn(t("Open plugin market"), { pri: true, onClick: () => { plugTab = "discover"; loadMarket(); draw(); } }));
      card.append(em);
    } else {
      const rows = el("div", "mr-rows");
      const sortedPlugs = [...plugs].sort((a, b) => {
        const score = (p) => (p.providers || []).reduce((acc, s) => acc + (s.signedIn && (s.hasImage || s.hasVideo) ? 4 : s.signedIn ? 1 : 0), 0);
        return score(b) - score(a);
      });
      for (const p of sortedPlugs) {
        const provSubs = p.providers || [];
        const pOpen = openedPlug === p.spec || (!(window.__mrClosedPlugs && window.__mrClosedPlugs.has(p.spec)) && provSubs.some((s) => s.signedIn));
        const pr = el("div", "mr-r" + (p.off ? " off" : "") + (pOpen ? " selected" : ""));
        pr.dataset.mkey = p.spec;
        const av = avatarTile({ icon: p.icon || provSubs[0]?.icon, name: p.title || p.name });
        pr.append(av);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("span", "", p.title || cleanNameJS(p.name || p.spec)));
        if (p.version) ti.append(el("span", "mr-tag", "v" + p.version));
        if (p.off) ti.append(el("span", "mr-tag", t("Off")));
        const snIn = provSubs.filter((x) => x.signedIn).length;
        who.append(ti, el("div", "mr-r-sub", (snIn ? t("{n} signed in", { n: snIn }) + " / " : "") + t("{n} accounts", { n: provSubs.length }) + " · " + (p.spec || "").split("/").slice(-1)[0].split("@")[0]));
        pr.append(who);
        pr.append(switchBtn(!p.off, t("Use {name}", { name: p.name || p.spec }), () => plugAct("off", { spec: p.spec, off: !p.off })));
        const del = el("button", "mr-qlink danger mr-r-hoveract", t("Remove"));
        del.type = "button";
        del.onclick = (e) => {
          e.stopPropagation();
          confirmRemoval(p.name || p.spec).then((ok) => { if (ok) plugAct("remove", { spec: p.spec }, t("Plugin removed")); });
        };
        pr.append(del);
        const chev = el("span", "chev");
        chev.append(svg(CHEV_R, 11, 1.7));
        chev.style.transform = pOpen ? "rotate(90deg)" : "";
        pr.append(chev);
        pr.style.cursor = "pointer";
        // simpler deterministic toggle: store explicit open set
        pr.onclick = (e) => {
          if (e.target.closest("button")) return;
          window.__mrClosedPlugs = window.__mrClosedPlugs || new Set();
          if (pOpen) { window.__mrClosedPlugs.add(p.spec); openedPlug = window.__mrClosedPlugs.size ? "__explicit__" : null; }
          else { window.__mrClosedPlugs.delete(p.spec); openedPlug = p.spec; }
          draw();
        };
        rows.append(pr);

        if (pOpen) {
          const subWrap = el("div", "mr-sublist2");
          subWrap.dataset.expkey = "exp:" + p.spec;
          for (const sub of provSubs) {
            const sr = el("div", "mr-r" + (sub.off ? " off" : ""));
            sr.dataset.mkey = sub.id;
            sr.style.paddingLeft = "46px";
            const av2 = avatarTile({ icon: sub.icon || p.icon, name: sub.name, id: sub.id, pid: sub.pid, agent: sub.agent });sr.append(av2);
            const w2 = el("div", "mr-r-who");
            const n2 = el("div", "mr-r-title");
            n2.append(el("span", "", sub.name || sub.id));
            if (sub.signedIn && sub.inRelay) n2.append(el("span", "mr-tag", t("In the relay")));
            const noImg = sub.hasImage || (sub.capsReason || "").includes("no-image");
            const noVid = sub.hasVideo || (sub.capsReason || "").includes("no-video");
            if (noImg) n2.append(sub.imageOk === false ? el("span", "mr-tag", t("Image unavailable")) : el("span", "mr-tag", t("Image")));
            if (noVid) n2.append(sub.videoOk === false ? el("span", "mr-tag", t("Video unavailable")) : el("span", "mr-tag", t("Video")));
            if (sub.signedIn && sub.shared) n2.append(el("span", "mr-tag", t("Shared here too")));
            if (sub.off) n2.append(el("span", "mr-tag", t("Off")));
            riskOn(n2, sub.agent || sub.pid);
            const subLine = sub.signedIn
              ? t("signed in as {user}", { user: sub.user || sub.id }) + (!sub.hasImage && !sub.hasVideo ? " · " + t("No media models") : "")
              : t("Not signed in");
            w2.append(n2, el("div", "mr-r-sub", subLine));
            sr.append(w2);
            if (!sub.signedIn) {
              sr.append(btn(t("Sign in"), { soft: true, onClick: () => signStart(sub, null, {}) }));
            } else {
              if (sub.plan) sr.append(acctPill({ plan: sub.plan, name: sub.name }));
              if (sub.hasImage || sub.hasVideo || sub.inRelay) {
                sr.append(membershipSeg(sub.id, sub.inRelay, sub.shared, sub.name));
              }
            }
            subWrap.append(sr);
          }
          rows.append(subWrap);
        }
      }
      card.append(rows);
    }
    box.append(card);
    return box;
  };

  // ---- connect ----
  let quickKind = "img", exKind = "py", copyKeyText = "magpie";
  const connectPane = () => {
    const box = el("div", "mr-pane");
    const b = base();
    const allM = media();
    const img = allM.find((m) => m.kind === "image")?.id || "gpt-image-1";
    const vid = allM.find((m) => m.kind === "video")?.id || "sora-2";
    const auth = `-H "Authorization: Bearer magpie"`;
    const connText = `Base URL: ${b}\nAPI key: ${copyKeyText}`;

    box.append(introBar(t("Connect"), t("Works with any OpenAI-compatible client (WorkBuddy, OpenCode, Cherry Studio)"), [
      btn(t("Copy endpoint & key"), { soft: true, icon: ICON_S.copy, onClick: () => copyText(connText, t("Base URL")) }),
      btn(t("Model routes") + " →", { onClick: () => { if (tab === "models") { draw(); } else switchToTab("models"); } }),
    ]));

    // Grid: two dark-ready config cards + right summary
    const grid = el("div", "mr-cols2");

    const c1 = codeCard(t("What your agent needs"), connText, [
      '<span class="cm"># WorkBuddy · Claude Code · OpenCode · Cherry Studio</span>',
      'Base URL: <span class="v">' + escHtml(b) + '</span>',
      'API key: <span class="v">' + escHtml(copyKeyText) + '</span>',
    ]);

    const facts = surface(t("Connection details"), [
      qlink(t("Copy"), (e, btnEl) => copyText(connText, t("Connection details"), btnEl), "accent"),
    ]);
    const kv = el("div", "mr-kvlist");
    const addKv = (k, valNode) => {
      const r = el("div", "mr-kvrow");
      r.append(el("span", "k", k), valNode);
      kv.append(r);
    };
    const codeSpan = (txt) => { const s = el("span", "", txt); return s; };
    const vUrl = el("div", "v"); vUrl.append(codeSpan(b), qlink(t("Copy"), (e, bEl) => copyText(b, t("Base URL"), bEl)));
    addKv(t("Base URL"), vUrl);
    const vKey = el("div", "v"); vKey.append(codeSpan(copyKeyText), qlink(t("Copy"), (e, bEl) => copyText(copyKeyText, t("API key"), bEl)));
    addKv(t("API key"), vKey);
    addKv(t("Images") + " / " + t("Video"), codeSpan(`${allM.filter((m) => m.kind === "image").length} / ${allM.filter((m) => m.kind === "video").length}`));
    facts.append(kv);
    grid.append(c1, facts);
    box.append(grid);

    // Quick model commands: one-click copy ready-to-run curl for first image & first video model
    const first = quickKind === "vid"
      ? (allM.find((m) => m.kind === "video")?.id || vid)
      : (allM.find((m) => m.kind === "image")?.id || img);
    const qBody = el("div");
    let quickCardRef = null;
    const renderQuick = () => {
      const curModel = quickKind === "vid"
        ? (allM.find((m) => m.kind === "video")?.id || vid)
        : (allM.find((m) => m.kind === "image")?.id || img);
      const sampleCurl = modelCurl({ id: curModel, kind: quickKind === "vid" ? "video" : "image" });
      const highlighted = sampleCurl.split("\n").map((ln) => {
        if (ln.trim().startsWith("#")) return '<span class="cm">' + escHtml(ln) + '</span>';
        return escHtml(ln).replace(/(https?:\/\/[^\s"']+)/g, '<span class="v">$1</span>').replace(/('[^']*')/g, '<span class="str">$1</span>');
      });
      const nc = codeCard(quickKind === "vid" ? t("Submit the task") : t("Image generation"), sampleCurl, highlighted);
      if (quickCardRef && quickCardRef.parentNode) quickCardRef.replaceWith(nc);
      else qBody.append(nc);
      quickCardRef = nc;
      const subEl = quick.querySelector(".mr-surface-h-s");
      if (subEl) subEl.textContent = curModel;
    };
    const qSeg = segBar([
      { id: "img", label: t("Image") },
      { id: "vid", label: t("Video") },
    ], quickKind, (id) => { quickKind = id; syncSegUI(qSeg, quickKind === "img" ? 0 : 1); renderQuick(); });
    const quick = surface(t("Quick start commands"), [qSeg], first);
    quick.append(qBody);
    renderQuick();
    box.append(quick);

    // Folded full samples by language
    if (exKind !== "py" && exKind !== "curl-q") exKind = "py";
    const exBody = el("div");
    let exCardRef = null;
    const renderEx = () => {
      const sample = exKind === "py"
        ? `from openai import OpenAI\nclient = OpenAI(base_url="${b}", api_key="${copyKeyText}")\nimg = client.images.generate(model="${img}", prompt="a red panda surfing", size="1024x1024")\nprint(img.data[0].url or img.data[0].b64_json[:64])`
        : `curl ${b}/videos/TASK_ID ${auth}\n\n# ${t("Download the video")}\ncurl ${b}/videos/TASK_ID/content ${auth} -o video.mp4`;
      const nc = codeCard(exKind === "py" ? "Python · OpenAI SDK" : t("Query the task"), sample,
        sample.split("\n").map((ln) => ln.trim().startsWith("#") ? '<span class="cm">' + escHtml(ln) + '</span>' : escHtml(ln).replace(/(https?:\/\/[^\s"]+|")/g, (m0, m1) => m1 === '"' ? '"' : '<span class="v">' + m1 + '</span>')));
      if (exCardRef && exCardRef.parentNode) exCardRef.replaceWith(nc); else exBody.append(nc);
      exCardRef = nc;
    };
    const exSeg = segBar([
      { id: "py", label: t("Python SDK") },
      { id: "curl-q", label: t("Query the task") },
    ], exKind, (id) => { exKind = id; syncSegUI(exSeg, exKind === "py" ? 0 : 1); renderEx(); });
    const fullCard = surface(t("Code examples"), [exSeg]);
    renderEx();
    fullCard.append(exBody);
    box.append(fullCard);
    return box;
  };

  // ---- tasks ----
  const runningCount = (list) => (list || []).filter((x) => statusTone(x.status) === "run").length;
  const statusLabel = (s) => t({ queued: "Task queued", in_progress: "Task running", running: "Task running", completed: "Task completed", succeeded: "Task succeeded", failed: "Failed", cancelled: "Task cancelled", expired: "Task expired" }[s] || "Task queued");
  const statusTone = (s) => s === "failed" ? "fail" : (s === "completed" || s === "succeeded") ? "ok" : (s === "cancelled" || s === "expired") ? "off" : "run";
  const fmtTime = (s) => {
    const d = new Date(s || "");
    if (!s || isNaN(d)) return "";
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const fmtBytes = (n) => {
    if (!n) return "";
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
    return (n / 1073741824).toFixed(2) + " GB";
  };
  let taskFilter = "", openedTask = null, taskQuery = "";
  const tasksPane = () => {
    const box = el("div", "mr-pane");
    const all = tasks || [];
    const runN = all.filter((x) => statusTone(x.status) === "run").length;
    const okN = all.filter((x) => statusTone(x.status) === "ok").length;
    const failN = all.filter((x) => statusTone(x.status) === "fail").length;
    const offN = all.filter((x) => statusTone(x.status) === "off").length;
    const doneN = okN + failN + offN;

    const clearBtn = btn(t("Clear finished"), {
      onClick: async (e) => {
        const b = e.currentTarget || clearBtn;
        b.disabled = true;
        try { const out = await api("media/tasks/clear", {}); tasks = out.tasks || []; draw(); }
        catch (err) { status(t(err.message), "err"); b.disabled = false; }
      },
    });
    clearBtn.disabled = !doneN;
    box.append(introBar(t("Media tasks"), t("Only image and video gateway routes, never in chat model lists"), [clearBtn]));

    const card = surface(t("Media tasks"), [el("span", "mr-surface-h-s")]);
    const cnt = card.querySelector(".mr-surface-h .mr-surface-h-s");

    const [sw] = searchInput(t("Search prompts, models or channels"), taskQuery, (v) => { taskQuery = v; fill(); });
    const segs = segBar([
      { id: "", label: t("All"), n: all.length },
      { id: "run", label: t("Task running"), n: runN },
      { id: "ok", label: t("Task succeeded"), n: okN },
      { id: "fail", label: t("Failed"), n: failN },
    ], taskFilter, (id) => { taskFilter = id; fill(); });
    const fb = el("div", "mr-filterbar");
    fb.append(sw, segs);
    const tools = el("div", "mr-surface-h mr-tools-row");
    tools.style.background = "var(--card-2)";
    tools.append(fb);
    card.append(tools);

    const body = el("div");
    card.append(body);

    function fill() {
      const q = taskQuery.trim().toLowerCase();
      const shown = all.filter((tk) => {
        const tone = statusTone(tk.status);
        if (taskFilter === "run" && tone !== "run") return false;
        if (taskFilter === "ok" && tone !== "ok") return false;
        if (taskFilter === "fail" && tone !== "fail") return false;
        if (q && !((tk.prompt || "").toLowerCase().includes(q) || (tk.model || "").toLowerCase().includes(q) || (tk.channel || "").toLowerCase().includes(q))) return false;
        return true;
      });
      cnt.textContent = taskFilter || taskQuery ? t("{n} tasks", { n: shown.length }) : (runN ? t("{n} running", { n: runN }) + " · " : "") + t("{n} tasks", { n: all.length });
      if (!shown.length) {
        body.replaceChildren(el("div", "mr-empty-plain mr-empty-inlist", t(all.length ? "No tasks match your search" : "No tasks yet")));
        return;
      }
      const list = el("div", "mr-rows");
      for (const tk of shown) {
        const tone = statusTone(tk.status);
        const open = openedTask === tk.id;
        const r = el("div", "mr-r mr-task-r" + (open ? " selected" : ""));
        r.dataset.mkey = tk.id;
        const tile = el("span", "mr-ric");
        tile.append(lineIcon(tk.kind === "video" ? ICON_S.video : ICON_S.image, 15));
        r.append(tile);
        const who = el("div", "mr-r-who");
        const ti = el("div", "mr-r-title");
        ti.append(el("code", "", tk.model || "—"), el("span", "mr-tag", statusLabel(tk.status)));
        who.append(ti);
        const bits = [tk.channel || "", fmtTime(tk.createdAt || tk.finishedAt)];
        const dur = fmtDur(tk.createdAt, tk.finishedAt);
        if (dur) bits.push(t("Duration") + " " + dur);
        if (tk.outputBytes) bits.push(fmtBytes(tk.outputBytes));
        who.append(el("div", "mr-r-sub", bits.filter(Boolean).join(" · ")));
        if (tk.error && !open) { const te = el("div", "mr-r-sub", tk.error); te.style.color = "#b91c1c"; who.append(te); }
        if (tone === "run" && tk.progress != null) {
          const pr = el("div", "mr-progline");
          const bi = el("i"); bi.style.width = Math.max(4, Math.min(100, Number(tk.progress) || 5)) + "%";
          pr.append(bi); who.append(pr);
        }
        r.append(who);
        const acts = el("div", "mr-r-acts");
        acts.append(qlink(t("Copy curl"), (e, b) => copyText(taskCurl(tk), "curl", b), "mr-r-hoveract"));
        if (tk.output) {
          const dl = el("a", "mr-qlink accent", t("Download"));
          dl.href = "api/media/tasks/" + encodeURIComponent(tk.id) + "/download";
          dl.setAttribute("download", tk.output);
          dl.onclick = (e) => e.stopPropagation();
          acts.append(dl);
        }
        acts.append(qlink(t("Delete"), async () => {
          try { const out = await api("media/tasks/delete", { id: tk.id }); tasks = out.tasks || []; if (openedTask === tk.id) openedTask = null; draw(); }
          catch (e) { status(t(e.message), "err"); }
        }, "danger mr-r-hoveract"));
        r.append(acts);
        const chev = el("span", "chev");
        chev.append(svg(CHEV_R, 11, 1.7));
        chev.style.transform = open ? "rotate(90deg)" : "";
        r.append(chev);
        r.style.cursor = "pointer";
        r.onclick = (e) => {
          if (e.target.closest("a, button")) return;
          const isSel = r.classList.contains("selected");
          for (const d of list.querySelectorAll(".mr-exp")) d.remove();
          for (const sib of list.querySelectorAll(".mr-r.selected")) sib.classList.remove("selected");
          for (const cv of list.querySelectorAll(".chev")) cv.style.transform = "";
          if (!isSel) { openedTask = tk.id; r.classList.add("selected"); chev.style.transform = "rotate(90deg)"; r.after(buildTaskDetail(tk)); }
          else { openedTask = null; chev.style.transform = ""; }
        };
        list.append(r);
        if (open) { r.classList.add("selected"); chev.style.transform = "rotate(90deg)"; r.after(buildTaskDetail(tk)); }
      }
      body.replaceChildren(list);
    }
    fill();
    box.append(card);
    return box;
  };

  const buildTaskDetail = (tk) => {
    const det = el("div", "mr-exp");
    det.dataset.expkey = "exp:" + tk.id;
    const acts = el("div", "mr-exp-grid");
    if (tk.prompt) {
      acts.append(el("span", "mr-surface-h-t", t("Prompt")));
      acts.append(qlink(t("Copy"), (e, b) => copyText(tk.prompt, t("Prompt"), b), "accent"));
    }
    det.append(acts);
    if (tk.prompt) det.append(el("div", "mr-promptbox2", tk.prompt));
    if (tk.error) det.append(el("div", "mr-errbox2", tk.error));
    const meta = el("div", "mr-exp-meta");
    meta.append(
      el("span", "", "ID " + (tk.id || "—")),
      el("span", "", tk.channel || ""),
      el("span", "", t("Created") + " " + (tk.createdAt || "").replace("T", " ").slice(0, 19)),
      tk.finishedAt ? el("span", "", fmtTime(tk.finishedAt)) : "",
    );
    meta.style.marginTop = "6px";
    meta.style.gap = "16px";
    meta.append(qlink(t("Copy curl command"), (e, b) => copyText(taskCurl(tk), "curl", b), "accent"));
    det.append(meta);
    return det;
  };

  // ---- settings ----
  // Native Settings shape (.list.prefs > .row.pref > .who + .val): label and
  // one-line explanation on the left, a small numeric field on the right.
  const settingsPane = () => {
    const box = el("div", "mr-pane");
    const defaults = { concurrency: 2, imageTimeoutSeconds: 300, videoTimeoutSeconds: 300, retainDays: 14 };
    const cur = Object.assign({}, defaults, prefs || {});
    if (mediaErr) box.append(el("p", "set-none", mediaErr));

    const inputs = {};
    const prefRow = (id, label, sub, value, min, max, unit) => {
      const r = el("div", "row pref");
      const who = el("div", "who");
      who.append(el("div", "name", label), el("div", "sub", sub));
      const val = el("div", "val mr-sval");
      const i = el("input", "set-field mr-setnum2");
      i.type = "number"; i.min = String(min); i.max = String(max); i.value = String(value);
      inputs[id] = i;
      val.append(i);
      if (unit) val.append(el("span", "mr-sunit", unit));
      r.append(who, val);
      return r;
    };

    const c1 = surface(t("Generation & timeouts"));
    const l1 = el("div", "list prefs");
    l1.append(
      prefRow("c", t("Max concurrent calls"), t("Relay concurrency hint"), cur.concurrency, 1, 16, ""),
      prefRow("it", t("Image timeout (s)"), t("Timeout seconds hint"), cur.imageTimeoutSeconds, 5, 86400, "s"),
      prefRow("vt", t("Video timeout (s)"), t("Timeout seconds hint"), cur.videoTimeoutSeconds, 5, 86400, "s"),
      prefRow("rd", t("Retention (days)"), t("Retention days hint"), cur.retainDays, 1, 3650, t("days short")),
    );
    c1.append(l1);

    const c2 = surface(t("Storage & data"), [], t("Saved only on drive D"));
    const l2 = el("div", "list prefs");
    const dr = el("div", "row pref");
    const dwho = el("div", "who");
    dwho.append(el("div", "name", t("Data directory")), el("div", "sub", t("Data folder hint")));
    const dval = el("div", "val mr-dirval");
    if (dataDir) {
      dval.append(el("code", "mr-dirpath mr-dirpath2", dataDir), qlink(t("Copy"), (e, b) => copyText(dataDir, t("Data directory"), b), "accent"));
      dval.append(btn(t("Open folder"), { onClick: () => api("media/data/reveal", {}).catch((e) => status(t(e.message), "err")) }));
    }
    dr.append(dwho, dval);
    l2.append(dr);
    c2.append(l2);

    // right intro buttons: reset + save
    const resetB = btn(t("Reset to default values"), {
      onClick: () => {
        inputs.c.value = String(defaults.concurrency);
        inputs.it.value = String(defaults.imageTimeoutSeconds);
        inputs.vt.value = String(defaults.videoTimeoutSeconds);
        inputs.rd.value = String(defaults.retainDays);
        syncDirty();
      },
    });
    const saveB = btn(t("Save"), { pri: true });
    saveB.onclick = async () => {
      try {
        const num = (inp, def, min, max) => {
          const v = Math.round(Number(inp.value));
          if (!isFinite(v) || v <= 0) return def;
          return Math.min(max, Math.max(min, v));
        };
        const out = await api("media/settings", {
          concurrency: num(inputs.c, defaults.concurrency, 1, 16),
          imageTimeoutSeconds: num(inputs.it, defaults.imageTimeoutSeconds, 5, 86400),
          videoTimeoutSeconds: num(inputs.vt, defaults.videoTimeoutSeconds, 5, 86400),
          retainDays: num(inputs.rd, defaults.retainDays, 1, 3650),
        });
        prefs = out.settings || prefs;
        status(t("Settings saved"), "ok");
        draw();
      } catch (e) { status(t(e.message), "err"); }
    };
    const hint = el("span", "mr-savehint", "");
    hint.style.display = "none";
    function syncDirty() {
      const num = (inp, def, min, max) => {
        const v = Math.round(Number(inp.value));
        if (!isFinite(v) || v <= 0) return def;
        return Math.min(max, Math.max(min, v));
      };
      const d = num(inputs.c, defaults.concurrency, 1, 16) !== cur.concurrency ||
        num(inputs.it, defaults.imageTimeoutSeconds, 5, 86400) !== cur.imageTimeoutSeconds ||
        num(inputs.vt, defaults.videoTimeoutSeconds, 5, 86400) !== cur.videoTimeoutSeconds ||
        num(inputs.rd, defaults.retainDays, 1, 3650) !== cur.retainDays;
      hint.style.display = d ? "" : "none";
      hint.textContent = t("Unsaved changes pending");
      hint.classList.add("dirty");
    }
    for (const k of Object.keys(inputs)) inputs[k].oninput = syncDirty;

    const intro = introBar(t("Settings"), t("Saved only on drive D"), [resetB, saveB]);
    intro.querySelector(".mr-pintro-l").append(hint);
    hint.style.marginTop = "2px";
    box.append(intro, c1, c2);
    return box;
  };

  let lastDrawnTab = "";
  let taskPollTimer = null;
  let taskPollBusy = false;
  const startTaskPoll = () => {
    if (taskPollTimer) return;
    taskPollTimer = setInterval(async () => {
      if (!page || !page.isConnected || document.hidden || taskPollBusy) return;
      const hasRunning = (tasks || []).some((x) => statusTone(x.status) === "run");
      if (!hasRunning && tab !== "tasks") return;
      taskPollBusy = true;
      try {
        const before = taskSig(tasks);
        const out = await api("media/tasks");
        tasks = out.tasks || tasks;
        // Only touch DOM if task data actually changed; never replace whole tab body.
        if (taskSig(tasks) !== before && (tab === "tasks" || (tab === "overview" && hasRunning))) {
          refreshBody(true);
        }
      } catch (_) {} finally { taskPollBusy = false; }
    }, 5000);
  };
  const stopTaskPoll = () => { if (taskPollTimer) { clearInterval(taskPollTimer); taskPollTimer = null; } };

  // Flicker-free architecture:
  // - Header & top tab bar are mounted ONCE and never rebuilt (tab switches only toggle .on in place).
  // - Every in-page button updates its own DOM nodes directly (never calls draw(), never clones closures).
  // - draw() is reserved for initial mount, language change, or full data reload, and replaces ONLY body content.
  let tabsBarRef = null, thumbElRef = null, bodyHostRef = null, lastLangDraw = "", lastRenderedTab = "";
  const fitTabsThumb = () => {
    if (!tabsBarRef) return;
    if (!thumbElRef) { tabsBarRef.querySelectorAll(":scope > .opt").forEach((o) => o.classList.toggle("on", o.dataset.seg === tab)); return; }
    const on = tabsBarRef.querySelector(":scope > .opt.on");
    if (!on || !on.offsetWidth) return;
    thumbElRef.style.width = on.offsetWidth + "px";
    thumbElRef.style.transform = "translateX(" + (on.offsetLeft - 2) + "px)";
  };
  const renderCurrentTab = () => {
    return tab === "overview" ? overview() : tab === "studio" ? studioPane() : tab === "providers" ? providersPane() : tab === "plugins" ? pluginsPane() : tab === "models" ? modelsPane() : tab === "keys" ? keysPane() : tab === "tasks" ? tasksPane() : tab === "settings" ? settingsPane() : connectPane();
  };
  // refreshBody: re-render ONLY the current pane's inner content when a data reload really changes it.
  // Never animates opacity; just swaps content once so no white flash occurs.
  const stripEntranceClasses = (root) => {
    if (!root || root.nodeType !== 1) return;
    root.classList.remove("mr-fadein", "mr-tab-fade");
    if (root.querySelectorAll) for (const n of root.querySelectorAll(".mr-fadein, .mr-tab-fade")) n.classList.remove("mr-fadein", "mr-tab-fade");
  };

  // Signature of everything currently visible on the active tab. When unchanged, refreshBody is a pure no-op
  // (zero DOM writes, zero focus loss). When data genuinely changes, we mount a FRESH tree so every onclick
  // closure matches its own DOM nodes 1:1 (never mixing stale closures with reused inputs), with CSS entrance
  // animations disabled so the swap happens at full opacity with zero flash.
  const tabContentSig = () => {
    const common = [tab, langTag(), providers?.gateway?.running];
    if (tab === "overview" || tab === "studio") return JSON.stringify(common.concat([mediaDataSig(), taskSig(tasks), sign ? sign.state : null]));
    if (tab === "providers") return JSON.stringify(common.concat([channels, addingProv, editingProv, provBusy]));
    if (tab === "plugins") return JSON.stringify(common.concat([plugs, accts, plugsErr, plugBusy, installing, held ? held.spec : null, sign ? [sign.state, sign.sub && sign.sub.id, sign.code, sign.error, sign.prompt] : null, marketItems, marketBusy, mktKindFilter]));
    if (tab === "models") return JSON.stringify(common.concat([channels]));
    if (tab === "keys") return JSON.stringify(common.concat([keys, keysErr]));
    if (tab === "tasks") return JSON.stringify(common.concat([tasks]));
    if (tab === "settings") return JSON.stringify(common.concat([prefs, dataDir, mediaErr]));
    return JSON.stringify(common.concat([channels]));
  };
  const langTag = () => (typeof window.__lang === "string" ? window.__lang : (navigator.language || "zh"));

  const refreshBody = (force) => {
    if (!page) return;
    let bh = page.querySelector(":scope > .mr-tabbody");
    if (!bh) {
      bh = el("div", "mr-tabbody");
      page.append(bh);
    }
    bodyHostRef = bh;
    const sig = tabContentSig();
    const tabChanged = lastRenderedTab !== tab;
    if (!force && !tabChanged && rebuildTabCache === sig && bh.childNodes.length > 0) return;

    // On background data refresh only: don't clobber an input the user is actively typing into.
    // Explicit tab changes ALWAYS render immediately.
    const active = document.activeElement;
    const typingInFilter = !!(active && bh.contains(active) && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && active.type !== "button" && active.type !== "submit");
    if (typingInFilter && !tabChanged && !force) return;

    const fresh = renderCurrentTab();
    stripEntranceClasses(fresh);
    bh.replaceChildren(fresh);
    rebuildTabCache = tabContentSig();
    lastRenderedTab = tab;
    syncModalOverlays();
    requestAnimationFrame(() => fitTabsThumb());
  };

  const draw = () => {
    if (!page) return;
    const existingHead = page.querySelector(":scope > .mr-head");
    const existingTabs = page.querySelector(":scope > .mr-tabs-native");
    if (existingHead && existingTabs) {
      const pill = existingHead.querySelector(".mr-status");
      if (pill) {
        pill.className = "mr-status mr-status-quiet" + (gw().running ? "" : " off");
        const dot = el("i", "mr-dot");
        pill.replaceChildren(dot, document.createTextNode(t(gw().running ? "Runs on the Magpie gateway" : "Gateway stopped")));
      }
      tabsBarRef = existingTabs;
      thumbElRef = existingTabs.querySelector(":scope > .thumb");
      for (const o of existingTabs.querySelectorAll(":scope > .opt")) {
        const on = o.dataset.seg === tab;
        o.classList.toggle("on", on);
        o.setAttribute("aria-pressed", String(on));
      }
      refreshBody();
      syncModalOverlays();
      return;
    }

    page.replaceChildren();
    const head = el("div", "row-head mr-head");
    const brandWrap = el("div", "mr-brand");
    const logoTile = el("span", "mr-brand-logo");
    logoTile.append(lineIcon('<path d="M4 18V9a2 2 0 0 1 2-2h4V4h4v3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="9" cy="13" r="1"/><circle cx="15" cy="13" r="1"/>', 15));
    brandWrap.append(logoTile, el("span", "mr-brand-name", t("Media relay")));
    head.append(brandWrap);
    const pill = el("span", "mr-status mr-status-quiet" + (gw().running ? "" : " off"));
    pill.append(el("i", "mr-dot"), t(gw().running ? "Runs on the Magpie gateway" : "Gateway stopped"));
    head.append(pill);
    head.append(el("span", "grow"));
    const refresh = el("button", "text", t("Refresh"));
    refresh.type = "button";
    refresh.onclick = () => {
      refresh.classList.add("mr-spinning");
      Promise.allSettled([loadKeys(), loadMedia(), tab === "plugins" ? loadPlugs() : Promise.resolve()]).then(() => {
        refresh.classList.remove("mr-spinning");
        refreshBody(true);
      });
    };
    head.append(refresh);
    page.classList.add("mr-studio");
    page.append(head);

    const tabs = el("div", "segs mr-tabs mr-tabs-native mr-seg-clean");
    const thumb = null;
    tabsBarRef = tabs;
    thumbElRef = thumb;
    for (const [id, label] of [["overview", "Overview"], ["studio", "Studio playground"], ["providers", "Providers"], ["plugins", "Plugins"], ["models", "Models"], ["keys", "API keys"], ["tasks", "Media tasks"], ["connect", "Connect"], ["settings", "Settings"]]) {
      const o = el("button", "opt mr-tab-opt" + (tab === id ? " on" : ""));
      o.type = "button";
      o.dataset.seg = id;
      o.setAttribute("aria-pressed", String(tab === id));
      o.append(lineIcon(TAB_ICONS[id] || TAB_ICONS.overview, 13), el("span", "", t(label)));
      o.onclick = () => { switchToTab(id); try { o.blur(); } catch (_) {} };
      tabs.append(o);
    }
    page.append(tabs);
    const bodyHost = el("div", "mr-tabbody");
    bodyHostRef = bodyHost;
    const initialPane = renderCurrentTab();
    stripEntranceClasses(initialPane);
    bodyHost.append(initialPane);
    page.append(bodyHost);
    rebuildTabCache = tabContentSig();
    lastRenderedTab = tab;
    syncModalOverlays();
    requestAnimationFrame(() => fitTabsThumb());
  };

  const ensureTabData = (id) => {
    if (id === "studio" || id === "overview") { if (tasks === null) loadMedia(); }
    if (id === "keys" && keys === null) loadKeys();
    if (id === "plugins") {
      if (plugs === null) loadPlugs();
      if (plugTab === "discover" && marketItems === null) loadMarket();
    }
  };
  const switchToTab = (id) => {
    if (sign || held) {
      if (sign) closeSignModalFlow();
      else if (held) closeHeldModalFlow();
    }
    document.querySelectorAll("body > .mr-lb").forEach((lb) => { lb._mrClose ? lb._mrClose() : lb.remove(); });
    if (tab === id) { fitTabsThumb(); return; }
    tab = id;
    rebuildTabCache = "";
    if (page) {
      const bar = page.querySelector(":scope > .mr-tabs-native");
      if (bar) {
        for (const o of bar.querySelectorAll(":scope > .opt")) {
          const on = o.dataset.seg === id;
          o.classList.toggle("on", on);
          o.setAttribute("aria-pressed", String(on));
        }
      }
      let bh = page.querySelector(":scope > .mr-tabbody");
      if (!bh) {
        bh = el("div", "mr-tabbody");
        page.append(bh);
      }
      bodyHostRef = bh;
      const fresh = renderCurrentTab();
      stripEntranceClasses(fresh);
      bh.replaceChildren(fresh);
      // No fade/opacity animation on tab switch: instant, flicker-free native feel.
      bh.classList.remove("mr-tab-fade");
      rebuildTabCache = tabContentSig();
      lastRenderedTab = tab;
      ensureTabData(id);
      requestAnimationFrame(() => fitTabsThumb());
    }
  };

  ctx.slots.add("page", {
    key: "mediarelay", title: "Media relay", loads: "providers",
    mount(main) { page = main; },
    open() { movPickSel = null; movPickUserCleared = false; draw(); ensureTabData(tab); loadKeys(); loadMedia(); startTaskPoll(); },
    draft: draw, render: draw, relang: draw,
  });
});

