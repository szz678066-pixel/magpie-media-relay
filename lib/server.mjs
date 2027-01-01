import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_PORT, APP_DIR, PKG_ROOT, PLUGIN_ID, gatewayBaseUrl, mediaDataDir, configDir,
} from "./config.mjs";
import {
  listAllProviders, relayChannelsFrom, movableAccountsFrom, relayAccountsFrom, relayPluginsFrom,
  setRelayMembership, saveRelayChannel, deleteRelayChannel, setChannelPriority,
  relayMediaAPI, normalizeMediaAPI, mutateProvidersFileSync, hostProvidersMirror, setProviderOffSync,
  loadProvidersFileSync, syncRelayGroupsSync,
} from "./providers.mjs";
import {
  getSettingsSync, saveSettingsSync, getTasksSync, deleteTaskSync, clearFinishedSync,
  downloadFileForTask, pruneHourlySync,
} from "./mediahub.mjs";
import { callerKeyActionSync, maskedKeysSync } from "./keys.mjs";
import {
  pluginSignInPrompt, pluginSignInStart, signInGet, signInCallback, signInCancel, openExternalUrl,
} from "./signin.mjs";
import { pluginsOp, pluginListingsApi, pluginSearchApi } from "./plugins_ops.mjs";
import { imagesAPI, drawsID, filmsID, hasVideoWord } from "./catalog.mjs";
import { randomToken } from "./atomic.mjs";
import { execFileSync } from "node:child_process";

const VERSION = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")).version || "1.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

function hostAllowed(hostHeader, port) {
  if (!hostHeader) return false;
  const h = String(hostHeader).toLowerCase();
  const names = ["127.0.0.1", "localhost", "[::1]"];
  return names.some((n) => h === n || h === `${n}:${port}`);
}

function originAllowed(origin, port) {
  if (!origin) return true;
  const allowed = new Set([
    "null",
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
  ]);
  return allowed.has(String(origin).toLowerCase());
}

function applyCors(req, res) {
  const origin = req ? String(req.headers.origin || "") : "";
  if (!origin || !originAllowed(origin, res.__mrPort || 0)) return;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
}

function baseHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  // NEVER send Cross-Origin-Resource-Policy or X-Frame-Options:
  // Magpie embeds this document inside its page iframe (origin http://wails.localhost).
}

function sendJson(res, code, obj) {
  baseHeaders(res);
  if (res.__mrCorsOrigin) { res.setHeader("Access-Control-Allow-Origin", res.__mrCorsOrigin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.writeHead(code);
  res.end(JSON.stringify(obj) + "\n");
}

function sendText(res, code, text) {
  baseHeaders(res);
  if (res.__mrCorsOrigin) { res.setHeader("Access-Control-Allow-Origin", res.__mrCorsOrigin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.writeHead(code);
  res.end(String(text) + "\n");
}

function failJson(res, err) {
  const msg = String(err?.message || err);
  sendJson(res, err?.status || 400, { error: msg });
}

async function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  const chunks = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > maxBytes) {
      const err = new Error("request body too large");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    throw new Error("invalid JSON body");
  }
}

function revealDirSync(dir) {
  try {
    if (process.platform === "win32") {
      // explorer.exe returns non-zero exit code 1 on success sometimes; spawn detached and don't check code
      const p = Bun.spawn(["explorer.exe", dir], { windowsHide: false, stdio: ["ignore", "ignore", "ignore"] });
      setTimeout(() => { try { p.unref?.(); } catch {} }, 100);
    } else if (process.platform === "darwin") {
      spawnSync("open", [dir]);
    } else {
      spawnSync("xdg-open", [dir]);
    }
  } catch {}
}

function upstreamGetModelsUrl(base) {
  const b = String(base || "").trim().replace(/\/+$/, "");
  if (!b) return "";
  return b + "/models";
}

function blockedProbeHost(host) {
  const h = String(host || "").toLowerCase();
  if (!h) return true;
  if (h === "169.254.169.254" || h.startsWith("169.254.") || h.startsWith("fe80:")) return true;
  return false;
}

async function fetchUpstreamModels(baseURL, key, timeoutMs = 15000) {
  const url = upstreamGetModelsUrl(baseURL);
  const u = new URL(url);
  if (blockedProbeHost(u.hostname)) throw new Error("probe target is a link-local/metadata address");
  const headers = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const r = await fetch(url, {
    method: "GET",
    headers,
    proxy: false, // never route local or vendor model list through a stale system proxy unintentionally? Actually vendor may need proxy; use env default
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(async () => {
    // retry using standard fetch proxy handling if direct fails (some hosts need configured proxy)
    return fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
  });
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch {}
  return { status: r.status, statusText: r.statusText || "", json: j, text: txt.slice(0, 500) };
}

// Build a curl-safe JSON body string for debugging (not used on wire)
async function proxyGatewayJson(method, gwPath, body) {
  const base = gatewayBaseUrl();
  const r = await fetch(base + gwPath, {
    method,
    proxy: false,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(6 * 60 * 1000),
  });
  const ct = r.headers.get("content-type") || "application/json";
  const ab = await r.arrayBuffer();
  return { status: r.status, ct, buf: Buffer.from(ab) };
}

function sendProxied(res, out) {
  baseHeaders(res);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", out.ct || "application/json");
  res.writeHead(out.status);
  res.end(out.buf);
}

function initialCssVars(tokens, dark) {
  const out = ["color-scheme:light only"];
  if (tokens && typeof tokens === "object") {
    const val = String(tokens.accent ?? "").replace(/[;"{}]/g, "").trim();
    if (val) out.push(`--accent:${val}`);
  }
  return out.join(";");
}

function renderHtml(state) {
  // window.__MR_TOKEN__ injected before external scripts; theme initial tokens inline for flash-free paint.
  return `<!doctype html>
<html lang="${state.lang === "en" || state.lang.startsWith("en-") ? "en" : "zh-CN"}" data-theme="light" style="${initialCssVars(state.tokens, false)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>影音中转 · Media Relay</title>
<link rel="icon" type="image/svg+xml" href="/app/icon.svg">
<script>
window.__MR_TOKEN__ = ${JSON.stringify(state.token)};
window.__MR_BOOT__ = ${JSON.stringify({ dark: state.dark, lang: state.lang, tokens: state.tokens || null, version: VERSION })};
</script>
<link rel="stylesheet" href="app/app.bundle.css">
</head>
<body class="window">
<div id="status" class="status" role="status" aria-live="polite"></div>
<main id="mr-view" class="view mr-standalone-view" style="--bar: 0px"></main>
<script src="app/i18n-data.js"></script>
<script src="app/shim.js"></script>
<script src="app/client.js"></script>
<script>
(function(){
  function start(){
    if (window.__MR_BOOT_DONE__) return;
    window.__MR_BOOT_DONE__ = true;
    window.__MR_START__();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
</script>
</body>
</html>
`;
}

export function createServerHandler({ port, token }) {
  const state = { port, token };

  async function handleApi(req, res, urlObj) {
    // Strip optional /api/mr prefix OR standard /api prefix -> canonical path
    let p = urlObj.pathname;
    if (p.startsWith("/api/mr/")) p = "/api/" + p.slice(8);
    const method = req.method || "GET";

    // Sensitive write & JSON read protection
    const isMediaFileStream = method === "GET" && (
      /^\/api\/media\/tasks\/[^/]+\/download$/.test(p) ||
      /^\/api\/media\/play\/video\/[^/]+\/content$/.test(p)
    );
    const isPing = p === "/api/mr/ping" || p === "/api/ping";
    const origin = String(req.headers.origin || "");
    if (!originAllowed(origin, port)) return sendText(res, 403, "forbidden origin");

    if (!isMediaFileStream && !isPing) {
      const tok = String(req.headers["x-mr-token"] || "");
      if (tok !== token) return sendJson(res, 403, { error: "missing or invalid page token" });
    }
    // Cross-site defence on media streams (browsers send Sec-Fetch-Site on media elements)
    if (isMediaFileStream) {
      // Media elements (<img>/<video>) inside the sandboxed iframe have opaque origin (Origin: null / omitted)
      // and Sec-Fetch-Site: cross-site, Referrer-Policy: no-referrer (no Referer).
      // Block hotlinking from other websites via Referer while allowing our own loopback page & sandbox frames.
      const ref = String(req.headers.referer || "");
      if (ref) {
        let rh = "";
        try { rh = new URL(ref).hostname.toLowerCase(); } catch {}
        if (!["127.0.0.1", "localhost", "::1", "wails.localhost"].includes(rh)) {
          return sendText(res, 403, "cross-site media hotlink refused");
        }
      }
    }

    // ---- Media Relay own APIs ----
    if (method === "GET" && p === "/api/media/overview") {
      try { pruneHourlySync(); } catch {}
      const all = await listAllProviders();
      const out = {
        channels: relayChannelsFrom(all),
        movableAccounts: movableAccountsFrom(all),
      };
      try { out.dataDir = mediaDataDir(); } catch (e) { out.dataError = e.message; }
      try { out.settings = getSettingsSync(); } catch (e) { out.settingsError = e.message; }
      try {
        const ts = getTasksSync();
        out.tasks = ts && ts.length > 12 ? ts.slice(0, 12) : (ts || null);
      } catch (e) { out.tasksError = e.message; }
      return sendJson(res, 200, out);
    }

    if (method === "GET" && p === "/api/media/plugins") {
      const all = await listAllProviders();
      const pr = relayPluginsFrom(all);
      return sendJson(res, 200, {
        plugins: pr.plugins, skippedNonProvider: pr.skippedNonProvider, accounts: relayAccountsFrom(all),
      });
    }

    if (method === "POST" && p === "/api/media/channels/save") {
      const body = await readJsonBody(req, 64 * 1024);
      const id = await saveRelayChannel(body);
      const all = await listAllProviders();
      return sendJson(res, 200, { channels: relayChannelsFrom(all), id });
    }

    if (method === "POST" && p === "/api/media/channels/move") {
      const body = await readJsonBody(req, 4 * 1024);
      await setRelayMembership(body.id, !!body.in, !!body.shared);
      const all = await listAllProviders();
      const pr = relayPluginsFrom(all);
      return sendJson(res, 200, {
        channels: relayChannelsFrom(all), plugins: pr.plugins, accounts: relayAccountsFrom(all),
      });
    }

    if (method === "POST" && p === "/api/media/channels/delete") {
      const body = await readJsonBody(req, 4 * 1024);
      await deleteRelayChannel(body.id);
      const all = await listAllProviders();
      return sendJson(res, 200, { channels: relayChannelsFrom(all) });
    }

    if (method === "POST" && p === "/api/media/channels/test") {
      // Read-only GET <base>/models ONLY. Never calls generation endpoints. Zero credits spent.
      const body = await readJsonBody(req, 4 * 1024);
      const all = await listAllProviders();
      const p = all.find((x) => x.id === String(body.id || "").trim());
      if (!p || !(p.mediaRelay || p.id.startsWith("mr-"))) return sendText(res, 404, "no such relay channel");
      if (p.__isAccount) return sendJson(res, 200, { ok: !p.off, detail: "account", models: 0 });
      const base = String(p.chat || p.responses || "").replace(/\/+$/, "");
      if (!base) return sendJson(res, 200, { ok: false, detail: "no base URL", models: 0 });
      try {
        const r = await fetchUpstreamModels(base, p.key || "", 8000);
        const models = Array.isArray(r.json?.data) ? r.json.data.length : 0;
        const ok = r.status >= 200 && r.status < 300;
        return sendJson(res, 200, { ok, detail: `HTTP ${r.status} · ${models} models`, models });
      } catch (e) {
        return sendJson(res, 200, { ok: false, detail: e.message, models: 0 });
      }
    }

    if (method === "POST" && p === "/api/media/channels/models") {
      // Read-only GET <base>/models pre-classification; nothing saved.
      const body = await readJsonBody(req, 8 * 1024);
      let baseURL = String(body.baseURL || "").trim().replace(/\/+$/, "");
      let key = String(body.key || "").trim();
      if (body.id && String(body.id).trim()) {
        const all = await listAllProviders();
        const found = all.find((x) => x.id === String(body.id).trim());
        if (!found) throw new Error("no such provider");
        if (!baseURL) baseURL = String(found.chat || found.responses || "").replace(/\/+$/, "");
        if (!key) key = found.key || "";
      }
      if (!/^https?:\/\//i.test(baseURL)) return sendText(res, 400, "enter a valid base URL first");
      try {
        const r = await fetchUpstreamModels(baseURL, key, 20000);
        if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
        const data = Array.isArray(r.json?.data) ? r.json.data : (Array.isArray(r.json) ? r.json : []);
        const images = [], videos = [], other = [];
        for (const m of data) {
          const id = typeof m === "string" ? m : (m?.id || "");
          if (!id) continue;
          const lid = id.toLowerCase();
          // Include outputs hints from upstream list too
          const outs = Array.isArray(m?.output_modalities) ? m.output_modalities : (Array.isArray(m?.outputs) ? m.outputs : []);
          if (outs.includes("video") || filmsID(lid) || hasVideoWord(lid)) videos.push(id);
          else if (outs.includes("image") || drawsID(lid) || imagesAPI(lid)) images.push(id);
          else other.push(id);
        }
        return sendJson(res, 200, { images, videos, other, total: images.length + videos.length + other.length });
      } catch (e) {
        throw new Error(e.message || "could not fetch models");
      }
    }

    if (method === "POST" && p === "/api/media/channels/priority") {
      const body = await readJsonBody(req, 4 * 1024);
      await setChannelPriority(body.id, body.priority, body.weight, body.timeoutSeconds);
      const all = await listAllProviders();
      return sendJson(res, 200, { channels: relayChannelsFrom(all) });
    }

    if (method === "GET" && p === "/api/media/tasks") {
      try { pruneHourlySync(); } catch {}
      return sendJson(res, 200, { tasks: getTasksSync() });
    }

    let m = p.match(/^\/api\/media\/tasks\/([^/]+)\/download$/);
    if (method === "GET" && m) {
      const id = decodeURIComponent(m[1]);
      const f = downloadFileForTask(id);
      if (!f) return sendText(res, 404, "this task has no saved output");
      const ext = path.extname(f.name).toLowerCase();
      const inline = urlObj.searchParams.get("inline") === "1" && [".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm"].includes(ext);
      baseHeaders(res);
      res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
      res.setHeader("Content-Length", f.size);
      if (inline) {
        res.setHeader("Cache-Control", "private, max-age=300");
      } else {
        res.setHeader("Content-Disposition", `attachment; filename="${f.name.replace(/"/g, "")}"`);
      }
      // Range support for <video> seeking
      const range = req.headers.range;
      if (range && /^bytes=\d+-\d*$/.test(range)) {
        const [a, b] = range.slice(6).split("-");
        const start = Number(a), end = b ? Math.min(Number(b), f.size - 1) : f.size - 1;
        if (start < f.size && start <= end) {
          res.writeHead(206, {
            "Content-Range": `bytes ${start}-${end}/${f.size}`,
            "Content-Length": end - start + 1,
            "Accept-Ranges": "bytes",
          });
          fs.createReadStream(f.path, { start, end }).pipe(res);
          return;
        }
      }
      res.setHeader("Accept-Ranges", "bytes");
      res.writeHead(200);
      fs.createReadStream(f.path).pipe(res);
      return;
    }

    if (method === "POST" && p === "/api/media/tasks/delete") {
      const body = await readJsonBody(req, 4 * 1024);
      const tasks = await deleteTaskSync(body.id);
      return sendJson(res, 200, { tasks });
    }

    if (method === "POST" && p === "/api/media/tasks/clear") {
      const tasks = await clearFinishedSync();
      return sendJson(res, 200, { tasks });
    }

    if (method === "GET" && p === "/api/media/settings") {
      return sendJson(res, 200, { settings: getSettingsSync() });
    }
    if (method === "POST" && p === "/api/media/settings") {
      const body = await readJsonBody(req, 4 * 1024);
      return sendJson(res, 200, { settings: saveSettingsSync(body) });
    }

    if (method === "POST" && p === "/api/media/data/reveal") {
      const d = mediaDataDir();
      revealDirSync(d);
      baseHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    // Studio playground proxy -> local Magpie gateway loopback (zero gateway key exposure)
    if (method === "POST" && p === "/api/media/play/image") {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const id = String(body.model || "").trim();
      const all = await listAllProviders();
      const channels = relayChannelsFrom(all);
      const allowed = channels.some((ch) => !ch.off && ch.imageModels.some((mm) => ch.id + "/" + mm === id));
      if (!allowed) return sendText(res, 403, "this model is not an image model in your media relay");
      if (!String(body.prompt || "").trim()) return sendText(res, 400, "enter a prompt first");
      const out = await proxyGatewayJson("POST", "/v1/images/generations", body);
      return sendProxied(res, out);
    }

    if (method === "POST" && p === "/api/media/play/video") {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const id = String(body.model || "").trim();
      const all = await listAllProviders();
      const channels = relayChannelsFrom(all);
      const allowed = channels.some((ch) => !ch.off && ch.videoModels.some((mm) => ch.id + "/" + mm === id));
      if (!allowed) return sendText(res, 403, "this model is not a video model in your media relay");
      if (!String(body.prompt || "").trim() && body.input_reference === undefined) {
        return sendText(res, 400, "enter a prompt or an input reference image");
      }
      const out = await proxyGatewayJson("POST", "/v1/videos", body);
      return sendProxied(res, out);
    }

    m = p.match(/^\/api\/media\/play\/video\/([^/]+)(\/content)?$/);
    if (method === "GET" && m) {
      const id = decodeURIComponent(m[1]);
      if (!id || /[/\\]/.test(id)) return sendText(res, 400, "invalid video id");
      const suffix = m[2] ? "/content" : "";
      const out = await proxyGatewayJson("GET", "/v1/videos/" + encodeURIComponent(id) + suffix, undefined);
      return sendProxied(res, out);
    }

    // ---- Host-equivalent endpoints that client.js calls ----
    if (method === "GET" && (p === "/api/providers" || p === "/api/providers?wait=1" || urlObj.pathname === "/api/providers")) {
      return sendJson(res, 200, await hostProvidersMirror());
    }
    m = p.match(/^\/api\/provider\/(on|off)$/);
    if (method === "POST" && m) {
      const body = await readJsonBody(req, 4 * 1024);
      const out = await setProviderOffSync(body.id, m[1] === "off");
      return sendJson(res, 200, out);
    }

    if (method === "GET" && p === "/api/caller-keys") {
      return sendJson(res, 200, { keys: maskedKeysSync(), accountNames: {}, accountGroups: [], usageHidden: false });
    }
    m = p.match(/^\/api\/caller-keys\/([a-z-]+)$/);
    if (method === "POST" && m) {
      const body = await readJsonBody(req, 64 * 1024);
      return sendJson(res, 200, callerKeyActionSync(m[1], body));
    }

    if (method === "POST" && p === "/api/plugin-signin/prompt") {
      const body = await readJsonBody(req, 64 * 1024);
      return sendJson(res, 200, await pluginSignInPrompt(body));
    }
    if (method === "POST" && p === "/api/plugin-signin") {
      const body = await readJsonBody(req, 64 * 1024);
      return sendJson(res, 200, await pluginSignInStart(body));
    }
    m = p.match(/^\/api\/signin\/([^/]+)(\/cancel|\/callback)?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const sub = m[2] || "";
      if (method === "GET" && sub === "") return sendJson(res, 200, signInGet(id));
      if (method === "POST" && sub === "/cancel") return sendJson(res, 200, signInCancel(id));
      if (method === "POST" && sub === "/callback") {
        const body = await readJsonBody(req, 64 * 1024);
        return sendJson(res, 200, signInCallback(id, body));
      }
    }

    if (method === "POST" && p === "/api/open") {
      const body = await readJsonBody(req, 16 * 1024);
      return sendJson(res, 200, openExternalUrl(body.url));
    }

    if (method === "POST" && p === "/api/copy") {
      const body = await readJsonBody(req, 4 * 1024 * 1024);
      const { copyTextToClipboard } = await import("./clipboard.mjs");
      return sendJson(res, 200, copyTextToClipboard(body.text));
    }

    m = p.match(/^\/api\/plugins\/([a-z-]+)$/);
    if (method === "POST" && m) {
      const body = await readJsonBody(req, 2 * 1024 * 1024);
      return sendJson(res, 200, await pluginsOp(m[1], body));
    }
    if (method === "GET" && p === "/api/plugins/listings") {
      return sendJson(res, 200, await pluginListingsApi());
    }
    if (method === "GET" && p === "/api/plugins/search") {
      return sendJson(res, 200, await pluginSearchApi(urlObj.searchParams.get("q") || ""));
    }

    return sendJson(res, 404, { error: "no such endpoint: " + method + " " + p });
  }

  return async function onRequest(req, res) {
    try {
      if (!hostAllowed(req.headers.host, port)) {
        return sendText(res, 403, "forbidden host");
      }
      const origin = String(req.headers.origin || "");
      if (!originAllowed(origin, port)) return sendText(res, 403, "forbidden origin");
      if (origin) {
        res.__mrCorsOrigin = origin;
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      const urlObj = new URL(req.url || "/", `http://127.0.0.1:${port}`);

      // CORS preflight for sandboxed page iframes (opaque origin "null") and direct loopback origins.
      // Custom header X-MR-Token forces preflight from external origins, which are refused above -> CSRF-proof.
      if (req.method === "OPTIONS") {
        baseHeaders(res);
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "x-mr-token, content-type, range");
        res.setHeader("Access-Control-Max-Age", "600");
        res.writeHead(204);
        res.end();
        return;
      }

      if (urlObj.pathname === "/" || urlObj.pathname === "/index.html") {
        const q = urlObj.searchParams;
        let tokens = null;
        try {
          const tq = q.get("tokens");
          if (tq) tokens = JSON.parse(Buffer.from(tq, "base64").toString("utf8"));
        } catch {}
        const theme = q.get("theme") || "";
        const lang = q.get("lang") || "";
        const html = renderHtml({
          token,
          dark: false,
          lang: lang || "zh-CN",
          tokens,
        });
        baseHeaders(res);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        // frame-ancestors covers Windows WebView2 (http://wails.localhost), macOS/Linux (wails://localhost),
        // local http servers, and the magpie web origin when proxied (its own URL added dynamically in client if needed).
        res.setHeader(
          "Content-Security-Policy",
          [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https: http:",
            "media-src 'self' blob: https: http:",
            "connect-src 'self' http://127.0.0.1:* http://localhost:*",
            "font-src 'self' data:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'none'",
            "frame-ancestors 'self' http://wails.localhost wails://localhost http://127.0.0.1:* http://localhost:*",
          ].join("; "),
        );
        res.writeHead(200);
        res.end(html);
        return;
      }

      if (urlObj.pathname.startsWith("/api/")) {
        await handleApi(req, res, urlObj);
        return;
      }

      if (req.method === "GET" && (urlObj.pathname === "/favicon.ico" || urlObj.pathname === "/favicon.svg")) {
        try {
          const data = fs.readFileSync(path.join(APP_DIR, "icon.svg"));
          baseHeaders(res);
          res.setHeader("Content-Type", "image/svg+xml");
          res.setHeader("Cache-Control", "public, max-age=3600");
          res.writeHead(200);
          res.end(data);
          return;
        } catch { return sendText(res, 204, ""); }
      }

      // Static app assets from plugin's app/ folder (whitelist by extension, strict no traversal)
      if (req.method === "GET" && urlObj.pathname.startsWith("/app/")) {
        const rel = decodeURIComponent(urlObj.pathname.slice(5));
        const full = path.resolve(APP_DIR, rel);
        if (!full.startsWith(APP_DIR + path.sep)) return sendText(res, 403, "forbidden");
        const ext = path.extname(full).toLowerCase();
        if (!MIME[ext]) return sendText(res, 404, "not found");
        let data;
        try { data = fs.readFileSync(full); } catch { return sendText(res, 404, "not found"); }
        baseHeaders(res);
        res.setHeader("Content-Type", MIME[ext]);
        res.setHeader("Cache-Control", "public, max-age=60");
        res.writeHead(200);
        res.end(data);
        return;
      }

      return sendText(res, 404, "not found");
    } catch (err) {
      if (!res.headersSent) {
        if (err?.status === 404 && !(req.url || "").startsWith("/api/")) return sendText(res, 404, "not found");
        if (req.url?.startsWith("/api/")) return failJson(res, err);
        return sendText(res, 500, err?.message || "internal error");
      }
      try { res.end(); } catch {}
    }
  };
}

async function probeExisting(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/__mr_ping`, {
      proxy: false, signal: AbortSignal.timeout(1200),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

function readOrCreateToken() {
  const envTok = process.env.MAGPIE_MEDIA_RELAY_TOKEN;
  if (envTok && envTok.length >= 16) return envTok;
  try {
    const dir = mediaDataDir();
    const file = path.join(dir, ".page-token");
    try {
      const t = fs.readFileSync(file, "utf8").trim();
      if (t.length >= 32) return t;
    } catch {}
    const t = randomToken(32);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, t, { encoding: "utf8", mode: 0o600 });
    return t;
  } catch {
    return randomToken(24);
  }
}

let _serverPromise = null;

export function startServer({ options = {} } = {}) {
  if (_serverPromise) return _serverPromise;
  let wantPort = Number(options.port);
  if (!Number.isInteger(wantPort) || wantPort < 1024 || wantPort > 65535) wantPort = DEFAULT_PORT;

  // Modeled on official @magpie-community/page-fingerprint (owner/attached handoff):
  // Magpie's host retires an old magpie-bun only AFTER a replacement host has started, so during
  // an update the port is still held by the outgoing host. We never block plugin load waiting for
  // the port, never kill any process, and keep an unref'd timer retrying so the new host takes over
  // as soon as the old one exits. Non-page-service hosts (CLI commands) move `port` to a free port
  // via hostOptions; only the GUI-serving host keeps the configured port.
  _serverPromise = (async () => {
    const token = readOrCreateToken();
    const handler = createServerHandler({ port: wantPort, token });

    const makeServer = () => http.createServer((req, res) => {
      if ((req.url || "").startsWith("/__mr_ping")) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ app: "magpie-media-relay", version: VERSION, pid: process.pid, port: wantPort, configDir: configDir() }));
        return;
      }
      handler(req, res).catch((err) => {
        if (!res.headersSent) {
          try { sendJson(res, 500, { error: String(err?.message || err) }); } catch {}
        } else {
          try { res.end(); } catch {}
        }
      });
    });

    const tryListen = (srv, p) => new Promise((resolve, reject) => {
      const onErr = (e) => { srv.off("listening", onOk); reject(e); };
      const onOk = () => { srv.off("error", onErr); resolve(srv); };
      srv.once("error", onErr);
      srv.once("listening", onOk);
      srv.listen(p, "127.0.0.1");
    });

    let server = null;
    let inflight = null;
    let closed = false;
    let lastWarn = "";

    const compatibleOwnerAlive = async () => {
      const j = await probeExisting(wantPort);
      if (!j) return false;
      if (j.app === "magpie-media-relay") return true;
      throw new Error(
        `Port ${wantPort} belongs to another application. Set a free port with: magpie plugin options magpie-media-relay '{"port": 3482}'`,
      );
    };

    const attemptBind = async () => {
      if (closed || server || await compatibleOwnerAlive()) return;
      try {
        server = await tryListen(makeServer(), wantPort);
      } catch (e) {
        if (e?.code === "EADDRINUSE" && await compatibleOwnerAlive().catch(() => true)) return;
        throw e;
      }
      if (closed && server) {
        try { server.close(); } catch {}
        server = null;
        return;
      }
      console.log(`[media-relay] listening on http://127.0.0.1:${wantPort} (pid ${process.pid})`);
      try {
        const dir = mediaDataDir();
        fs.writeFileSync(path.join(dir, "plugin-service.json"), JSON.stringify({ port: wantPort, pid: process.pid, version: VERSION, updatedAt: new Date().toISOString() }, null, 2));
      } catch {}
    };

    const kick = () => {
      if (closed) return Promise.resolve();
      if (!inflight) {
        inflight = attemptBind().finally(() => { inflight = null; });
      }
      return inflight;
    };

    await kick().catch((e) => {
      if (lastWarn !== e?.message) {
        console.warn("[media-relay] bind deferred:", e?.message || e);
        lastWarn = e?.message || "";
      }
    });

    const timer = setInterval(() => {
      kick().then(() => { lastWarn = ""; }).catch((e) => {
        const m = String(e?.message || e);
        if (m !== lastWarn) {
          console.warn("[media-relay] service recovery:", m);
          lastWarn = m;
        }
      });
    }, 1000);
    if (typeof timer.unref === "function") timer.unref();

    return {
      port: wantPort,
      token,
      get server() { return server; },
      get role() { return server ? "owner" : "attached"; },
      async close() {
        closed = true;
        clearInterval(timer);
        await (inflight || Promise.resolve()).catch(() => {});
        if (server) {
          const s = server;
          server = null;
          await new Promise((resolve) => s.close(() => resolve()));
        }
      },
    };
  })();
  return _serverPromise;
}
