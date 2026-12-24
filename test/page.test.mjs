import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createContext } from "../lib/operations.mjs";
import { renderApp, startService } from "../lib/service.mjs";
import { TreeStore } from "../lib/tree.mjs";
import { fakeMagpie, fixture } from "./support.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pkg = JSON.parse(read("package.json"));

function request(port, target, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: target, method, headers }, async (res) => {
      const chunks = [];
      for await (const chunk of res) chunks.push(chunk);
      resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") });
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function start(t, { admin = true } = {}) {
  const dir = fixture(t);
  const fake = await fakeMagpie(t);
  const flags = { "config-dir": dir, gateway: fake.url, "public-url": "https://magpie.example.com", ...(admin && { "admin-key": "sk-magpie-admin-test" }) };
  if (!admin) fs.writeFileSync(path.join(dir, "caller-keys.json"), JSON.stringify([{ id: "k_existing", name: "existing-prod", secret: "sk-magpie-existing" }]));
  const service = startService({ port: 0, context: () => createContext(flags) });
  await service.ready;
  t.after(service.close);
  const { port } = service.server.address();
  const page = await request(port, "/");
  const token = page.text.match(/keyhubToken="([0-9a-f]{48})"/)[1];
  const call = async (name, body, headers = {}) => {
    const res = await request(port, "/api/" + name, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { "x-keyhub-token": token, ...headers },
    });
    return { status: res.status, headers: res.headers, data: JSON.parse(res.text), text: res.text };
  };
  return { dir, fake, port, page, token, call, store: new TreeStore(dir) };
}

test("the manifest declares one local service, no reads and only existing files", () => {
  assert.equal(pkg.main, "index.mjs");
  assert.deepEqual(pkg.magpie.page.service, { port: 3517, option: "port" });
  assert.deepEqual(pkg.magpie.permissions, []);
  assert.ok(!("hooks" in pkg.magpie) && !pkg.dependencies && pkg.keywords.includes("magpie-page"));
  for (const file of pkg.files) assert.ok(fs.existsSync(path.join(root, file)), file);
  for (const [, file] of read(pkg.magpie.page.file).matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (file !== "_magpie/bridge.js") read("page/" + file);
  }
  // The app is written into one document.
  assert.doesNotMatch(read("app/app.js"), /<\/script|<!--|innerHTML|localStorage/);
  assert.doesNotMatch(renderApp({ nonce: "n", token: "t" }), /src="|href="/);
});

test("the npm bin works through a symlink and retired commands are gone", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keyhub-page-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "magpie-keyhub");
  fs.symlinkSync(path.join(root, pkg.bin["magpie-keyhub"]), bin);
  const options = { cwd: dir, env: { PATH: process.env.PATH, HOME: dir }, encoding: "utf8", timeout: 5000 };
  assert.match(execFileSync(bin, ["--help"], options), /magpie-keyhub keys/);
  for (const command of ["serve", "sync", "snapshot"]) {
    assert.match(spawnSync(bin, [command], options).stderr, new RegExp("Unknown command: " + command));
  }
});

test("only the page of this run reaches the API", async (t) => {
  const { port, page, token, call, fake } = await start(t);
  assert.equal(page.status, 200);
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'self' wails: http:\/\/wails\.localhost$/);
  assert.match(page.headers["content-security-policy"], new RegExp(`connect-src 'self' http://127\\.0\\.0\\.1:${port}`));
  assert.equal((await request(port, "/", { headers: { origin: "null" } })).headers["access-control-allow-origin"], undefined);
  assert.equal((await request(port, "/", { headers: { host: "evil.example:" + port } })).status, 403);
  assert.equal((await request(port, "/api/state", { headers: { host: "evil.example", "x-keyhub-token": token } })).status, 403);
  assert.equal((await call("state", null, { "x-keyhub-token": "0".repeat(48) })).status, 401);
  assert.equal((await call("key-remove", { id: "k_existing" }, { "x-keyhub-token": "" })).status, 401);
  assert.equal((await call("state", null, { origin: "null" })).headers["access-control-allow-origin"], "null");
  assert.equal((await call("state", null, { origin: "https://evil.example" })).headers["access-control-allow-origin"], undefined);
  assert.equal((await request(port, "/api/state", { method: "OPTIONS", headers: { origin: "null" } })).status, 204);
  assert.equal((await call("constructor")).status, 404);
  assert.equal((await call("toString", {})).status, 404);
  assert.equal((await request(port, "/api/key-create", { method: "POST", headers: { "x-keyhub-token": token }, body: "[]" })).status, 400);
  assert.ok(!fake.requests.some(({ pathname }) => pathname.endsWith("-key")));
});

test("the page adds, edits, rotates and removes keys, and reveals a secret once", async (t) => {
  const { fake, call, store } = await start(t);
  const { data: { id: groupId } } = await call("group-create", {
    name: "Reader", defaults: { models: ["openai/*"], budget: { cost: 80, period: "week" }, maxConcurrency: 3 },
  });
  const made = (await call("key-create", { name: "worker", groupId, policy: { limits: [{ cost: 5, period: "day" }, { period: "days", days: 3, tokens: 900 }] } })).data;
  const key = fake.keys.find(({ id }) => id === made.id);
  assert.equal(made.secret, "sk-magpie-" + made.id);
  assert.deepEqual([key.models, key.limit, key.maxConcurrency], [["openai/*"], { period: "day", cost: 5 }, 3]);
  assert.deepEqual(key.moreLimits, [{ period: "days", days: 3, tokens: 900 }]);
  assert.equal(store.load().keyAssignments[made.id].groupId, groupId);

  key.accounts = ["private-account"];
  assert.equal((await call("key-update", { id: made.id, name: "renamed", groupId: "", models: [], baseLimits: (await call("state")).data.keys.at(-1).limits, limits: [], maxConcurrency: 0, aliases: { fast: "group/fast" } })).status, 200);
  assert.deepEqual([key.name, key.models, key.limit, key.maxConcurrency, key.aliases], ["renamed", [], undefined, 0, { fast: "group/fast" }]);
  assert.deepEqual(key.accounts, ["private-account"]);
  assert.equal(store.load().keyAssignments[made.id], undefined);

  const { data, text } = await call("state");
  assert.equal(data.canManage, true);
  assert.deepEqual(data.keys.map(({ name }) => name), ["existing-prod", "renamed"]);
  assert.doesNotMatch(text, /sk-magpie|masked|internal-/);

  await call("key-enable", { id: made.id, enabled: false });
  assert.equal(key.off, true);
  assert.equal((await call("key-rotate", { id: made.id })).data.secret, "sk-magpie-rotated");
  await call("key-remove", { id: made.id });
  assert.ok(!fake.keys.includes(key));
});

test("privileged keys and invalid values are refused without a write", async (t) => {
  const { fake, call } = await start(t);
  for (const id of ["admin", "readonly", "browser", "library", "missing"]) {
    for (const action of ["key-update", "key-enable", "key-rotate", "key-remove"]) {
      assert.equal((await call(action, { id, name: "x", enabled: false })).status, 404, action + " " + id);
    }
  }
  for (const body of [{ name: " " }, { budget: { cost: 1, period: "day" } }, { limits: [{ cost: -1, period: "day" }] }, { limits: [{ cost: 1, period: "year" }] }, { limits: [{ period: "day" }] }, { limits: Array(6).fill({ cost: 1, period: "day" }) }, { maxSessions: 1.5 }, { models: "a" }]) {
    assert.equal((await call("key-update", { id: "k_existing", ...body })).status, 400, JSON.stringify(body));
  }
  assert.ok(!fake.requests.some(({ pathname }) => /-key$/.test(pathname)));
  assert.equal((await call("key-create", { name: "bad", policy: { models: ["invalid-model"] } })).status, 502);
  assert.equal(fake.keys.at(-1).off, true);
});

test("limits are edited by position and a stale edit is refused", async (t) => {
  const { fake, call } = await start(t);
  const key = fake.keys.find(({ id }) => id === "k_existing");
  const since = "2026-12-01T00:00:00Z";
  key.limit = { period: "day", cost: 1, since };
  key.moreLimits = [{ period: "days", days: 3, tokens: 100, since }, { period: "month", monthly: { day: 5 }, cost: 9, models: ["a/b"] }];
  const [{ limits }] = (await call("state")).data.keys;
  assert.deepEqual(limits[2], { period: "month", monthly: { day: 5 }, cost: 9, models: ["a/b"] });
  const edit = (next, baseLimits = limits) => call("key-update", { id: key.id, baseLimits, limits: next });
  assert.equal((await edit([], [])).status, 409);
  assert.equal((await edit([{ ...limits[0], from: 7 }])).status, 400);
  assert.ok(!fake.requests.some(({ pathname }) => pathname.endsWith("limit-key")));

  assert.equal((await edit([{ ...limits[1], from: 1 }, { ...limits[2], cost: 12, from: 2 }, { period: "total", tokens: 5 }])).status, 200);
  // The untouched limit keeps Magpie's own bookkeeping.
  assert.deepEqual([key.limit, ...key.moreLimits], [{ period: "days", days: 3, tokens: 100, since },
    { period: "month", monthly: { day: 5 }, cost: 12, models: ["a/b"] }, { period: "total", tokens: 5 }]);
});

test("batches skip keys that cannot be managed and report them", async (t) => {
  const { fake, call, store } = await start(t);
  const { data: { id: groupId } } = await call("group-create", { name: "Reader" });
  const { data: { id } } = await call("key-create", { name: "worker" });
  const ids = [id, "k_existing", "admin", "missing"];
  const moved = (await call("keys-move", { ids, groupId })).data;
  assert.deepEqual([moved.done, moved.failed.map((item) => item.id)], [[id, "k_existing"], ["admin", "missing"]]);
  assert.equal(store.load().keyAssignments.admin, undefined);
  assert.equal((await call("keys-move", { ids, groupId: "nowhere" })).status, 404);
  assert.equal((await call("keys-enable", { ids: [], enabled: false })).status, 400);
  await call("keys-enable", { ids, enabled: false });
  assert.deepEqual(fake.keys.map((key) => Boolean(key.off)), [false, false, false, false, true, true]);
  await call("keys-remove", { ids });
  assert.deepEqual(fake.keys.map((key) => key.id), ["admin", "readonly", "browser", "library"]);
  assert.deepEqual(store.load().keyAssignments, {});
});

test("a template is written to existing keys only as previewed", async (t) => {
  const { fake, call, store } = await start(t);
  const key = fake.keys.find(({ id }) => id === "k_existing");
  Object.assign(key, { aliases: { own: "a/b" }, limit: { period: "day", cost: 1 }, moreLimits: [{ period: "total", cost: 50 }], maxSessions: 7 });
  const { data: { id } } = await call("group-create", {
    name: "Reader", defaults: { models: ["openai/*"], aliases: { fast: "openai/small" }, budget: { cost: 80, period: "week" }, maxConcurrency: 3 },
  });
  store.assignKey(key.id, { groupId: id });
  const preview = (await call("template-preview", { id })).data;
  assert.equal(preview.total, 1);
  assert.deepEqual(preview.keys[0].before.limits, [{ period: "day", cost: 1 }, { period: "total", cost: 50 }]);
  assert.ok(!fake.requests.some(({ pathname }) => pathname.endsWith("-key")));

  key.maxConcurrency = 1;
  assert.match((await call("template-apply", { id, keys: preview.keys })).data.failed[0].error, /Changed since the preview/);
  assert.deepEqual(key.models, []);
  const { keys } = (await call("template-preview", { id })).data;
  assert.deepEqual((await call("template-apply", { id, keys })).data, { done: [key.id], failed: [] });
  assert.deepEqual([key.models, key.aliases, key.accounts, key.limit, key.moreLimits, key.maxConcurrency, key.maxSessions],
    [["openai/*"], { own: "a/b", fast: "openai/small" }, ["private-account"], { period: "week", cost: 80 }, [{ period: "total", cost: 50 }], 3, 7]);
  assert.deepEqual((await call("template-preview", { id })).data.keys, []);
});

test("assignments of deleted keys are counted and pruned", async (t) => {
  const { call, store } = await start(t);
  const group = store.createGroup({ name: "Reader" });
  store.assignKey("k_existing", { groupId: group.id });
  store.assignKey("k_deleted", { groupId: group.id });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await call("state")).data.orphans, 1);
  assert.deepEqual((await call("assignments-prune", {})).data, { count: 1 });
  assert.deepEqual(Object.keys(store.load().keyAssignments), ["k_existing"]);
  assert.equal((await call("state")).data.orphans, 0);
});

test("processes changing the tree at once lose nothing, and a dead lock is taken over", async (t) => {
  const { dir, store } = await start(t);
  const lock = store.filePath + ".lock";
  store.createGroup({ name: "First" });
  fs.writeFileSync(lock, "");
  fs.utimesSync(lock, new Date(0), new Date(0));
  const code = `const { TreeStore } = await import(${JSON.stringify(new URL("../lib/tree.mjs", import.meta.url).href)});
    const store = new TreeStore(${JSON.stringify(dir)});
    for (let i = 0; i < 10; i++) store.createGroup({ name: process.pid + "-" + i });`;
  await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    execFile(process.execPath, process.versions.bun ? ["-e", code] : ["--input-type=module", "-e", code], (error) => error ? reject(error) : resolve());
  })));
  assert.equal(store.load().groups.length, 41);
  assert.equal(fs.existsSync(lock), false);
});

test("group changes stay in the tree and group switches skip deleted keys", async (t) => {
  const { fake, call, store } = await start(t);
  const { data: { id: parent } } = await call("group-create", { name: "Reader", defaults: { models: ["group/fast"] } });
  const { data: { id: child } } = await call("group-create", { name: "Prod", parentGroupId: parent });
  store.assignKey("k_existing", { groupId: child });
  store.assignKey("k_deleted", { groupId: child });
  assert.deepEqual((await call("group-enable", { id: parent, enabled: false })).data, { count: 1 });
  assert.equal(fake.keys.find(({ id }) => id === "k_existing").off, true);
  assert.match((await call("group-update", { id: parent, name: "Reader", parentGroupId: child })).data.error, /Circular/);
  await call("group-update", { id: parent, name: "Books", defaults: { maxSessions: 2 } });
  const { groups } = (await call("state")).data;
  assert.equal(groups[0].name, "Books");
  assert.deepEqual([groups[1].effective.models, groups[1].effective.maxSessions, groups[1].defaults.models], [["group/fast"], 2, []]);
  await call("group-remove", { id: child });
  assert.equal(store.load().keyAssignments.k_existing.groupId, parent);
  assert.ok(fake.keys.some(({ id }) => id === "k_existing"));
});

test("usage is summed by key and its failure is not zero", async (t) => {
  const { call } = await start(t);
  assert.deepEqual((await call("usage?period=today")).data.keys.k_existing, { calls: 14, tokens: 1800, cost: 1.5 });
  assert.equal((await call("usage?period=all")).status, 502);
  assert.equal((await call("usage?period=x")).status, 400);
  const detail = (await call("key-usage?id=k_existing&period=7d")).data;
  assert.equal(detail.last, "2026-12-02T09:00:00Z");
  assert.deepEqual(detail.series.map(({ calls }) => calls), [2, 12]);
  assert.deepEqual(detail.models.map(({ model }) => model), ["openai/large", "openai/small"]);
  assert.equal((await call("key-usage?id=admin&period=7d")).status, 404);
  const choices = await call("models");
  assert.equal(choices.data.models[0].id, "group/fast");
  assert.deepEqual(choices.data.accounts, [{ id: "openai/team", name: "Team account", provider: "OpenAI" }]);
  assert.equal(choices.data.windows[0].window, "5h");
  assert.doesNotMatch(choices.text, /sk-magpie/);
});

test("without an admin key the page lists local keys and cannot change them", async (t) => {
  const { call, fake } = await start(t, { admin: false });
  const { data, text } = await call("state");
  assert.equal(data.canManage, false);
  assert.deepEqual(data.keys.map(({ id }) => id), ["k_existing"]);
  assert.doesNotMatch(text, /sk-magpie/);
  assert.match((await call("key-create", { name: "x" })).data.error, /Admin Gateway Key/);
  assert.equal(fake.requests.length, 0);
  assert.equal((await call("group-create", { name: "Reader" })).status, 200);
});

test("a busy port is waited for without failing, then taken over", async (t) => {
  t.mock.method(console, "error", () => {});
  const old = http.createServer((_req, res) => res.end("old"));
  await new Promise((resolve) => old.listen(0, "127.0.0.1", resolve));
  const { port } = old.address();
  const service = startService({ port, retryMs: 20 });
  t.after(service.close);
  assert.equal(await Promise.race([service.ready.then(() => "up"), new Promise((resolve) => setTimeout(resolve, 80, "waiting"))]), "waiting");
  old.close();
  old.closeAllConnections();
  await service.ready;
  assert.match((await request(port, "/")).text, /keyhubToken/);
  assert.equal(console.error.mock.callCount(), 1);
});
