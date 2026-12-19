#!/usr/bin/env node
// magpie-keyhub — Zero-dependency AxonHub-style Project, API Key Group, Native Issuer & Usage Console for Magpie.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PORT,
  IssuerSecretStore,
  SettingsStore,
  discoverMagpieAdminKey,
  discoverMagpieKeySecret,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "./lib/config.mjs";
import { MagpieClient, MagpieError } from "./lib/magpie-client.mjs";
import { createMockBackend } from "./lib/mock-data.mjs";
import {
  ProjectStore,
  applyPolicyToKey,
  resolveKeyProject,
  syncProjectPolicy,
} from "./lib/projects.mjs";
import { UsageReader, summarizeUsage } from "./lib/usage.mjs";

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
      if (!text) {
        resolve({});
        return;
      }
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
  sendJson(
    res,
    status,
    {
      error: err?.message || "Internal server error",
      status,
    },
    req || res._keyhubReq,
  );
}

function securityHeaders(isHtml = false) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (isHtml) {
    // Allow embedding inside Magpie Desktop (wails://localhost on macOS/Linux) & magpie web proxy.
    headers["Content-Security-Policy"] =
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors * wails:";
  }
  return headers;
}

export async function startServer(opts = {}) {
  const host = opts.host || process.env.HOST || "127.0.0.1";
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.PORT || DEFAULT_PORT);
  const mockMode = Boolean(opts.mock || process.env.KEYHUB_MOCK === "1");
  const configDir = resolveMagpieConfigDir(opts.configDir, ROOT);

  const candidates = resolveGatewayCandidates(opts.gateway);
  const settingsStore = new SettingsStore(configDir, {
    gatewayUrl: candidates[0] || "http://127.0.0.1:3425",
    adminKey: opts.adminKey || process.env.MAGPIE_ADMIN_KEY || "",
    publicUrl: opts.publicUrl || process.env.KEYHUB_PUBLIC_URL || process.env.MAGPIE_PUBLIC_URL || "",
  });
  const projectStore = new ProjectStore(configDir);
  const issuerSecrets = new IssuerSecretStore(configDir);
  const usageReader = new UsageReader(configDir, { usageFile: opts.usageFile });

  const resolveAdminAuth = () => {
    const s = settingsStore.read();
    if (s.adminKey) {
      return { secret: s.adminKey, source: "settings", name: "Configured Key" };
    }
    const auto = discoverMagpieAdminKey(configDir);
    if (auto) {
      return { secret: auto.secret, source: "magpie-caller-keys", name: auto.name };
    }
    return { secret: "", source: "none", name: "" };
  };

  const resolveIssuerSecret = (keyId) => {
    return discoverMagpieKeySecret(configDir, keyId) || issuerSecrets.get(keyId);
  };

  const mock = mockMode ? createMockBackend() : null;
  if (mock && projectStore.list().length === 0) {
    for (const p of mock.defaultProjects) {
      try {
        projectStore.create(p);
      } catch {
        // ignore if already exists
      }
    }
  }

  // Per-run auth token injected into HTML & verified on /api/*
  const pageToken = opts.token || process.env.KEYHUB_TOKEN || crypto.randomBytes(24).toString("hex");

  const getClient = () => {
    if (mock) return mock.client;
    const s = settingsStore.read();
    const auth = resolveAdminAuth();
    return new MagpieClient({
      baseUrl: s.gatewayUrl || candidates[0] || "http://127.0.0.1:3425",
      adminKey: auth.secret,
    });
  };

  const getUsageRecords = (days = 7, fresh = false) =>
    mock ? mock.readUsageRecords() : usageReader.readRecords({ days, fresh });

  const loadSnapshot = async () => {
    const projects = projectStore.list();
    const savedSecretIds = new Set(issuerSecrets.listIds());
    const client = getClient();
    const settings = settingsStore.read();

    let keysResp = { keys: [], accountNames: {}, accountGroups: [] };
    let models = [];
    let routingGroups = [];
    let connected = false;
    let connectError = "";

    try {
      const [kRes, mRes, rgRes] = await Promise.allSettled([
        client.listKeys(),
        client.listModels(),
        client.listRoutingGroups(),
      ]);
      if (kRes.status === "fulfilled") {
        keysResp = kRes.value;
        connected = true;
      } else {
        throw kRes.reason;
      }
      if (mRes.status === "fulfilled") models = extractModelNames(mRes.value);
      if (rgRes.status === "fulfilled") {
        const rg = rgRes.value;
        routingGroups = Array.isArray(rg?.groups) ? rg.groups : Array.isArray(rg) ? rg : [];
      }
    } catch (err) {
      connectError = err.message || "Unable to connect to Magpie Management API";
    }

    const rawKeys = Array.isArray(keysResp?.keys) ? keysResp.keys : [];
    const enrichedKeys = rawKeys.map((k) => {
      const proj = resolveKeyProject(k, projects);
      return {
        ...k,
        projectId: proj?.id || "",
        projectName: proj?.name || "",
        projectColor: proj?.color || "",
        hasStoredIssuerSecret: Boolean(savedSecretIds.has(k.id) || discoverMagpieKeySecret(configDir, k.id)),
      };
    });

    const childCountByIssuer = new Map();
    for (const k of enrichedKeys) {
      if (k.issuer) {
        childCountByIssuer.set(k.issuer, (childCountByIssuer.get(k.issuer) || 0) + 1);
      }
    }

    const enrichedProjects = projects.map((p) => {
      const memberKeys = enrichedKeys.filter((k) => k.projectId === p.id);
      const staticKeys = memberKeys.filter((k) => !k.issuer);
      const childKeys = memberKeys.filter((k) => Boolean(k.issuer));
      const activeKeys = memberKeys.filter((k) => !k.off);
      const issuerKey = p.issuerKeyId ? enrichedKeys.find((k) => k.id === p.issuerKeyId) || null : null;
      const spend = sumKeySpend(memberKeys);
      return {
        ...p,
        stats: {
          totalKeys: memberKeys.length,
          activeKeys: activeKeys.length,
          staticKeys: staticKeys.length,
          childKeys: childKeys.length,
          hasIssuerSecret: Boolean(p.issuerKeyId && (savedSecretIds.has(p.issuerKeyId) || discoverMagpieKeySecret(configDir, p.issuerKeyId))),
          spend,
        },
        issuerKey: issuerKey
          ? {
              id: issuerKey.id,
              name: issuerKey.name,
              masked: issuerKey.masked,
              issues: Boolean(issuerKey.issues),
              off: Boolean(issuerKey.off),
              limit: issuerKey.limit || null,
              used: issuerKey.used || null,
              childCount: childCountByIssuer.get(issuerKey.id) || 0,
            }
          : null,
      };
    });

    const auth = resolveAdminAuth();
    const totalSpend = sumKeySpend(enrichedKeys);
    return {
      mock: mockMode,
      connected,
      connectError,
      configDir,
      settings: {
        gatewayUrl: settings.gatewayUrl,
        publicUrl: settings.publicUrl || settings.gatewayUrl,
        hasAdminKey: Boolean(auth.secret),
        adminKeySource: auth.source,
        adminKeyName: auth.name,
        adminKeyMasked: maskSecret(auth.secret),
      },
      spendSummary: totalSpend,
      projects: enrichedProjects,
      keys: enrichedKeys,
      accountNames: keysResp?.accountNames || {},
      accountGroups: keysResp?.accountGroups || [],
      routingGroups,
      models,
    };
  };

  const server = http.createServer(async (req, res) => {
    res._keyhubReq = req;
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = url.pathname;
      const method = req.method || "GET";

      // Health endpoint (unauthenticated)
      if (method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { ok: true, service: "magpie-keyhub", mock: mockMode });
      }

      // API routes: handle CORS preflight (sandbox allow-scripts uses Origin: null)
      if (pathname.startsWith("/api/")) {
        if (method === "OPTIONS") {
          res.writeHead(204, { ...corsHeaders(req), "Cache-Control": "no-store" });
          return res.end();
        }
        const provided =
          req.headers["x-keyhub-token"] ||
          (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "");
        if (provided !== pageToken) {
          return sendJson(res, 401, { error: "Unauthorized: invalid or missing KeyHub token" }, req);
        }

        // ---- State & Settings (fast path: skips usage.jsonl unless ?includeUsage=1) ----
        if (method === "GET" && pathname === "/api/state") {
          const snapshot = await loadSnapshot();
          const includeUsage = url.searchParams.get("includeUsage") === "1";
          if (!includeUsage) {
            return sendJson(res, 200, snapshot, req);
          }
          const days = parseInt(url.searchParams.get("days") || "7", 10);
          const effectiveDays = Number.isNaN(days) ? 7 : days;
          const usage = summarizeUsage(getUsageRecords(effectiveDays, url.searchParams.get("fresh") === "1"), {
            keys: snapshot.keys,
            projects: snapshot.projects,
            days: effectiveDays,
            limit: 120,
          });
          return sendJson(res, 200, { ...snapshot, usage }, req);
        }

        if (method === "GET" && pathname === "/api/usage") {
          const snapshot = await loadSnapshot();
          const days = parseInt(url.searchParams.get("days") || "7", 10);
          const effectiveDays = Number.isNaN(days) ? 7 : days;
          const projectId = url.searchParams.get("projectId") || "";
          const keyId = url.searchParams.get("keyId") || "";
          const limit = Math.min(500, parseInt(url.searchParams.get("limit") || "150", 10) || 150);
          const usage = summarizeUsage(getUsageRecords(effectiveDays, url.searchParams.get("fresh") === "1"), {
            keys: snapshot.keys,
            projects: snapshot.projects,
            days: effectiveDays,
            projectId,
            keyId,
            limit,
          });
          return sendJson(res, 200, usage, req);
        }

        if (method === "PUT" && pathname === "/api/settings") {
          const body = await readBody(req);
          const next = settingsStore.update(body);
          let pingResult = { ok: false, error: "" };
          try {
            const c = getClient();
            await c.listKeys();
            pingResult = { ok: true, error: "" };
          } catch (err) {
            pingResult = { ok: false, error: err.message };
          }
          const auth = resolveAdminAuth();
          return sendJson(res, 200, {
            settings: {
              gatewayUrl: next.gatewayUrl,
              publicUrl: next.publicUrl || next.gatewayUrl,
              hasAdminKey: Boolean(auth.secret),
              adminKeySource: auth.source,
              adminKeyName: auth.name,
              adminKeyMasked: maskSecret(auth.secret),
            },
            ping: pingResult,
          });
        }

        // ---- Projects (Key Groups) ----
        if (method === "GET" && pathname === "/api/projects") {
          const snapshot = await loadSnapshot();
          return sendJson(res, 200, { projects: snapshot.projects });
        }

        if (method === "POST" && pathname === "/api/projects") {
          const body = await readBody(req);
          const project = projectStore.create(body);
          return sendJson(res, 201, { project });
        }

        const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
        if (projMatch) {
          const pid = decodeURIComponent(projMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            const project = projectStore.update(pid, body);
            return sendJson(res, 200, { project });
          }
          if (method === "DELETE") {
            const removed = projectStore.remove(pid);
            return sendJson(res, 200, { removed });
          }
        }

        const projActionMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(sync|toggle|create-issuer)$/);
        if (projActionMatch && method === "POST") {
          const pid = decodeURIComponent(projActionMatch[1]);
          const action = projActionMatch[2];
          const project = projectStore.get(pid);
          if (!project) return sendJson(res, 404, { error: `Project "${pid}" not found` });

          const body = await readBody(req);
          const client = getClient();

          if (action === "sync") {
            const { keys = [] } = await client.listKeys();
            const result = await syncProjectPolicy(client, project, keys, {
              includeLimit: Boolean(body.includeLimit),
            });
            return sendJson(res, 200, result);
          }

          if (action === "toggle") {
            const enabled = Boolean(body.enabled);
            const { keys = [] } = await client.listKeys();
            const members = keys.filter((k) => {
              if (k.admin || k.readOnly || k.browser) return false;
              const p = resolveKeyProject(k, [project]);
              return Boolean(p && p.id === project.id);
            });
            const updated = [];
            for (const k of members) {
              await client.setKeyEnabled(k.id, enabled);
              updated.push(k.id);
            }
            return sendJson(res, 200, { enabled, updated });
          }

          if (action === "create-issuer") {
            const name = String(body.name || `${project.keyPrefix || `${project.slug}/`}issuer`).trim();
            const added = await client.addKey({ name });
            const createdKey = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
            if (!createdKey) throw new MagpieError("Magpie did not return created key", 500);
            await applyPolicyToKey(client, createdKey.id, body.policy || project.policy, { includeLimit: true });
            await client.setKeyIssuer(createdKey.id, true);
            if (added.secret) {
              issuerSecrets.set(createdKey.id, added.secret);
            }
            const updatedProject = projectStore.update(project.id, { issuerKeyId: createdKey.id });
            return sendJson(res, 201, {
              project: updatedProject,
              key: createdKey,
              secret: added.secret || "",
            });
          }
        }

        // ---- Gateway Keys ----
        if (method === "GET" && pathname === "/api/keys") {
          const snapshot = await loadSnapshot();
          return sendJson(res, 200, { keys: snapshot.keys });
        }

        if (method === "POST" && pathname === "/api/keys") {
          const body = await readBody(req);
          const client = getClient();
          const project = body.projectId ? projectStore.get(body.projectId) : null;

          let name = String(body.name || "").trim();
          if (!name) return sendJson(res, 400, { error: "Key name is required" });
          if (project?.keyPrefix && body.autoPrefix !== false && !name.startsWith(project.keyPrefix)) {
            name = `${project.keyPrefix}${name}`;
          }

          const added = await client.addKey({
            name,
            readOnly: Boolean(body.readOnly),
            secret: body.secret || undefined,
          });
          const createdKey = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
          if (!createdKey) throw new MagpieError("Magpie did not return created key", 500);

          const effectivePolicy = body.policy || (project ? project.policy : null);
          if (effectivePolicy && !body.readOnly) {
            await applyPolicyToKey(client, createdKey.id, effectivePolicy, { includeLimit: true });
          }
          if (body.issues) {
            await client.setKeyIssuer(createdKey.id, true);
            if (added.secret && body.saveIssuerSecret !== false) {
              issuerSecrets.set(createdKey.id, added.secret);
            }
          }
          if (project) {
            projectStore.attachKey(project.id, createdKey.id);
          }

          const latest = await client.listKeys();
          const finalKey = (latest.keys || []).find((k) => k.id === createdKey.id) || createdKey;
          return sendJson(res, 201, {
            key: finalKey,
            secret: added.secret || "",
            projectId: project?.id || "",
          });
        }

        const keyMatch = pathname.match(/^\/api\/keys\/([^/]+)$/);
        if (keyMatch) {
          const kid = decodeURIComponent(keyMatch[1]);
          const client = getClient();
          if (method === "PUT") {
            const body = await readBody(req);
            if (body.name !== undefined) await client.renameKey(kid, String(body.name).trim());
            if (body.models !== undefined) await client.setKeyModels(kid, body.models);
            if (body.aliases !== undefined) await client.setKeyAliases(kid, body.aliases);
            if (body.accounts !== undefined) await client.setKeyAccounts(kid, body.accounts);
            if (body.limit !== undefined) await client.setKeyLimit(kid, body.limit);
            if (body.maxConcurrency !== undefined) await client.setKeyConcurrency(kid, body.maxConcurrency);
            if (body.maxSessions !== undefined) await client.setKeySessions(kid, body.maxSessions);
            if (body.serviceTier !== undefined) await client.setKeyTier(kid, body.serviceTier);
            if (body.issues !== undefined) await client.setKeyIssuer(kid, body.issues);
            if (body.enabled !== undefined) await client.setKeyEnabled(kid, body.enabled);
            if (body.projectId !== undefined) {
              if (body.projectId) projectStore.attachKey(body.projectId, kid);
              else projectStore.detachKey(kid);
            }
            const latest = await client.listKeys();
            return sendJson(res, 200, { key: (latest.keys || []).find((k) => k.id === kid) || null });
          }
          if (method === "DELETE") {
            await client.removeKey(kid);
            projectStore.detachKey(kid);
            issuerSecrets.remove(kid);
            return sendJson(res, 200, { removed: kid });
          }
        }

        const keyActionMatch = pathname.match(/^\/api\/keys\/([^/]+)\/(rotate|reset-limit|issuer-secret|issue)$/);
        if (keyActionMatch && method === "POST") {
          const kid = decodeURIComponent(keyActionMatch[1]);
          const action = keyActionMatch[2];
          const body = await readBody(req);
          const client = getClient();

          if (action === "rotate") {
            const resData = await client.rotateKey(kid, body.secret || undefined);
            if (resData.secret && issuerSecrets.get(kid)) {
              issuerSecrets.set(kid, resData.secret);
            }
            return sendJson(res, 200, { secret: resData.secret || "" });
          }

          if (action === "reset-limit") {
            await client.resetKeyLimit(kid);
            return sendJson(res, 200, { ok: true });
          }

          if (action === "issuer-secret") {
            issuerSecrets.set(kid, body.secret || "");
            return sendJson(res, 200, { saved: Boolean(body.secret) });
          }

          if (action === "issue") {
            const parentSecret = String(body.parentSecret || "").trim() || resolveIssuerSecret(kid);
            if (!parentSecret && !mockMode) {
              return sendJson(
                res,
                400,
                {
                  error:
                    "Issuer parent secret is required. Save the parent secret in KeyHub or pass parentSecret in the request.",
                },
                req,
              );
            }
            const issued = await client.issueChildKey(parentSecret, {
              name: body.name || "",
              ttl: body.ttl || "24h",
              models: body.models,
              accounts: body.accounts,
              cost: body.cost,
              tokens: body.tokens,
              readOnly: body.readOnly,
              issuerId: kid,
            });
            return sendJson(res, 201, { issued });
          }
        }

        // ---- Account Groups ----
        if (method === "POST" && pathname === "/api/account-groups") {
          const body = await readBody(req);
          const client = getClient();
          const data = await client.saveAccountGroup(body);
          return sendJson(res, 200, data);
        }

        const agMatch = pathname.match(/^\/api\/account-groups\/([^/]+)$/);
        if (agMatch && method === "DELETE") {
          const id = decodeURIComponent(agMatch[1]);
          const client = getClient();
          const data = await client.removeAccountGroup(id);
          return sendJson(res, 200, data);
        }

        return sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      }

      // ---- Static UI serving ----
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
          ...securityHeaders(true),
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
    url: `http://${host}:${actualPort}/`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };

  if (opts.returnServer) return service;
  return actualPort;
}

function sumKeySpend(keys) {
  const out = {
    today: { calls: 0, tokens: 0, cost: 0 },
    month: { calls: 0, tokens: 0, cost: 0 },
    total: { calls: 0, tokens: 0, cost: 0 },
  };
  for (const k of keys || []) {
    const sp = k?.spend;
    if (!sp) continue;
    for (const bucket of ["today", "month", "total"]) {
      const b = sp[bucket];
      if (!b) continue;
      out[bucket].calls += Number(b.calls) || 0;
      out[bucket].tokens += Number(b.tokens) || 0;
      out[bucket].cost += Number(b.cost) || 0;
    }
  }
  for (const bucket of ["today", "month", "total"]) {
    out[bucket].cost = Number(out[bucket].cost.toFixed(6));
  }
  return out;
}

function extractModelNames(resp) {
  if (!resp) return [];
  if (Array.isArray(resp.models)) {
    return resp.models
      .map((m) => (typeof m === "string" ? m : m?.id || m?.name || ""))
      .filter(Boolean);
  }
  if (Array.isArray(resp.providers)) {
    const out = [];
    for (const p of resp.providers) {
      const pid = p.id || p.name;
      if (pid) out.push(`${pid}/*`);
      for (const m of p.models || []) {
        const mid = typeof m === "string" ? m : m?.id || m?.name;
        if (mid) out.push(mid.includes("/") ? mid : `${pid}/${mid}`);
      }
    }
    return [...new Set(out)];
  }
  return [];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mock = args.includes("--mock");
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) : undefined;
  startServer({ mock, port, returnServer: true })
    .then((svc) => {
      console.log(`[magpie-keyhub] listening on ${svc.url}${mock ? " (mock mode)" : ""}`);
    })
    .catch((err) => {
      console.error(`[magpie-keyhub] failed to start:`, err);
      process.exit(1);
    });
}
