import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cliPath } from "./config.mjs";
import { readPluginProvidersSync, paths } from "./providers.mjs";

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;
const stripAnsi = (s) => String(s || "").replace(ANSI_RE, "");

function cleanEnv() {
  const env = { ...process.env };
  // Never let a broken or foreign proxy break CLI's own local loopback callbacks.
  env.NO_PROXY = env.NO_PROXY ? env.NO_PROXY + ",127.0.0.1,localhost" : "127.0.0.1,localhost";
  env.NO_COLOR = "1";
  return env;
}

function findPP(pid) {
  const list = readPluginProvidersSync();
  for (const pp of list) {
    if (pp.id === pid) return pp;
    // plugin's magpie id may have -plugin suffix
    if ((pp.id + "-plugin") === pid) return pp;
  }
  return null;
}

function spawnLogin(pid, methodIdx) {
  const args = [cliPath(), "plugin", "login", pid];
  if (methodIdx !== undefined && methodIdx !== null && methodIdx !== "") {
    const n = Number(methodIdx);
    args.push(Number.isInteger(n) ? String(n + 1) : String(methodIdx));
  }
  args.push("--no-open");
  const proc = Bun.spawn(args, {
    cwd: process.env.USERPROFILE || "D:\\Temp",
    env: cleanEnv(),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  return proc;
}

// Parse prompts from CLI's stdout so far, given already-answered count.
function parseNextPromptFromOutput(text, inputKeysKnown) {
  const t = stripAnsi(text).replace(/\r/g, "");
  const lines = t.split("\n");
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  const lastLine = nonEmpty[nonEmpty.length - 1] || "";
  const rawLast = lines[lines.length - 1] || "";

  // Safety confirm [y/N]
  if (/\[y\/N\]\s*$/i.test(t.slice(-30))) {
    const idx = lines.findIndex((l) => l.includes("[y/N]"));
    const riskLines = lines.slice(Math.max(0, idx - 3), idx + 1).map((l) => l.trim()).filter(Boolean);
    return {
      type: "select",
      key: "__risk__",
      message: riskLines.join(" "),
      options: [
        { label: "Yes, sign in anyway", value: "y" },
        { label: "Cancel", value: "n" },
      ],
    };
  }

  // Numbered select prompt: look back for a block of "N. label" lines followed by "> "
  if (rawLast.endsWith("> ") || lastLine === ">") {
    // find last contiguous numbered block
    let endIdx = lines.length - 1;
    // skip trailing blank lines and "> " line
    while (endIdx >= 0 && lines[endIdx].trim() === "") endIdx--;
    if (endIdx >= 0 && lines[endIdx].trim() === ">") endIdx--;
    const opts = [];
    let i = endIdx;
    while (i >= 0) {
      const m = lines[i].trim().match(/^(\d+)\.\s+(.+)$/);
      if (!m) break;
      opts.unshift({ n: Number(m[1]), label: m[2].replace(/\s{2,}.*$/, ""), hint: (m[2].match(/\s{2,}(.+)$/) || [])[1] || "" });
      i--;
    }
    // Find prompt header before options (skip blank line if present)
    let headerIdx = i;
    while (headerIdx >= 0 && lines[headerIdx].trim() === "") headerIdx--;
    const msg = headerIdx >= 0 ? lines[headerIdx].trim() : "Select an option";
    if (opts.length) {
      return {
        type: "select",
        key: `__select_${inputKeysKnown.length}__`,
        message: msg,
        options: opts.map((o) => ({ label: o.label, value: String(o.n), ...(o.hint ? { hint: o.hint } : {}) })),
      };
    }
  }

  // Text/password question: last non-empty segment ends with space or colon
  const trimmed = t.replace(/[ \t]+$/, "");
  // Find line containing prompt at end: prompts look like "<message> (<placeholder>) " at end without trailing newline
  const lastSeg = t.split("\n").pop() || "";
  let msg = lastSeg.trim();
  // Sometimes prompt printed right after previous message without newline? It has a trailing space when waiting.
  const placeholderMatch = msg.match(/\s*\(([^)]+)\)\s*$/);
  let placeholder = "";
  if (placeholderMatch && !msg.startsWith("If ")) {
    placeholder = placeholderMatch[1];
    msg = msg.slice(0, placeholderMatch.index).trim();
  }
  if (!msg) msg = "Answer";
  const isKeyLike = /key|token|password|secret|cookie/i.test(msg) && msg.length < 160;
  return {
    type: isKeyLike ? "password" : "text",
    key: `q_${inputKeysKnown.length}`,
    message: msg.slice(0, 240),
    ...(placeholder ? { placeholder } : {}),
  };
}

// Start a throwaway CLI process, feed known input values in order, and stop at the first unanswered prompt.
export async function pluginSignInPrompt(body) {
  const pid = String(body.provider || "").trim();
  const methodIdx = Number.isInteger(body.method) ? body.method : 0;
  const inputs = body.inputs && typeof body.inputs === "object" ? { ...body.inputs } : {};
  if (body.key) {
    inputs[String(body.key)] = String(body.value ?? "");
  }

  // Feed strategy:
  //   values = Object.values(inputs) in insertion order.
  // When a prompt comes back for key K:
  //   - UI calls signAnswer(value) -> we must map the answer to the prompt's actual key name.
  // host.js nextPrompt uses keys like inputs[key]. For prompt keys we emit `q_<idx>`, we translate
  //   q_<idx> -> value at that position in the CLI question sequence!

  const values = Object.keys(inputs)
    .filter((k) => !k.startsWith("__risk") || inputs[k] === "y")
    .map((k) => String(inputs[k] ?? ""));

  // If method was auto-asked (we always pass method index so no method menu), first stdin lines
  // correspond exactly to the questions CLI asks in order (risk question may or may not be present).
  // Risk question uses Scanln("y") which is a value we'd only include if user answered "__risk__".

  const proc = spawnLogin(pid, methodIdx);
  let out = "";
  let err = "";
  proc.stdout.on("data", (chunk) => { out += Buffer.from(chunk).toString("utf8"); });
  proc.stderr.on("data", (chunk) => { err += Buffer.from(chunk).toString("utf8"); });

  // Feed known values one by one with small gaps so askRisk's fmt.Scanln never races stdin buffering,
  // and only feed the next value after a prompt for it has appeared in stdout.
  let written = 0;
  let closed = false;
  let exited = null;
  const exitPromise = new Promise((resolve) => {
    proc.exited.then((code) => { exited = code; closed = true; resolve(code); });
  });

  let lastOutLen = -1;
  let quietSince = Date.now();

  // Kick first value if any
  const writeVal = (v) => {
    if (closed) return;
    try {
      proc.stdin.write(String(v) + "\n");
      proc.stdin.flush();
    } catch {}
  };

  // Simple pump loop up to 15s
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (closed) break;
    // Check risk prompt first if present in tail
    const cleanTail = stripAnsi(out).slice(-400);
    if (written === 0 && values.length > 0 && /\[y\/N\]/.test(cleanTail) && !inputs.__risk) {
      // The first known input is NOT for risk; answer risk automatically only if user consented via UI?
      // Never auto-consent to a vendor risk warning silently: break and surface it.
      break;
    }
    // Detect whether CLI is currently waiting for input:
    // stdout contains a prompt ending with space, ": ", "> ", or "[y/N] "
    const t = stripAnsi(out).replace(/\r/g, "");
    const waiting = /(\[y\/N\] |> |:\s|\S\s)$/.test(t.slice(-160)) && out.length === lastOutLen ? (Date.now() - quietSince > 90) : false;
    if (waiting && written < values.length) {
      writeVal(values[written]);
      written++;
      lastOutLen = -1;
      quietSince = Date.now();
      await new Promise((r) => setTimeout(r, 60));
      continue;
    }
    if (out.length !== lastOutLen) {
      lastOutLen = out.length;
      quietSince = Date.now();
    } else if (waiting && written >= values.length && Date.now() - quietSince > 220) {
      break; // stuck at next unknown prompt
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  // If we broke at risk prompt and no inputs were for it:
  const cleanAll = stripAnsi(out).replace(/\r/g, "");
  if (/\[y\/N\]\s*$/.test(cleanAll) && written === 0 && values.length > 0 && !inputs.__risk) {
    try { proc.kill(); } catch {}
    await exitPromise.catch(() => {});
    const prompt = parseNextPromptFromOutput(out, Object.keys(inputs));
    if (prompt && prompt.key !== "__risk__") prompt.key = "__risk__";
    return { prompt, inputs: {} };
  }

  try { proc.kill(); } catch {}
  await Promise.race([exitPromise, new Promise((r) => setTimeout(r, 800))]);

  // Check OAuth link appeared (all prompts answered and browser flow started):
  const cleanText = stripAnsi(out).replace(/\r/g, "");
  const oauthUrl = extractOAuthUrl(cleanText);

  if (exited !== null && exited !== 0 && !oauthUrl) {
    // Non-zero exit after feeding inputs: parse error line
    const tail = cleanText.split("\n").concat(stripAnsi(err).split("\n")).map((l) => l.trim()).filter(Boolean).pop();
    return { error: tail || `sign-in exited with code ${exited}` };
  }

  if (oauthUrl) {
    return { prompt: null, inputs, oauthUrl };
  }

  // Build prompt for the next question (only meaningful if we are at a waiting prompt, not risk)
  if (cleanText.trim() === "") {
    return { prompt: null, inputs };
  }
  // Make sure the current prompt isn't just a completed question's echo: check if it ends with prompt chars
  const lastRaw = out.replace(/\r/g, "").split("\n").pop() || "";
  const lastTrim = lastRaw.trim();
  const isSelectTail = lastTrim === ">" || lastTrim.endsWith("> ");
  const isAskTail = /:$/.test(lastTrim) || /\s$/.test(lastRaw) || isSelectTail || /\[y\/N\]/.test(lastTrim);
  if (!isAskTail) {
    return { prompt: null, inputs };
  }
  const prompt = parseNextPromptFromOutput(out, Object.keys(inputs));
  // Stable key for client: client sends back `key: flow.prompt.key`. Keep q_<inputsCount> except risk.
  return { prompt, inputs };
}

function extractOAuthUrl(text) {
  if (!text.includes("Sign in in your browser") && !text.includes("Open this link in the browser") && !text.includes("Go on signing in at:")) {
    return "";
  }
  const matches = [...text.matchAll(/https?:\/\/[^\s"'<>]+/g)].map((m) => m[0].replace(/[),.;]+$/, ""));
  if (!matches.length) return "";
  // Prefer vendor login URL (not loopback callback itself)
  const nonLoop = matches.filter((u) => !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(u));
  return (nonLoop[nonLoop.length - 1] || matches[matches.length - 1] || "");
}

const flows = new Map();

function publicFlow(f) {
  return {
    id: f.id,
    state: f.state,
    url: f.url || "",
    code: f.code || "",
    opened: false,
    linkOnly: true,
    pasteCallback: !!f.pasteCallback,
    pasteCode: !!f.pasteCode,
    pasteKey: !!f.pasteKey,
    ...(f.error ? { error: f.error } : {}),
    ...(f.user ? { user: f.user } : {}),
    ...(f.again ? { again: true } : {}),
  };
}

export async function pluginSignInStart(body) {
  const pid = String(body.provider || "").trim();
  const methodIdx = Number.isInteger(body.method) ? body.method : 0;
  const inputs = body.inputs && typeof body.inputs === "object" ? body.inputs : {};
  const values = Object.values(inputs).map((v) => String(v ?? ""));
  const keyGiven = body.key !== undefined ? String(body.key) : null;

  const pp = findPP(pid);
  const isApi = pp?.methods?.[methodIdx]?.type === "api";

  if (isApi || keyGiven !== null) {
    // Run CLI to completion feeding all inputs + API key via stdin.
    const proc = spawnLogin(pid, methodIdx);
    let out = "";
    proc.stdout.on("data", (c) => { out += Buffer.from(c).toString("utf8"); });
    proc.stderr.on("data", (c) => { out += Buffer.from(c).toString("utf8"); });
    const all = values.slice();
    if (keyGiven !== null && keyGiven.trim()) all.push(keyGiven.trim());
    for (const v of all) {
      try { proc.stdin.write(v + "\n"); proc.stdin.flush(); } catch {}
      await new Promise((r) => setTimeout(r, 60));
    }
    const code = await Promise.race([
      proc.exited,
      new Promise((_, rej) => setTimeout(() => rej(new Error("sign-in timed out")), 45000)),
    ]).catch((e) => { try { proc.kill(); } catch {} throw e; });
    const clean = stripAnsi(out).replace(/\r/g, "");
    if (code !== 0) {
      const line = clean.split("\n").map((l) => l.trim()).filter(Boolean).pop();
      throw new Error(line || `sign-in failed (exit ${code})`);
    }
    // Also close stdin just in case
    try { proc.stdin.end(); } catch {}
    const m = clean.match(/its models are\s+(\S+)\/<model>/);
    return { agent: m ? m[1] : pid, state: "done" };
  }

  // OAuth flow: long-running CLI process kept alive until callback, with stdin line pump.
  const id = crypto.randomBytes(12).toString("hex");
  const proc = spawnLogin(pid, methodIdx);
  const f = {
    id, provider: pid, method: methodIdx, proc,
    state: "starting", url: "", code: "",
    pasteCallback: false, pasteCode: false,
    out: "", err: "", lastFed: 0, linesQueue: [],
    finished: false,
  };
  flows.set(id, f);

  const pumpStdin = () => {
    // Feed pre-question inputs sequentially as prompts appear; afterwards any pasted callback/code lines.
    while (f.linesQueue.length && !f.finished) {
      const line = f.linesQueue.shift();
      try {
        proc.stdin.write(line + "\n");
        proc.stdin.flush();
      } catch {}
    }
  };

  const handleOutput = (chunk, isErr) => {
    const s = Buffer.from(chunk).toString("utf8");
    if (isErr) f.err += s; else f.out += s;
    const clean = stripAnsi(f.out).replace(/\r/g, "");
    // Feed next input when a question is on screen and still unfed
    if (f.lastFed < values.length) {
      const tail = clean.slice(-400);
      if (/\[y\/N\]/.test(tail) && !f.riskFed) {
        f.linesQueue.push("y"); f.riskFed = true;
      } else if (/(\[y\/N\] |> |:\s|\S\s)$/.test(clean.slice(-160))) {
        f.linesQueue.push(values[f.lastFed]); f.lastFed++;
      }
      pumpStdin();
    }
    const url = extractOAuthUrl(clean);
    if (url) {
      f.url = url;
      f.state = "waiting";
      // Check Code prompt
      if (/Code:\s*$/m.test(clean.slice(-80)) || clean.includes("Code:") && f.linesQueue.length === 0) {
        if (clean.trimEnd().endsWith("Code:") || /\bCode:\s*$/.test(clean.slice(-120))) {
          f.pasteCode = true;
        }
      }
      if (clean.includes("paste its whole address here")) {
        f.pasteCallback = true;
      }
      // Also handle direct loopback listener: if no pasteCode/pasteCallback, it's local callback auto
      // still allow pasteCallback box if user wants to paste URL manually:
      if (!f.pasteCode) f.pasteCallback = true;
      // Extract a short user code if device flow (Instructions shows code)
      const cm = clean.match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5}|[A-Z0-9]{8,9})\b/);
      if (cm && clean.includes("Instructions") || (clean.includes("enter") && clean.includes("code")) && cm) {
        // avoid false positives from URL query params
        if (!f.url.includes(cm[1])) f.code = cm[1];
      }
    }
  };

  proc.stdout.on("data", (c) => handleOutput(c, false));
  proc.stderr.on("data", (c) => handleOutput(c, true));

  f.exitPromise = proc.exited.then((code) => {
    f.finished = true;
    if (f.state === "canceled") return;
    if (code === 0) {
      f.state = "done";
      const clean = stripAnsi(f.out);
      const m = clean.match(/signed in to\s+([^\n·]+)/);
      if (m) f.user = m[1].trim();
    } else {
      f.state = "failed";
      const clean = stripAnsi(f.out + "\n" + f.err).replace(/\r/g, "");
      const lines = clean.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("http") && !l.includes("press Enter"));
      f.error = lines[lines.length - 1] || `Sign-in failed (exit ${code})`;
    }
  });

  // Wait up to 12s for URL or terminal prompt
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    if (f.finished || f.url) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!f.url && !f.finished && f.state === "starting") {
    f.state = "waiting";
  }
  return publicFlow(f);
}

export function signInGet(id) {
  const f = flows.get(String(id || ""));
  if (!f) {
    const err = new Error("no such sign-in");
    err.status = 404;
    throw err;
  }
  return publicFlow(f);
}

export function signInCallback(id, body) {
  const f = flows.get(String(id || ""));
  if (!f) { const e = new Error("no such sign-in"); e.status = 404; throw e; }
  const url = String(body.url || "").trim();
  if (!url) throw new Error("paste the address first");
  try {
    f.proc.stdin.write(url + "\n");
    f.proc.stdin.flush();
  } catch (e) {
    throw new Error(`sign-in is no longer accepting input: ${e.message}`);
  }
  return { ok: true };
}

export function signInCancel(id) {
  const f = flows.get(String(id || ""));
  if (!f) return { ok: true };
  f.state = "canceled";
  f.finished = true;
  try { f.proc.kill(); } catch {}
  flows.delete(String(id));
  return { ok: true };
}

export function openExternalUrl(url) {
  const u = String(url || "").trim();
  if (!/^https?:\/\//i.test(u) && !/^mailto:/i.test(u)) throw new Error("only http(s) or mailto links can be opened");
  // Use explorer.exe via rundll32 so no terminal window flashes and focus stays tidy.
  try {
    Bun.spawn(["rundll32.exe", "url.dll,FileProtocolHandler", u], {
      windowsHide: true, stdio: ["ignore", "ignore", "ignore"],
    });
  } catch (e) {
    throw new Error(`could not open link: ${e.message}`);
  }
  return { ok: true };
}
