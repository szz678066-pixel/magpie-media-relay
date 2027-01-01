// Pure Node atomic file writes and cross-process advisory locks.
// NO bun:ffi (native FFI in host magpie-bun crashed on LockFileEx failure paths).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const sab = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  try { Atomics.wait(sab, 0, 0, Math.max(1, ms)); }
  catch { const end = Date.now() + ms; while (Date.now() < end) {} }
}

// Cross-process lock using a sibling lock directory (`<lockPath>.lockdir`), atomic mkdir on Windows/NTFS.
// Stale lock directories older than 30s are reclaimed so a crashed process never deadlocks the host.
export function withFileLockSync(lockPath, fn, waitMs = 6000) {
  const lockDir = String(lockPath) + ".lockdir";
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + waitMs;
  let owned = false;
  while (!owned) {
    try {
      fs.mkdirSync(lockDir);
      owned = true;
      break;
    } catch (e) {
      if (e.code !== "EEXIST" && e.code !== "EPERM" && e.code !== "EBUSY") {
        // filesystem does not allow mkdir lock -> proceed unguarded rather than fail the host
        break;
      }
      try {
        const st = fs.statSync(lockDir);
        if (Date.now() - st.mtimeMs > 30000) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) break;
      sleepSync(30);
    }
  }
  try {
    return fn();
  } finally {
    if (owned) {
      try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {}
    }
  }
}

export async function withDirLockAsync(lockDir, fn, waitMs = 10000) {
  const deadline = Date.now() + waitMs;
  let owned = false;
  while (!owned) {
    try {
      fs.mkdirSync(lockDir);
      owned = true;
      break;
    } catch (e) {
      if (e.code !== "EEXIST") break;
      try {
        const st = fs.statSync(lockDir);
        if (Date.now() - st.mtimeMs > 60000) { fs.rmSync(lockDir, { recursive: true, force: true }); continue; }
      } catch {}
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 60));
    }
  }
  try {
    return await fn();
  } finally {
    if (owned) { try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {} }
  }
}

// Exclusive O_EXCL lock file, mirrors plugin/store.go lockAuth()
export function withExclLockSync(lockFile, fn, waitMs = 8000) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const deadline = Date.now() + waitMs;
  let owned = false;
  while (!owned) {
    try {
      const fd = fs.openSync(lockFile, "wx", 0o600);
      fs.closeSync(fd);
      owned = true;
      break;
    } catch (e) {
      if (e.code !== "EEXIST") break;
      try {
        const st = fs.statSync(lockFile);
        if (Date.now() - st.mtimeMs > 60000) { fs.unlinkSync(lockFile); continue; }
      } catch {}
      if (Date.now() > deadline) break;
      sleepSync(40);
    }
  }
  try {
    return fn();
  } finally {
    if (owned) { try { fs.unlinkSync(lockFile); } catch {} }
  }
}

let seq = 0;
export function writeFileAtomicSync(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.${++seq}.tmp`);
  fs.writeFileSync(tmp, data, { mode });
  let lastErr = null;
  for (let i = 0; i < 8; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      lastErr = e;
      if (!["EBUSY", "EPERM", "EACCES", "EEXIST"].includes(e.code)) break;
      sleepSync(25 * (i + 1));
    }
  }
  try { fs.unlinkSync(tmp); } catch {}
  throw lastErr;
}

export function writeJsonAtomicSync(file, obj, mode = 0o600) {
  writeFileAtomicSync(file, JSON.stringify(obj, null, 2) + "\n", mode);
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString("hex");
}

// In-process mutex chain per key so concurrent async requests in this process serialize.
const chains = new Map();
export function serialize(key, fn) {
  const prev = chains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next.catch(() => {}));
  return next;
}
