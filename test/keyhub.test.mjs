import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runCli, writeEnvFile } from "../cli/index.mjs";
import { connection, discoverMagpieAdminKey, listLocalMagpieKeys } from "../lib/config.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "../lib/tree.mjs";

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "magpie-keyhub-v3-test-"));
}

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

function fixture(t) {
  const dir = mkTmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "caller-keys.json"), JSON.stringify([
    { id: "k_admin", admin: "local", secret: "sk-magpie-admin-test" },
    { id: "k_existing", name: "existing-prod", secret: "sk-magpie-existing" },
  ]));
  return dir;
}

// This server stands in for Magpie itself. No KeyHub server is involved.
async function fakeMagpie(t) {
  const keys = [
    { id: "admin", admin: "any", name: "internal-admin" },
    { id: "readonly", readOnly: true, name: "internal-stats" },
    { id: "browser", browser: true, name: "internal-browser" },
    { id: "library", library: "any", name: "internal-library" },
    { id: "k_existing", name: "existing-prod", masked: "masked-value", models: [], accounts: ["private-account"] },
  ];
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://localhost");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    requests.push({ pathname, body });
    const send = (data, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== "Bearer sk-magpie-admin-test" || req.headers.origin || req.headers["sec-fetch-mode"]) {
      return send({ error: "unauthorized" }, 401);
    }
    if (pathname === "/v1/magpie/usage") {
      if (searchParams.get("period") === "all") return send({ error: "not available" }, 503);
      return send({ callerKeys: [
        { callerKeyId: "k_existing", calls: 12, cost: 1.25, input: 1000, output: 200, cache_read: 500 },
        { callerKeyId: "k_existing", calls: 2, cost: 0.25, cacheWrite: 100 },
        { callerKeyId: "admin", calls: 45, cost: 500 },
      ] });
    }
    const base = "/v1/magpie/admin/gateway-keys";
    if (req.method === "GET" && pathname === base) return send({ keys });
    if (req.method !== "POST" || !pathname.startsWith(base + "/")) return send({}, 404);
    const action = pathname.slice(base.length + 1);
    if (action === "add-key") {
      const id = "k_new_" + keys.length;
      keys.push({ id, name: body.name, off: false });
      return send({ keys, secret: "sk-magpie-" + id });
    }
    const key = keys.find((k) => k.id === body.key);
    if (!key) return send({ error: "key not found" }, 404);
    switch (action) {
      case "rotate-key": return send({ keys, secret: "sk-magpie-rotated" });
      case "models-key":
        if (body.models.includes("invalid-model")) return send({ error: "invalid model" }, 400);
        key.models = body.models;
        break;
      case "aliases-key": key.aliases = body.aliases; break;
      case "accounts-key": key.accounts = body.accounts; break;
      case "limit-key": key.limit = body.limit; break;
      case "concurrency-key": key.maxConcurrency = body.maxConcurrency; break;
      case "sessions-key": key.maxSessions = body.maxSessions; break;
      case "off-key": key.off = true; break;
      case "on-key": key.off = false; break;
      case "remove-key": keys.splice(keys.indexOf(key), 1); break;
      default: return send({}, 404);
    }
    send({ keys });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { keys, requests, url: "http://127.0.0.1:" + server.address().port };
}

function cli(dir, gateway = "http://127.0.0.1:3425") {
  return async (...args) => {
    let output = "";
    const stdout = { write: (text) => { output += text; } };
    const flags = ["--config-dir", dir, "--gateway", gateway, "--admin-key", "sk-magpie-admin-test"];
    assert.equal(await runCli([...args, ...flags], { stdout }), 0);
    return output;
  };
}

test("CLI uses v3 groups and applies native limits only to the newly created ID", async (t) => {
  const dir = fixture(t);
  const fake = await fakeMagpie(t);
  const run = cli(dir, fake.url);
  const store = new TreeStore(dir);
  const env = path.join(dir, "reader app", ".env");
  await run("groups", "create", "Reader", "--models", "openai/*", "--budget", "80", "--period", "week",
    "--aliases", "fast=group/fast", "--accounts", "private-account", "--tokens", "25000");
  await run("groups", "edit", "reader", "--concurrency", "3", "--sessions", "4");
  await run("groups", "create", "Prod", "--parent", "reader");
  await run("keys", "move", "k_existing", "--group=reader");
  const result = await run("keys", "create", "--name=existing-prod", "--group=prod",
    "--write-env", env, "--public-url", "https://magpie.example.com");
  const created = fake.keys.at(-1);
  assert.equal(store.load().keyAssignments[created.id].groupId, store.getGroup("prod").id);
  assert.deepEqual(fake.keys.find((k) => k.id === "k_existing").models, []);
  assert.deepEqual(created.models, ["openai/*"]);
  assert.deepEqual(created.aliases, { fast: "group/fast" });
  assert.deepEqual(created.accounts, ["private-account"]);
  assert.deepEqual(created.limit, { cost: 80, period: "week", tokens: 25000 });
  assert.equal(created.maxConcurrency, 3);
  assert.equal(created.maxSessions, 4);
  assert.doesNotMatch(result, /sk-magpie-/);
  assert.match(fs.readFileSync(env, "utf8"), /OPENAI_BASE_URL=https:\/\/magpie\.example\.com\/v1\nOPENAI_API_KEY=sk-magpie-k_new_/);
  assert.equal(fs.statSync(env).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await run("status", "--json")).keys, 2);
  assert.equal(JSON.parse(await run("keys", "list", "--json")).length, 2);
  await run("groups", "off", "reader");
  assert.equal(created.off, true);
  assert.equal(fake.keys.find((k) => k.id === "k_existing").off, true);
  await run("groups", "on", "reader");
  assert.equal(created.off, false);
  writeEnvFile(env, { EXTRA: "1" });
  const rotation = await run("keys", "rotate", created.id, "--write-env", env);
  assert.doesNotMatch(rotation, /sk-magpie-/);
  assert.match(fs.readFileSync(env, "utf8"), /OPENAI_API_KEY=sk-magpie-rotated\nEXTRA=1/);
  await run("keys", "delete", created.id);
  assert.equal(store.load().keyAssignments[created.id], undefined);
  assert.ok(!fake.keys.includes(created));
  assert.ok(fake.requests.every((r) => r.pathname.startsWith("/v1/magpie/")));
});

test("snapshot is read-only, filters privileged fields and distinguishes missing usage", async (t) => {
  const dir = fixture(t);
  const fake = await fakeMagpie(t);
  const run = cli(dir, fake.url);
  const store = new TreeStore(dir);
  const group = store.createGroup({ name: "Reader", owner: "private-owner", description: "hidden-description",
    defaults: { accounts: ["private-account"], aliases: { privateAlias: "my-route" }, models: ["group/fast"] } });
  store.assignKey("k_existing", { groupId: group.id, note: "hidden-note" });
  const original = fs.readFileSync(store.filePath);
  const out = await run("snapshot", "--period", "today");
  const data = JSON.parse(out);
  assert.equal(data.period, "today");
  assert.equal(data.hasUsage, true);
  assert.deepEqual(data.keys, [{ id: "k_existing", name: "existing-prod", off: false, groupId: group.id,
    usage: { calls: 14, tokens: 1800, cost: 1.5 } }]);
  assert.equal(data.groups[0].aliases, 1);
  assert.doesNotMatch(out, /sk-magpie|secret|masked|private|internal-|hidden-|my-route|127\.0\.0\.1/i);
  const unknown = JSON.parse(await run("snapshot", "--period", "all"));
  assert.equal(unknown.hasUsage, false);
  assert.equal(unknown.keys[0].usage, null);
  assert.deepEqual(fs.readFileSync(store.filePath), original);
  await assert.rejects(run("snapshot", "--period", "x"), /usage period/);
  await assert.rejects(run("keys", "create", "bad", "--budget", "0"), /positive budget/);
  assert.ok(!fake.requests.some((r) => r.pathname.endsWith("/add-key")));
});

test("local discovery is read-only and an unrelated remote gateway gets no discovered credential", (t) => {
  const dir = fixture(t);
  assert.equal(discoverMagpieAdminKey(dir).secret, "sk-magpie-admin-test");
  assert.equal(listLocalMagpieKeys(dir).length, 1);
  const saved = process.env.MAGPIE_ADMIN_KEY;
  delete process.env.MAGPIE_ADMIN_KEY;
  t.after(() => { if (saved !== undefined) process.env.MAGPIE_ADMIN_KEY = saved; });
  assert.equal(connection(dir, { gateway: "http://127.0.0.1:1234" }).adminKey, "sk-magpie-admin-test");
  assert.equal(connection(dir, { gateway: "https://other.example" }).adminKey, "");
  const store = new TreeStore(dir);
  store.createGroup({ name: "Existing" });
  fs.writeFileSync(store.filePath, "{broken");
  assert.throws(() => store.createGroup({ name: "New" }), /Cannot read/);
  assert.equal(fs.readFileSync(store.filePath, "utf8"), "{broken");
});

test("a rejected creation template pauses only the unissued key and never writes its secret", async (t) => {
  const dir = fixture(t);
  const fake = await fakeMagpie(t);
  const run = cli(dir, fake.url);
  const env = path.join(dir, ".env");
  await assert.rejects(run("keys", "create", "existing-prod", "--models", "invalid-model", "--write-env", env),
    /incomplete policy and is paused/);
  assert.equal(fake.keys.at(-1).off, true);
  assert.ok(!fake.keys.find((k) => k.id === "k_existing").off);
  assert.equal(fs.existsSync(env), false);
});

test("cold usage reports get extra time without extending key administration requests", async (t) => {
  const dir = fixture(t);
  const fake = await fakeMagpie(t);
  const requests = t.mock.method(http, "request");
  const data = JSON.parse(await cli(dir, fake.url)("snapshot", "--period", "30d"));
  assert.equal(data.hasUsage, true);
  const timeouts = requests.mock.calls.map(({ arguments: [url, options] }) => [url.pathname, options.timeout]);
  assert.deepEqual(timeouts, [
    ["/v1/magpie/admin/gateway-keys", 20_000],
    ["/v1/magpie/usage", 90_000],
  ]);
});
