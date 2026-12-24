import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";

import * as ops from "./operations.mjs";

export const DEFAULT_PORT = 3517;
const app = new URL("../app/", import.meta.url);

const reads = {
  state: (ctx) => ops.readState(ctx),
  usage: (ctx, query) => ops.readUsage(ctx, query.get("period") || undefined),
  models: (ctx) => ops.readModels(ctx),
  "key-usage": (ctx, query) => keyUsage(ctx, query.get("id"), query.get("period") || undefined),
};

// Reopening a key should not repeat a scan that takes seconds.
const usageCache = new Map();
function keyUsage(ctx, id, period) {
  const name = [ctx.gatewayUrl, id, period].join(" ");
  const cached = usageCache.get(name);
  if (cached && Date.now() - cached.at < 60_000) return cached.result;
  const result = ops.readKeyUsage(ctx, id, period);
  usageCache.set(name, { at: Date.now(), result });
  result.catch(() => usageCache.delete(name));
  if (usageCache.size > 50) usageCache.delete(usageCache.keys().next().value);
  return result;
}

const actions = {
  "key-create": async (ctx, { name, groupId, policy }) => {
    const { key, secret } = await ops.createKey(ctx, { name, group: groupId, policy });
    return { id: key.id, name: key.name, secret };
  },
  "key-update": (ctx, { id, ...changes }) => ops.updateKey(ctx, id, changes),
  "key-enable": (ctx, { id, enabled }) => ops.setKeyEnabled(ctx, id, enabled === true),
  "key-rotate": (ctx, { id }) => ops.rotateKey(ctx, id),
  "key-remove": (ctx, { id }) => ops.removeKey(ctx, id),
  "keys-move": (ctx, { ids, groupId }) => ops.moveKeys(ctx, ids, groupId),
  "keys-enable": (ctx, { ids, enabled }) => ops.setKeysEnabled(ctx, ids, enabled === true),
  "keys-remove": (ctx, { ids }) => ops.removeKeys(ctx, ids),
  "template-preview": (ctx, { id }) => ops.previewTemplate(ctx, id),
  "template-apply": (ctx, { id, keys }) => ops.applyTemplate(ctx, id, keys),
  "assignments-prune": (ctx) => ops.pruneAssignments(ctx),
  "group-create": (ctx, { name, slug, parentGroupId, defaults }) => {
    const { id } = ops.createGroup(ctx, { name, slug, parentGroupId, defaults });
    return { id };
  },
  "group-update": (ctx, { id, name, parentGroupId, defaults }) => {
    ops.updateGroup(ctx, id, { name, parentGroupId, defaults });
  },
  "group-enable": async (ctx, { id, enabled }) => ({ count: (await ops.setGroupEnabled(ctx, id, enabled === true)).count }),
  "group-remove": (ctx, { id }) => { ops.removeGroup(ctx, id); },
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* refused below */ }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("Expected a JSON object"), { status: 400 });
  }
  return body;
}

// One document: a sandboxed frame's requests for further files can lose the
// cookie of a sign-in proxy in front of Magpie Web.
export function renderApp({ nonce, token }) {
  const read = (file) => fs.readFileSync(new URL(file, app), "utf8");
  return read("index.html")
    .replace('<link rel="stylesheet" href="app.css">', () => `<style nonce="${nonce}">${read("app.css")}</style>`)
    .replace('<script src="app.js"></script>', () =>
      `<script nonce="${nonce}">window.keyhubToken=${JSON.stringify(token)};\n${read("app.js")}</script>`);
}

export function createService({ context = () => ops.createContext() } = {}) {
  const token = randomBytes(24).toString("hex");
  const authorized = (given) => typeof given === "string" && given.length === token.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(token));

  const server = http.createServer(async (req, res) => {
    // Magpie's plugin host is Bun, whose request sockets have no local address.
    const { port } = server.address();
    const send = (status, type, body, headers = {}) => {
      res.writeHead(status, {
        "Content-Type": type, "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...headers,
      });
      res.end(body);
    };
    // The app runs in an opaque origin, whose requests say "null".
    const cors = req.headers.origin === "null" ? {
      "Access-Control-Allow-Origin": "null", "Access-Control-Allow-Headers": "content-type, x-keyhub-token",
      "Access-Control-Allow-Methods": "GET, POST", Vary: "Origin",
    } : {};
    const json = (status, data) => send(status, "application/json; charset=utf-8", JSON.stringify(data ?? { ok: true }), cors);

    try {
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return json(403, { error: "Unexpected host" });
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/" && req.method === "GET") {
        const nonce = randomBytes(16).toString("base64");
        const self = `'self' http://127.0.0.1:${port} http://localhost:${port}`;
        return send(200, "text/html; charset=utf-8", renderApp({ nonce, token }), {
          "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
            `connect-src ${self}; base-uri 'none'; form-action 'none'; ` +
            // Magpie's desktop window, and Magpie Web, which proxies us.
            "frame-ancestors 'self' wails: http://wails.localhost",
        });
      }
      if (!url.pathname.startsWith("/api/")) return json(404, { error: "Not found" });
      if (req.method === "OPTIONS") return send(204, "text/plain", undefined, cors);
      if (!authorized(req.headers["x-keyhub-token"])) return json(401, { error: "KeyHub restarted. Reload the page." });

      const name = url.pathname.slice("/api/".length);
      if (req.method === "GET" && Object.hasOwn(reads, name)) return json(200, await reads[name](context(), url.searchParams));
      if (req.method === "POST" && Object.hasOwn(actions, name)) {
        const body = await readBody(req);
        return json(200, await actions[name](context(), body));
      }
      return json(404, { error: "Not found" });
    } catch (error) {
      // Our messages and Magpie's name no secret. Never log a request.
      json(error.status || 502, { error: error.message || "KeyHub could not complete the request" });
    }
  });
  return server;
}

// A previous plugin host can hold the port for minutes after a reload, and
// answers meanwhile. Keep trying without failing or delaying Magpie's host.
export function startService({ port = DEFAULT_PORT, retryMs = 1000, ...options } = {}) {
  const server = createService(options);
  let timer, closed = false, warned = false;
  const listen = () => server.listen(port, "127.0.0.1");
  const ready = new Promise((resolve) => server.once("listening", resolve));
  server.on("error", (error) => {
    if (closed) return;
    if (!warned) console.error(`[magpie-keyhub] port ${port}: ${error.code || error.message}. Retrying in the background.`);
    warned = true;
    timer = setTimeout(listen, retryMs);
    timer.unref?.();
  });
  listen();
  const close = () => {
    closed = true;
    clearTimeout(timer);
    return new Promise((resolve) => server.close(() => resolve()));
  };
  return { server, ready, close };
}
