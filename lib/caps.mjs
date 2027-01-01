import fs from "node:fs";
import path from "node:path";
import { configDir } from "./config.mjs";

// Pure local, read-only passive 406 filter. NEVER sends any network probe.
// Reads usage.jsonl incrementally; a 406 on (provider, model) marks it denied,
// a later 200 on the same provider+model clears the denial.

const TAIL_WINDOW = 8 * 1024 * 1024;
const THROTTLE_MS = 5000;

let offset = 0;
let lastScan = 0;
let verdicts = new Map(); // key `${baseProv}\0${model}` -> {denied, at}

function baseProvider(id) {
  const s = String(id || "");
  const i = s.indexOf("#");
  return i >= 0 ? s.slice(0, i) : s;
}

export function scanPassiveUsageLog(force = false) {
  const now = Date.now();
  if (!force && now - lastScan < THROTTLE_MS) return;
  lastScan = now;
  const p = path.join(configDir(), "usage.jsonl");
  let fd;
  try {
    const st = fs.statSync(p);
    const size = st.size;
    let start = offset;
    let skipPartial = false;
    if (start === 0 || start > size) {
      start = Math.max(0, size - TAIL_WINDOW);
      if (start > 0) { verdicts = new Map(); skipPartial = true; }
    }
    if (start >= size) { offset = size; return; }
    fd = fs.openSync(p, "r");
    const want = size - start;
    if (want > 64 * 1024 * 1024) return; // safety
    const buf = Buffer.alloc(want);
    const n = fs.readSync(fd, buf, 0, want, start);
    let text = buf.subarray(0, n).toString("utf8");
    offset = start + n;
    let lines = text.split("\n");
    if (skipPartial) lines.shift();
    // if last line not newline-terminated, rewind offset by its byte length
    const last = lines[lines.length - 1];
    if (text.length && !text.endsWith("\n") && lines.length) {
      offset -= Buffer.byteLength(last, "utf8");
      lines.pop();
    }
    for (const line of lines) {
      if (!line || line.length > 256 * 1024 || !line.includes('"status"')) continue;
      let rw;
      try { rw = JSON.parse(line); } catch { continue; }
      if (!rw || typeof rw !== "object" || !rw.model) continue;
      let prov = rw.provider || "";
      if (!prov && typeof rw.req === "string" && rw.req.includes("/")) prov = rw.req.split("/", 2)[0];
      if (!prov) continue;
      const key = baseProvider(prov) + "\0" + String(rw.model);
      if (rw.status === 406) {
        verdicts.set(key, { denied: true, at: now });
      } else if (rw.status === 200) {
        if (verdicts.has(key)) verdicts.delete(key);
      }
    }
  } catch {
    // file absent or unreadable: keep what we have
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

export function filterUsableModels(providerId, models) {
  scanPassiveUsageLog(false);
  const bp = baseProvider(providerId);
  return (models || []).filter((m) => {
    const v = verdicts.get(bp + "\0" + m);
    return !(v && v.denied);
  });
}
