#!/usr/bin/env node
// magpie-keyhub v0.2 — Upstream Magpie Root Key -> Hierarchical Virtual Key Tree + Zero-Copy Loopback Proxy.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PORT,
  SettingsStore,
  discoverMagpieAdminKey,
  discoverMagpieKeySecret,
  listLocalMagpieKeys,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "./lib/config.mjs";
import { LedgerStore } from "./lib/ledger.mjs";
import { MagpieClient, MagpieError } from "./lib/magpie-client.mjs";
import { PricingEngine } from "./lib/pricing.mjs";
import { handleInferenceProxy, isInferencePath } from "./lib/proxy.mjs";
import { TreeStore, sanitizeKey } from "./lib/tree.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.join(ROOT, "static");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function isLoopbackAddr(addr) {
  const a = String(addr || "");
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new MagpieError("Request body too large", 413));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new MagpieError("Invalid JSON body", 400));
      }
    });
    req.on("error", reject);
  });
}

function corsHeaders(req) {
  const origin = req?.headers?.origin;
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin === "null" ? "null" : origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-KeyHub-Token",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function sendJson(res, status, data, req) {
  const r = req || res._keyhubReq;
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...corsHeaders(r),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, err, req) {
  const status = err?.status >= 400 && err?.status < 600 ? err.status : 500;
  sendJson(res, status, { error: err?.message || "Internal server error", status }, req || res._keyhubReq);
}

function securityHeaders(isHtml = false, uiOrigin = "") {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (isHtml) {
    let extra = "";
    if (uiOrigin) {
      try {
        const u = new URL(uiOrigin);
        if ((u.protocol === "http:" || u.protocol === "https:") && !u.hostname.includes("*") && u.origin === uiOrigin) {
          extra = ` ${u.origin}`;
        }
      } catch {
        // ignore invalid uiOrigin
      }
    }
    headers["Content-Security-Policy"] =
      `default-src 'self'${extra}; script-src 'self'${extra} 'unsafe-inline'; style-src 'self'${extra} 'unsafe-inline'; img-src 'self'${extra} data:; connect-src 'self'${extra}; frame-ancestors * wails:`;
  }
  return headers;
}

export async function startServer(opts = {}) {
  const listenLan = Boolean(opts.listenLan || process.env.KEYHUB_LISTEN_LAN === "1");
  const host = opts.host || process.env.HOST || (listenLan ? "0.0.0.0" : "127.0.0.1");
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.PORT || DEFAULT_PORT);
  const mockMode = Boolean(opts.mock || process.env.KEYHUB_MOCK === "1");
  const configDir = resolveMagpieConfigDir(opts.configDir, ROOT);

  const candidates = resolveGatewayCandidates(opts.gateway);
  const settingsStore = new SettingsStore(configDir, {
    gatewayUrl: candidates[0] || "http://127.0.0.1:3425",
    adminKey: opts.adminKey || process.env.MAGPIE_ADMIN_KEY || "",
    publicUrl: opts.publicUrl || process.env.KEYHUB_PUBLIC_URL || process.env.MAGPIE_PUBLIC_URL || "",
  });

  const treeStore = new TreeStore(configDir);
  const ledger = new LedgerStore(configDir);
  const pricing = new PricingEngine(configDir);

  // Seed mock tree if running --mock with empty store
  if (mockMode && treeStore.listRoots().length === 0) {
    const r = treeStore.upsertRoot({
      name: "keyhub",
      magpieKeyId: "mock_root_keyhub",
      magpieKeyName: "keyhub",
      magpieKeyMasked: "sk-magp...root",
      description: "Dedicated Magpie upstream root key for all KeyHub virtual keys",
      budget: { period: "month", cost: 500 },
      isDefault: true,
    });
    const gReader = treeStore.createGroup({
      rootId: r.id,
      name: "Reader",
      slug: "reader",
      description: "Reader production, dev & eval keys",
      color: "#3b82f6",
      owner: "team-reader",
      policy: { models: ["codex/gpt-6.3-astra", "google-vertex/gemini-embedding-001"], budget: { period: "week", cost: 100 } },
    });
    const gEval = treeStore.createGroup({
      rootId: r.id,
      name: "Eval & Sandboxes",
      slug: "eval",
      description: "Shared weekly cap for benchmark runners and cloud sandboxes",
      color: "#8b5cf6",
      purpose: "eval",
      policy: { models: ["codex/gpt-6.3-astra", "codex/gpt-6-luna"], budget: { period: "week", cost: 80 } },
    });
    const k1 = treeStore.createKey({ groupId: gReader.id, name: "reader-k3s", purpose: "prod", policy: { budget: { period: "week", cost: 60 } } });
    const k2 = treeStore.createKey({ groupId: gReader.id, name: "reader-eval", purpose: "eval", ttl: "7d", policy: { budget: { period: "week", cost: 20 } } });
    const k3 = treeStore.createKey({ groupId: gEval.id, name: "niceeval-run", purpose: "eval", ttl: "24h", policy: { budget: { period: "day", cost: 15 } } });
    ledger.append({ keyId: k1.key.id, keyName: k1.key.name, rootId: r.id, groupIds: [gReader.id], groupPath: "reader", purpose: "prod", model: "codex/gpt-6.3-astra", input: 42000, output: 12000, cacheRead: 180000, cost: 18.4, ms: 1820, status: 200 });
    ledger.append({ keyId: k2.key.id, keyName: k2.key.name, rootId: r.id, groupIds: [gReader.id], groupPath: "reader", purpose: "eval", model: "codex/gpt-6.3-astra", input: 16000, output: 4800, cacheRead: 60000, cost: 6.2, ms: 1410, status: 200 });
    ledger.append({ keyId: k3.key.id, keyName: k3.key.name, rootId: r.id, groupIds: [gEval.id], groupPath: "eval", purpose: "eval", model: "codex/gpt-6.3-astra", input: 21000, output: 5400, cacheRead: 95000, cost: 9.8, ms: 2100, status: 200 });
  }

  const pageToken = opts.token || process.env.KEYHUB_TOKEN || crypto.randomBytes(24).toString("hex");

  const resolveAdminAuth = () => {
    const s = settingsStore.read();
    if (s.adminKey) return { secret: s.adminKey, source: "settings", name: "Configured Key" };
    const auto = discoverMagpieAdminKey(configDir);
    if (auto) return { secret: auto.secret, source: "magpie-caller-keys", name: auto.name };
    return { secret: "", source: "none", name: "" };
  };

  const resolveUpstreamUrl = () => {
    const s = settingsStore.read();
    return s.gatewayUrl || candidates[0] || "http://127.0.0.1:3425";
  };

  const getClient = () => {
    if (mockMode) {
      return {
        async listKeys() {
          return {
            keys: [{ id: "mock_root_keyhub", name: "keyhub", masked: "sk-magp...root", off: false }],
          };
        },
        async listModels() {
          return { models: ["codex/gpt-6.3-astra", "codex/gpt-6-luna", "google-vertex/gemini-embedding-001"] };
        },
        async addKey({ name }) {
          const id = "mock_" + crypto.randomBytes(4).toString("hex");
          return { keys: [{ id, name, masked: "sk-magp...mock", off: false }], secret: "sk-magpie-mock-" + id };
        },
      };
    }
    const auth = resolveAdminAuth();
    return new MagpieClient({ baseUrl: resolveUpstreamUrl(), adminKey: auth.secret });
  };

  // Optional in-memory cache of root secrets created in this run (fallback if caller-keys.json isn't local)
  const memoryRootSecrets = new Map();
  const resolveRootSecret = (root) => {
    if (!root) return "";
    if (mockMode) return "sk-magpie-mock-root";
    return discoverMagpieKeySecret(configDir, root.magpieKeyId) || memoryRootSecrets.get(root.magpieKeyId) || "";
  };

  const loadSnapshot = async () => {
    const tree = treeStore.load();
    const settings = settingsStore.read();
    const auth = resolveAdminAuth();
    const client = getClient();

    // Kick off non-blocking background pricing sync from Magpie /v1/magpie/usage (cached 5 min)
    if (!mockMode) {
      pricing.syncFromMagpie(client, { period: "today" }).catch(() => {});
    }

    const stats = ledger.summarizeTree(new Date(), pricing);

    let magpieKeys = [];
    let models = [];
    let connected = mockMode;
    let connectError = "";

    // 1. Zero-auth local path: read local Magpie caller-keys.json & public loopback /v1/models
    if (!mockMode) {
      const localKeys = listLocalMagpieKeys(configDir);
      if (localKeys.length > 0) {
        magpieKeys = localKeys;
        connected = true;
      }
      try {
        const pubModels = await client.listPublicModels();
        models = extractModelNames(pubModels);
        connected = true;
      } catch {
        // will try Admin API fallback below
      }
    }

    // 2. Admin API enrichment / remote fallback (only if admin key exists or mock mode)
    if (mockMode || auth.secret || !connected) {
      try {
        const [kRes, mRes] = await Promise.allSettled([client.listKeys(), client.listModels()]);
        if (kRes.status === "fulfilled") {
          magpieKeys = (kRes.value?.keys || []).filter((k) => !k.readOnly && !k.browser && !k.admin);
          connected = true;
          connectError = "";
        } else if (!connected) {
          throw kRes.reason;
        }
        if (mRes.status === "fulfilled") {
          const adminModels = extractModelNames(mRes.value);
          if (adminModels.length > 0) models = adminModels;
        }
      } catch (err) {
        if (!connected) {
          connectError = err.message || "Unable to connect to Magpie Gateway";
        }
      }
    }

    const magpieById = new Map(magpieKeys.map((k) => [k.id, k]));

    const roots = tree.roots.map((r) => {
      const mk = magpieById.get(r.magpieKeyId);
      const ls = stats.byRoot.get(r.id) || emptySpend();
      return {
        ...r,
        magpieKeyName: mk?.name || r.magpieKeyName,
        magpieKeyMasked: mk?.masked || r.magpieKeyMasked,
        magpieOff: Boolean(mk?.off),
        magpieMissing: connected && Boolean(r.magpieKeyId) && !mk,
        hasSecret: Boolean(resolveRootSecret(r)),
        magpieSpend: mk?.spend || null,
        spend: ls,
      };
    });

    const groups = tree.groups.map((g) => ({
      ...g,
      spend: stats.byGroup.get(g.id) || emptySpend(),
    }));

    const keys = tree.keys.map((k) => ({
      ...sanitizeKey(k),
      spend: stats.byKey.get(k.id) || emptySpend(),
    }));

    return {
      version: 2,
      mock: mockMode,
      connected,
      connectError,
      configDir,
      listenLan,
      settings: {
        gatewayUrl: settings.gatewayUrl,
        publicUrl: settings.publicUrl || `http://127.0.0.1:${port}`,
        hasAdminKey: Boolean(auth.secret),
        adminKeySource: auth.source,
        adminKeyName: auth.name,
        adminKeyMasked: maskSecret(auth.secret),
      },
      spendSummary: stats.totals,
      pricingSource: pricing.catalogPath ? "magpie-catalog" : pricing.usageRates.size > 0 ? "magpie-usage" : "none",
      roots,
      groups,
      keys,
      magpieKeys: magpieKeys.map((k) => ({ id: k.id, name: k.name, masked: k.masked, off: Boolean(k.off) })),
      models,
    };
  };

  const server = http.createServer(async (req, res) => {
    res._keyhubReq = req;
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = url.pathname;
      const method = req.method || "GET";

      // 1. Health endpoint
      if (method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { ok: true, service: "magpie-keyhub", version: 2, mock: mockMode });
      }

      // 2. Inference proxy (/v1/*, /v1beta/*) — open on configured bind address, strictly authenticated by kh_... virtual key
      if (isInferencePath(pathname)) {
        if (method === "OPTIONS") {
          res.writeHead(204, { ...corsHeaders(req), "Cache-Control": "no-store" });
          return res.end();
        }
        return await handleInferenceProxy(req, res, {
          treeStore,
          ledger,
          pricing,
          resolveUpstream: resolveUpstreamUrl,
          resolveRootSecret,
        });
      }

      // 3. Control-plane & UI routes: loopback-only even when listenLan=true (Magpie Web proxies from 127.0.0.1)
      if (!isLoopbackAddr(req.socket?.remoteAddress)) {
        return sendJson(res, 403, { error: "Control plane is loopback-only; use Magpie Web UI or /v1/* for inference" });
      }

      // 4. Control-plane API (/api/*)
      if (pathname.startsWith("/api/")) {
        if (method === "OPTIONS") {
          res.writeHead(204, { ...corsHeaders(req), "Cache-Control": "no-store" });
          return res.end();
        }
        const provided =
          req.headers["x-keyhub-token"] ||
          (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "");
        if (provided !== pageToken) {
          return sendJson(res, 401, { error: "Unauthorized: invalid or missing KeyHub token" });
        }

        if (method === "GET" && pathname === "/api/state") {
          return sendJson(res, 200, await loadSnapshot());
        }

        if (method === "PUT" && pathname === "/api/settings") {
          const body = await readBody(req);
          const next = settingsStore.update(body);
          let ping = { ok: false, error: "" };
          try {
            const c = getClient();
            if (resolveAdminAuth().secret || mockMode) await c.listKeys();
            else await c.listPublicModels();
            ping = { ok: true, error: "" };
          } catch (err) {
            ping = { ok: false, error: err.message };
          }
          const auth = resolveAdminAuth();
          return sendJson(res, 200, {
            settings: {
              gatewayUrl: next.gatewayUrl,
              publicUrl: next.publicUrl,
              hasAdminKey: Boolean(auth.secret),
              adminKeySource: auth.source,
              adminKeyName: auth.name,
              adminKeyMasked: maskSecret(auth.secret),
            },
            ping,
          });
        }

        // ---- Roots ----
        if (method === "POST" && pathname === "/api/roots") {
          const body = await readBody(req);
          const client = getClient();
          let magpieKeyId = String(body.magpieKeyId || "").trim();
          let magpieKeyName = String(body.name || "keyhub").trim();
          let magpieKeyMasked = "";

          if (!magpieKeyId) {
            // Create a dedicated upstream Magpie Gateway Key (e.g. "keyhub")
            const added = await client.addKey({ name: magpieKeyName });
            const created = (added.keys || []).find((k) => k.name === magpieKeyName) || (added.keys || []).slice(-1)[0];
            if (!created) throw new MagpieError("Magpie did not return created root key", 500);
            magpieKeyId = created.id;
            magpieKeyName = created.name;
            magpieKeyMasked = created.masked || "";
            if (added.secret) memoryRootSecrets.set(magpieKeyId, added.secret);
          } else {
            const { keys = [] } = await client.listKeys();
            const existing = keys.find((k) => k.id === magpieKeyId);
            if (!existing) throw new MagpieError(`Magpie key "${magpieKeyId}" not found`, 404);
            magpieKeyName = existing.name;
            magpieKeyMasked = existing.masked || "";
          }

          const root = treeStore.upsertRoot({
            name: body.name || magpieKeyName,
            magpieKeyId,
            magpieKeyName,
            magpieKeyMasked,
            description: body.description || "",
            budget: body.budget || null,
            isDefault: body.isDefault !== false,
          });
          return sendJson(res, 201, { root });
        }

        const rootMatch = pathname.match(/^\/api\/roots\/([^/]+)$/);
        if (rootMatch) {
          const rid = decodeURIComponent(rootMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            const root = treeStore.upsertRoot({ id: rid, ...body });
            return sendJson(res, 200, { root });
          }
          if (method === "DELETE") {
            return sendJson(res, 200, { removed: treeStore.removeRoot(rid) });
          }
        }

        const ensureRootForMagpieKey = async (magpieKeyIdRaw, newNameRaw) => {
          const mkId = String(magpieKeyIdRaw || "").trim();
          if (!mkId) return "";
          if (mkId === "__NEW__") {
            const name = String(newNameRaw || "keyhub").trim() || "keyhub";
            const client = getClient();
            const added = await client.addKey({ name });
            const created = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
            if (!created) throw new MagpieError("Magpie did not return created upstream key", 500);
            if (added.secret) memoryRootSecrets.set(created.id, added.secret);
            const root = treeStore.upsertRoot({
              name: created.name,
              magpieKeyId: created.id,
              magpieKeyName: created.name,
              magpieKeyMasked: created.masked || "",
              isDefault: treeStore.listRoots().length === 0,
            });
            return root.id;
          }
          const existingRoot = treeStore.listRoots().find((r) => r.magpieKeyId === mkId);
          if (existingRoot) return existingRoot.id;
          let mk = !mockMode ? listLocalMagpieKeys(configDir).find((k) => k.id === mkId) : null;
          if (!mk) {
            const client = getClient();
            const { keys = [] } = await client.listKeys();
            mk = keys.find((k) => k.id === mkId);
          }
          if (!mk) throw new MagpieError(`Magpie key "${mkId}" not found`, 404);
          const root = treeStore.upsertRoot({
            name: mk.name,
            magpieKeyId: mk.id,
            magpieKeyName: mk.name,
            magpieKeyMasked: mk.masked || "",
            isDefault: treeStore.listRoots().length === 0,
          });
          return root.id;
        };

        // ---- Groups ----
        if (method === "POST" && pathname === "/api/groups") {
          const body = await readBody(req);
          if (body.upstreamMagpieKeyId) {
            body.rootId = await ensureRootForMagpieKey(body.upstreamMagpieKeyId, body.newUpstreamName);
          }
          return sendJson(res, 201, { group: treeStore.createGroup(body) });
        }

        const grpMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
        if (grpMatch) {
          const gid = decodeURIComponent(grpMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            if (body.upstreamMagpieKeyId) {
              body.rootId = await ensureRootForMagpieKey(body.upstreamMagpieKeyId, body.newUpstreamName);
            }
            return sendJson(res, 200, { group: treeStore.updateGroup(gid, body) });
          }
          if (method === "DELETE") {
            return sendJson(res, 200, { removed: treeStore.removeGroup(gid) });
          }
        }

        // ---- Virtual Keys ----
        if (method === "POST" && pathname === "/api/keys") {
          const body = await readBody(req);
          if (body.upstreamMagpieKeyId) {
            body.rootId = await ensureRootForMagpieKey(body.upstreamMagpieKeyId, body.newUpstreamName);
          }
          const created = treeStore.createKey(body);
          return sendJson(res, 201, created);
        }

        const keyMatch = pathname.match(/^\/api\/keys\/([^/]+)$/);
        if (keyMatch) {
          const kid = decodeURIComponent(keyMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            if (body.upstreamMagpieKeyId) {
              body.rootId = await ensureRootForMagpieKey(body.upstreamMagpieKeyId, body.newUpstreamName);
            }
            return sendJson(res, 200, { key: treeStore.updateKey(kid, body) });
          }
          if (method === "DELETE") {
            return sendJson(res, 200, { removed: treeStore.removeKey(kid) });
          }
        }

        const rotMatch = pathname.match(/^\/api\/keys\/([^/]+)\/rotate$/);
        if (rotMatch && method === "POST") {
          const kid = decodeURIComponent(rotMatch[1]);
          const body = await readBody(req);
          return sendJson(res, 200, treeStore.rotateKey(kid, body.secret));
        }

        return sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      }

      // 5. Static UI serving
      if (method !== "GET" && method !== "HEAD") {
        return sendJson(res, 405, { error: "Method not allowed" });
      }
      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const filePath = path.resolve(STATIC_DIR, relPath);
      if (!filePath.startsWith(STATIC_DIR + path.sep) && filePath !== STATIC_DIR) {
        return sendJson(res, 403, { error: "Forbidden" });
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendJson(res, 404, { error: "Not found" });
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";

      if (ext === ".html") {
        let html = fs.readFileSync(filePath, "utf8");
        const bootScript = `<script>window.__KEYHUB_TOKEN__=${JSON.stringify(pageToken)};window.__KEYHUB_MODE__=${JSON.stringify(mockMode ? "mock" : "live")};</script>`;
        html = html.replace("</head>", `  ${bootScript}\n</head>`);
        res.writeHead(200, {
          ...securityHeaders(true, url.searchParams.get("uiOrigin") || ""),
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "Content-Length": Buffer.byteLength(html),
        });
        return res.end(method === "HEAD" ? undefined : html);
      }

      const buf = fs.readFileSync(filePath);
      res.writeHead(200, {
        ...securityHeaders(false),
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
        "Content-Length": buf.length,
      });
      return res.end(method === "HEAD" ? undefined : buf);
    } catch (err) {
      sendError(res, err);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const service = {
    server,
    host,
    port: actualPort,
    token: pageToken,
    url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  return opts.returnServer ? service : actualPort;
}

function emptySpend() {
  return {
    today: { calls: 0, tokens: 0, cost: 0 },
    week: { calls: 0, tokens: 0, cost: 0 },
    month: { calls: 0, tokens: 0, cost: 0 },
    total: { calls: 0, tokens: 0, cost: 0 },
  };
}

function extractModelNames(resp) {
  if (!resp) return [];
  const out = [];
  const list = Array.isArray(resp.models) ? resp.models : Array.isArray(resp.data) ? resp.data : [];
  for (const m of list) {
    const id = typeof m === "string" ? m : m?.id || m?.name || "";
    if (id) out.push(id);
  }
  if (Array.isArray(resp.providers)) {
    for (const p of resp.providers) {
      const pid = typeof p === "string" ? p : p?.id || p?.name || "";
      if (pid) out.push(pid.includes("/") ? pid : `${pid}/*`);
      for (const m of p?.models || []) {
        const mid = typeof m === "string" ? m : m?.id || m?.name;
        if (mid) out.push(mid.includes("/") ? mid : `${pid}/${mid}`);
      }
    }
  }
  const uniq = [...new Set(out)];
  // Keep Magpie routing groups (`group/*`) and provider wildcards easy to find first
  uniq.sort((a, b) => {
    const rank = (s) => (s.startsWith("group/") ? 0 : s.endsWith("/*") ? 1 : 2);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return uniq;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mock = args.includes("--mock");
  const listenLan = args.includes("--lan");
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) : undefined;
  startServer({ mock, listenLan, port, returnServer: true })
    .then((svc) => {
      console.log(`[magpie-keyhub] listening on ${svc.url}${mock ? " (mock)" : ""}${listenLan ? " (LAN /v1 proxy enabled)" : ""}`);
    })
    .catch((err) => {
      console.error(`[magpie-keyhub] failed to start:`, err);
      process.exit(1);
    });
}
