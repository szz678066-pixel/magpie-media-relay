// Model classification helpers ported from internal/catalog and internal/gateway.

export function filmsID(id) {
  return String(id || "").toLowerCase().includes("sora");
}

export function namesVideo(id) {
  const words = String(id || "").toLowerCase().split(/[^a-z0-9]+/);
  return words.some((w) => w === "video" || w === "t2v" || w === "i2v");
}

export function drawsID(id) {
  const s = String(id || "").toLowerCase();
  if (filmsID(s) || namesVideo(s)) return false;
  return ["image", "imagen", "imagine", "dall-e", "flux", "seedream", "cogview", "stable-diffusion", "sdxl", "wanx", "kolors", "hidream", "banana", "sensenova-u1"].some((w) => s.includes(w));
}

export function bareID(id) {
  const s = String(id || "");
  const i = s.lastIndexOf("/");
  return i >= 0 ? s.slice(i + 1) : s;
}

export function imagesAPI(id) {
  const s = String(id || "").toLowerCase();
  if (filmsID(s) || namesVideo(s)) return false;
  const m = bareID(s);
  if (m === "z-image" || m.startsWith("z-image-")) return true;
  return ["gpt-image", "chatgpt-image", "dall-e", "imagen", "imagine", "muse-image", "qwen-image", "wanx", "wan2", "seedream", "cogview", "flux", "stable-diffusion", "sdxl", "kolors", "hidream", "sensenova-u1", "hy-image", "h3-image"].some((w) => s.includes(w));
}

export function hasVideoWord(lid) {
  const s = String(lid || "").toLowerCase();
  return ["video", "t2v", "i2v", "kling", "vidu", "hailuo", "veo-", "wan2", "cogvideo", "mochi"].some((w) => s.includes(w));
}

export function imagesOnly(outputs) {
  return Array.isArray(outputs) && outputs.includes("image") && !outputs.includes("text");
}

export function slug(name) {
  const s = String(name || "");
  let out = "";
  let pending = false;
  for (const ch of s.toLowerCase()) {
    const ok = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9");
    if (ok) {
      if (pending && out) out += "-";
      pending = false;
      out += ch;
    } else if (out) {
      pending = true;
    }
  }
  return out;
}

// GroupSlug (provider/group.go): keeps '.', unlike Slug.
export function groupSlug(name) {
  const s = String(name || "").toLowerCase();
  const parts = s.split(/[^a-z0-9.]+/).filter(Boolean);
  return parts.join("-").replace(/^[.-]+|[.-]+$/g, "");
}

export function maskKey(key) {
  const s = String(key || "");
  if (!s) return "";
  if (s.length <= 8) return "•".repeat(s.length);
  return s.slice(0, 4) + "…" + s.slice(-4);
}
