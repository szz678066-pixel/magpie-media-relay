import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 3481;
export const PLUGIN_ID = "magpie-media-relay";
export const PKG_ROOT = path.resolve(import.meta.dirname, "..");
export const APP_DIR = path.join(PKG_ROOT, "app");

export function readJsonSafe(file, fallback = null) {
  try {
    const b = fs.readFileSync(file, "utf8");
    if (!b.trim()) return fallback;
    return JSON.parse(b);
  } catch {
    return fallback;
  }
}

// Resolve Magpie's config directory the way appdir.Config() does:
// 1) explicit MAGPIE_MEDIA_RELAY_CONFIG (test override)
// 2) XDG_CONFIG_HOME/magpie when rooted
// 3) portable data beside Magpie.exe (D:\Tools\Magpie\data) when present
// 4) ~/.config/magpie
export function configDir() {
  const over = String(process.env.MAGPIE_MEDIA_RELAY_CONFIG || "").trim();
  if (over) return path.resolve(over);
  const xdg = String(process.env.XDG_CONFIG_HOME || "").trim();
  if (path.isAbsolute(xdg)) {
    const p = path.join(xdg, "magpie");
    if (fs.existsSync(path.join(p, "providers.json")) || fs.existsSync(path.join(p, "settings.json"))) return p;
  }
  const homeCfg = path.join(os.homedir(), ".config", "magpie");
  // A portable magpie keeps its files in <dir-of-exe>/data when a .portable file
  // or data folder exists. Check common locations only if home config is absent.
  if (fs.existsSync(homeCfg)) return homeCfg;
  for (const dir of ["D:\\Tools\\Magpie", "C:\\Tools\\Magpie"]) {
    try {
      const base = path.join(dir, "data");
      if (fs.existsSync(path.join(dir, ".portable")) && fs.existsSync(base)) return base;
    } catch {}
  }
  return homeCfg;
}

export function cacheRootDir() {
  const overCache = String(process.env.MAGPIE_MEDIA_RELAY_CACHE || "").trim();
  if (overCache) return path.resolve(overCache);
  const overCfg = String(process.env.MAGPIE_MEDIA_RELAY_CONFIG || "").trim();
  if (overCfg) return path.resolve(overCfg, "..", "cache", "magpie");
  if (process.platform === "win32") return path.join(os.homedir(), ".cache", "magpie");
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, "magpie");
  return path.join(os.homedir(), ".cache", "magpie");
}

// Media data dir MUST be off C:, never falls back to C:.
export function mediaDataDir() {
  let dir = String(process.env.MAGPIE_MEDIA_DIR || "").trim();
  if (!dir) dir = String(process.env.MAGPIE_MEDIA_RELAY_DATA || "").trim() || "D:\\MagpieData\\video-image-relay";
  dir = path.resolve(dir);
  const root = path.parse(dir).root || "";
  if (!root || /^c:/i.test(root)) {
    throw new Error(`media relay data dir must be on a drive other than C: (got "${dir}")`);
  }
  fs.mkdirSync(path.join(dir, "outputs"), { recursive: true });
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  return dir;
}

export function gatewayBaseUrl() {
  const addr = String(process.env.MAGPIE_ADDR || "").trim();
  const settings = readJsonSafe(path.join(configDir(), "settings.json"), {}) || {};
  let host = "127.0.0.1";
  let port = Number(settings.port) || 3425;
  if (addr) {
    try {
      const u = new URL(addr.includes("://") ? addr : "http://" + addr);
      if (u.port) port = Number(u.port);
    } catch {}
  }
  return `http://${host}:${port}`;
}

export function cliPath() {
  if (process.env.MAGPIE_CLI && fs.existsSync(process.env.MAGPIE_CLI)) return process.env.MAGPIE_CLI;
  const candidates = [
    "D:\\Tools\\Magpie\\magpie.com",
    path.join(path.dirname(process.execPath), "magpie.com"),
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return "magpie";
}
