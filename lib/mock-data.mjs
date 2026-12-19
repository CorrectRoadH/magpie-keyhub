import crypto from "node:crypto";

/**
 * In-memory mock Magpie backend for `--mock` local preview, testing, and GitHub Pages demo parity.
 */
export function createMockBackend() {
  const now = Date.now();
  const h = (hrs) => new Date(now - hrs * 3600 * 1000).toISOString();
  const futureDays = (d) => new Date(now + d * 86400 * 1000).toISOString();

  const state = {
    accountGroups: [
      { id: "prod-pool", name: "Production Pool", accounts: ["codex/acct-pro-1", "codex/acct-pro-2", "vertex/sa-main"] },
      { id: "eval-pool", name: "Eval & Sandbox Pool", accounts: ["codex/acct-eval-1", "deepseek/key-batch"] },
      { id: "partner-pool", name: "External Partner Pool", accounts: ["vertex/sa-partner", "deepseek/key-ext"] },
    ],
    routingGroups: [
      { id: "chat-main", name: "Chat Main (Failover)", routing: "smart", members: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6"] },
      { id: "fast-cheap", name: "Fast & Cheap", routing: "free-cheap", members: ["deepseek/deepseek-chat", "gemini/gemini-2.5-flash"] },
    ],
    models: [
      "codex/gpt-5.4",
      "codex/gpt-5.4-mini",
      "anthropic/claude-sonnet-4-6",
      "anthropic/claude-opus-4-6",
      "vertex/gemini-2.5-pro",
      "deepseek/deepseek-chat",
      "group/chat-main",
      "group/fast-cheap",
    ],
    keys: [
      {
        id: "key_prod_reader",
        name: "prod/reader-api",
        masked: "mgp_7f2a...91c4",
        off: false,
        models: ["group/chat-main", "codex/gpt-5.4"],
        aliases: { "gpt-main": "codex/gpt-5.4" },
        accounts: ["@prod-pool"],
        limit: { period: "week", cost: 80, usedCost: 34.28 },
        maxConcurrency: 12,
        maxSessions: 40,
        serviceTier: "",
        issues: false,
      },
      {
        id: "key_prod_market",
        name: "prod/prediction-worker",
        masked: "mgp_3b9e...44d1",
        off: false,
        models: ["group/chat-main", "deepseek/deepseek-chat"],
        aliases: {},
        accounts: ["@prod-pool"],
        limit: { period: "week", cost: 40, usedCost: 12.65 },
        maxConcurrency: 8,
        maxSessions: 20,
        serviceTier: "",
        issues: false,
      },
      {
        id: "key_eval_issuer",
        name: "eval/issuer-master",
        masked: "mgp_9c10...aa02",
        off: false,
        models: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6", "group/fast-cheap"],
        aliases: { "judge-model": "codex/gpt-5.4" },
        accounts: ["@eval-pool"],
        limit: { period: "week", cost: 120, usedCost: 58.9 },
        maxConcurrency: 16,
        maxSessions: 0,
        serviceTier: "priority",
        issues: true,
      },
      {
        id: "key_eval_child_1",
        name: "eval/niceeval-run-42",
        masked: "mgp_4e21...77b8",
        off: false,
        issuer: "key_eval_issuer",
        expires: futureDays(6),
        models: ["codex/gpt-5.4"],
        accounts: ["@eval-pool"],
        limit: { period: "hours", hours: 168, cost: 30, usedCost: 22.4 },
      },
      {
        id: "key_eval_child_2",
        name: "eval/sandbox-pr-189",
        masked: "mgp_8a12...c09f",
        off: false,
        issuer: "key_eval_issuer",
        expires: futureDays(1),
        models: ["anthropic/claude-sonnet-4-6"],
        accounts: ["@eval-pool"],
        limit: { period: "hours", hours: 24, cost: 10, usedCost: 4.15 },
      },
      {
        id: "key_partner_a",
        name: "partner/acme-bot",
        masked: "mgp_5d09...12ef",
        off: false,
        models: ["group/fast-cheap"],
        aliases: { "acme-chat": "group/fast-cheap" },
        accounts: ["@partner-pool"],
        limit: { period: "month", cost: 50, usedCost: 18.72 },
        maxConcurrency: 4,
        maxSessions: 10,
        serviceTier: "",
        issues: false,
      },
      {
        id: "key_partner_b",
        name: "partner/beta-trial",
        masked: "mgp_1f88...00a1",
        off: true,
        models: ["group/fast-cheap"],
        aliases: {},
        accounts: ["@partner-pool"],
        limit: { period: "day", cost: 5, usedCost: 5.0 },
        maxConcurrency: 2,
        maxSessions: 5,
        serviceTier: "",
        issues: false,
      },
    ],
    usage: [
      { t: h(0.2), agent: "reader-backend", provider: "codex", model: "gpt-5.4", req: "gpt-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 4200, out: 1450, cache_read: 28400, cache_write: 1200, cost: 0.142, ms: 2340, ttft_ms: 410, status: 200 },
      { t: h(0.5), agent: "niceeval", provider: "codex", model: "gpt-5.4", req: "gpt-5.4", callerKeyId: "key_eval_child_1", callerKeyName: "eval/niceeval-run-42", callerIssuerId: "key_eval_issuer", in: 6100, out: 2100, cache_read: 41200, cache_write: 0, cost: 0.215, ms: 3120, ttft_ms: 520, status: 200 },
      { t: h(1.1), agent: "acme-sdk", provider: "deepseek", model: "deepseek-chat", req: "acme-chat", callerKeyId: "key_partner_a", callerKeyName: "partner/acme-bot", in: 1800, out: 920, cache_read: 9400, cache_write: 0, cost: 0.018, ms: 1180, ttft_ms: 240, status: 200 },
      { t: h(2.4), agent: "instabox-ci", provider: "anthropic", model: "claude-sonnet-4-6", req: "claude-sonnet-4-6", callerKeyId: "key_eval_child_2", callerKeyName: "eval/sandbox-pr-189", callerIssuerId: "key_eval_issuer", in: 3500, out: 1840, cache_read: 22000, cache_write: 3100, cost: 0.168, ms: 2890, ttft_ms: 610, status: 200 },
      { t: h(4.0), agent: "prediction-job", provider: "codex", model: "gpt-5.4", req: "group/chat-main", callerKeyId: "key_prod_market", callerKeyName: "prod/prediction-worker", in: 5100, out: 980, cache_read: 19500, cache_write: 0, cost: 0.121, ms: 1960, ttft_ms: 380, status: 200 },
      { t: h(6.5), agent: "beta-app", provider: "deepseek", model: "deepseek-chat", req: "group/fast-cheap", callerKeyId: "key_partner_b", callerKeyName: "partner/beta-trial", in: 900, out: 0, cache_read: 0, cache_write: 0, cost: 0, ms: 42, ttft_ms: 0, status: 429, err_type: "gateway_key_limit" },
      { t: h(14), agent: "reader-backend", provider: "codex", model: "gpt-5.4", req: "gpt-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 8200, out: 3100, cache_read: 64000, cache_write: 2000, cost: 0.312, ms: 3420, ttft_ms: 450, status: 200 },
      { t: h(26), agent: "niceeval", provider: "codex", model: "gpt-5.4", req: "gpt-5.4", callerKeyId: "key_eval_child_1", callerKeyName: "eval/niceeval-run-42", callerIssuerId: "key_eval_issuer", in: 19000, out: 8200, cache_read: 145000, cache_write: 4000, cost: 0.892, ms: 4120, ttft_ms: 490, status: 200 },
      { t: h(50), agent: "reader-backend", provider: "anthropic", model: "claude-sonnet-4-6", req: "group/chat-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 7400, out: 2900, cache_read: 51000, cache_write: 2500, cost: 0.278, ms: 2640, ttft_ms: 530, status: 200 },
      { t: h(76), agent: "acme-sdk", provider: "deepseek", model: "deepseek-chat", req: "acme-chat", callerKeyId: "key_partner_a", callerKeyName: "partner/acme-bot", in: 11200, out: 5400, cache_read: 48000, cache_write: 0, cost: 0.094, ms: 1620, ttft_ms: 280, status: 200 },
    ],
  };

  const genSecret = () => "mgp_" + crypto.randomBytes(20).toString("hex");
  const mask = (s) => `${s.slice(0, 7)}...${s.slice(-4)}`;

  const client = {
    baseUrl: "http://127.0.0.1:3425 (mock)",
    adminKey: "mock-admin-key",
    async ping() {
      return { ok: true, status: 200, data: { name: "magpie", mock: true } };
    },
    async listKeys() {
      return {
        keys: structuredClone(state.keys),
        accountNames: {
          "codex/acct-pro-1": "Codex Pro #1",
          "codex/acct-pro-2": "Codex Pro #2",
          "codex/acct-eval-1": "Codex Eval #1",
          "vertex/sa-main": "GCP Vertex Main",
          "vertex/sa-partner": "GCP Vertex Partner",
          "deepseek/key-batch": "DeepSeek Batch",
          "deepseek/key-ext": "DeepSeek External",
        },
        accountGroups: structuredClone(state.accountGroups),
      };
    },
    async listModels() {
      return { models: state.models };
    },
    async addKey({ name, readOnly = false, secret }) {
      const s = secret || genSecret();
      const k = {
        id: "key_" + crypto.randomBytes(5).toString("hex"),
        name,
        masked: mask(s),
        off: false,
        readOnly: Boolean(readOnly),
        models: [],
        aliases: {},
        accounts: [],
        limit: null,
        maxConcurrency: 0,
        maxSessions: 0,
        serviceTier: "",
        issues: false,
      };
      state.keys.push(k);
      return { keys: structuredClone(state.keys), secret: s };
    },
    async renameKey(keyId, name) {
      const k = findKey(state.keys, keyId);
      k.name = name;
      return { keys: structuredClone(state.keys) };
    },
    async rotateKey(keyId, secret) {
      const k = findKey(state.keys, keyId);
      const s = secret || genSecret();
      k.masked = mask(s);
      return { keys: structuredClone(state.keys), secret: s };
    },
    async setKeyEnabled(keyId, enabled) {
      const k = findKey(state.keys, keyId);
      k.off = !enabled;
      return { keys: structuredClone(state.keys) };
    },
    async removeKey(keyId) {
      const idx = state.keys.findIndex((k) => k.id === keyId);
      if (idx < 0) throw new Error("Key not found");
      state.keys.splice(idx, 1);
      return { keys: structuredClone(state.keys) };
    },
    async setKeyModels(keyId, models) {
      findKey(state.keys, keyId).models = models || [];
      return { keys: structuredClone(state.keys) };
    },
    async setKeyAliases(keyId, aliases) {
      findKey(state.keys, keyId).aliases = aliases || {};
      return { keys: structuredClone(state.keys) };
    },
    async setKeyAccounts(keyId, accounts) {
      findKey(state.keys, keyId).accounts = accounts || [];
      return { keys: structuredClone(state.keys) };
    },
    async setKeyLimit(keyId, limit) {
      findKey(state.keys, keyId).limit = limit || null;
      return { keys: structuredClone(state.keys) };
    },
    async resetKeyLimit(keyId) {
      const k = findKey(state.keys, keyId);
      if (k.limit) k.limit.usedCost = 0;
      return { keys: structuredClone(state.keys) };
    },
    async setKeyConcurrency(keyId, n) {
      findKey(state.keys, keyId).maxConcurrency = Number(n) || 0;
      return { keys: structuredClone(state.keys) };
    },
    async setKeySessions(keyId, n) {
      findKey(state.keys, keyId).maxSessions = Number(n) || 0;
      return { keys: structuredClone(state.keys) };
    },
    async setKeyTier(keyId, tier) {
      findKey(state.keys, keyId).serviceTier = tier || "";
      return { keys: structuredClone(state.keys) };
    },
    async setKeyIssuer(keyId, issues) {
      findKey(state.keys, keyId).issues = Boolean(issues);
      return { keys: structuredClone(state.keys) };
    },
    async listAccountGroups() {
      return { groups: structuredClone(state.accountGroups) };
    },
    async saveAccountGroup(group) {
      const id = group.id || group.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      const idx = state.accountGroups.findIndex((g) => g.id === id);
      const saved = { id, name: group.name, accounts: group.accounts || [] };
      if (idx >= 0) state.accountGroups[idx] = saved;
      else state.accountGroups.push(saved);
      return { groups: structuredClone(state.accountGroups) };
    },
    async removeAccountGroup(id) {
      state.accountGroups = state.accountGroups.filter((g) => g.id !== id);
      return { groups: structuredClone(state.accountGroups) };
    },
    async listRoutingGroups() {
      return { groups: structuredClone(state.routingGroups) };
    },
    async issueChildKey(_parentSecret, { name, ttl, models, accounts, cost, tokens, readOnly, issuerId }) {
      const s = genSecret();
      const ttlMs = parseMockTTL(ttl);
      const expires = new Date(Date.now() + ttlMs).toISOString();
      const parent = state.keys.find((k) => k.id === issuerId) || state.keys.find((k) => k.issues);
      const k = {
        id: "key_" + crypto.randomBytes(5).toString("hex"),
        name: name || "Issued Child",
        masked: mask(s),
        off: false,
        issuer: parent ? parent.id : "",
        expires,
        models: models || [],
        accounts: accounts || [],
        limit: cost || tokens ? { period: "hours", hours: Math.max(1, Math.ceil(ttlMs / 3600000)), cost: Number(cost) || 0, tokens: Number(tokens) || 0 } : null,
        readOnly: Boolean(readOnly),
      };
      state.keys.push(k);
      return { id: k.id, name: k.name, key: s, expires, issuer: k.issuer, models: k.models, accounts: k.accounts, limit: k.limit };
    },
    async revokeIssuedKey(_parentSecret, childKeyId) {
      state.keys = state.keys.filter((k) => k.id !== childKeyId);
      return { revoked: childKeyId };
    },
  };

  const defaultProjects = [
    {
      name: "Production Services",
      slug: "prod",
      description: "Internal K3s production microservices (Reader, Prediction Market)",
      color: "#3b82f6",
      keyPrefix: "prod/",
      keyIds: ["key_prod_reader", "key_prod_market"],
      issuerKeyId: "",
      policy: {
        models: ["group/chat-main", "codex/gpt-5.4"],
        aliases: { "gpt-main": "codex/gpt-5.4" },
        accounts: ["@prod-pool"],
        limit: { period: "week", cost: 50 },
        maxConcurrency: 10,
        maxSessions: 30,
        serviceTier: "",
      },
    },
    {
      name: "Eval & Sandboxes",
      slug: "eval",
      description: "Benchmark runners & short-lived cloud sandboxes sharing a $120/wk Issuer parent budget",
      color: "#8b5cf6",
      keyPrefix: "eval/",
      keyIds: [],
      issuerKeyId: "key_eval_issuer",
      policy: {
        models: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6", "group/fast-cheap"],
        aliases: { "judge-model": "codex/gpt-5.4" },
        accounts: ["@eval-pool"],
        limit: { period: "week", cost: 30 },
        maxConcurrency: 16,
        maxSessions: 0,
        serviceTier: "priority",
      },
    },
    {
      name: "External Partners",
      slug: "partner",
      description: "Customer-facing API keys with strict cost caps and fast-cheap routing",
      color: "#10b981",
      keyPrefix: "partner/",
      keyIds: ["key_partner_a", "key_partner_b"],
      issuerKeyId: "",
      policy: {
        models: ["group/fast-cheap"],
        aliases: { "acme-chat": "group/fast-cheap" },
        accounts: ["@partner-pool"],
        limit: { period: "month", cost: 50 },
        maxConcurrency: 4,
        maxSessions: 10,
        serviceTier: "",
      },
    },
  ];

  return {
    client,
    readUsageRecords: () => state.usage,
    defaultProjects,
  };
}

function findKey(keys, id) {
  const k = keys.find((x) => x.id === id);
  if (!k) throw new Error(`Key "${id}" not found`);
  return k;
}

function parseMockTTL(ttl) {
  if (typeof ttl === "number") return ttl * 1000;
  const s = String(ttl || "24h").trim();
  const m = s.match(/^(\d+(?:\.\d+)?)(m|h|d)$/i);
  if (!m) return 24 * 3600 * 1000;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === "m") return val * 60 * 1000;
  if (unit === "d") return val * 86400 * 1000;
  return val * 3600 * 1000;
}
