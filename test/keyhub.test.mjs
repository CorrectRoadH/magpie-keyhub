import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runCli, writeEnvFile } from "../cli/index.mjs";
import { discoverMagpieAdminKey, discoverMagpieKeySecret } from "../lib/config.mjs";
import { LedgerStore } from "../lib/ledger.mjs";
import { PricingEngine } from "../lib/pricing.mjs";
import { extractUsageFromJson, isInferencePath } from "../lib/proxy.mjs";
import { TreeStore, modelAllowedByList, resolveKeyChain } from "../lib/tree.mjs";
import { startServer } from "../server.mjs";

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "magpie-keyhub-v2-test-"));
}

function createFakeMagpie({ adminSecret = "sk-magpie-admin-test", rootSecret = "sk-magpie-root-keyhub" } = {}) {
  const keys = [
    { id: "k_admin", name: "ai-key-admin", masked: "sk-magp...admin", admin: "any", off: false },
    { id: "k_existing", name: "existing-prod", masked: "sk-magp...prod", off: false },
  ];
  const secrets = new Map([
    ["k_admin", adminSecret],
    ["k_existing", "sk-magpie-existing-prod"],
  ]);
  const receivedInference = [];
  let seq = 1;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const body = bodyText ? (() => { try { return JSON.parse(bodyText); } catch { return {}; } })() : {};

    // Admin API
    if (url.pathname.startsWith("/v1/magpie/admin/")) {
      if (req.headers.authorization !== `Bearer ${adminSecret}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "unauthorized" }));
      }
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/gateway-keys") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/add-key") {
        const id = `k_root_${seq++}`;
        const secret = body.name === "keyhub" ? rootSecret : `sk-magpie-${id}`;
        const created = { id, name: body.name || id, masked: "sk-magp...root", off: false };
        keys.push(created);
        secrets.set(id, secret);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ keys, secret }));
      }
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/gateway-keys/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ models: ["codex/gpt-6.3-astra", "codex/gpt-6-luna", "google-vertex/gemini-embedding-001"] }));
      }
      res.writeHead(404);
      return res.end(JSON.stringify({ error: "not_found" }));
    }

    // Inference API (/v1/* and /v1beta/*)
    receivedInference.push({
      method: req.method,
      path: url.pathname + url.search,
      authorization: req.headers.authorization || "",
      xApiKey: req.headers["x-api-key"] || "",
      xGoogApiKey: req.headers["x-goog-api-key"] || "",
      xKeyhubKey: req.headers["x-keyhub-key"] || "",
      body,
    });

    if (url.pathname === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "codex/gpt-6.3-astra" }] }));
    }

    if (url.pathname === "/v1/chat/completions" && body.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.write(`data: ${JSON.stringify({ id: "c1", choices: [{ delta: { content: "hi" } }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          id: "c1",
          choices: [],
          usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 80 } },
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    if (url.pathname === "/v1/chat/completions" || url.pathname === "/v1/messages") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          id: "resp_1",
          model: body.model || "unknown",
          usage: { input_tokens: 50, output_tokens: 25, cache_read_input_tokens: 10 },
        }),
      );
    }

    if (url.pathname.startsWith("/v1beta/")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ok" }] } }],
          usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 15, cachedContentTokenCount: 5 },
        }),
      );
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: "unknown_path" }));
  });

  return {
    keys,
    secrets,
    receivedInference,
    async listen() {
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      return `http://127.0.0.1:${server.address().port}`;
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

test("index.mjs has zero side effects on import and exports Magpie plugin contract", async () => {
  const mod = await import("../index.mjs");
  assert.equal(typeof mod.default, "object");
  assert.equal(mod.default.id, "magpie-keyhub");
  assert.equal(typeof mod.default.server, "function");
});

test("TreeStore: roots, arbitrary-depth nested groups, cycle guard, key hashing, rotation & policy chain", () => {
  const dir = mkTmp();
  const store = new TreeStore(dir);

  const root = store.upsertRoot({
    name: "keyhub",
    magpieKeyId: "k_root_1",
    magpieKeyName: "keyhub",
    magpieKeyMasked: "sk-magp...root",
    budget: { period: "month", cost: 200 },
    isDefault: true,
  });

  const parent = store.createGroup({
    rootId: root.id,
    name: "Reader",
    slug: "reader",
    owner: "team-reader",
    policy: {
      models: ["codex/*", "google-vertex/gemini-embedding-001"],
      aliases: { fast: "codex/gpt-6-luna", smart: "codex/gpt-6.3-astra" },
      maxConcurrency: 8,
    },
  });

  const child = store.createGroup({
    rootId: root.id,
    parentGroupId: parent.id,
    name: "Eval",
    slug: "reader-eval",
    purpose: "eval",
    policy: {
      models: ["codex/gpt-6-luna", "codex/gpt-6.3-astra"],
      aliases: { fast: "codex/gpt-6.3-astra" },
      maxConcurrency: 3,
      budget: { period: "week", cost: 25 },
    },
  });

  // Cycle guard: cannot make parent a child of its own descendant
  assert.throws(() => store.updateGroup(parent.id, { parentGroupId: child.id }), /circular/i);

  // Create key with generated kh_ secret
  const created = store.createKey({
    groupId: child.id,
    name: "reader-eval-ci",
    ttl: "24h",
    policy: { models: ["codex/gpt-6-luna"], maxConcurrency: 2 },
  });
  assert.ok(created.secret.startsWith("kh_"));
  assert.equal(created.key.keyHash, undefined); // sanitized output omits hash

  // Lookup by secret works and resolves full inheritance chain
  const found = store.findKeyBySecret(created.secret);
  assert.ok(found);
  const chain = resolveKeyChain(found.key, found.data);
  assert.equal(chain.disabledBy, "");
  assert.equal(chain.root.id, root.id);
  assert.equal(chain.groupPath, "reader/reader-eval");
  assert.deepEqual(chain.effectivePolicy.models, ["codex/gpt-6-luna"]);
  assert.equal(chain.effectivePolicy.aliases.fast, "codex/gpt-6.3-astra"); // child overrides parent
  assert.equal(chain.effectivePolicy.aliases.smart, "codex/gpt-6.3-astra"); // inherited from parent
  assert.equal(chain.effectivePolicy.maxConcurrency, 2); // min(8, 3, 2)

  // Pausing parent disables descendant key
  store.updateGroup(parent.id, { off: true });
  const foundPaused = store.findKeyBySecret(created.secret);
  const pausedChain = resolveKeyChain(foundPaused.key, foundPaused.data);
  assert.match(pausedChain.disabledBy, /group "Reader" is paused/);
  store.updateGroup(parent.id, { off: false });

  // Rotation invalidates old secret and accepts new secret
  const rotated = store.rotateKey(created.key.id);
  assert.ok(rotated.secret.startsWith("kh_"));
  assert.notEqual(rotated.secret, created.secret);
  assert.equal(store.findKeyBySecret(created.secret), null);
  assert.ok(store.findKeyBySecret(rotated.secret));

  // Custom secret import
  const imported = store.createKey({
    groupId: parent.id,
    name: "legacy-migrated",
    secret: "sk-custom-imported-12345678",
  });
  assert.equal(imported.secret, "sk-custom-imported-12345678");
  assert.ok(store.findKeyBySecret("sk-custom-imported-12345678"));

  // Model allowlist glob matching
  assert.equal(modelAllowedByList("codex/gpt-6.3-astra", ["codex/*"]), true);
  assert.equal(modelAllowedByList("anthropic/claude-4", ["codex/*"]), false);
  assert.equal(modelAllowedByList("anything", []), true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("LedgerStore: immutable group attribution after key move & hierarchical budget enforcement", () => {
  const dir = mkTmp();
  const store = new TreeStore(dir);
  const ledger = new LedgerStore(dir);

  const root = store.upsertRoot({ name: "keyhub", magpieKeyId: "k1", budget: { period: "month", cost: 100 } });
  const gA = store.createGroup({ rootId: root.id, name: "Group A", slug: "a", policy: { budget: { period: "week", tokens: 500 } } });
  const gB = store.createGroup({ rootId: root.id, name: "Group B", slug: "b" });
  const { key } = store.createKey({ groupId: gA.id, name: "svc-1" });

  // Record usage while key belongs to Group A
  ledger.append({
    keyId: key.id,
    keyName: key.name,
    rootId: root.id,
    groupIds: [gA.id],
    groupPath: "a",
    input: 300,
    output: 250,
    cost: 1.5,
  });

  // Move key to Group B
  store.updateKey(key.id, { groupId: gB.id });

  // Historical usage MUST remain on Group A, not shift to Group B
  const summary = ledger.summarizeTree();
  assert.equal(summary.byGroup.get(gA.id).total.tokens, 550);
  assert.equal(summary.byGroup.get(gB.id), undefined);

  // Hierarchical budget check against Group A trips at 500 tokens
  const check = ledger.checkBudgets(key, [gA], root);
  assert.equal(check.ok, false);
  assert.equal(check.nodeKind, "group");
  assert.equal(check.nodeName, "Group A");
  assert.equal(check.unit, "tokens");

  // extractUsageFromJson supports OpenAI (prompt_tokens includes cached_tokens), Anthropic, and Gemini shapes
  assert.deepEqual(
    extractUsageFromJson({ usage: { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 3 } } }),
    { input: 7, output: 5, cacheRead: 3, cacheWrite: 0 },
  );
  assert.deepEqual(
    extractUsageFromJson({ usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 } }),
    { input: 10, output: 5, cacheRead: 3, cacheWrite: 0 },
  );
  assert.deepEqual(
    extractUsageFromJson({ usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 7, cachedContentTokenCount: 4 } }),
    { input: 16, output: 7, cacheRead: 4, cacheWrite: 0 },
  );

  // PricingEngine reuses Magpie's own models.json catalog (including tiered context pricing)
  const fakeCatalogPath = path.join(dir, "models.json");
  fs.writeFileSync(
    fakeCatalogPath,
    JSON.stringify({
      openai: {
        models: {
          "gpt-6.3-astra": {
            cost: {
              input: 8,
              output: 40,
              cache_read: 0.4,
              cache_write: 10,
              tiers: [{ input: 16, output: 60, cache_read: 0.8, cache_write: 20, tier: { type: "context", size: 272000 } }],
            },
          },
        },
      },
      "google-vertex": {
        models: {
          "gemini-embedding-001": { cost: { input: 0.15, output: 0 } },
        },
      },
    }),
  );
  const pricing = new PricingEngine(dir, { catalogPaths: [fakeCatalogPath] });
  assert.equal(pricing.catalogPath, fakeCatalogPath);
  assert.equal(pricing.estimateCost("google-vertex/gemini-embedding-001", { input: 1_000_000 }), 0.15);
  // Standard context tier: 1000*8 + 200*40 + 5000*0.4 = 18000 / 1e6 = 0.018
  assert.equal(pricing.estimateCost("codex/gpt-6.3-astra", { input: 1000, output: 200, cacheRead: 5000 }), 0.018);
  // Over 272k context tier: 300000*16 / 1e6 = 4.8
  assert.equal(pricing.estimateCost("codex/gpt-6.3-astra", { input: 300000, output: 0, cacheRead: 0 }), 4.8);
  // Historical cost=0 record backfill via summarizeTree
  const histLedger = new LedgerStore(mkTmp());
  histLedger.append({ keyId: "k_h", rootId: "r_h", groupIds: ["g_h"], model: "google-vertex/gemini-embedding-001", input: 2_000_000, output: 0, cost: 0 });
  const histSummary = histLedger.summarizeTree(new Date(), pricing);
  assert.equal(histSummary.totals.today.cost, 0.3);
  assert.equal(isInferencePath("/v1/chat/completions"), true);
  assert.equal(isInferencePath("/kh/v1/chat/completions"), true);
  assert.equal(isInferencePath("/kh/v1/messages"), true);
  assert.equal(isInferencePath("/v1beta/models/gemini:generateContent"), true);
  assert.equal(isInferencePath("/v1/magpie/admin/keys"), false);
  assert.equal(isInferencePath("/kh/v1/magpie/admin/keys"), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("Server end-to-end: auto-discovery, CORS/CSP, Tree CRUD, zero-copy streaming proxy (OpenAI/Anthropic/Gemini), budgets & CLI", async () => {
  const dir = mkTmp();
  const fake = createFakeMagpie();
  const magpieUrl = await fake.listen();

  // Write Magpie caller-keys.json (array format) and models.json catalog to test automatic discovery
  fs.writeFileSync(
    path.join(dir, "models.json"),
    JSON.stringify({
      openai: { models: { "gpt-6.3-astra": { cost: { input: 8, output: 40, cache_read: 0.4, cache_write: 10 } } } },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "caller-keys.json"),
    JSON.stringify([
      { id: "k_admin", name: "ai-key-admin", secret: "sk-magpie-admin-test", admin: "any" },
      { id: "k_root_1", name: "keyhub", secret: "sk-magpie-root-keyhub" },
    ]),
  );

  let svc = null;
  try {
    assert.equal(discoverMagpieAdminKey(dir)?.secret, "sk-magpie-admin-test");
    assert.equal(discoverMagpieKeySecret(dir, "k_root_1"), "sk-magpie-root-keyhub");

    svc = await startServer({
      port: 0,
      configDir: dir,
      gateway: magpieUrl,
      token: "test-tok-v2",
      returnServer: true,
    });
    // 1. HTML CSP allows Wails frame-ancestors
    const htmlRes = await fetch(`${svc.url}`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-security-policy") || "", /frame-ancestors \* wails:/);

    // 2. CORS preflight with Origin: null (Magpie Web sandboxed iframe) returns 204 before auth
    const optRes = await fetch(`${svc.url}api/state`, {
      method: "OPTIONS",
      headers: { Origin: "null", "Access-Control-Request-Headers": "x-keyhub-token" },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get("access-control-allow-origin"), "null");

    // 3. Auth required on /api/state
    const unauth = await fetch(`${svc.url}api/state`);
    assert.equal(unauth.status, 401);

    const api = async (method, p, body) => {
      const r = await fetch(`${svc.url.replace(/\/$/, "")}${p}`, {
        method,
        headers: { "X-KeyHub-Token": "test-tok-v2", "Content-Type": "application/json" },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, data: await r.json() };
    };

    // 4. Initial state auto-connected via caller-keys.json
    const initState = await api("GET", "/api/state");
    assert.equal(initState.status, 200);
    assert.equal(initState.data.connected, true);
    assert.equal(initState.data.settings.adminKeySource, "magpie-caller-keys");

    // 5. Create dedicated Magpie Root Key ("keyhub")
    const rootRes = await api("POST", "/api/roots", { name: "keyhub", description: "Main root" });
    assert.equal(rootRes.status, 201);
    const rootId = rootRes.data.root.id;

    // 6. Create Group with model allowlist, alias, and token budget
    const grpRes = await api("POST", "/api/groups", {
      rootId,
      name: "Reader",
      slug: "reader",
      policy: {
        models: ["codex/gpt-6.3-astra"],
        aliases: { default: "codex/gpt-6.3-astra" },
        budget: { period: "day", tokens: 320 },
      },
    });
    assert.equal(grpRes.status, 201);
    const groupId = grpRes.data.group.id;

    // 7. Create Virtual Key under Reader
    const keyRes = await api("POST", "/api/keys", { groupId, name: "reader-k3s", purpose: "prod" });
    assert.equal(keyRes.status, 201);
    const vSecret = keyRes.data.secret;
    assert.ok(vSecret.startsWith("kh_"));

    // 7b. Create Virtual Key directly bound to an existing Magpie Gateway Key (no Settings root pre-registration)
    const directKeyRes = await api("POST", "/api/keys", {
      name: "direct-existing-up",
      upstreamMagpieKeyId: "k_existing",
    });
    assert.equal(directKeyRes.status, 201);
    assert.ok(directKeyRes.data.key.rootId);
    assert.notEqual(directKeyRes.data.key.rootId, rootId);
    // Clean up direct test key so spend assertions below stay exact
    await api("DELETE", `/keys/${encodeURIComponent(directKeyRes.data.key.id)}`);

    // 8. Proxy rejects unknown virtual key with 401
    const badProxy = await fetch(`${svc.url}v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: "Bearer kh_invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ model: "default", messages: [] }),
    });
    assert.equal(badProxy.status, 401);

    // 9. Proxy enforces model allowlist with 403
    const deniedModel = await fetch(`${svc.url}v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${vSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "anthropic/claude-4", messages: [] }),
    });
    assert.equal(deniedModel.status, 403);

    // 10. Proxy zero-copy streams SSE, rewrites alias "default" -> "codex/gpt-6.3-astra", swaps auth to rootSecret, records tokens
    const sseRes = await fetch(`${svc.url}v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${vSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "default", stream: true, messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(sseRes.status, 200);
    const sseBody = await sseRes.text();
    assert.match(sseBody, /"content":"hi"/);
    assert.match(sseBody, /\[DONE\]/);

    const lastInf = fake.receivedInference.at(-1);
    assert.equal(lastInf.authorization, "Bearer sk-magpie-root-keyhub");
    assert.equal(lastInf.xKeyhubKey, "reader-k3s");
    assert.equal(lastInf.body.model, "codex/gpt-6.3-astra");

    // 11. Anthropic x-api-key header forwarding works
    const anthRes = await fetch(`${svc.url}v1/messages`, {
      method: "POST",
      headers: { "x-api-key": vSecret, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "codex/gpt-6.3-astra", messages: [] }),
    });
    assert.equal(anthRes.status, 200);
    assert.equal(fake.receivedInference.at(-1).xApiKey, "sk-magpie-root-keyhub");

    // 12. Gemini ?key= query param is stripped & converted to x-goog-api-key: rootSecret
    const gemRes = await fetch(`${svc.url}v1beta/models/gemini:generateContent?key=${encodeURIComponent(vSecret)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [] }),
    });
    assert.equal(gemRes.status, 200);
    const gemInf = fake.receivedInference.at(-1);
    assert.equal(gemInf.xGoogApiKey, "sk-magpie-root-keyhub");
    assert.ok(!gemInf.path.includes(vSecret));

    // 13. Usage aggregated in /api/state (150 + 85 + 55 = 290 tokens across 3 calls, with real USD cost)
    const afterState = await api("GET", "/api/state");
    assert.equal(afterState.data.spendSummary.today.calls, 3);
    assert.equal(afterState.data.spendSummary.today.tokens, 290);
    assert.ok(afterState.data.spendSummary.today.cost > 0);

    // 14. One more call succeeds and pushes total above 400 -> next call hits 429 budget_exceeded
    const call4 = await fetch(`${svc.url}v1/messages`, {
      method: "POST",
      headers: { "x-api-key": vSecret, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "codex/gpt-6.3-astra", messages: [] }),
    });
    assert.equal(call4.status, 200);

    const call5 = await fetch(`${svc.url}v1/messages`, {
      method: "POST",
      headers: { "x-api-key": vSecret, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "codex/gpt-6.3-astra", messages: [] }),
    });
    assert.equal(call5.status, 429);
    const err5 = await call5.json();
    assert.equal(err5.error.code, "budget_exceeded");

    // 15. CLI end-to-end against same configDir + Magpie URL
    const capture = () => {
      let out = "";
      let err = "";
      return {
        stdout: { write: (s) => { out += s; } },
        stderr: { write: (s) => { err += s; } },
        out: () => out,
        err: () => err,
      };
    };

    const envFile = path.join(dir, ".env.test");
    const c1 = capture();
    await runCli(
      ["groups", "create", "Eval", "--slug", "eval", "--budget", "50", "--config-dir", dir, "--json"],
      c1,
    );
    assert.equal(JSON.parse(c1.out()).slug, "eval");

    const c2 = capture();
    await runCli(
      ["keys", "create", "bench-1", "--group", "eval", "--ttl", "12h", "--write-env", envFile, "--config-dir", dir],
      c2,
    );
    const envContent = fs.readFileSync(envFile, "utf8");
    const secretMatch = envContent.match(/OPENAI_API_KEY=(kh_[A-Za-z0-9_-]+)/);
    assert.ok(secretMatch);
    assert.match(envContent, /OPENAI_BASE_URL=/);
    // Plaintext secret must NEVER be printed to stdout when --write-env is used
    assert.ok(!c2.out().includes(secretMatch[1]));

    // writeEnvFile preserves unrelated keys
    writeEnvFile(envFile, { OTHER_VAR: "hello" });
    const envContent2 = fs.readFileSync(envFile, "utf8");
    assert.match(envContent2, /OPENAI_API_KEY=kh_/);
    assert.match(envContent2, /OTHER_VAR=hello/);
  } finally {
    if (svc) await svc.close();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Zero-auth local mode: works with NO Magpie Admin Key (reads local caller-keys.json & public /v1/models)", async () => {
  const dir = mkTmp();
  const fake = createFakeMagpie();
  const magpieUrl = await fake.listen();

  // Only a normal gateway key in caller-keys.json — NO admin key!
  fs.writeFileSync(
    path.join(dir, "caller-keys.json"),
    JSON.stringify([{ id: "k_existing", name: "existing-prod", secret: "sk-magpie-existing-prod" }]),
  );

  let svc = null;
  try {
    svc = await startServer({
      port: 0,
      configDir: dir,
      gateway: magpieUrl,
      token: "test-zero-auth",
      returnServer: true,
    });
    const res = await fetch(`${svc.url}api/state`, { headers: { "X-KeyHub-Token": "test-zero-auth" } });
    assert.equal(res.status, 200);
    const st = await res.json();
    assert.equal(st.connected, true);
    assert.equal(st.settings.hasAdminKey, false);
    assert.equal(st.magpieKeys.length, 1);
    assert.equal(st.magpieKeys[0].id, "k_existing");
    assert.ok(st.models.includes("codex/gpt-6.3-astra"));

    // Create a virtual key bound directly to k_existing without any Admin API call
    const kRes = await fetch(`${svc.url}api/keys`, {
      method: "POST",
      headers: { "X-KeyHub-Token": "test-zero-auth", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "zero-auth-vk", upstreamMagpieKeyId: "k_existing" }),
    });
    assert.equal(kRes.status, 201);
    const created = await kRes.json();
    assert.ok(created.secret.startsWith("kh_"));
  } finally {
    if (svc) await svc.close();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
