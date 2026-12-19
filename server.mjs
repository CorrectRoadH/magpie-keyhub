#!/usr/bin/env node
// magpie-keyhub v0.3 — Zero-Proxy Hierarchical Tree & Creation Wrapper for Native Magpie Gateway Keys.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PORT,
  SettingsStore,
  discoverMagpieAdminKey,
  listLocalMagpieKeys,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "./lib/config.mjs";
import { MagpieClient, MagpieError } from "./lib/magpie-client.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "./lib/tree.mjs";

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

const VALID_PERIODS = new Set(["today", "7d", "30d", "all"]);
const USAGE_CACHE_TTL_MS = 20_000;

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

function toMagpieLimit(budget) {
  if (!budget || !budget.period || (!budget.cost && !budget.tokens)) return null;
  const limit = { period: budget.period };
  if (Number(budget.cost) > 0) limit.cost = Number(budget.cost);
  if (Number(budget.tokens) > 0) limit.tokens = Math.floor(Number(budget.tokens));
  return limit;
}

function extractBudgetFromMagpieKey(mk) {
  const lims = Array.isArray(mk?.limits) ? mk.limits : mk?.limit ? [mk.limit] : [];
  const first = lims.find((l) => l && (Number(l.cost) > 0 || Number(l.tokens) > 0));
  if (!first) return null;
  return {
    period: first.period || "month",
    cost: Number(first.cost) || 0,
    tokens: Number(first.tokens) || 0,
  };
}

function emptyUsage() {
  return { calls: 0, tokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
}

function addUsage(dst, src) {
  dst.calls += Number(src.calls) || 0;
  dst.tokens += Number(src.tokens) || 0;
  dst.input += Number(src.input) || 0;
  dst.output += Number(src.output) || 0;
  dst.cacheRead += Number(src.cacheRead) || 0;
  dst.cacheWrite += Number(src.cacheWrite) || 0;
  dst.cost = Number((dst.cost + (Number(src.cost) || 0)).toFixed(6));
}

function createMockMagpieClient(treeStore) {
  let seq = 4;
  const keys = [
    {
      id: "mk_reader_k3s",
      name: "reader-k3s",
      masked: "sk-magp...a3f1",
      off: false,
      models: ["codex/gpt-6.3-astra"],
      aliases: { "gpt-6.3-astra": "codex/gpt-6.3-astra" },
      limits: [{ period: "week", cost: 100 }],
    },
    {
      id: "mk_reader_emb",
      name: "reader-embedding",
      masked: "sk-magp...9c04",
      off: false,
      models: ["google-vertex/gemini-embedding-001"],
      aliases: {},
      limits: [],
    },
    {
      id: "mk_niceeval",
      name: "niceeval-eval",
      masked: "sk-magp...5e12",
      off: false,
      models: ["codex/gpt-6.3-astra", "group/deepseek-v4-1-flash"],
      aliases: {},
      limits: [{ period: "week", cost: 50 }],
    },
  ];
  const usageByPeriod = {
    today: [
      { id: "mk_reader_k3s", calls: 412, input: 1_200_000, output: 180_000, cache_read: 6_400_000, cache_write: 0, cost: 19.36 },
      { id: "mk_reader_emb", calls: 2150, input: 520_000, output: 0, cache_read: 0, cache_write: 0, cost: 0.078 },
      { id: "mk_niceeval", calls: 88, input: 340_000, output: 64_000, cache_read: 900_000, cache_write: 0, cost: 5.64 },
    ],
    "7d": [
      { id: "mk_reader_k3s", calls: 2890, input: 8_400_000, output: 1_240_000, cache_read: 42_000_000, cache_write: 0, cost: 133.6 },
      { id: "mk_reader_emb", calls: 15200, input: 3_600_000, output: 0, cache_read: 0, cache_write: 0, cost: 0.54 },
      { id: "mk_niceeval", calls: 420, input: 1_500_000, output: 280_000, cache_read: 4_100_000, cache_write: 0, cost: 24.84 },
    ],
    "30d": [
      { id: "mk_reader_k3s", calls: 9840, input: 28_000_000, output: 4_100_000, cache_read: 145_000_000, cache_write: 0, cost: 446.0 },
      { id: "mk_reader_emb", calls: 48200, input: 11_400_000, output: 0, cache_read: 0, cache_write: 0, cost: 1.71 },
      { id: "mk_niceeval", calls: 1210, input: 4_200_000, output: 810_000, cache_read: 11_500_000, cache_write: 0, cost: 70.6 },
    ],
  };

  if (treeStore.listGroups().length === 0) {
    const gReader = treeStore.createGroup({
      name: "Reader",
      slug: "reader",
      description: "Reader production & embedding keys",
      defaults: { models: ["codex/gpt-6.3-astra"], budget: { period: "week", cost: 100 } },
    });
    const gProd = treeStore.createGroup({ name: "prod", slug: "reader-prod", parentGroupId: gReader.id });
    const gEval = treeStore.createGroup({
      name: "NiceEval",
      slug: "niceeval",
      description: "Benchmark & eval keys",
      defaults: { models: ["codex/gpt-6.3-astra", "group/deepseek-v4-1-flash"], budget: { period: "week", cost: 50 } },
    });
    treeStore.assignKey("mk_reader_k3s", { groupId: gProd.id });
    treeStore.assignKey("mk_reader_emb", { groupId: gProd.id });
    treeStore.assignKey("mk_niceeval", { groupId: gEval.id });
  }

  const find = (id) => {
    const k = keys.find((x) => x.id === id);
    if (!k) throw new MagpieError(`Key "${id}" not found`, 404);
    return k;
  };

  return {
    async listKeys() { return { keys: keys.map((k) => ({ ...k })) }; },
    async listModels() { return { models: ["group/deepseek-v4-1-flash", "group/fast-json", "codex/gpt-6.3-astra", "google-vertex/gemini-embedding-001"] }; },
    async listPublicModels() { return { data: [{ id: "group/deepseek-v4-1-flash" }, { id: "codex/gpt-6.3-astra" }] }; },
    async getUsage(period = "30d") { return { period, callerKeys: usageByPeriod[period] || usageByPeriod["30d"] }; },
    async addKey({ name }) {
      const id = `mk_mock_${seq++}_${crypto.randomBytes(2).toString("hex")}`;
      const secret = `sk-magpie-key-mock-${crypto.randomBytes(12).toString("hex")}`;
      const created = { id, name, masked: `${secret.slice(0, 14)}…${secret.slice(-4)}`, off: false, models: [], aliases: {}, limits: [] };
      keys.push(created);
      return { keys: keys.map((k) => ({ ...k })), secret };
    },
    async renameKey(id, name) { find(id).name = name; return { keys }; },
    async rotateKey(id) {
      const k = find(id);
      const secret = `sk-magpie-key-rot-${crypto.randomBytes(12).toString("hex")}`;
      k.masked = `${secret.slice(0, 14)}…${secret.slice(-4)}`;
      return { keys, secret };
    },
    async setKeyEnabled(id, enabled) { find(id).off = !enabled; return { keys }; },
    async removeKey(id) {
      const i = keys.findIndex((x) => x.id === id);
      if (i >= 0) keys.splice(i, 1);
      return { keys };
    },
    async setKeyModels(id, models) { find(id).models = models || []; return { keys }; },
    async setKeyAliases(id, aliases) { find(id).aliases = aliases || {}; return { keys }; },
    async setKeyAccounts(id, accounts) { find(id).accounts = accounts || []; return { keys }; },
    async setKeyLimit(id, limit) { find(id).limits = limit ? [limit] : []; return { keys }; },
    async setKeyConcurrency(id, n) { find(id).maxConcurrency = Number(n) || 0; return { keys }; },
    async setKeySessions(id, n) { find(id).maxSessions = Number(n) || 0; return { keys }; },
  };
}

export async function startServer(opts = {}) {
  // Always loopback-only: KeyHub v0.3 is a pure Magpie management UI & CLI wrapper (zero inference proxy).
  const host = "127.0.0.1";
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.PORT || DEFAULT_PORT);
  const mockMode = Boolean(opts.mock || process.env.KEYHUB_MOCK === "1");
  const configDir = resolveMagpieConfigDir(opts.configDir, ROOT);

  const candidates = resolveGatewayCandidates(opts.gateway);
  const settingsStore = new SettingsStore(configDir, {
    gatewayUrl: candidates[0] || "http://127.0.0.1:3425",
    adminKey: opts.adminKey || process.env.MAGPIE_ADMIN_KEY || "",
    publicUrl: opts.publicUrl || process.env.MAGPIE_PUBLIC_URL || "",
  });

  const treeStore = new TreeStore(configDir);
  const mockClient = mockMode ? createMockMagpieClient(treeStore) : null;
  const pageToken = opts.token || process.env.KEYHUB_TOKEN || crypto.randomBytes(24).toString("hex");
  const usageCache = new Map(); // period -> { fetchedAt, byKey: Map<id, usage> }

  const resolveAdminAuth = () => {
    const s = settingsStore.read();
    if (s.adminKey) return { secret: s.adminKey, source: "settings", name: "Configured Key" };
    const auto = discoverMagpieAdminKey(configDir);
    if (auto) return { secret: auto.secret, source: "magpie-caller-keys", name: auto.name };
    return { secret: "", source: "none", name: "" };
  };

  const resolveMagpieUrl = () => {
    const s = settingsStore.read();
    return s.gatewayUrl || candidates[0] || "http://127.0.0.1:3425";
  };

  const getClient = () => {
    if (mockMode) return mockClient;
    const auth = resolveAdminAuth();
    return new MagpieClient({ baseUrl: resolveMagpieUrl(), adminKey: auth.secret });
  };

  const fetchUsageByKey = async (client, period, { force = false } = {}) => {
    const p = VALID_PERIODS.has(period) ? period : "30d";
    const cached = usageCache.get(p);
    if (!force && cached && Date.now() - cached.fetchedAt < USAGE_CACHE_TTL_MS) {
      return cached.byKey;
    }
    const byKey = new Map();
    try {
      const resp = await client.getUsage(p);
      for (const ck of resp?.callerKeys || []) {
        const id = ck.callerKeyId || ck.id;
        if (!id) continue;
        const input = Number(ck.input) || 0;
        const output = Number(ck.output) || 0;
        const cacheRead = Number(ck.cache_read ?? ck.cacheRead) || 0;
        const cacheWrite = Number(ck.cache_write ?? ck.cacheWrite) || 0;
        byKey.set(id, {
          calls: Number(ck.calls) || 0,
          input,
          output,
          cacheRead,
          cacheWrite,
          tokens: input + output + cacheRead + cacheWrite,
          cost: Number((Number(ck.cost) || 0).toFixed(6)),
        });
      }
      usageCache.set(p, { fetchedAt: Date.now(), byKey });
    } catch {
      if (cached) return cached.byKey;
    }
    return byKey;
  };

  const loadSnapshot = async (periodRaw = "30d", { forceUsage = false } = {}) => {
    const period = VALID_PERIODS.has(periodRaw) ? periodRaw : "30d";
    const tree = treeStore.load();
    const settings = settingsStore.read();
    const auth = resolveAdminAuth();
    const client = getClient();

    let rawMagpieKeys = [];
    let models = [];
    let usageByKey = new Map();
    let connected = mockMode;
    let canWrite = mockMode || Boolean(auth.secret);
    let connectError = "";

    if (mockMode || auth.secret) {
      const [kRes, mRes, uRes] = await Promise.allSettled([
        client.listKeys(),
        client.listModels(),
        fetchUsageByKey(client, period, { force: forceUsage }),
      ]);
      if (kRes.status === "fulfilled") {
        rawMagpieKeys = (kRes.value?.keys || []).filter((k) => !k.readOnly && !k.browser && !k.admin);
        connected = true;
      } else {
        connectError = kRes.reason?.message || "Unable to connect to Magpie Management API";
      }
      if (mRes.status === "fulfilled") models = extractModelNames(mRes.value);
      if (uRes.status === "fulfilled") usageByKey = uRes.value;
    }

    // Zero-auth local fallback when no admin key is present
    if (!connected && !mockMode) {
      const localKeys = listLocalMagpieKeys(configDir);
      if (localKeys.length > 0) {
        rawMagpieKeys = localKeys;
        connected = true;
      }
      try {
        const pub = await client.listPublicModels();
        models = extractModelNames(pub);
        connected = true;
      } catch {
        // ignore
      }
    }

    const validGroupIds = new Set(tree.groups.map((g) => g.id));
    const keys = rawMagpieKeys.map((mk) => {
      const a = tree.keyAssignments[mk.id] || {};
      const groupId = a.groupId && validGroupIds.has(a.groupId) ? a.groupId : "";
      const spend = usageByKey.get(mk.id) || emptyUsage();
      return {
        id: mk.id,
        name: mk.name || mk.id,
        masked: mk.masked || "",
        off: Boolean(mk.off),
        groupId,
        owner: a.owner || "",
        note: a.note || "",
        models: Array.isArray(mk.models) ? mk.models : [],
        aliases: mk.aliases && typeof mk.aliases === "object" ? mk.aliases : {},
        accounts: Array.isArray(mk.accounts) ? mk.accounts : [],
        budget: extractBudgetFromMagpieKey(mk),
        maxConcurrency: Number(mk.maxConcurrency) || 0,
        maxSessions: Number(mk.maxSessions) || 0,
        spend,
      };
    });

    // Roll up native Magpie usage per group & total
    const groupSpendMap = new Map(tree.groups.map((g) => [g.id, emptyUsage()]));
    const parentByGroup = new Map(tree.groups.map((g) => [g.id, g.parentGroupId]));
    const spendSummary = emptyUsage();

    for (const k of keys) {
      addUsage(spendSummary, k.spend);
      let cursor = k.groupId;
      const seen = new Set();
      while (cursor && !seen.has(cursor) && groupSpendMap.has(cursor)) {
        seen.add(cursor);
        addUsage(groupSpendMap.get(cursor), k.spend);
        cursor = parentByGroup.get(cursor);
      }
    }

    const groups = tree.groups.map((g) => {
      const subIds = collectSubtreeGroupIds(g.id, tree.groups);
      const memberKeys = keys.filter((k) => k.groupId && subIds.has(k.groupId));
      const allPaused = memberKeys.length > 0 && memberKeys.every((k) => k.off);
      return {
        ...g,
        allPaused,
        spend: groupSpendMap.get(g.id) || emptyUsage(),
      };
    });

    const magpiePublicUrl = settings.publicUrl || process.env.MAGPIE_PUBLIC_URL || resolveMagpieUrl();

    return {
      version: 3,
      mock: mockMode,
      connected,
      canWrite,
      connectError,
      period,
      settings: {
        gatewayUrl: resolveMagpieUrl(),
        publicUrl: magpiePublicUrl,
        hasAdminKey: Boolean(auth.secret),
        adminKeySource: auth.source,
        adminKeyName: auth.name,
        adminKeyMasked: maskSecret(auth.secret),
      },
      spendSummary,
      groups,
      keys,
      models,
    };
  };

  const applyNativeKeyPolicy = async (client, keyId, policy = {}) => {
    if (policy.models !== undefined) await client.setKeyModels(keyId, policy.models || []);
    if (policy.aliases !== undefined) await client.setKeyAliases(keyId, policy.aliases || {});
    if (policy.accounts !== undefined) await client.setKeyAccounts(keyId, policy.accounts || []);
    if (policy.budget !== undefined) await client.setKeyLimit(keyId, toMagpieLimit(policy.budget));
    if (policy.maxConcurrency !== undefined) await client.setKeyConcurrency(keyId, policy.maxConcurrency || 0);
    if (policy.maxSessions !== undefined) await client.setKeySessions(keyId, policy.maxSessions || 0);
  };

  const server = http.createServer(async (req, res) => {
    res._keyhubReq = req;
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = url.pathname;
      const method = req.method || "GET";

      if (method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { ok: true, service: "magpie-keyhub", version: 3, mock: mockMode });
      }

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
          const period = url.searchParams.get("period") || "30d";
          const forceUsage = url.searchParams.get("fresh") === "1";
          return sendJson(res, 200, await loadSnapshot(period, { forceUsage }));
        }

        if (method === "PUT" && pathname === "/api/settings") {
          const body = await readBody(req);
          const next = settingsStore.update(body);
          usageCache.clear();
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
              publicUrl: next.publicUrl || process.env.MAGPIE_PUBLIC_URL || resolveMagpieUrl(),
              hasAdminKey: Boolean(auth.secret),
              adminKeySource: auth.source,
              adminKeyName: auth.name,
              adminKeyMasked: maskSecret(auth.secret),
            },
            ping,
          });
        }

        // ---- Groups ----
        if (method === "POST" && pathname === "/api/groups") {
          const body = await readBody(req);
          return sendJson(res, 201, { group: treeStore.createGroup(body) });
        }

        const grpToggleMatch = pathname.match(/^\/api\/groups\/([^/]+)\/toggle$/);
        if (grpToggleMatch && method === "POST") {
          const gid = decodeURIComponent(grpToggleMatch[1]);
          const body = await readBody(req);
          const enabled = Boolean(body.enabled);
          const tree = treeStore.load();
          const subIds = collectSubtreeGroupIds(gid, tree.groups);
          const client = getClient();
          const targetKeyIds = Object.entries(tree.keyAssignments)
            .filter(([, a]) => a.groupId && subIds.has(a.groupId))
            .map(([kid]) => kid);
          for (const kid of targetKeyIds) {
            await client.setKeyEnabled(kid, enabled);
          }
          return sendJson(res, 200, { updated: targetKeyIds.length, enabled });
        }

        const grpSyncMatch = pathname.match(/^\/api\/groups\/([^/]+)\/sync-defaults$/);
        if (grpSyncMatch && method === "POST") {
          const gid = decodeURIComponent(grpSyncMatch[1]);
          const tree = treeStore.load();
          const subIds = collectSubtreeGroupIds(gid, tree.groups);
          const defaults = resolveGroupDefaults(gid, tree);
          const client = getClient();
          const targetKeyIds = Object.entries(tree.keyAssignments)
            .filter(([, a]) => a.groupId && subIds.has(a.groupId))
            .map(([kid]) => kid);
          for (const kid of targetKeyIds) {
            await applyNativeKeyPolicy(client, kid, {
              models: defaults.models,
              aliases: defaults.aliases,
              budget: defaults.budget,
            });
          }
          return sendJson(res, 200, { synced: targetKeyIds.length });
        }

        const grpMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
        if (grpMatch) {
          const gid = decodeURIComponent(grpMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            return sendJson(res, 200, { group: treeStore.updateGroup(gid, body) });
          }
          if (method === "DELETE") {
            return sendJson(res, 200, { removed: treeStore.removeGroup(gid) });
          }
        }

        // ---- Native Magpie Gateway Keys ----
        if (method === "POST" && pathname === "/api/keys") {
          const body = await readBody(req);
          const name = String(body.name || "").trim();
          if (!name) throw new MagpieError("Key name is required", 400);

          const client = getClient();
          const tree = treeStore.load();
          const groupId = String(body.groupId || "").trim();
          const grpDefaults = groupId ? resolveGroupDefaults(groupId, tree) : null;

          const added = await client.addKey({ name, secret: body.secret });
          const created = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
          if (!created) throw new MagpieError("Magpie did not return created key", 500);

          // Apply explicit policy or inherit selected group's defaults natively in Magpie
          const models = body.models !== undefined ? body.models : (grpDefaults?.models || []);
          const aliases = body.aliases !== undefined ? body.aliases : (grpDefaults?.aliases || {});
          const accounts = body.accounts !== undefined ? body.accounts : (grpDefaults?.accounts || []);
          const budget = body.budget !== undefined ? body.budget : (grpDefaults?.budget || null);
          const maxConcurrency = body.maxConcurrency !== undefined ? body.maxConcurrency : (grpDefaults?.maxConcurrency || 0);
          const maxSessions = body.maxSessions !== undefined ? body.maxSessions : (grpDefaults?.maxSessions || 0);

          await applyNativeKeyPolicy(client, created.id, {
            models: models.length ? models : undefined,
            aliases: Object.keys(aliases).length ? aliases : undefined,
            accounts: accounts.length ? accounts : undefined,
            budget: budget || undefined,
            maxConcurrency: maxConcurrency > 0 ? maxConcurrency : undefined,
            maxSessions: maxSessions > 0 ? maxSessions : undefined,
          });

          if (groupId || body.owner || body.note) {
            treeStore.assignKey(created.id, { groupId, owner: body.owner || "", note: body.note || "" });
          }

          return sendJson(res, 201, {
            key: { id: created.id, name: created.name, masked: created.masked || "", groupId },
            secret: added.secret || "",
          });
        }

        const rotMatch = pathname.match(/^\/api\/keys\/([^/]+)\/rotate$/);
        if (rotMatch && method === "POST") {
          const kid = decodeURIComponent(rotMatch[1]);
          const body = await readBody(req);
          const rotated = await getClient().rotateKey(kid, body.secret);
          return sendJson(res, 200, { secret: rotated.secret || "" });
        }

        const keyMatch = pathname.match(/^\/api\/keys\/([^/]+)$/);
        if (keyMatch) {
          const kid = decodeURIComponent(keyMatch[1]);
          if (method === "PUT") {
            const body = await readBody(req);
            const client = getClient();

            if (body.groupId !== undefined || body.owner !== undefined || body.note !== undefined) {
              treeStore.assignKey(kid, {
                groupId: body.groupId,
                owner: body.owner,
                note: body.note,
              });
            }
            if (body.name !== undefined && String(body.name).trim()) {
              await client.renameKey(kid, String(body.name).trim());
            }
            if (body.off !== undefined) {
              await client.setKeyEnabled(kid, !body.off);
            }
            await applyNativeKeyPolicy(client, kid, {
              models: body.models,
              aliases: body.aliases,
              accounts: body.accounts,
              budget: body.budget,
              maxConcurrency: body.maxConcurrency,
              maxSessions: body.maxSessions,
            });
            return sendJson(res, 200, { ok: true, id: kid });
          }
          if (method === "DELETE") {
            await getClient().removeKey(kid);
            treeStore.unassignKey(kid);
            return sendJson(res, 200, { removed: kid });
          }
        }

        return sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      }

      // Static UI serving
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
    url: `http://${host}:${actualPort}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  return opts.returnServer ? service : actualPort;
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
  uniq.sort((a, b) => {
    const rank = (s) => (s.startsWith("group/") ? 0 : s.endsWith("/*") ? 1 : 2);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return uniq;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const mock = args.includes("--mock");
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) : undefined;
  startServer({ mock, port, returnServer: true })
    .then((svc) => {
      console.log(`[magpie-keyhub] listening on ${svc.url}${mock ? " (mock)" : ""}`);
    })
    .catch((err) => {
      console.error(`[magpie-keyhub] failed to start:`, err);
      process.exit(1);
    });
}
