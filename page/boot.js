// 带路页：宿主页面框架是 sandbox="allow-scripts"（connect-src 'none'），
// 唯一允许的联网动作是导航到插件自己的本地服务。跳过去之后就是普通
// http://127.0.0.1:<port> 文档，可以自由 fetch 同源 /api/mr/*。
(async () => {
  const DEFAULT_PORT = 3481;
  const said = document.getElementById("said");
  const titleEl = document.getElementById("title");

  let port = DEFAULT_PORT;
  let theme = "";
  let lang = "";
  let tokens = null;
  let service = "";

  try {
    const t = await window.magpie?.ready;
    if (t) {
      theme = "light";
      if (typeof t.lang === "string") lang = t.lang;
      if (t.tokens && typeof t.tokens === "object") tokens = t.tokens;
    }
  } catch {}

  try {
    if (typeof window.magpie?.service === "string" && /^https?:\/\//.test(window.magpie.service)) {
      service = window.magpie.service;
    }
  } catch {}

  try {
    const o = await window.magpie?.options?.get?.();
    const n = Number(o?.port);
    if (Number.isInteger(n) && n > 1024 && n < 65536) port = n;
  } catch {}

  const ZH_LANGS = ["zh", "zh-TW"];
  const isZh = ZH_LANGS.some((l) => lang === l || lang.startsWith(l + "-"));
  if (titleEl) titleEl.textContent = isZh ? "影音中转" : "Media Relay";
  if (said) {
    said.textContent = isZh ? "正在连接到本地影音中转服务…" : "Connecting to local Media Relay service…";
  }

  function armTimeout(p) {
    setTimeout(function () {
      const el = document.getElementById("said");
      if (!el) return;
      el.textContent = (isZh
        ? "本地影音中转服务尚未响应（127.0.0.1:" + p + "）"
        : "Local Media Relay service is not responding (127.0.0.1:" + p + ")");
      if (document.getElementById("boot-retry")) return;
      const btn = document.createElement("button");
      btn.id = "boot-retry";
      btn.type = "button";
      btn.textContent = isZh ? "重试" : "Retry";
      btn.addEventListener("click", function () { location.reload(); });
      el.parentNode.appendChild(document.createElement("br"));
      el.parentNode.appendChild(btn);
    }, 6000);
  }

  const q = new URLSearchParams();
  if (theme) q.set("theme", theme);
  if (lang) q.set("lang", lang);
  if (tokens) {
    const slim = {};
    for (const [k, v] of Object.entries(tokens)) {
      const s = String(v ?? "").trim();
      if (s) slim[k] = s;
    }
    if (Object.keys(slim).length) {
      try { q.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim))))); } catch {}
    }
  }

  armTimeout(port);
  const qs = q.toString();
  if (service) {
    location.replace(service + (service.includes("?") ? "&" : "?") + qs);
  } else {
    location.replace(`http://127.0.0.1:${port}/?${qs}`);
  }
})();
