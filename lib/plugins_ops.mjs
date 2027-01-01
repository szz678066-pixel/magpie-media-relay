import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cliPath, readJsonSafe, PKG_ROOT, cacheRootDir, configDir } from "./config.mjs";
import { paths, readPluginsListSync, specPackageName, pluginTargetDir } from "./providers.mjs";
import { serialize } from "./atomic.mjs";

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;
const stripAnsi = (s) => String(s || "").replace(ANSI_RE, "");

function runCliAsync(args, opts = {}) {
  const env = { ...process.env, NO_PROXY: (process.env.NO_PROXY ? process.env.NO_PROXY + "," : "") + "127.0.0.1,localhost" };
  // Keep HTTP_PROXY for real external installs (npm/github) if user configured it; Magpie's own proxy logic handles plugins.
  return new Promise((resolve) => {
    const p = Bun.spawn([cliPath(), ...args], {
      cwd: process.env.USERPROFILE || "D:\\Temp",
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });
    try { p.stdin.end(); } catch {}
    let out = "", err = "";
    p.stdout.on("data", (c) => { out += Buffer.from(c).toString("utf8"); });
    p.stderr.on("data", (c) => { err += Buffer.from(c).toString("utf8"); });
    const timer = setTimeout(() => {
      try { p.kill(); } catch {}
    }, opts.timeoutMs || 5 * 60 * 1000);
    p.exited.then((code) => {
      clearTimeout(timer);
      resolve({ code, stdout: stripAnsi(out), stderr: stripAnsi(err) });
    });
  });
}

function installedNameArg(specOrName) {
  const raw = String(specOrName || "").trim();
  if (!raw) return "";
  const list = readPluginsListSync();
  const nm = specPackageName(raw);
  for (const e of list) {
    if (e.spec === raw || specPackageName(e.spec) === nm || specPackageName(e.spec) === raw) {
      return specPackageName(e.spec);
    }
  }
  return nm || raw;
}

export async function pluginsOp(op, body = {}) {
  return serialize("plugin-ops", async () => {
    const refreshPromise = () => Promise.resolve();
    switch (op) {
      case "add": {
        let spec = String(body.spec || "").trim();
        if (!spec) throw new Error("a plugin name or repository is needed");
        // resolve short community names via market listings if short bare word without @ or slash
        if (!spec.includes("/") && !spec.startsWith("@") && !spec.startsWith("github:") && !spec.includes(".") && !/^[A-Za-z]:/.test(spec)) {
          const list = readMarketListingsSync();
          const hit = list.find((l) => l.name === spec || (Array.isArray(l.providers) && l.providers.includes(spec)) || specPackageName(l.package) === spec || l.package === spec);
          if (hit && hit.package) spec = hit.package;
        }
        const r = await runCliAsync(["plugin", "add", spec], { timeoutMs: 5 * 60 * 1000 });
        if (r.code !== 0) {
          const msg = (r.stderr || r.stdout).split("\n").map((l) => l.trim()).filter(Boolean).pop();
          throw new Error(msg || `plugin add failed (exit ${r.code})`);
        }
        return { ok: true, spec };
      }
      case "remove": {
        const nm = installedNameArg(body.spec);
        const r = await runCliAsync(["plugin", "rm", nm], { timeoutMs: 120000 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).split("\n").filter(Boolean).pop() || "remove failed");
        return { ok: true };
      }
      case "off":
      case "on": {
        // client.js calls api("plugins/" + op, {spec, off}) — check: for "off" body has spec and off
        const isOff = op === "off" ? (body.off !== false) : (body.off === true);
        const nm = installedNameArg(body.spec);
        const r = await runCliAsync(["plugin", isOff ? "off" : "on", nm], { timeoutMs: 60000 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).split("\n").filter(Boolean).pop() || `${op} failed`);
        return { ok: true };
      }
      case "upgrade":
      case "update": {
        // target specific package via bun update + touch package.json (fast, single plugin)
        const pkgDir = path.join(configDir(), "plugins");
        const spec = String(body.spec || "").trim();
        if (!spec) throw new Error("no plugin specified");
        const pkgName = specPackageName(spec);
        const bunExe = findMagpieBun();
        if (!bunExe) throw new Error("magpie-bun not found");
        const env = { ...process.env };
        delete env.HTTP_PROXY; delete env.HTTPS_PROXY; delete env.http_proxy; delete env.https_proxy;
        env.NO_PROXY = "*";
        const rr = spawnSync(bunExe, ["bun", "update", "--ignore-scripts", pkgName], { cwd: pkgDir, env, encoding: "utf8", timeout: 120000 });
        if (rr.status !== 0) throw new Error(stripAnsi(rr.stderr || rr.stdout || "update failed").slice(-300));
        try { fs.utimesSync(path.join(pkgDir, "package.json"), new Date(), new Date()); } catch {}
        return { ok: true };
      }
      default:
        throw new Error(`Unsupported plugins operation: ${op}`);
    }
  });
}

export function findMagpieBun() {
  const localApp = process.env.LOCALAPPDATA || "";
  const cacheHome = process.env.XDG_CACHE_HOME || path.join(osHome(), ".cache");
  const candidates = [
    path.join(cacheHome, "magpie", "bun", "1.4.2", "magpie-bun.exe"),
    path.join(configDir(), "bun", "magpie-bun.exe"),
    path.join(localApp, "magpie", "bun", "magpie-bun.exe"),
  ];
  // search AppData/Local/magpie/bun subdirs
  try {
    const base = path.join(localApp, "magpie");
    for (const sub of fs.readdirSync(base)) {
      if (sub.toLowerCase().startsWith("bun")) {
        const p = path.join(base, sub, "bun.exe");
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  } catch {}
  // ~/.cache/magpie/bun/<ver>/magpie-bun.exe
  try {
    const bdir = path.join(cacheHome, "magpie", "bun");
    for (const sub of fs.readdirSync(bdir)) {
      for (const cand of [path.join(bdir, sub, "bun.exe"), path.join(bdir, sub, "magpie-bun.exe")]) {
        if (fs.existsSync(cand)) candidates.push(cand);
      }
    }
  } catch {}
  for (const c of candidates) { try { if (c && fs.existsSync(c)) return c; } catch {} }
  return null;
}

function osHome() {
  return process.env.USERPROFILE || process.env.HOME || "";
}

export function readMarketListingsSync() {
  // Prefer cached official market list (same source plugin.Market uses), fall back to bundled registry.
  const cacheFile = path.join(osHome(), ".cache", "magpie", "plugin-market.json");
  let data = readJsonSafe(cacheFile, null);
  if (!data || !Array.isArray(data.plugins)) {
    data = readJsonSafe(path.join(PKG_ROOT, "lib", "builtin-market.json"), { plugins: [] });
  }
  return (data.plugins || []).filter((l) => l && l.package);
}

export async function pluginListingsApi() {
  const listings = readMarketListingsSync();
  // attach npm info if cache has it, or fetch from registry.npmjs.org in parallel (short timeout, cached)
  const items = listings.map((l) => {
    const o = { ...l, kind: l.kind || "", community: l.community !== false };
    return o;
  });
  return { listings: items };
}

export async function pluginSearchApi(q) {
  const query = String(q || "").trim();
  if (!query) return { hits: [] };
  const results = [];
  // local market match first
  const listings = readMarketListingsSync();
  const ql = query.toLowerCase();
  for (const l of listings) {
    const hay = ((l.name || "") + " " + (l.package || "") + " " + JSON.stringify(l.summary || {}) + " " + (l.providers || []).join(" ")).toLowerCase();
    if (hay.includes(ql)) {
      results.push({
        package: l.package,
        name: l.name || l.package,
        icon: l.icon || "",
        description: (l.summary && (l.summary.zh || l.summary.en)) || "",
        weekly: 0,
        kind: l.kind || "",
      });
    }
  }
  // Also search npm registry for magpie/opencode plugins
  try {
    const r = await fetch(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent("keywords:magpie-plugin " + query)}&size=20`, {
      proxy: false, signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const j = await r.json();
      for (const o of j?.objects || []) {
        const p = o.package || {};
        if (!p.name || results.some((x) => x.package === p.name)) continue;
        results.push({
          package: p.name,
          name: p.name,
          icon: "",
          description: p.description || "",
          weekly: 0,
          kind: "provider",
        });
      }
    }
  } catch {}
  return { hits: results };
}
