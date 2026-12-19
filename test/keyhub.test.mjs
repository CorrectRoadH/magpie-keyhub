import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runCli, writeEnvFile } from "../cli/index.mjs";
import { discoverMagpieAdminKey, listLocalMagpieKeys } from "../lib/config.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "../lib/tree.mjs";
import { startServer } from "../server.mjs";

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "magpie-keyhub-v3-test-"));
}

function createFakeMagpie({ adminSecret = "sk-magpie-admin-test" } = {}) {
  const keys = [
    { id: "k_admin", name: "ai-key-admin", masked: "sk-magp…admin", admin: "any", off: false },
    { id: "k_existing", name: "existing-prod", masked: "sk-magp…prod", off: false, models: [], aliases: {}, limits: [] },
  ];
  let seq = 1;

  const usageByPeriod = {
    today: [{ callerKeyId: "k_existing", callerKeyName: "existing-prod", calls: 12, input: 1000, output: 200, cache_read: 500, cache_write: 0, cost: 1.25 }],
    "30d": [{ callerKeyId: "k_existing", callerKeyName: "existing-prod", calls: 120, input: 10000, output: 2000, cache_read: 5000, cache_write: 0, cost: 12.5 }],
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const body = bodyText ? (() => { try { return JSON.parse(bodyText); } catch { return {}; } })() : {};

    // Public zero-auth /v1/models
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "group/fast-json" }, { id: "codex/gpt-6.3-astra" }] }));
    }

    // Usage endpoint
    if (req.method === "GET" && url.pathname === "/v1/magpie/usage") {
      if (req.headers.authorization !== `Bearer ${adminSecret}`) {
        res.writeHead(401);
        return res.end(JSON.stringify({ error: "unauthorized" }));
      }
      const period = url.searchParams.get("period") || "30d";
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ period, callerKeys: usageByPeriod[period] || usageByPeriod["30d"] }));
    }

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
      if (req.method === "GET" && url.pathname === "/v1/magpie/admin/gateway-keys/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ models: [{ id: "group/fast-json" }, { id: "codex/gpt-6.3-astra" }, { id: "google-vertex/gemini-embedding-001" }] }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/add-key") {
        const id = `k_new_${seq++}`;
        const secret = `sk-magpie-key-${id}-secret`;
        keys.push({ id, name: body.name || id, masked: `sk-magp…${id}`, off: false, models: [], aliases: {}, limits: [] });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ keys, secret }));
      }
      const findKey = () => keys.find((k) => k.id === body.key);
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/models-key") {
        const k = findKey(); if (k) k.models = body.models || [];
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/aliases-key") {
        const k = findKey(); if (k) k.aliases = body.aliases || {};
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/limit-key") {
        const k = findKey(); if (k) k.limits = body.limit ? [body.limit] : [];
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/rename-key") {
        const k = findKey(); if (k) k.name = body.name;
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/off-key") {
        const k = findKey(); if (k) k.off = true;
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/on-key") {
        const k = findKey(); if (k) k.off = false;
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/rotate-key") {
        const secret = `sk-magpie-rot-${seq++}`;
        const k = findKey(); if (k) k.masked = `sk-magp…rot${seq}`;
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys, secret }));
      }
      if (req.method === "POST" && url.pathname === "/v1/magpie/admin/gateway-keys/remove-key") {
        const idx = keys.findIndex((k) => k.id === body.key);
        if (idx >= 0) keys.splice(idx, 1);
        res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ keys }));
      }
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: "not_found" }));
  });

  return {
    keys,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test("index.mjs has zero side effects on import and exports Magpie plugin contract", async () => {
  const mod = await import("../index.mjs");
  assert.equal(typeof mod.default, "object");
  assert.equal(mod.default.id, "magpie-keyhub");
  assert.equal(typeof mod.default.server, "function");
});

test("TreeStore v3: nested groups, cycle guard, template inheritance & non-destructive group delete", () => {
  const dir = mkTmp();
  const store = new TreeStore(dir);

  const gRoot = store.createGroup({
    name: "Reader",
    slug: "reader",
    defaults: { models: ["codex/gpt-6.3-astra"], budget: { period: "week", cost: 100 } },
  });
  const gProd = store.createGroup({
    name: "prod",
    slug: "reader-prod",
    parentGroupId: gRoot.id,
    defaults: { aliases: { default: "codex/gpt-6.3-astra" } },
  });

  assert.throws(() => store.updateGroup(gRoot.id, { parentGroupId: gProd.id }), /Circular/);

  const eff = resolveGroupDefaults(gProd.id, store.load());
  assert.deepEqual(eff.models, ["codex/gpt-6.3-astra"]);
  assert.deepEqual(eff.aliases, { default: "codex/gpt-6.3-astra" });
  assert.deepEqual(eff.budget, { period: "week", cost: 100, tokens: 0 });

  store.assignKey("mk_123", { groupId: gProd.id, owner: "alice" });
  assert.deepEqual([...collectSubtreeGroupIds(gRoot.id, store.load().groups)].sort(), [gRoot.id, gProd.id].sort());

  // Removing prod re-parents assignment to Reader (never deletes key)
  store.removeGroup(gProd.id);
  assert.equal(store.load().keyAssignments.mk_123.groupId, gRoot.id);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("Server v3 end-to-end: zero-proxy native Magpie key CRUD, native usage rollup, group toggle & CLI", async () => {
  const dir = mkTmp();
  const fake = createFakeMagpie();
  const magpieUrl = await fake.listen();

  fs.writeFileSync(
    path.join(dir, "caller-keys.json"),
    JSON.stringify([
      { id: "k_admin", name: "ai-key-admin", secret: "sk-magpie-admin-test", admin: "any" },
      { id: "k_existing", name: "existing-prod", secret: "sk-magpie-existing" },
    ]),
  );

  let svc = null;
  try {
    assert.equal(discoverMagpieAdminKey(dir)?.secret, "sk-magpie-admin-test");
    assert.equal(listLocalMagpieKeys(dir).length, 1);

    svc = await startServer({
      port: 0,
      configDir: dir,
      gateway: magpieUrl,
      publicUrl: "https://magpie.example.com",
      token: "test-tok-v3",
      returnServer: true,
    });

    // Zero proxy: /v1/chat/completions must NOT be proxied (returns 405 Method not allowed)
    const noProxy = await fetch(`${svc.url}v1/chat/completions`, { method: "POST" });
    assert.equal(noProxy.status, 405);

    const api = async (method, p, body) => {
      const r = await fetch(`${svc.url.replace(/\/$/, "")}${p}`, {
        method,
        headers: { "X-KeyHub-Token": "test-tok-v3", "Content-Type": "application/json" },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, data: await r.json() };
    };

    // 1. Create group with default template
    const gRes = await api("POST", "/api/groups", {
      name: "Reader",
      slug: "reader",
      defaults: {
        models: ["codex/gpt-6.3-astra"],
        aliases: { fast: "group/fast-json" },
        budget: { period: "week", cost: 80 },
      },
    });
    assert.equal(gRes.status, 201);
    const groupId = gRes.data.group.id;

    // 2. Assign existing Magpie key into Reader and verify native Magpie $ rolls up to Reader
    await api("PUT", "/api/keys/k_existing", { groupId });
    const st30 = await api("GET", "/api/state?period=30d");
    assert.equal(st30.status, 200);
    assert.equal(st30.data.version, 3);
    assert.equal(st30.data.settings.publicUrl, "https://magpie.example.com");
    assert.equal(st30.data.spendSummary.cost, 12.5);
    const readerGrp = st30.data.groups.find((g) => g.id === groupId);
    assert.equal(readerGrp.spend.cost, 12.5);
    assert.equal(readerGrp.spend.calls, 120);

    // 3. Create new native Magpie key inside Reader -> inherits models, aliases, budget natively in Magpie!
    const kRes = await api("POST", "/api/keys", { name: "reader-worker", groupId });
    assert.equal(kRes.status, 201);
    assert.ok(kRes.data.secret.startsWith("sk-magpie-"));
    const createdInMagpie = fake.keys.find((k) => k.id === kRes.data.key.id);
    assert.deepEqual(createdInMagpie.models, ["codex/gpt-6.3-astra"]);
    assert.deepEqual(createdInMagpie.aliases, { fast: "group/fast-json" });
    assert.deepEqual(createdInMagpie.limits, [{ period: "week", cost: 80 }]);

    // 4. Pause & resume entire group toggles native Magpie keys
    const pauseRes = await api("POST", `/api/groups/${groupId}/toggle`, { enabled: false });
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.data.updated, 2);
    assert.equal(createdInMagpie.off, true);
    await api("POST", `/api/groups/${groupId}/toggle`, { enabled: true });
    assert.equal(createdInMagpie.off, false);

    // 5. CLI creates native Magpie key and writes native Magpie URL into .env without printing secret
    const capture = () => {
      let out = "";
      return { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} }, out: () => out };
    };
    const envFile = path.join(dir, ".env.test");
    const c = capture();
    await runCli(
      ["keys", "create", "cli-native", "--group", "reader", "--write-env", envFile, "--config-dir", dir, "--gateway", magpieUrl, "--public-url", "https://magpie.example.com"],
      c,
    );
    const envTxt = fs.readFileSync(envFile, "utf8");
    assert.match(envTxt, /OPENAI_BASE_URL=https:\/\/magpie\.example\.com\/v1/);
    assert.match(envTxt, /OPENAI_API_KEY=sk-magpie-/);
    assert.ok(!c.out().includes("sk-magpie-"));

    writeEnvFile(envFile, { EXTRA: "1" });
    assert.match(fs.readFileSync(envFile, "utf8"), /EXTRA=1/);
  } finally {
    if (svc) await svc.close();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
