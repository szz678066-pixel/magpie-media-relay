import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { configDir, cacheRootDir, gatewayBaseUrl, readJsonSafe, APP_DIR } from "./config.mjs";
import { writeJsonAtomicSync, writeFileAtomicSync, serialize, withFileLockSync } from "./atomic.mjs";
import { filterUsableModels, scanPassiveUsageLog } from "./caps.mjs";
import { drawsID, imagesAPI, filmsID, imagesOnly, groupSlug, slug, maskKey } from "./catalog.mjs";

const BUILTIN_ACCOUNT_IDS = [
  "antigravity", "claude", "codex", "commandcode-plan", "copilot", "cursor", "devin",
  "factory", "gemini", "grok", "kiro", "mimo-app", "chatgpt-api", "qoder", "qoder-cn",
  "workbuddy", "workbuddy-ai", "zcode", "zed",
];
const RETIRED_BUILTINS = new Set([
  "zed", "kiro", "cursor", "qoder", "qoder-cn", "workbuddy", "workbuddy-ai",
  "mimo-app", "zcode", "factory", "grok", "devin", "commandcode-plan", "antigravity",
]);
// Preset ids from Magpie's provider presets (collision adds "-plugin").
const PRESET_IDS = new Set([
  "openai", "anthropic", "deepseek", "google", "gemini-api", "openrouter", "groq", "mistral",
  "xai", "together", "togetherai", "fireworks", "fireworks-ai", "cerebras", "perplexity", "cohere",
  "siliconflow", "siliconflow-cn", "alibaba", "alibaba-cn", "bailian", "dashscope", "volcengine",
  "ark", "moonshot", "kimi", "moonshotai", "moonshotai-cn", "zhipu", "zhipuai", "zai", "z-ai",
  "minimax-cn", "minimax-api", "stepfun", "baichuan", "hunyuan", "tencent", "qianfan", "baidu",
  "spark", "iflytek", "xfyun", "ollama", "lmstudio", "llama-cpp", "vllm", "azure", "azure-openai",
  "bedrock", "amazon-bedrock", "vertex", "google-vertex", "cloudflare", "cloudflare-workers-ai",
  "aihubmix", "302ai", "ai21", "anyscale", "baseten", "deepinfra", "hyperbolic", "nebius",
  "novita", "novita-ai", "replicate", "fal", "chutes", "sambanova", "nvidia", "huggingface",
]);

export function paths() {
  const d = configDir();
  return {
    dir: d,
    providers: path.join(d, "providers.json"),
    settings: path.join(d, "settings.json"),
    pluginsList: path.join(d, "plugins.json"),
    pluginProviders: path.join(d, "plugin-providers.json"),
    pluginAuth: path.join(d, "plugin-auth.json"),
    pluginIcons: path.join(d, "plugin-icons.json"),
    logins: path.join(d, "logins.json"),
    callerKeys: path.join(d, "caller-keys.json"),
    migrations: path.join(d, "migrations.json"),
    pluginsDir: path.join(d, "plugins"),
  };
}

export function hasEndpoint(p) {
  return !!(p && (p.chat || p.responses || p.anthropic || p.gemini || p.decide));
}

export function loadProvidersFileSync() {
  const p = paths().providers;
  try {
    const raw = fs.readFileSync(p, "utf8");
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") throw new Error("providers.json is not an object");
    if (!Array.isArray(data.providers)) data.providers = [];
    return data;
  } catch (e) {
    throw new Error(`could not read providers.json: ${e.message}`);
  }
}

// Mutation runs synchronously inside serialize + OS lock; read-modify-write window is <5ms.
export function mutateProvidersFileSync(mutator) {
  return serialize("providers.json", () => {
    const f = paths().providers;
    return withFileLockSync(f + ".mediarelay.lock", () => {
      const data = loadProvidersFileSync();
      const ret = mutator(data);
      data.nativeFetchCarried = true;
      writeJsonAtomicSync(f, data, 0o600);
      return ret;
    });
  });
}

export function mutateSettingsFileSync(mutator) {
  return serialize("settings.json", () => {
    const f = paths().settings;
    return withFileLockSync(f + ".mediarelay.lock", () => {
      let data = {};
      try {
        const raw = fs.readFileSync(f, "utf8");
        if (raw.trim()) data = JSON.parse(raw);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      mutator(data);
      writeJsonAtomicSync(f, data, 0o600);
      return data;
    });
  });
}

function normalizeMediaProfile(m) {
  if (!m || typeof m !== "object") return m === null ? null : m;
  const out = {};
  if (typeof m.note === "string" && m.note.trim()) out.note = m.note.trim();
  if (Number.isInteger(m.priority) && m.priority !== 0) out.priority = m.priority;
  const w = Number(m.weight);
  if (Number.isInteger(w) && w > 0) out.weight = w;
  const t = Number(m.timeoutSeconds);
  if (Number.isInteger(t) && t > 0) out.timeoutSeconds = Math.min(3600, t);
  if (m.shared === true) out.shared = true;
  return out;
}

export function normalizeMediaAPI(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "openai") return "openai";
  if (s === "ark" || s === "volcengine") return "ark";
  return "";
}

export function relayMediaAPI(protocol) {
  const s = String(protocol || "").trim().toLowerCase();
  if (s === "openai_media" || s === "openai") return { ok: true, val: "openai" };
  if (s === "ark_media" || s === "ark") return { ok: true, val: "ark" };
  if (s === "" || s === "auto" || s === "auto_media") return { ok: true, val: "" };
  return { ok: false, val: "" };
}

export function relayOwned(p) {
  return !!p && (p.mediaRelay !== undefined && p.mediaRelay !== null || String(p.id || "").startsWith("mr-"));
}

export function relayExclusive(p) {
  return relayOwned(p) && !(p.mediaRelay && p.mediaRelay.shared === true);
}

export function readPluginsListSync() {
  const d = readJsonSafe(paths().pluginsList, { plugins: [] });
  return Array.isArray(d?.plugins) ? d.plugins : [];
}

export function readPluginProvidersSync() {
  const d = readJsonSafe(paths().pluginProviders, []);
  return Array.isArray(d) ? d : [];
}

export function readPluginAuthKeysSync() {
  const d = readJsonSafe(paths().pluginAuth, {});
  if (!d || typeof d !== "object") return new Set();
  return new Set(Object.keys(d).filter((k) => d[k] && typeof d[k] === "object"));
}

export function readLoginsSync() {
  const d = readJsonSafe(paths().logins, []);
  return Array.isArray(d) ? d : [];
}

export function specPackageName(spec) {
  const s = String(spec || "");
  if (s.startsWith("file://") || s.startsWith("/") || /^[A-Za-z]:[\\/]/.test(s)) return s;
  if (/^(?:github:|https?:\/\/|git\+|git:\/\/|ssh:\/\/)/i.test(s)) {
    const clean = s.replace(/^git\+/, "");
    const last = clean.split("/").filter(Boolean).pop() || s;
    return last.replace(/\.git($|#).*$/, "").split("#")[0];
  }
  const at = s.lastIndexOf("@");
  return at > 0 ? s.slice(0, at) : s;
}

export function pluginTargetDir(spec) {
  const s = String(spec || "");
  const p = paths();
  if (s.startsWith("file://") || s.startsWith("/") || /^[A-Za-z]:[\\/]/.test(s)) {
    return path.resolve(s.replace(/^file:\/\//, ""));
  }
  return path.join(p.pluginsDir, "node_modules", specPackageName(s));
}

export function installedPluginOwn(spec) {
  try {
    const dir = pluginTargetDir(spec);
    const pj = readJsonSafe(path.join(dir, "package.json"), null);
    const mg = pj && typeof pj.magpie === "object" ? pj.magpie : {};
    const icon = typeof mg.icon === "string" && (mg.icon.startsWith("data:image/") || mg.icon.startsWith("https://") || mg.icon.startsWith("file:")) ? mg.icon : "";
    return { name: typeof mg.name === "string" && mg.name.trim().length <= 80 ? mg.name.trim() : "", icon };
  } catch {
    return { name: "", icon: "" };
  }
}

function customProviderIDs(data) {
  const set = new Set();
  for (const p of data.providers) if (hasEndpoint(p) && p.id) set.add(String(p.id));
  return set;
}

export function computePluginID(ppId, data, liveOwnedBy) {
  if (!ppId) return ppId;
  if (RETIRED_BUILTINS.has(ppId)) return ppId;
  // check Moved
  const mig = readJsonSafe(paths().migrations, {});
  const mv = mig && typeof mig === "object" ? mig[ppId] : null;
  if (mv && mv.state === "plugin") return ppId;
  const custom = customProviderIDs(data);
  const needSuffix = BUILTIN_ACCOUNT_IDS.includes(ppId) || PRESET_IDS.has(ppId) || ppId === "magpie" || ppId === "auto" || ppId === "group" || custom.has(ppId);
  const candidate = needSuffix ? ppId + "-plugin" : ppId;
  if (liveOwnedBy && liveOwnedBy.size) {
    if (liveOwnedBy.has(candidate)) return candidate;
    if (liveOwnedBy.has(ppId)) return ppId;
  }
  return candidate;
}

// Cache live owned_by set for a few seconds; read-only call to local gateway.
let _ownedCache = { at: 0, set: new Set(), imgByOwner: new Map(), vidByOwner: new Map() };
async function refreshGatewayIndex() {
  if (Date.now() - _ownedCache.at < 15000) return;
  _ownedCache.at = Date.now();
  const base = gatewayBaseUrl();
  const noProxyInit = { proxy: false, signal: AbortSignal.timeout(2500) };
  const fetchKind = async (kind) => {
    try {
      const r = await fetch(`${base}/v1/models?kind=${kind}`, noProxyInit);
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j?.data) ? j.data : [];
    } catch {
      return [];
    }
  };
  try {
    const [chats, imgs, vids] = await Promise.all([
      fetch(`${base}/v1/models`, noProxyInit).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] })),
      fetchKind("image"), fetchKind("video"),
    ]);
    const set = new Set();
    const imgByOwner = new Map();
    const vidByOwner = new Map();
    for (const m of chats.data || []) {
      if (m?.owned_by && !String(m.id || "").startsWith("group/") && !String(m.id || "").startsWith("auto/")) set.add(m.owned_by);
    }
    for (const m of imgs) {
      if (!m?.owned_by) continue;
      set.add(m.owned_by);
      const bare = String(m.id).startsWith(m.owned_by + "/") ? String(m.id).slice(m.owned_by.length + 1) : String(m.id);
      if (!imgByOwner.has(m.owned_by)) imgByOwner.set(m.owned_by, []);
      if (!imgByOwner.get(m.owned_by).includes(bare)) imgByOwner.get(m.owned_by).push(bare);
    }
    for (const m of vids) {
      if (!m?.owned_by) continue;
      set.add(m.owned_by);
      const bare = String(m.id).startsWith(m.owned_by + "/") ? String(m.id).slice(m.owned_by.length + 1) : String(m.id);
      if (!vidByOwner.has(m.owned_by)) vidByOwner.set(m.owned_by, []);
      if (!vidByOwner.get(m.owned_by).includes(bare)) vidByOwner.get(m.owned_by).push(bare);
    }
    _ownedCache = { at: Date.now(), set, imgByOwner, vidByOwner };
  } catch {}
}


let _gwModelsCache = { at: 0, map: null };
async function refreshGatewayMediaModels() {
  if (process.env.MAGPIE_MEDIA_RELAY_SKIP_GW_MODELS === "1") return null;
  if (_gwModelsCache.map && Date.now() - _gwModelsCache.at < 10000) return _gwModelsCache.map;
  const base = gatewayBaseUrl();
  try {
    const r = await fetch(`${base}/v1/magpie/relay-models`, {
      proxy: false,
      signal: AbortSignal.timeout(4000),
      headers: { Accept: "application/json" },
    });
    if (!r.ok) return _gwModelsCache.map;
    const j = await r.json();
    if (!j || !Array.isArray(j.providers) || j.providers.length === 0) return _gwModelsCache.map;
    const map = new Map();
    for (const row of j.providers) {
      if (!row || typeof row.id !== "string" || !row.id) continue;
      map.set(row.id, row);
    }
    if (map.size === 0) return null;
    _gwModelsCache = { at: Date.now(), map };
    return map;
  } catch {
    return _gwModelsCache.map;
  }
}

function applyGatewayMediaModels(result, gwMap, data, pluginProviders) {
  const byId = new Map(result.map((p) => [p.id, p]));
  const ppByComputed = new Map();
  for (const pp of pluginProviders) {
    try {
      const cid = computePluginID(pp.id, data, _ownedCache.set);
      if (!ppByComputed.has(cid)) ppByComputed.set(cid, pp);
    } catch {}
  }
  const pickRec = (id) => data.providers.find((x) => x && x.id === id) || {};
  const mergeOne = (p, row) => {
    const pk = pickRec(row.id);
    p.off = row.off !== undefined ? !!row.off : !!pk.off;
    if (p.mediaRelay === undefined && pk.mediaRelay !== undefined) p.mediaRelay = pk.mediaRelay;
    if (!p.name && pk.name) p.name = pk.name;
    if (!p.icon && pk.icon) p.icon = pk.icon;
    if (!p.chat && pk.chat) p.chat = pk.chat;
    if (!p.responses && pk.responses) p.responses = pk.responses;
    if (!p.key && pk.key) p.key = pk.key;
    if (!p.account || !p.account.user) {
      if (pk.account && typeof pk.account === "object" && pk.account.user) {
        p.account = { ...(p.account || {}), user: pk.account.user, plan: p.account && p.account.plan || pk.account.plan || "" };
      }
    }
    p.__isAccount = !!row.account;
    const ki = Array.isArray(row.kindImage) ? row.kindImage.slice() : [];
    const kv = Array.isArray(row.kindVideo) ? row.kindVideo.slice() : [];
    p.__allImgs = Array.isArray(row.imageModels) ? row.imageModels.slice() : ki;
    p.__allVids = Array.isArray(row.videoModels) ? row.videoModels.slice() : kv;
    p.__kindModels = (kind) => (kind === "image" ? ki.slice() : kind === "video" ? kv.slice() : []);
    p.__availableCount = Number.isFinite(row.total) ? row.total : p.__availableCount;
    p.__fromGatewayModels = true;
  };

  for (const row of gwMap.values()) {
    let p = byId.get(row.id);
    if (!p) {
      const pk = pickRec(row.id);
      const pp = ppByComputed.get(row.id) || null;
      const l0 = (readLoginsSync() || []).find((l) => l && (l.agent === row.id || l.agent === "plugin:" + row.id));
      p = {
        ...pk,
        id: row.id,
        name: pk.name || (pp && pp.name) || row.id,
        icon: pk.icon || (pp && pp.icon) || "",
        off: row.off !== undefined ? !!row.off : !!pk.off,
        mediaRelay: pk.mediaRelay !== undefined ? pk.mediaRelay : p_mediaRelayOf(data, row.id),
        __isPlugin: !!pp,
        __ppId: (pp && pp.id) || "",
        account: pp
          ? { agent: "plugin", user: (l0 && l0.user) || pp.accountId || "", plan: (l0 && l0.plan) || "" }
          : { agent: row.id, user: (l0 && l0.user) || "", plan: (l0 && l0.plan) || "" },
      };
      result.push(p);
      byId.set(row.id, p);
    } else if (p.__isAccount && !p.__isPlugin) {
      const pp = ppByComputed.get(row.id);
      if (pp) {
        p.__isPlugin = true;
        p.__ppId = pp.id;
        if (!p.icon && pp.icon) p.icon = pp.icon;
      }
    }
    mergeOne(p, row);
  }
  for (const p of result) {
    if (!p.__fromGatewayModels && p.__isAccount && !gwMap.has(p.id)) p.__isAccount = false;
  }
}

function accountModelsFromLivePid(pid) {
  return _ownedCache.imgByOwner.get(pid) || [];
}

// Build catalog model objects for a plugin provider from its cached list.
function pluginCatalogModels(pp) {
  const out = [];
  for (const m of pp.models || []) {
    if (!m || !m.id) continue;
    const outputsSaid = m.outputsSaid === true;
    const outputs = Array.isArray(m.outputs) ? m.outputs : [];
    // pluginTalks: outputsSaid false -> true; else outputs contains text/image/video
    if (outputsSaid && !outputs.some((k) => k === "text" || k === "image" || k === "video")) {
      // decision models aren't chat entries, but keep non-decision media if provider has no Decide
      if (!m.decides || !pp.decide) {
        // outputs only audio etc. -> not in chat catalog, BUT pluginModels for media listing
        // uses Available() which is built from pluginCatalog (chat-capable models).
        // Keep behavior matching Go: skip pure audio/decision.
        continue;
      }
    }
    out.push({
      id: m.id,
      name: m.name || m.id,
      outputModalities: outputsSaid ? outputs : (m.outputs != null ? outputs : undefined),
      npm: m.npm || pp.npm || "",
      api: pp.api || "",
      image: !!m.image,
    });
  }
  return out;
}

function pluginProviderMediaModels(p, pp, avail) {
  const kinds = p.__modelKinds || {};
  const modelKindOf = (id) => kinds[`${p.id}/${id}`] || "";

  const imgs = [];
  const vids = [];
  const isGeminiPlugin = (m) => (m.npm || "") === "@ai-sdk/google" && !imagesAPI(m.id);

  for (const m of avail) {
    const k = modelKindOf(m.id);
    if (k && k !== "image") continue;
    const outputs = m.outputModalities;
    const openaiCompat = (m.npm || pp?.npm || "") === "@ai-sdk/openai-compatible";
    if (((drawsID(m.id) && imagesAPI(m.id)) || imagesOnly(outputs)) && openaiCompat || isGeminiPlugin(m) && (drawsID(m.id) || (Array.isArray(outputs) && outputs.includes("image")))) {
      if (!imgs.includes(m.id)) imgs.push(m.id);
    }
  }
  for (const m of avail) {
    if (Array.isArray(m.outputModalities) && m.outputModalities.includes("video")) {
      if (!vids.includes(m.id)) vids.push(m.id);
    }
  }
  // Also include modelKinds explicitly marked image/video that are kindable on this account
  const availIds = new Set(avail.map((m) => m.id));
  for (const [key, k] of Object.entries(kinds)) {
    const prefix = p.id + "/";
    if (!key.startsWith(prefix)) continue;
    const mid = key.slice(prefix.length);
    if (!mid || !availIds.has(mid)) continue;
    if (k === "image" && !imgs.includes(mid)) imgs.push(mid);
    if (k === "video" && !vids.includes(mid) && Array.isArray(avail.find((x) => x.id === mid)?.outputModalities)) {
      // VideomakersOf for plugins uses OutputModalities only (plus plan/minimax), keep to plugin rules
    }
  }
  return { imgs, vids };
}

function accountLabel(p, pp) {
  if (p.__isAccount !== true) return { name: p.name || "", icon: p.icon || "" };
  const a = p.account || {};
  let name = a.user || p.name || p.id;
  let icon = p.icon || "";
  if (pp) {
    name = pp.name || p.name || name;
    icon = pp.icon || icon;
  } else {
    const map = {
      workbuddy: ["WorkBuddy", "workbuddy-color"],
      "workbuddy-ai": ["WorkBuddy AI", "workbuddy-color"],
      claude: ["Claude", "claude-color"],
      codex: ["Codex", "codex-color"],
      gemini: ["Gemini", "gemini-color"],
      copilot: ["GitHub Copilot", "copilot-color"],
      cursor: ["Cursor CLI", "cursor"],
      kiro: ["Kiro", "kiro-color"],
      antigravity: ["Antigravity", "antigravity-color"],
      factory: ["Factory", "factory"],
      grok: ["Grok", "grok"],
    };
    if (map[a.agent]) { name = map[a.agent][0]; icon = map[a.agent][1]; }
    else if (!icon) icon = "generic";
  }
  return { name, icon };
}

function billingKind(p) {
  if (p.billing) return p.billing;
  if (p.__isAccount) return "plan";
  return "";
}

function disabledModels() {
  const s = readJsonSafe(paths().settings, {}) || {};
  return Array.isArray(s.disabledModels) ? s.disabledModels : [];
}

function modelDisabledByList(list, pid, mid) {
  if (!list.length) return false;
  const ref = `${pid}/${mid}`;
  for (const pat of list) {
    const p = String(pat || "").trim();
    if (!p) continue;
    if (p === ref || p === mid) return true;
    if (p.includes("*")) {
      const rx = new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i");
      if (rx.test(ref) || rx.test(mid)) return true;
    }
  }
  return false;
}

// Build provider.All() equivalent: own key providers + account providers.
export async function listAllProviders() {
  await Promise.all([refreshGatewayIndex(), refreshGatewayMediaModels()]);
  scanPassiveUsageLog(false);
  const data = loadProvidersFileSync();
  const settings = readJsonSafe(paths().settings, {}) || {};
  const modelKinds = settings.modelKinds && typeof settings.modelKinds === "object" ? settings.modelKinds : {};
  const disabled = disabledModels();
  const pluginProviders = readPluginProvidersSync();
  const logins = readLoginsSync();
  const authKeys = readPluginAuthKeysSync();

  const picks = {};
  const own = [];
  for (const p of data.providers) {
    if (hasEndpoint(p)) own.push(p);
    else if (p && p.id) picks[p.id] = p;
  }

  const result = [];
  for (const p of own) {
    const models = Array.isArray(p.models) ? p.models : [];
    const listOff = !!p.listOff; // key provider: ListsOff = ListOff
    const base = String(p.chat || p.responses || "").trim();
    // Available for key providers: exposed picks when listOff or picked; else models list from cache
    let avail = [];
    const liveFile = path.join(cacheRootDir(), "models", `${p.id}.json`);
    if (!listOff) {
      const live = readJsonSafe(liveFile, null);
      if (live && Array.isArray(live.models) && live.models.length) {
        avail = live.models.map((m) => ({
          id: m.id, name: m.name || m.id,
          outputModalities: m.outputModalities || m.OutputModalities || m.outputs,
          films: m.films || m.Films,
          draws: m.draws || m.Draws,
        }));
      } else {
        avail = models.map((id) => ({ id, name: id }));
      }
    }
    // Exposed (p.Models if non-empty else avail filtered)
    const exposed = models.length ? models.map((id) => {
      const f = avail.find((m) => m.id === id);
      return f || { id, name: id };
    }) : avail;
    // hasKindable: in Available OR in catalog LiveAll (here approximated by Models + avail + picks)
    const kindable = new Set([...avail.map((m) => m.id), ...models, ...exposed.map((m) => m.id)]);
    const kindModels = (kind) => {
      if (!base) return [];
      const out = [];
      for (const [k, v] of Object.entries(modelKinds)) {
        if (!k.startsWith(p.id + "/") || v !== kind) continue;
        const mid = k.slice(p.id.length + 1);
        if (mid && kindable.has(mid)) out.push(mid);
      }
      return out.sort();
    };

    // Drawers for key providers
    const imgSet = new Set();
    const imgs = [];
    for (const m of exposed) {
      const k = modelKinds[`${p.id}/${m.id}`];
      if (k && k !== "image") continue;
      const outs = m.outputModalities || [];
      if (imagesAPI(m.id) || drawsID(m.id) && (outs.length === 0 || outs.includes("image")) || imagesOnly(outs) || m.draws) {
        if (!imgSet.has(m.id)) { imgSet.add(m.id); imgs.push(m.id); }
      }
    }
    for (const mid of kindModels("image")) if (!imgSet.has(mid)) { imgSet.add(mid); imgs.push(mid); }

    const vidSet = new Set();
    const vids = [];
    for (const m of avail) {
      const k = modelKinds[`${p.id}/${m.id}`];
      if (k && k !== "video") continue;
      const outs = m.outputModalities || [];
      if (filmsID(m.id) || m.films || outs.includes("video") || (p.mediaAPI === "ark" && /seedance/i.test(m.id))) {
        if (!vidSet.has(m.id)) { vidSet.add(m.id); vids.push(m.id); }
      }
    }
    for (const mid of kindModels("video")) if (!vidSet.has(mid)) { vidSet.add(mid); vids.push(mid); }

    result.push({
      ...p,
      __isAccount: false,
      __kindModels: kindModels,
      __allImgs: imgs.filter((id) => !modelDisabledByList(disabled, p.id, id)),
      __allVids: vids.filter((id) => !modelDisabledByList(disabled, p.id, id)),
      __availableCount: (listOff ? exposed : avail).length,
    });
  }

  // Accounts: plugin-backed
  const claimedLoginHomes = new Set();
  const knownMagpieIds = new Set(result.map((p) => p.id));

  for (const pp of pluginProviders) {
    if (!Array.isArray(pp.methods) || pp.methods.length === 0) continue;
    const id = computePluginID(pp.id, data, _ownedCache.set);
    const byKey = new Map((pp.accounts || []).map((a) => [a.key, a]));

    // candidate keys from logins.json (agent == "plugin:" + pp.id) in order
    const candidateKeys = [];
    for (const l of logins) {
      if (l.agent === "plugin:" + pp.id && l.home && byKey.has(l.home) && !candidateKeys.includes(l.home)) {
        candidateKeys.push(l.home);
      }
    }
    // also plugin-auth.json keys not in logins yet
    for (const a of pp.accounts || []) {
      if (a.key && (authKeys.has(a.key)) && !candidateKeys.includes(a.key)) candidateKeys.push(a.key);
    }
    // if pp.accounts empty but authKeys has them
    for (const k of authKeys) {
      if ((k === pp.id || k.startsWith(pp.id + "#")) && !candidateKeys.includes(k)) candidateKeys.push(k);
    }
    if (candidateKeys.length === 0 && pp.signedIn && pp.accountId) {
      candidateKeys.push(pp.id);
    }
    if (candidateKeys.length === 0) continue;

    for (const ck of candidateKeys) claimedLoginHomes.add(ck);

    // Main provider in All() uses keys = [firstKey, ...other on keys]
    const onKeys = [candidateKeys[0], ...candidateKeys.slice(1).filter((k) => {
      const l = logins.find((x) => x.agent === "plugin:" + pp.id && x.home === k);
      return l ? l.on !== false : true;
    })];
    const catalog = pluginCatalogModels(pp);
    let listedSet = null;
    for (const k of onKeys) {
      const acct = byKey.get(k);
      const told = acct && !acct.fellBack && Array.isArray(acct.models) ? acct.models : null;
      if (told === null) { listedSet = null; break; }
      if (listedSet === null) listedSet = new Set();
      for (const m of told) listedSet.add(m);
    }
    const known = listedSet ? catalog.filter((m) => listedSet.has(m.id)) : catalog;
    const pk = picks[id] || {};
    const base = known.length ? known : catalog;
    // Listed = Available() (withAdded + ids rename ignored): Available is vendor list without Models filter
    const avail = base;
    const { imgs, vids } = pluginProviderMediaModels({ id, __modelKinds: modelKinds }, pp, avail);
    const total = avail.length;
    const firstL = logins.find((l) => l.agent === "plugin:" + pp.id && l.home === candidateKeys[0]);

    result.push({
      id,
      name: pk.name || pp.name || id,
      icon: pp.icon || "",
      off: !!pk.off,
      mediaRelay: pk.mediaRelay !== undefined ? pk.mediaRelay : (p_mediaRelayOf(data, id)),
      __isAccount: true,
      __isPlugin: true,
      __ppId: pp.id,
      __pluginKey: candidateKeys[0],
      account: {
        agent: "plugin",
        user: firstL?.user || byKey.get(candidateKeys[0])?.accountId || pp.accountId || "",
        plan: firstL?.plan || byKey.get(candidateKeys[0])?.plan || "",
      },
      __allImgs: imgs,
      __allVids: vids,
      __availableCount: total,
      __poolIds: candidateKeys,
    });
    // Also track secondary accounts for internal pool use? Go's provider.All() only has main ID.
    // Keep main ID only (matches Go contract).
  }

  // Builtin (non-plugin) accounts in logins.json that are not retired and not shadowed by a plugin provider
  const builtinLogins = logins.filter((l) => l.agent && !String(l.agent).startsWith("plugin:") && l.home !== undefined);
  // Group by agent, first active login wins for main provider
  const byAgent = new Map();
  for (const l of builtinLogins) {
    if (RETIRED_BUILTINS.has(l.agent)) continue;
    if (!BUILTIN_ACCOUNT_IDS.includes(l.agent)) continue;
    if (!byAgent.has(l.agent)) byAgent.set(l.agent, []);
    byAgent.get(l.agent).push(l);
  }
  for (const [agent, ls] of byAgent) {
    if (knownMagpieIds.has(agent)) continue;
    const pk = picks[agent] || {};
    const l0 = ls[0];
    const homeCache = path.join(cacheRootDir(), "models", `${agent}.json`);
    const live = readJsonSafe(homeCache, null);
    let avail = [];
    if (live && Array.isArray(live.models)) avail = live.models.map((m) => ({ id: m.id, name: m.name || m.id, outputModalities: m.outputModalities || m.outputs }));
    // fallback: accountModels[home]
    const am = pk.accountModels && pk.accountModels[l0.id];
    if (!avail.length && Array.isArray(am)) avail = am.map((id) => ({ id, name: id }));

    let imgs = [], vids = [];
    const amKeys = pk.accountModels || {};
    const amAll = Object.values(amKeys).flat();
    // for builtin accounts with configured media (rare), use DrawsID/imagesAPI over union of known models + amAll
    const allIds = [...new Set([...avail.map((m) => m.id), ...amAll])];
    for (const mid of allIds) {
      if (imagesAPI(mid) || (drawsID(mid) && !mid.includes("chat"))) imgs.push(mid);
      if (filmsID(mid) || /video|sora|seedance|kling|hailuo/i.test(mid)) vids.push(mid);
    }
    imgs = imgs.filter((id) => !modelDisabledByList(disabled, agent, id));
    vids = vids.filter((id) => !modelDisabledByList(disabled, agent, id));
    result.push({
      id: agent,
      name: pk.name || agent,
      icon: pk.icon || "",
      off: pk.off !== undefined ? !!pk.off : l0.on === false,
      mediaRelay: pk.mediaRelay !== undefined ? pk.mediaRelay : p_mediaRelayOf(data, agent),
      __isAccount: true,
      __isPlugin: false,
      __pluginKey: l0.home || "",
      account: { agent, user: l0.user || "", plan: l0.plan || "" },
      __allImgs: imgs,
      __allVids: vids,
      __availableCount: avail.length || allIds.length,
    });
  }

  const gwMediaMap = await refreshGatewayMediaModels();
  if (gwMediaMap) applyGatewayMediaModels(result, gwMediaMap, data, pluginProviders);

  // ordering by data.order if present
  const order = Array.isArray(data.order) ? data.order : [];
  if (order.length) {
    const pos = new Map(order.map((id, i) => [id, i]));
    result.sort((a, b) => {
      const ia = pos.has(a.id) ? pos.get(a.id) : Number.MAX_SAFE_INTEGER;
      const ib = pos.has(b.id) ? pos.get(b.id) : Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }

  for (const p of result) {
    p.__billingKind = billingKind(p);
    const lbl = accountLabel(p, p.__isPlugin ? pluginProviders.find((x) => x.id === p.__ppId && computePluginID(x.id, data, _ownedCache.set) === p.id) || pluginProviders.find((x) => x.id === p.__ppId) : null);
    p.__labelName = lbl.name;
    p.__labelIcon = lbl.icon;
  }
  return result;
}

function osHome() {
  return process.env.USERPROFILE || process.env.HOME || "";
}

function p_mediaRelayOf(data, id) {
  for (const p of data.providers) if (p && p.id === id && !hasEndpoint(p) && p.mediaRelay !== undefined) return p.mediaRelay;
  return undefined;
}

export function relayChannelsFrom(all) {
  const out = [];
  for (const p of all) {
    if (!relayOwned(p)) continue;
    const isAcc = !!p.__isAccount;
    const rawI = isAcc ? p.__allImgs : (p.__kindModels ? p.__kindModels("image") : []);
    const rawV = isAcc ? p.__allVids : (p.__kindModels ? p.__kindModels("video") : []);
    // For accounts, union __allImgs with __kindModels isn't needed (MarksKinds false for accounts)
    const ch = {
      id: p.id,
      name: p.name || "",
      baseURL: isAcc ? "" : (p.chat || p.responses || ""),
      hasKey: !!(p.key || (Array.isArray(p.keys) && p.keys.length)),
      mediaAPI: p.mediaAPI || "",
      imageModels: isAcc ? filterUsableModels(p.id, rawI) : rawI,
      videoModels: isAcc ? filterUsableModels(p.id, rawV) : rawV,
      off: !!p.off,
    };
    if (p.offUntil) ch.offUntil = p.offUntil;
    if (p.icon) ch.icon = p.icon;
    if (isAcc) {
      ch.account = true;
      if (p.account?.user) ch.user = p.account.user;
      if (p.__isPlugin) ch.plugin = p.__ppId || "";
      if (p.account?.agent) ch.agent = p.account.agent;
      if (p.account?.plan) ch.plan = p.account.plan;
      if (p.__labelIcon) ch.icon = p.__labelIcon;
      if (p.__billingKind) ch.billingKind = p.__billingKind;
      if (p.mediaRelay && p.mediaRelay.shared) ch.shared = true;
    } else if (p.key) {
      ch.masked = maskKey(p.key);
    }
    if (p.mediaRelay && typeof p.mediaRelay === "object") {
      const m = p.mediaRelay;
      if (m.note) ch.note = m.note;
      if (m.priority) ch.priority = m.priority;
      if (m.weight) ch.weight = m.weight;
      if (m.timeoutSeconds) ch.timeoutSeconds = m.timeoutSeconds;
    }
    if (ch.imageModels.length === 0 && ch.videoModels.length === 0) continue;
    out.push(ch);
  }
  return out;
}

export function movableAccountsFrom(all) {
  const out = [];
  for (const p of all) {
    if (!p.__isAccount || relayOwned(p)) continue;
    const imgs = filterUsableModels(p.id, p.__allImgs || []);
    const vids = filterUsableModels(p.id, p.__allVids || []);
    if (imgs.length === 0 && vids.length === 0) continue;
    const o = {
      id: p.id,
      name: p.__labelName || p.name || p.id,
      icon: p.__labelIcon || "",
      plan: p.account?.plan || "",
      imageN: imgs.length,
      videoN: vids.length,
    };
    if (imgs.length) o.imageIDs = imgs;
    if (vids.length) o.videoIDs = vids;
    out.push(o);
  }
  return out;
}

export function relayAccountsFrom(all) {
  const out = [];
  for (const p of all) {
    if (!p.__isAccount) continue;
    const rawI = p.__allImgs || [], rawV = p.__allVids || [];
    const imgs = filterUsableModels(p.id, rawI);
    const vids = filterUsableModels(p.id, rawV);
    if (imgs.length === 0 && vids.length === 0) continue;
    const a = {
      id: p.id,
      name: p.__labelName || p.name || "",
      inRelay: relayOwned(p),
      shared: !!(p.mediaRelay && p.mediaRelay.shared),
      hasImage: imgs.length > 0,
      hasVideo: vids.length > 0,
      modelsCount: p.__availableCount || 0,
    };
    if (p.__labelIcon) a.icon = p.__labelIcon;
    if (p.account?.agent) a.agent = p.account.agent;
    if (p.account?.user) a.user = p.account.user;
    if (p.account?.plan) a.plan = p.account.plan;
    if (p.__isPlugin) a.plugin = p.__ppId || "";
    if (p.off) a.off = true;
    if (p.__billingKind) a.billingKind = p.__billingKind;
    if (imgs.length) a.imageIds = imgs;
    if (vids.length) a.videoIds = vids;
    out.push(a);
  }
  return out;
}

function looksLikeMediaID(id, name) {
  const s = ((id || "") + " " + (name || "")).toLowerCase();
  return ["image", "draw", "dall", "flux", "sora", "video", "seedream", "doubao", "dreamina", "jimeng", "kling", "hailuo", "minimax", "silicon", "volc", "ark", "fal", "replicate", "openrouter", "pollinations"].some((w) => s.includes(w));
}

function cleanPluginLabel(n) {
  const parts = String(n || "").trim().split("/");
  let s = parts[parts.length - 1] || "";
  if (s.startsWith("@")) s = s.slice(1);
  for (const pre of ["magpie-plugin-", "magpie-", "opencode-"]) {
    if (s.startsWith(pre)) { s = s.slice(pre.length); break; }
  }
  for (const suf of ["-auth", "-plugin"]) {
    if (s.endsWith(suf)) s = s.slice(0, -suf.length);
  }
  return s.replace(/-/g, " ").split(/\s+/).filter(Boolean).map((w) => (w[0] >= "a" && w[0] <= "z" ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function relayPluginsFrom(all) {
  const data = loadProvidersFileSync();
  const list = readPluginsListSync();
  const cached = readPluginProvidersSync();
  const byId = new Map(all.map((p) => [p.id, p]));
  const liveOwned = _ownedCache.set;
  const out = [];
  let skipped = 0;

  for (const e of list) {
    const mine = cached.filter((pp) => pp.spec === e.spec && Array.isArray(pp.methods) && pp.methods.length > 0);
    if (mine.length === 0) { skipped++; continue; }
    const iconOwn = installedPluginOwn(e.spec);
    // plugin.InstalledIcon only returns file: icons for GUI? It returns magpie.icon from package.json
    let icon = iconOwn.icon || "";
    // Also fall back to pp.icon if data:image or https
    if (!icon) {
      const p0 = mine.find((x) => x.icon);
      if (p0 && /^(data:image\/|https:\/\/)/.test(p0.icon)) icon = p0.icon;
    }
    const r = { spec: e.spec, name: "", icon, providers: [] };
    if (e.off) r.off = true;

    for (const pp of mine) {
      const id = computePluginID(pp.id, data, liveOwned);
      const p = byId.get(id);
      const sub = {
        pid: pp.id, id,
        name: pp.name || p?.name || pp.id,
        signedIn: !!pp.signedIn,
        inRelay: p ? relayOwned(p) : false,
        shared: !!(p && p.mediaRelay && p.mediaRelay.shared),
        imageOk: false, hasImage: false, hasVideo: false,
        videoOk: false, imageCount: 0, videoCount: 0,
        looksMedia: false,
      };
      if (pp.icon) sub.icon = pp.icon;
      if (pp.keysUrl) sub.keysUrl = pp.keysUrl;
      if (Array.isArray(pp.methods) && pp.methods.length) sub.methods = pp.methods;
      if (p) {
        if (p.__isAccount) sub.signedIn = true;
        if (p.__isAccount) {
          if (p.account?.user) sub.user = p.account.user;
          if (p.account?.plan) sub.plan = p.account.plan;
          if (p.account?.agent) sub.agent = p.account.agent;
          const rawI = p.__allImgs || [], rawV = p.__allVids || [];
          const imgs = filterUsableModels(p.id, rawI);
          const vids = filterUsableModels(p.id, rawV);
          sub.imageCount = imgs.length;
          sub.videoCount = vids.length;
          sub.hasImage = imgs.length > 0;
          sub.hasVideo = vids.length > 0;
          sub.imageOk = sub.hasImage;
          sub.videoOk = sub.hasVideo;
          const codes = [];
          if (rawI.length > 0 && imgs.length === 0) codes.push("no-image");
          if (rawV.length > 0 && vids.length === 0) codes.push("no-video");
          if (codes.length) sub.capsReason = codes.join(",");
        }
        if (p.off) sub.off = true;
        if (p.__billingKind) sub.billingKind = p.__billingKind;
        if (!sub.icon && p.__labelIcon) sub.icon = p.__labelIcon;
      }
      sub.looksMedia = sub.signedIn ? (sub.hasImage || sub.hasVideo) : looksLikeMediaID(sub.pid, sub.name);
      r.providers.push(sub);
    }

    const ownName = iconOwn.name;
    // pluginLabelName in Go uses plugin.Name(spec) (package slug); cleanPluginLabel applied at Title fallback
    const fallbackLabel = ownName || cleanPluginLabel(specPackageName(e.spec));
    const names = r.providers.filter((s) => s.signedIn && s.name).map((s) => s.name);
    if (names.length > 0) {
      r.title = names[0];
      if (r.providers.length > 1) r.title = `${names[0]} 等 ${r.providers.length} 个账号`;
    } else {
      r.title = cleanPluginLabel(specPackageName(e.spec));
      if (!r.title) r.title = fallbackLabel;
    }
    if (!icon && r.providers[0]?.icon) r.icon = r.providers[0].icon;
    out.push(r);
  }
  return { plugins: out, skippedNonProvider: skipped };
}

function findProviderRecord(data, id) {
  const q = String(id || "").trim().toLowerCase();
  for (const p of data.providers) if (p.id && String(p.id).toLowerCase() === q) return { p, idx: data.providers.indexOf(p) };
  for (const p of data.providers) if (p.name && String(p.name).toLowerCase() === q) return { p, idx: data.providers.indexOf(p) };
  return null;
}

function makePicksEntry(p, existing) {
  // accountSettings() copies only specific fields to picks; build a minimal valid pick entry
  const out = existing && typeof existing === "object" ? { ...existing } : { id: p.id };
  out.id = p.id;
  if (p.name) out.name = p.name; else if (!out.name) out.name = "";
  if (p.mediaRelay !== undefined && p.mediaRelay !== null) out.mediaRelay = p.mediaRelay;
  else delete out.mediaRelay;
  return out;
}

export async function setRelayMembership(id, inRelay, shared) {
  const all = await listAllProviders();
  const p = all.find((x) => x.id === String(id || "").trim());
  if (!p || !p.__isAccount) throw new Error("only a signed-in account moves between the relay and the Providers page");
  const wantShared = !!(inRelay && shared);
  const curRelay = relayOwned(p);
  const curShared = !!(p.mediaRelay && p.mediaRelay.shared);
  if (curRelay && p.mediaRelay && inRelay && curShared === wantShared) return;
  if (!curRelay && !inRelay) return;

  if (inRelay) {
    const imgs = filterUsableModels(p.id, p.__allImgs || []);
    const vids = filterUsableModels(p.id, p.__allVids || []);
    if (imgs.length === 0 && vids.length === 0) {
      throw new Error("this account lists no image or video models, so it cannot be moved into the media relay");
    }
  }

  await mutateProvidersFileSync((data) => {
    const found = findProviderRecord(data, p.id);
    if (inRelay) {
      const prof = p.mediaRelay && typeof p.mediaRelay === "object" ? { ...p.mediaRelay } : {};
      if (wantShared) prof.shared = true; else delete prof.shared;
      if (found) {
        const rec = { ...found.p };
        rec.mediaRelay = prof;
        if (rec.off !== undefined && found.p.chat === undefined && found.p.responses === undefined) {
          // account pick entries can keep their fields
        }
        rec.edited = new Date().toISOString();
        data.providers[found.idx] = rec;
      } else {
        data.providers.push({
          id: p.id,
          name: p.name || "",
          mediaRelay: prof,
          edited: new Date().toISOString(),
        });
      }
    } else {
      // out: remove mediaRelay from pick entry; if entry became pure empty marker with no meaningful settings, still keep to be safe
      if (found) {
        const rec = { ...found.p };
        delete rec.mediaRelay;
        rec.edited = new Date().toISOString();
        // If rec has nothing but id/name/key/masked/edited/routing etc. left and originally existed only for relay, removing mediaRelay is enough.
        data.providers[found.idx] = rec;
      }
    }
  });

  if (!inRelay) {
    await mutateSettingsFileSync((s) => {
      if (s.modelKinds && typeof s.modelKinds === "object") {
        for (const k of Object.keys(s.modelKinds)) {
          if (k.startsWith(p.id + "/")) delete s.modelKinds[k];
        }
      }
    });
  }
  syncRelayGroupsSync();
}

function slugFreeID(base, taken) {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

export async function saveRelayChannel(input) {
  const name = String(input.name || "").trim();
  if (!name) throw new Error("a channel needs a name");
  const base = String(input.baseURL || "").trim().replace(/\/+$/, "");
  const low = base.toLowerCase();
  if (!low.startsWith("http://") && !low.startsWith("https://")) throw new Error("base URL must start with http:// or https://");
  const api = relayMediaAPI(input.protocol);
  if (!api.ok) throw new Error(`protocol ${JSON.stringify(String(input.protocol || "").trim())} is not one the gateway serves: pick openai_media or ark_media`);

  const cleanList = (arr) => {
    const out = [];
    for (const x of Array.isArray(arr) ? arr : []) {
      const s = String(x || "").trim();
      if (s && !out.includes(s)) out.push(s);
    }
    return out;
  };
  const images = cleanList(input.imageModels);
  const videos = cleanList(input.videoModels);
  if (images.length === 0 && videos.length === 0) throw new Error("a channel needs at least one image or video model");
  for (const m of images) {
    if (videos.includes(m)) throw new Error(`model ${JSON.stringify(m)} is listed as both image and video`);
  }
  const models = [...images, ...videos];
  const profile = normalizeMediaProfile({
    note: String(input.note || "").trim(),
    priority: Number.isInteger(input.priority) ? input.priority : 0,
    weight: Number.isInteger(input.weight) ? input.weight : 0,
    timeoutSeconds: Number.isInteger(input.timeoutSeconds) ? input.timeoutSeconds : 0,
    shared: false,
  });
  const key = String(input.key || "").trim();
  const idIn = String(input.id || "").trim();
  let savedId = idIn;
  let oldKinds = { img: [], vid: [] };

  if (idIn) {
    const all = await listAllProviders();
    const old = all.find((x) => x.id === idIn || x.id.toLowerCase() === idIn.toLowerCase());
    if (!old || !relayOwned(old)) throw new Error("not a media relay channel");
    if (old.__isAccount) throw new Error("a signed-in account is edited on its own page: its models and sign-in are its own");
    savedId = old.id;
    oldKinds = { img: old.__kindModels("image"), vid: old.__kindModels("video") };
    await mutateProvidersFileSync((data) => {
      const found = findProviderRecord(data, savedId);
      if (!found) throw new Error(`no provider ${savedId}`);
      const q = { ...found.p };
      q.name = name;
      q.chat = cleanChatBase(base);
      if (key) q.key = key;
      if (api.val) q.mediaAPI = api.val; else delete q.mediaAPI;
      q.models = models.slice();
      q.unlisted = true;
      q.listOff = true;
      q.mediaRelay = profile;
      q.edited = new Date().toISOString();
      data.providers[found.idx] = q;
    });
  } else {
    await mutateProvidersFileSync((data) => {
      // duplicate key + host check
      const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return ""; } };
      const nh = hostOf(base);
      for (const p of data.providers) {
        if (!hasEndpoint(p)) continue;
        const hosts = [p.chat, p.responses, p.anthropic, p.gemini].filter(Boolean).map(hostOf);
        if (hosts.includes(nh) && ((p.key || "") === key)) {
          throw new Error(`${p.name || p.id} is already added with that key (${p.id}); magpie provider key ${p.id} <key> changes its key`);
        }
      }
      const slugPart = slug(name) || "relay";
      const taken = new Set(data.providers.map((p) => p.id).filter(Boolean));
      // builtin account IDs reserved
      for (const b of BUILTIN_ACCOUNT_IDS) taken.add(b);
      const newID = slugFreeID("mr-" + slugPart, taken);
      const existingNames = new Set(data.providers.map((p) => String(p.name || "").toLowerCase()).filter(Boolean));
      let finalName = name;
      let n = 2;
      while (existingNames.has(finalName.toLowerCase())) finalName = `${name} ${n++}`;
      savedId = newID;
      const rec = {
        id: newID,
        name: finalName,
        chat: cleanChatBase(base),
        mediaAPI: api.val || undefined,
        listOff: true,
        models: models.slice(),
        unlisted: true,
        mediaRelay: profile,
        edited: new Date().toISOString(),
      };
      if (key) rec.key = key;
      if (rec.mediaAPI === undefined) delete rec.mediaAPI;
      data.providers.push(rec);
      // Key requirement check (matches Go: public URLs need key)
      if (!key && !keyOptionalForBase(base)) {
        throw new Error(`${finalName} needs an API key`);
      }
    });
  }

  // write modelKinds for savedId
  await mutateSettingsFileSync((s) => {
    if (!s.modelKinds || typeof s.modelKinds !== "object") s.modelKinds = {};
    for (const m of images) s.modelKinds[`${savedId}/${m}`] = "image";
    for (const m of videos) s.modelKinds[`${savedId}/${m}`] = "video";
    for (const m of [...oldKinds.img, ...oldKinds.vid]) {
      if (!models.includes(m)) delete s.modelKinds[`${savedId}/${m}`];
    }
  });
  syncRelayGroupsSync();
  return savedId;
}

function cleanChatBase(base) {
  let b = String(base || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[^/]+$/i.test(b)) b = b; // keep as given
  b = b.replace(/\/(chat\/completions|responses)$/i, "").replace(/\/+$/, "");
  return b;
}

function keyOptionalForBase(base) {
  try {
    const h = new URL(base).hostname.toLowerCase();
    if (h === "localhost" || h.startsWith("127.") || h.startsWith("0.0.0.0") || h.endsWith(".local") || h === "::1" || h === "[::1]") return true;
    if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
    const m = h.match(/^172\.(\d+)\./);
    if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
    const c = h.match(/^100\.(\d+)\./);
    if (c && Number(c[1]) >= 64 && Number(c[1]) <= 127) return true;
    return false;
  } catch { return false; }
}

export async function deleteRelayChannel(id) {
  const all = await listAllProviders();
  const p = all.find((x) => x.id === String(id || "").trim());
  if (!p || !relayOwned(p)) throw new Error("no such relay channel");
  await mutateProvidersFileSync((data) => {
    const idx = data.providers.findIndex((x) => x.id === p.id);
    if (idx < 0) return;
    const rec = data.providers[idx];
    if (!hasEndpoint(rec) || p.__isAccount) {
      // account: just remove mediaRelay
      const q = { ...rec };
      delete q.mediaRelay;
      q.edited = new Date().toISOString();
      data.providers[idx] = q;
    } else {
      // key channel created by relay: remove provider row
      data.providers.splice(idx, 1);
      if (Array.isArray(data.order)) data.order = data.order.filter((x) => x !== p.id);
    }
  });
  await mutateSettingsFileSync((s) => {
    if (s.modelKinds && typeof s.modelKinds === "object") {
      for (const k of Object.keys(s.modelKinds)) if (k.startsWith(p.id + "/")) delete s.modelKinds[k];
    }
  });
  // Clean relay-owned groups mentioning this provider
  cleanOrphanRelayGroupsSync();
}

export async function setChannelPriority(id, priority, weight, timeoutSeconds) {
  const pid = String(id || "").trim();
  await mutateProvidersFileSync((data) => {
    const found = findProviderRecord(data, pid);
    const allRelay = pid.startsWith("mr-") || (found && relayOwned(found.p));
    if (!found && !allRelay) throw new Error("no such relay channel");
    if (found) {
      const prof = found.p.mediaRelay && typeof found.p.mediaRelay === "object" ? { ...found.p.mediaRelay } : {};
      prof.priority = Number.isInteger(priority) ? priority : 0;
      prof.weight = Math.max(0, Number.isInteger(weight) ? weight : 0);
      if (Number.isInteger(timeoutSeconds) && timeoutSeconds > 0) prof.timeoutSeconds = Math.min(3600, timeoutSeconds);
      const norm = normalizeMediaProfile(prof);
      found.p.mediaRelay = norm;
      found.p.edited = new Date().toISOString();
      data.providers[found.idx] = found.p;
    }
  });
  syncRelayGroupsSync();
}

export function syncRelayGroupsSync() {
  try {
    const data = loadProvidersFileSync();
    const settings = readJsonSafe(paths().settings, {}) || {};
    const modelKinds = settings.modelKinds || {};
    // Collect relay-owned providers and their KindModels (same as Go SyncRelayGroups)
    const relayIds = new Set();
    const profile = {};
    const byModel = new Map();
    const pidOrder = new Map();

    // Also include account-based relay channels' current image/video models for pooling
    const rawRelayIds = [];
    for (const p of data.providers) {
      if (!p.id) continue;
      if (relayOwned(p)) { relayIds.add(p.id); rawRelayIds.push(p.id); profile[p.id] = p.mediaRelay || {}; }
    }

    // Use KindModels for key channels (matches Go) AND explicit modelKinds for all relay IDs
    for (const pid of rawRelayIds) {
      pidOrder.set(pid, rawRelayIds.indexOf(pid));
      for (const [k, v] of Object.entries(modelKinds)) {
        if (!k.startsWith(pid + "/")) continue;
        if (v !== "image" && v !== "video") continue;
        const model = k.slice(pid.length + 1);
        if (!model) continue;
        if (!byModel.has(model)) byModel.set(model, []);
        const arr = byModel.get(model);
        const ref = `${pid}/${model}`;
        if (!arr.includes(ref)) arr.push(ref);
      }
    }

    const ownedNote = (g) => {
      if (!g || g.note !== "media-relay" || !Array.isArray(g.members) || !g.members.length) return false;
      if (Array.isArray(g.match) && g.match.length > 0) return false;
      return g.members.every((m) => {
        const pid = String(m || "").split("/")[0];
        return relayIds.has(pid);
      });
    };

    let groups = Array.isArray(data.groups) ? data.groups.slice() : [];
    const want = new Map();
    for (const [model, refs] of byModel) {
      if (refs.length < 2) continue;
      const id = groupSlug(model);
      if (!id) continue;
      const sorted = refs.slice().sort((a, b) => {
        const pa = a.split("/")[0], pb = b.split("/")[0];
        const x = profile[pa] || {}, y = profile[pb] || {};
        return ((y.priority || 0) - (x.priority || 0)) || ((y.weight || 0) - (x.weight || 0));
      });
      const g = { id, name: model, members: sorted, note: "media-relay", routing: "order" };
      const weights = {};
      let weighted = false;
      for (const m of sorted) {
        const pid = m.split("/")[0];
        const w = Number(profile[pid]?.weight) || 0;
        if (w > 1) { weights[m] = Math.min(w, 100); weighted = true; }
      }
      if (weighted) { g.routing = "weight"; g.weights = weights; }
      want.set(id, g);
    }

    const next = [];
    for (const g of groups) {
      if (!ownedNote(g)) { next.push(g); continue; }
      if (!want.has(g.id)) continue;
      next.push(null); // placeholder replaced in id order below
    }
    // Rebuild preserving positions of kept owned groups and appending new ones
    const usedIds = new Set();
    const finalGroups = [];
    for (const g of groups) {
      if (!ownedNote(g)) { finalGroups.push(g); continue; }
      const w = want.get(g.id);
      if (!w) continue;
      if (usedIds.has(w.id)) continue;
      const merged = { ...w };
      if (g.disabled) merged.disabled = g.disabled;
      if (g.pinned) merged.pinned = g.pinned;
      if (g.first) merged.first = g.first;
      if (g.routedAt && g.routing === g.routedAtRouting) merged.routedAt = g.routedAt;
      usedIds.add(w.id);
      finalGroups.push(merged);
    }
    for (const [id, g] of want) {
      if (usedIds.has(id)) continue;
      // never overwrite user's own group of same id
      if (groups.some((x) => x.id === id && !ownedNote(x))) continue;
      usedIds.add(id);
      finalGroups.push(g);
    }

    if (JSON.stringify(finalGroups) !== JSON.stringify(data.groups || [])) {
      mutateProvidersFileSync((d) => { d.groups = finalGroups; });
    }
  } catch (e) {
    console.error("[media-relay] syncRelayGroups error:", e?.message || e);
  }
}

function cleanOrphanRelayGroupsSync() {
  try {
    mutateProvidersFileSync((d) => {
      const existingIds = new Set(d.providers.map((p) => p.id).filter(Boolean));
      d.groups = (Array.isArray(d.groups) ? d.groups : []).filter((g) => {
        if (!g || g.note !== "media-relay") return true;
        const ms = Array.isArray(g.members) ? g.members : [];
        return ms.length > 0 && ms.every((m) => existingIds.has(String(m).split("/")[0]));
      });
    });
  } catch {}
}

// Host's GET /api/providers response shape that client.js consumes:
// client.js uses providers?.gateway (url), and refreshes it after move/on/off.
export async function hostProvidersMirror() {
  const all = await listAllProviders();
  const base = gatewayBaseUrl();
  return {
    gateway: { url: base, running: true, models: [] },
    providers: all.filter((p) => !relayExclusive(p)).map((p) => ({
      id: p.id,
      name: p.__labelName || p.name || p.id,
      icon: p.__labelIcon || p.icon || "",
      off: !!p.off,
      ready: true,
      ...(p.__ppId ? { plugin: { pid: p.__ppId, name: p.name || p.id } } : {}),
    })),
    relayChannels: all.filter((p) => relayOwned(p)).length,
  };
}

export async function setProviderOffSync(id, off) {
  // Account providers off lives in picks entry; key provider off in its row.
  await mutateProvidersFileSync((data) => {
    const found = findProviderRecord(data, id);
    if (found) {
      const q = { ...found.p, off: !!off, edited: new Date().toISOString() };
      if (!off) delete q.offUntil;
      data.providers[found.idx] = q;
    } else {
      data.providers.push({ id: String(id).trim(), off: !!off, edited: new Date().toISOString() });
    }
  });
  return hostProvidersMirror();
}
