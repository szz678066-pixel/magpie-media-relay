import fs from "node:fs";
import path from "node:path";
import { mediaDataDir, readJsonSafe } from "./config.mjs";
import { writeJsonAtomicSync } from "./atomic.mjs";

export const DEFAULT_PREFS = {
  concurrency: 2,
  imageTimeoutSeconds: 300,
  videoTimeoutSeconds: 300,
  retainDays: 14,
};

const MAX_TASKS = 500;
let mu = Promise.resolve();
function locked(fn) {
  const p = mu.catch(() => {}).then(fn);
  mu = p.catch(() => {});
  return p;
}

function prefsPath() { return path.join(mediaDataDir(), "settings.json"); }
function tasksPath() { return path.join(mediaDataDir(), "tasks.json"); }

export function outputsDir() {
  const d = path.join(mediaDataDir(), "outputs");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function getSettingsSync() {
  const s = { ...DEFAULT_PREFS, ...(readJsonSafe(prefsPath(), {}) || {}) };
  if (!(s.concurrency > 0)) s.concurrency = 2;
  if (!(s.imageTimeoutSeconds > 0)) s.imageTimeoutSeconds = 300;
  if (!(s.videoTimeoutSeconds > 0)) s.videoTimeoutSeconds = 300;
  if (!(s.retainDays > 0)) s.retainDays = 14;
  return {
    concurrency: Number(s.concurrency) || 2,
    imageTimeoutSeconds: Number(s.imageTimeoutSeconds) || 300,
    videoTimeoutSeconds: Number(s.videoTimeoutSeconds) || 300,
    retainDays: Number(s.retainDays) || 14,
  };
}

export function saveSettingsSync(input) {
  const clampInt = (v, lo, hi, def) => {
    let n = Math.trunc(Number(v));
    if (!Number.isFinite(n)) n = def;
    return Math.min(hi, Math.max(lo, n));
  };
  const s = {
    concurrency: clampInt(input?.concurrency, 1, 16, 2),
    imageTimeoutSeconds: clampInt(input?.imageTimeoutSeconds, 5, 86400, 300),
    videoTimeoutSeconds: clampInt(input?.videoTimeoutSeconds, 5, 86400, 300),
    retainDays: clampInt(input?.retainDays, 1, 3650, 14),
  };
  writeJsonAtomicSync(prefsPath(), s);
  return s;
}

export function getTasksSync() {
  const list = readJsonSafe(tasksPath(), null);
  return Array.isArray(list) ? list : null;
}

function rfc3339Local(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function removeOutputFile(name) {
  if (!name || typeof name !== "string" || name !== path.basename(name) || /[/\\]/.test(name)) return;
  try { fs.unlinkSync(path.join(outputsDir(), name)); } catch {}
}

export function deleteTaskSync(id) {
  return locked(() => {
    const list = getTasksSync() || [];
    const kept = [];
    for (const t of list) {
      if (t.id !== id) kept.push(t);
      else removeOutputFile(t.output);
    }
    writeJsonAtomicSync(tasksPath(), kept);
    return kept;
  });
}

export function clearFinishedSync() {
  return locked(() => {
    const list = getTasksSync() || [];
    const terminal = new Set(["completed", "failed", "cancelled", "expired"]);
    const kept = [];
    for (const t of list) {
      if (terminal.has(t.status)) removeOutputFile(t.output);
      else kept.push(t);
    }
    writeJsonAtomicSync(tasksPath(), kept);
    return kept;
  });
}

function ownOutputName(name) {
  if (!name || name.startsWith(".")) return false;
  if (name.startsWith("video_") && name.length > 6) return name.endsWith(".mp4") || name.endsWith(".mov");
  if (name.startsWith("img_") && name.length > 4) return [".png", ".jpg", ".webp", ".gif"].includes(path.extname(name).toLowerCase());
  return false;
}

let lastPruneAt = 0;
export function pruneHourlySync() {
  const now = Date.now();
  if (now - lastPruneAt < 3600_000) return;
  lastPruneAt = now;
  return locked(() => {
    const s = getSettingsSync();
    const cutoff = now - s.retainDays * 86400_000;
    const list = getTasksSync() || [];
    const named = new Set();
    const terminal = new Set(["completed", "failed", "cancelled", "expired"]);
    const kept = [];
    let rows = 0;
    for (const t of list) {
      if (terminal.has(t.status) && t.finishedAt) {
        const ts = Date.parse(t.finishedAt);
        if (Number.isFinite(ts) && ts < cutoff) {
          removeOutputFile(t.output);
          rows++;
          continue;
        }
      }
      if (t.output) named.add(t.output);
      kept.push(t);
    }
    if (rows > 0) writeJsonAtomicSync(tasksPath(), kept);
    try {
      for (const name of fs.readdirSync(outputsDir())) {
        if (named.has(name) || !ownOutputName(name)) continue;
        try {
          const st = fs.statSync(path.join(outputsDir(), name));
          if (st.isFile() && st.mtimeMs < cutoff) fs.unlinkSync(path.join(outputsDir(), name));
        } catch {}
      }
    } catch {}
  });
}

// Ledger helpers used by the plugin's own Studio proxy bookkeeping (dedup-safe
// with the gateway's own TrackCreated writers).
export function recordPlayTaskImage({ id, channel, model, prompt, fileName, bytes }) {
  return locked(() => {
    const list = getTasksSync() || [];
    if (list.some((t) => t.id === id)) return;
    const now = rfc3339Local();
    list.unshift({
      id, kind: "image", model, channel, prompt: prompt || "",
      status: "completed", progress: 100,
      ...(fileName ? { output: fileName } : {}),
      ...(bytes > 0 ? { outputBytes: bytes } : {}),
      createdAt: now, finishedAt: now,
    });
    writeJsonAtomicSync(tasksPath(), list.slice(0, MAX_TASKS));
  });
}

export function recordPlayTaskVideoStatus(id, status, progress, errMsg, outputInfo) {
  return locked(() => {
    const list = getTasksSync() || [];
    const t = list.find((x) => x.id === id);
    if (!t) return;
    t.status = status;
    t.progress = Math.max(0, Math.min(100, Math.trunc(Number(progress) || 0)));
    if (errMsg) t.error = String(errMsg);
    const terminal = ["completed", "failed", "cancelled", "expired"].includes(status);
    if (terminal && !t.finishedAt) t.finishedAt = rfc3339Local();
    if (outputInfo?.name) {
      t.output = outputInfo.name;
      if (outputInfo.bytes > 0) t.outputBytes = outputInfo.bytes;
    }
    writeJsonAtomicSync(tasksPath(), list);
  });
}

export function downloadFileForTask(id) {
  const list = getTasksSync() || [];
  const t = list.find((x) => x.id === id);
  const name = t?.output || "";
  if (!name || name !== path.basename(name) || /[/\\]/.test(name)) return null;
  const fp = path.join(outputsDir(), name);
  try {
    const st = fs.statSync(fp);
    if (!st.isFile()) return null;
    return { path: fp, name, size: st.size };
  } catch {
    return null;
  }
}
