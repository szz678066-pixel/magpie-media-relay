// Media Relay — native Magpie page plugin (magpie.page + local service).
//
// Loaded by Magpie's plugin host (magpie-bun) via `magpie plugin add github:<owner>/magpie-media-relay`.
// Its `server` hook starts a loopback HTTP service on 127.0.0.1 (port from plugin options, default 3481).
// The sandboxed page frame (`page/index.html` + `page/boot.js`) navigates itself to that local service,
// where the full console runs with same-origin /api access, while staying embedded inside Magpie's window.
//
// Only default { id, server } is exported: host.js treats every exported function as an OpenCode plugin entry.

import { startServer } from "./lib/server.mjs";

export default {
  id: "magpie-media-relay",
  server: async (_input, options) => {
    await startServer({ options: options && typeof options === "object" ? options : {} }).catch((err) => {
      console.error("[media-relay] could not start local service:", err?.message || err);
      return null;
    });
    return {};
  },
};
