import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { runCli, writeEnvFile } from "../cli/index.mjs";
import { connection, discoverMagpieAdminKey, listLocalMagpieKeys } from "../lib/config.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "../lib/tree.mjs";
import { fakeMagpie, fixture, mkTmp } from "./support.mjs";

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
  // A key deleted in Magpie leaves its assignment behind.
  store.assignKey("k_deleted", { groupId: store.getGroup("reader").id });
  assert.match(await run("groups", "off", "reader"), /Paused 2 /);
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
