import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pkg = JSON.parse(read("package.json"));

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keyhub-page-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "magpie-keyhub");
  fs.symlinkSync(path.join(root, pkg.bin["magpie-keyhub"]), bin);
  const env = { PATH: dir + path.delimiter + process.env.PATH, XDG_CONFIG_HOME: dir, HOME: dir };
  return { dir, bin, env, options: { cwd: dir, env, encoding: "utf8", timeout: 5000 } };
}

test("Magpie loads only static page assets, with no host module, service or requested reads", () => {
  assert.ok(!("main" in pkg) && !("exports" in pkg));
  assert.ok(!("service" in pkg.magpie.page));
  assert.ok(!("hooks" in pkg.magpie) && !("options" in pkg.magpie));
  assert.deepEqual(pkg.magpie.permissions, []);
  assert.ok(pkg.keywords.includes("magpie-page"));
  assert.ok(!pkg.dependencies);
  const html = read(pkg.magpie.page.file);
  assert.match(html, /src="_magpie\/bridge\.js"/);
  assert.doesNotMatch(html, /<form\b|type="submit"|type="module"/);
  for (const [, file] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (file === "_magpie/bridge.js") continue;
    const asset = read("page/" + file);
    assert.doesNotMatch(asset, /\bfetch\(|XMLHttpRequest|localStorage|location\.replace|\.service\b|\.options\.set\(/);
  }
  for (const dir of ["page", "cli", "lib"]) {
    for (const file of fs.readdirSync(path.join(root, dir))) {
      assert.doesNotMatch(read(dir + "/" + file), /3517|createServer\(|\.listen\(|Bun\.serve|KEYHUB_TOKEN/);
    }
  }
  assert.ok(!fs.existsSync(path.join(root, "server.mjs")));
});

test("the npm bin works through a symlink and the old serve entry is gone", (t) => {
  const { bin, options } = sandbox(t);
  assert.match(execFileSync(bin, ["--help"], options), /magpie-keyhub sync/);
  const removed = spawnSync(bin, ["serve"], options);
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /Unknown command: serve/);
});

test("POSIX command previews preserve user values as single arguments", () => {
  const command = vm.runInNewContext(read("page/commands.js") + "\nkeyhubCommand");
  const args = (preview) => execFileSync("sh", ["-c",
    'npx() { printf "%s\\n" "$@"; }\n' + preview], { encoding: "utf8" }).trim().split("\n");
  const name = "Reader's $(printf expanded) & worker";
  const flags = { name, group: "prod", models: "openai/*,group/fast", env: "my folder/.env", budget: "22", cycle: "week" };
  assert.deepEqual(args(command("key", flags)), [
    "magpie-keyhub", "keys", "create", "--name=" + name, "--group=prod", "--models=openai/*,group/fast",
    "--budget=22", "--period=week", "--write-env=my folder/.env",
  ]);
  assert.deepEqual(args(command("group", { name: "测试", group: "reader", slug: "test" })),
    ["magpie-keyhub", "groups", "create", "--name=测试", "--slug=test", "--parent=reader"]);
  assert.deepEqual(args(command("move", { name: "abc", group: "prod" })),
    ["magpie-keyhub", "keys", "move", "abc", "--group=prod"]);
  assert.equal(command("key", {}), "");
  assert.throws(() => command("key", { name: "line\nbreak" }), /invalid/);
  assert.throws(() => command("key", { name, budget: "-1" }), /invalidBudget/);
  assert.throws(() => command("key", { name, aliases: "bad-alias" }), /invalidAliases/);
  assert.throws(() => command("move", { name: "--help", group: "root" }), /keyId/);
});

test("sync publishes only display data, verifies readback, and preserves foreign options", (t) => {
  const { dir, bin, env, options } = sandbox(t);
  const mockBin = path.join(dir, "magpie");
  // Keep mock binaries separate from the XDG profile.
  env.XDG_CONFIG_HOME = path.join(dir, "config");
  const config = path.join(env.XDG_CONFIG_HOME, "magpie");
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, "caller-keys.json"), JSON.stringify([
    { id: "k1", name: "Web", secret: "never-display-this-value" },
    { id: "k2", browser: true, name: "private-browser" },
  ]));
  const saved = path.join(dir, "options.json");
  fs.writeFileSync(mockBin, `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.slice(2,5).join(" ") !== "plugin options magpie-keyhub") process.exit(2);
if (process.argv[5]) {
  if (!process.env.REJECT_SAVE) fs.writeFileSync("options.json", process.argv[5]);
} else console.log(fs.existsSync("options.json") ? fs.readFileSync("options.json", "utf8") : "No options set.");
`, { mode: 0o700 });
  execFileSync(bin, ["groups", "create", "Reader", "--owner", "private-owner"], options);
  execFileSync(bin, ["keys", "move", "k1", "--group", "reader"], options);
  const treePath = path.join(config, "keyhub/tree.json");
  const original = fs.readFileSync(treePath);
  assert.match(execFileSync(bin, ["sync"], options), /Published 1 groups and 1 keys/);
  const result = fs.readFileSync(saved, "utf8");
  const { keyhubSnapshot } = JSON.parse(result);
  assert.equal(keyhubSnapshot.keys[0].groupId, keyhubSnapshot.groups[0].id);
  assert.equal(keyhubSnapshot.hasUsage, false);
  assert.equal(keyhubSnapshot.keys[0].usage, null);
  assert.doesNotMatch(result, /private|never-display|masked|secret|admin/i);
  execFileSync(bin, ["sync", "--period", "7d"], options);
  assert.equal(JSON.parse(fs.readFileSync(saved)).keyhubSnapshot.period, "7d");
  env.REJECT_SAVE = "1";
  assert.match(spawnSync(bin, ["sync", "--period", "today"], options).stderr, /verify the saved/);
  delete env.REJECT_SAVE;
  const old = JSON.stringify({ adminKey: "private-old-option", port: 3517 });
  fs.writeFileSync(saved, old);
  const refused = spawnSync(bin, ["sync"], options);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /would be overwritten/);
  assert.doesNotMatch(refused.stderr, /private-old-option/);
  assert.equal(fs.readFileSync(saved, "utf8"), old);
  assert.deepEqual(fs.readFileSync(treePath), original);
});
