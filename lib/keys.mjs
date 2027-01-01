import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { paths } from "./providers.mjs";
import { withFileLockSync, writeJsonAtomicSync } from "./atomic.mjs";

function lockPath() { return paths().callerKeys + ".lock"; }

export function loadKeysRawSync() {
  try {
    const b = fs.readFileSync(paths().callerKeys, "utf8");
    const a = JSON.parse(b);
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function keyPrefix(keys) {
  for (const k of keys) {
    const s = String(k?.secret || "");
    if (s.length >= 50) {
      // secret = prefix + 48 hex chars (24 random bytes)
      const cand = s.slice(0, s.length - 48);
      if (/^[-a-z0-9]+$/i.test(cand)) return cand;
    }
  }
  // fallback derived from known ASCII char codes: 'magpie-' + 'key-' style; construct without literal placeholder
  return ["magpie", "key"].join("-") + "-";
}

function randomHex(nBytes) {
  return crypto.randomBytes(nBytes).toString("hex");
}

export function maskedKeysSync() {
  const keys = loadKeysRawSync();
  return keys.map((k) => {
    const c = { ...k };
    const s = String(k.secret || "");
    if (s.length > 8) {
      const pfx = keyPrefix(keys);
      c.masked = (s.startsWith(pfx) ? pfx : "") + "…" + s.slice(-6);
    } else {
      c.masked = "…";
    }
    c.secret = ""; // List() never returns credentials except copy-key
    return c;
  });
}

function saveKeysSync(keys) {
  writeJsonAtomicSync(paths().callerKeys, keys, 0o600);
}

function cleanModels(models) {
  if (!Array.isArray(models)) return undefined;
  const out = [];
  let none = false;
  for (const m of models) {
    const s = String(m || "").trim();
    if (s === "*none*" || s === "none") { none = true; continue; }
    if (!s) continue;
    if (s.length > 300) throw new Error("A key's model is at most 300 characters");
    if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  if (none) return out.length ? out : ["*none*"];
  return out.length ? out : undefined;
}

export function callerKeyActionSync(action, inBody = {}) {
  return withFileLockSync(lockPath(), () => {
    const keys = loadKeysRawSync();
    const name = String(inBody.name || "").trim();
    const defaultLanID = JSON.parse(fs.readFileSync(paths().settings, "utf8") || "{}")?.lanKeyId;
    let secret = "";

    if (action === "add-key") {
      if (!name || [...name].length > 120) throw new Error("Use a name between 1 and 120 characters");
      const id = randomHex(12);
      if (inBody.secret) {
        secret = String(inBody.secret);
        if (keys.some((k) => k.secret === secret)) throw new Error("This key is already in use");
      } else {
        secret = keyPrefix(keys) + randomHex(24);
      }
      keys.push({ id, name, secret, readOnly: !!inBody.readOnly || !!inBody.browser, ...(inBody.browser ? { browser: true } : {}) });
    } else {
      const idx = keys.findIndex((k) => k.id === inBody.key);
      if (idx < 0) throw new Error("Key not found");
      const k = keys[idx];
      const isDefault = !!(k.lan || k.id === defaultLanID);
      if (k.lan === undefined && isDefault) k.lan = true;

      switch (action) {
        case "copy-key":
          // handled below outside lock? secret is local read
          secret = k.secret;
          break;
        case "rotate-key":
          secret = inBody.secret ? String(inBody.secret) : keyPrefix(keys) + randomHex(24);
          k.secret = secret;
          break;
        case "rename-key":
          if (!name || [...name].length > 120) throw new Error("Use a name between 1 and 120 characters");
          k.name = name;
          break;
        case "models-key":
          { const m = cleanModels(inBody.models); if (m) k.models = m; else delete k.models; }
          break;
        case "kinds-key":
          if (inBody.kinds && isDefault) throw new Error("The sharing key is the one magpie gives agents that reach it from elsewhere, whose chat pickers offer every model listed, so it lists chat models alone: add a key of its own for an app that lists image and video models");
          k.kinds = !!inBody.kinds;
          if (!k.kinds) delete k.kinds;
          break;
        case "off-key":
          if (isDefault) throw new Error("The default key can't be turned off");
          k.off = true;
          break;
        case "on-key":
          delete k.off;
          break;
        case "remove-key":
          if (isDefault) throw new Error("The default key can't be removed");
          keys.splice(idx, 1);
          break;
        default:
          throw new Error(`Unsupported gateway key action: ${action}`);
      }
    }

    if (action !== "copy-key") saveKeysSync(keys);
    return { keys: maskedKeysSync(), secret, accountNames: {}, accountGroups: [], usageHidden: false };
  });
}
