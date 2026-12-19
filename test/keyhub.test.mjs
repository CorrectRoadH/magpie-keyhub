import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { runCli, writeEnvFile } from "../cli/index.mjs";
import plugin from "../index.mjs";
import { MagpieClient } from "../lib/magpie-client.mjs";
import { ProjectStore, resolveKeyProject, syncProjectPolicy } from "../lib/projects.mjs";
import { UsageReader, summarizeUsage } from "../lib/usage.mjs";
import { startServer } from "../server.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "magpie-keyhub-test-"));
}

/**
 * Lightweight fake Magpie HTTP server enforcing the real Magpie rules:
 * - Admin API requires Bearer adminKey and rejects Origin / Sec-Fetch-* headers
 * - Issuer API (/v1/magpie/keys) requires Bearer parentKey with issues=true
 */
async function startFakeMagpie() {
  const keys = [];
  const accountGroups = [{ id: "prod-pool", name: "Prod Pool", accounts: ["codex/a1"] }];
  const adminKey = "mgp_admin_test_secret_12345";
  const secretsById = new Map();
  let seq = 1;

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const body = bodyText ? JSON.parse(bodyText) : {};
    const url = new URL(req.url, "http://127.0.0.1");

    const send = (status, data) => {
      const s = JSON.stringify(data);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(s);
    };

    if (url.pathname.startsWith("/v1/magpie/admin/")) {
      if (req.headers.origin || req.headers["sec-fetch-mode"]) {
        return send(403, { error: { code: "admin_browser_refused", message: "browser headers refused" } });
      }
      if (req.headers.authorization !== `Bearer ${adminKey}`) {
        return send(401, { error: { message: "unauthorized" } });
      }

      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/gateway-keys") {
        return send(200, { keys, accountNames: { "codex/a1": "Codex #1" }, accountGroups });
      }
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/gateway-keys/models") {
        return send(200, { models: ["codex/gpt-5.4", "group/chat-main"] });
      }
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/routing-groups") {
        return send(200, { groups: [{ id: "chat-main", name: "Chat Main", routing: "smart", members: ["codex/gpt-5.4"] }] });
      }
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/account-groups") {
        return send(200, { groups: accountGroups });
      }

      const actMatch = url.pathname.match(/^\/v1\/magpie\/admin\/gateway-keys\/([^/]+)$/);
      if (req.method === "POST" && actMatch) {
        const action = actMatch[1];
        if (action === "add-key") {
          const id = `k_${seq++}`;
          const secret = `mgp_secret_${id}_${Math.random().toString(16).slice(2, 10)}`;
          secretsById.set(id, secret);
          keys.push({
            id,
            name: body.name,
            masked: `${secret.slice(0, 7)}...${secret.slice(-4)}`,
            off: false,
            models: [],
            aliases: {},
            accounts: [],
            limit: null,
            maxConcurrency: 0,
            maxSessions: 0,
            serviceTier: "",
            issues: false,
          });
          return send(200, { keys, secret, accountGroups });
        }
        const k = keys.find((x) => x.id === body.key);
        if (!k) return send(404, { error: { message: "key not found" } });
        if (action === "rename-key") k.name = body.name;
        if (action === "models-key") k.models = body.models || [];
        if (action === "aliases-key") k.aliases = body.aliases || {};
        if (action === "accounts-key") k.accounts = body.accounts || [];
        if (action === "limit-key") k.limit = body.limit || null;
        if (action === "concurrency-key") k.maxConcurrency = body.maxConcurrency || 0;
        if (action === "sessions-key") k.maxSessions = body.maxSessions || 0;
        if (action === "tier-key") k.serviceTier = body.serviceTier || "";
        if (action === "issuer-key") k.issues = Boolean(body.issues);
        if (action === "on-key") k.off = false;
        if (action === "off-key") k.off = true;
        if (action === "rotate-key") {
          const secret = `mgp_rot_${k.id}_${seq++}`;
          secretsById.set(k.id, secret);
          k.masked = `${secret.slice(0, 7)}...${secret.slice(-4)}`;
          return send(200, { keys, secret });
        }
        if (action === "remove-key") {
          const idx = keys.findIndex((x) => x.id === k.id);
          keys.splice(idx, 1);
        }
        return send(200, { keys, accountGroups });
      }
    }

    if (req.method === "POST" && url.pathname === "/v1/magpie/keys") {
      const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const parentEntry = [...secretsById.entries()].find(([, s]) => s === auth);
      const parent = parentEntry ? keys.find((k) => k.id === parentEntry[0]) : null;
      if (!parent || !parent.issues) {
        return send(403, { error: { message: "key cannot issue child keys" } });
      }
      const id = `k_child_${seq++}`;
      const secret = `mgp_child_${id}`;
      const expires = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const child = {
        id,
        name: body.name || "child",
        masked: `${secret.slice(0, 7)}...${secret.slice(-4)}`,
        issuer: parent.id,
        expires,
        models: body.models || [],
        accounts: body.accounts || [],
        limit: body.cost ? { period: "hours", hours: 24, cost: body.cost } : null,
      };
      keys.push(child);
      return send(201, { ...child, key: secret });
    }

    send(404, { error: "not found" });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    adminKey,
    keys,
    close: () => new Promise((r) => server.close(r)),
  };
}

describe("plugin manifest & zero side-effect import", () => {
  it("exports plugin object without starting server on import", () => {
    assert.equal(plugin.id, "magpie-keyhub");
    assert.equal(typeof plugin.server, "function");
  });
});

describe("ProjectStore & policy synchronization", () => {
  it("creates projects, resolves key membership, and syncs policy to Magpie", async () => {
    const dir = makeTempDir();
    const fake = await startFakeMagpie();
    try {
      const store = new ProjectStore(dir);
      const proj = store.create({
        name: "Production",
        slug: "prod",
        keyPrefix: "prod/",
        policy: {
          accounts: ["@prod-pool"],
          models: ["group/chat-main"],
          aliases: { "gpt-main": "codex/gpt-5.4" },
          limit: { period: "week", cost: 40 },
          maxConcurrency: 8,
        },
      });

      const client = new MagpieClient({ baseUrl: fake.url, adminKey: fake.adminKey });
      const added = await client.addKey({ name: "prod/reader" });
      const key = added.keys[0];
      assert.equal(resolveKeyProject(key, store.list())?.id, proj.id);

      const syncRes = await syncProjectPolicy(client, proj, added.keys, { includeLimit: true });
      assert.equal(syncRes.updated.length, 1);

      const latest = (await client.listKeys()).keys[0];
      assert.deepEqual(latest.accounts, ["@prod-pool"]);
      assert.deepEqual(latest.models, ["group/chat-main"]);
      assert.deepEqual(latest.aliases, { "gpt-main": "codex/gpt-5.4" });
      assert.equal(latest.limit.cost, 40);
      assert.equal(latest.maxConcurrency, 8);
    } finally {
      await fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("UsageReader & summarizeUsage", () => {
  it("aggregates spend, cache hit rate, and project attribution from usage.jsonl", () => {
    const dir = makeTempDir();
    try {
      const now = new Date().toISOString();
      const lines = [
        JSON.stringify({ t: now, agent: "reader", provider: "codex", model: "gpt-5.4", callerKeyId: "k1", callerKeyName: "prod/reader", in: 2000, out: 500, cache_read: 8000, cache_write: 0, cost: 0.25, ms: 1200, ttft_ms: 300, status: 200 }),
        JSON.stringify({ t: now, agent: "eval", provider: "codex", model: "gpt-5.4", callerKeyId: "k_child", callerKeyName: "eval/run-1", callerIssuerId: "k_issuer", in: 1000, out: 400, cache_read: 3000, cache_write: 0, cost: 0.15, ms: 900, ttft_ms: 200, status: 200 }),
      ];
      fs.writeFileSync(path.join(dir, "usage.jsonl"), lines.join("\n") + "\n");

      const reader = new UsageReader(dir);
      const records = reader.readRecords();
      assert.equal(records.length, 2);

      const projects = [
        { id: "p_prod", name: "Prod", color: "#3b82f6", keyPrefix: "prod/", keyIds: ["k1"], issuerKeyId: "" },
        { id: "p_eval", name: "Eval", color: "#8b5cf6", keyPrefix: "eval/", keyIds: [], issuerKeyId: "k_issuer" },
      ];
      const summary = summarizeUsage(records, { projects, days: 7 });
      assert.equal(summary.totals.calls, 2);
      assert.equal(summary.totals.cost, 0.4);
      // (8000 + 3000) / (2000 + 8000 + 1000 + 3000) = 11000 / 14000
      assert.ok(Math.abs(summary.totals.cacheHitRate - 11 / 14) < 0.001);
      assert.equal(summary.byProject.length, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("HTTP Server API, CSP & Native Issuer flow", () => {
  it("enforces token auth, sets frame-ancestors * wails:, and creates Issuer + Child keys", async () => {
    const dir = makeTempDir();
    const fake = await startFakeMagpie();
    const svc = await startServer({
      port: 0,
      configDir: dir,
      gateway: fake.url,
      adminKey: fake.adminKey,
      returnServer: true,
    });
    try {
      // HTML contains injected token & Wails-safe CSP
      const htmlRes = await fetch(svc.url);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get("content-security-policy") || "", /frame-ancestors \* wails:/);
      const html = await htmlRes.text();
      assert.ok(html.includes(svc.token));

      // API rejects missing token
      const unauth = await fetch(`${svc.url}api/state`);
      assert.equal(unauth.status, 401);

      // Sandboxed iframe CORS preflight (Origin: null) must succeed with CORS headers
      const preflight = await fetch(`${svc.url}api/state`, {
        method: "OPTIONS",
        headers: { Origin: "null", "Access-Control-Request-Headers": "x-keyhub-token" },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "null");
      assert.match(preflight.headers.get("access-control-allow-headers") || "", /X-KeyHub-Token/i);

      const sandboxState = await fetch(`${svc.url}api/state`, {
        headers: { Origin: "null", "x-keyhub-token": svc.token },
      });
      assert.equal(sandboxState.status, 200);
      assert.equal(sandboxState.headers.get("access-control-allow-origin"), "null");

      const headers = { "x-keyhub-token": svc.token, "Content-Type": "application/json" };

      // Create project
      const pRes = await fetch(`${svc.url}api/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Eval Group", slug: "eval", keyPrefix: "eval/", policy: { accounts: ["@prod-pool"], limit: { period: "week", cost: 100 } } }),
      });
      assert.equal(pRes.status, 201);
      const { project } = await pRes.json();

      // Create Issuer parent key bound to project
      const issRes = await fetch(`${svc.url}api/projects/${project.id}/create-issuer`, {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal(issRes.status, 201);
      const issData = await issRes.json();
      assert.ok(issData.secret.startsWith("mgp_"));

      // Issue a 24h child key using the stored parent secret
      const childRes = await fetch(`${svc.url}api/keys/${issData.key.id}/issue`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "eval/ci-1", ttl: "24h", cost: 15 }),
      });
      assert.equal(childRes.status, 201);
      const childData = await childRes.json();
      assert.equal(childData.issued.issuer, issData.key.id);
      assert.ok(childData.issued.key.startsWith("mgp_child_"));
    } finally {
      await svc.close();
      await fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("auto-discovers Magpie's own Admin Key from caller-keys.json with zero manual config", async () => {
    const dir = makeTempDir();
    const fake = await startFakeMagpie();
    fs.writeFileSync(
      path.join(dir, "caller-keys.json"),
      JSON.stringify([
        { id: "k_regular", name: "regular", secret: "mgp_regular", off: false },
        { id: "k_admin", name: "ai-key-admin", secret: fake.adminKey, admin: "any", off: false },
      ]),
    );
    const svc = await startServer({
      port: 0,
      configDir: dir,
      gateway: fake.url,
      returnServer: true,
    });
    try {
      const res = await fetch(`${svc.url}api/state`, {
        headers: { "x-keyhub-token": svc.token },
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.connected, true);
      assert.equal(data.settings.adminKeySource, "magpie-caller-keys");
      assert.equal(data.settings.adminKeyName, "ai-key-admin");
    } finally {
      await svc.close();
      await fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("CLI end-to-end", () => {
  it("supports login, project create, key create --write-env, and Issuer child issuance", async () => {
    const dir = makeTempDir();
    const envPath = path.join(dir, ".env");
    const fake = await startFakeMagpie();
    const run = async (args) => {
      let out = "";
      let err = "";
      const code = await runCli(["--config-dir", dir, ...args], {
        stdout: { write: (s) => (out += s) },
        stderr: { write: (s) => (err += s) },
      });
      return { code, out, err };
    };

    try {
      let r = await run(["login", "--gateway", fake.url, "--admin-key", fake.adminKey, "--public-url", "https://ai.example.com"]);
      assert.equal(r.code, 0);

      r = await run(["status"]);
      assert.equal(r.code, 0);
      assert.match(r.out, /Magpie API: OK/);

      r = await run(["projects", "create", "Prod", "--slug", "prod", "--prefix", "prod/", "--accounts", "@prod-pool", "--cost-week", "50"]);
      assert.equal(r.code, 0);

      r = await run(["keys", "create", "reader", "--project", "prod", "--issuer", "--write-env", envPath]);
      assert.equal(r.code, 0);
      assert.match(r.out, /prod\/reader/);

      const envContent = fs.readFileSync(envPath, "utf8");
      assert.match(envContent, /OPENAI_API_KEY=mgp_secret_/);
      assert.match(envContent, /OPENAI_BASE_URL=https:\/\/ai\.example\.com\/v1/);

      // Issue child key from parent ID k_1
      const childEnv = path.join(dir, ".env.child");
      r = await run(["keys", "issue", "k_1", "--name", "sandbox-1", "--ttl", "12h", "--cost", "5", "--write-env", childEnv]);
      assert.equal(r.code, 0);
      assert.match(fs.readFileSync(childEnv, "utf8"), /OPENAI_API_KEY=mgp_child_/);
    } finally {
      await fake.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writeEnvFile preserves existing keys and updates target keys", () => {
    const dir = makeTempDir();
    try {
      const p = path.join(dir, ".env");
      fs.writeFileSync(p, "FOO=bar\nOPENAI_API_KEY=old\n");
      writeEnvFile(p, { OPENAI_API_KEY: "new", OPENAI_BASE_URL: "https://x/v1" });
      const text = fs.readFileSync(p, "utf8");
      assert.equal(text, "FOO=bar\nOPENAI_API_KEY=new\nOPENAI_BASE_URL=https://x/v1\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
