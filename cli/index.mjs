#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connection, maskSecret, ordinaryKey, resolveMagpieConfigDir } from "../lib/config.mjs";
import { publishSnapshot, snapshot } from "../lib/snapshot.mjs";
import { MagpieClient } from "../lib/magpie-client.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "../lib/tree.mjs";

function parseArgs(argv) {
  const positionals = [];
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (key === "json" || key === "help") {
          flags[key] = true;
        } else if (next && !next.startsWith("--") && next !== "-h") {
          flags[key] = next;
          i++;
        } else {
          throw new Error(`Missing value for --${key}`);
        }
      }
    } else if (a === "-h") {
      flags.help = true;
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

export function writeEnvFile(envPath, vars) {
  // The page quotes shell arguments, so a home shortcut can reach us literally.
  const abs = envPath.startsWith("~/") ? path.join(os.homedir(), envPath.slice(2)) : path.resolve(envPath);
  const existing = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(vars));
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && remaining.has(m[1])) {
      out.push(`${m[1]}=${remaining.get(m[1])}`);
      remaining.delete(m[1]);
    } else {
      out.push(line);
    }
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  for (const [k, v] of remaining.entries()) out.push(`${k}=${v}`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, out.join("\n") + "\n", { mode: 0o600 });
  return abs;
}

function splitList(val) {
  if (!val || val === true) return [];
  return String(val).split(",").map((s) => s.trim()).filter(Boolean);
}

function parseAliasesFlag(val) {
  const out = {};
  for (const item of splitList(val)) {
    const idx = item.indexOf("=");
    if (idx < 1 || !item.slice(idx + 1).trim()) throw new Error("Use --aliases name=model");
    out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
  }
  return out;
}

function buildContext(flags) {
  const configDir = resolveMagpieConfigDir(flags["config-dir"]);
  const settings = connection(configDir, flags);
  const client = new MagpieClient({ baseUrl: settings.gatewayUrl, adminKey: settings.adminKey });
  return { configDir, ...settings, client, treeStore: new TreeStore(configDir) };
}

// Only explicit overrides replace inherited fields or an existing template.
function templateFlags(flags) {
  const out = {};
  if (flags.models !== undefined) out.models = splitList(flags.models);
  if (flags.aliases !== undefined) out.aliases = parseAliasesFlag(flags.aliases);
  if (flags.accounts !== undefined) out.accounts = splitList(flags.accounts);
  for (const name of ["concurrency", "sessions"]) {
    if (flags[name] === undefined) continue;
    const value = Number(flags[name]);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid --${name}`);
    out[name === "sessions" ? "maxSessions" : "maxConcurrency"] = value;
  }
  if (flags.budget !== undefined || flags.tokens !== undefined) {
    const cost = Number(flags.budget ?? 0);
    const tokens = Number(flags.tokens ?? 0);
    const period = flags.period || "month";
    if (!Number.isFinite(cost) || cost < 0 || !Number.isSafeInteger(tokens) || tokens < 0 ||
        !(cost || tokens) || !["day", "week", "month"].includes(period)) {
      throw new Error("Use a positive budget or token limit and a day, week or month period.");
    }
    out.budget = { cost, tokens, period };
  }
  return out;
}

function helpText() {
  return `magpie-keyhub — Native Magpie Gateway Keys and project groups

USAGE
  magpie-keyhub status [--json]
  magpie-keyhub groups list|create|edit|delete|off|on [...]
  magpie-keyhub keys   list|create|move|rotate|off|on|delete [...]
  magpie-keyhub snapshot [--period today|7d|30d|all]    print display data as JSON
  magpie-keyhub sync     [--period today|7d|30d|all]    publish it to the Magpie page

TEMPLATES
  --models a,b  --aliases name=model  --accounts a,b
  --budget USD  --tokens N  --period day|week|month  --concurrency N  --sessions N
  Use --write-env PATH on key creation or rotation to save the secret instead of printing it.

EXAMPLES
  # Create a project group with default models & weekly USD limit template
  magpie-keyhub groups create "Reader" --slug reader --models codex/gpt-6.3-astra --budget 100 --period week
  magpie-keyhub groups create "prod"   --slug reader-prod --parent reader

  # Create a real Magpie Gateway Key inside a group & write .env (never prints secret to stdout)
  magpie-keyhub keys create reader-k3s --group reader-prod --write-env ~/Code/reader/.env

  # Move an existing Magpie key into a group, rotate, or pause an entire group
  magpie-keyhub keys move <magpie-key-id> --group reader-prod
  magpie-keyhub keys rotate <magpie-key-id>
  magpie-keyhub groups off reader-prod
`;
}

export async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const { positionals, flags } = parseArgs(argv);
  const print = (s) => io.stdout.write(String(s) + "\n");
  const asJson = Boolean(flags.json);

  if (flags.help || positionals.length === 0 || positionals[0] === "help") {
    print(helpText());
    return 0;
  }

  const [cmd, sub, ...rest] = positionals;

  if (!["groups", "keys", "status", "snapshot", "sync"].includes(cmd)) {
    throw new Error(`Unknown command: ${cmd}. Run "magpie-keyhub --help".`);
  }
  const localOnly = (cmd === "groups" && !["on", "off"].includes(sub)) || (cmd === "keys" && sub === "move");
  const ctx = localOnly ? { treeStore: new TreeStore(resolveMagpieConfigDir(flags["config-dir"])) } : buildContext(flags);
  if (cmd === "snapshot" || cmd === "sync") {
    const data = await snapshot(ctx, flags.period);
    if (cmd === "snapshot") print(JSON.stringify(data, null, 2));
    else {
      publishSnapshot(ctx.configDir, data);
      print(`Published ${data.groups.length} groups and ${data.keys.length} keys to the KeyHub page (${data.hasUsage ? data.period : "usage unavailable"}).`);
    }
    return 0;
  }

  if (cmd === "status") {
    const tree = ctx.treeStore.load();
    let magpieOk = false;
    let magpieKeysCount = 0;
    try {
      const r = await ctx.client.listKeys();
      magpieOk = true;
      magpieKeysCount = (r.keys || []).filter(ordinaryKey).length;
    } catch {
      // ignore
    }
    const summary = {
      version: 3,
      configDir: ctx.configDir,
      gatewayUrl: ctx.gatewayUrl,
      publicUrl: ctx.publicUrl,
      adminKeyConfigured: Boolean(ctx.adminKey),
      adminKeyMasked: maskSecret(ctx.adminKey),
      magpieConnected: magpieOk,
      groups: tree.groups.length,
      keys: magpieKeysCount,
    };
    if (asJson) print(JSON.stringify(summary, null, 2));
    else {
      print(`Magpie URL: ${summary.gatewayUrl} (${summary.magpieConnected ? "connected" : "offline"})`);
      print(`Public URL: ${summary.publicUrl}`);
      print(`Groups:     ${summary.groups}`);
      print(`Keys:       ${summary.keys}`);
    }
    return 0;
  }

  if (cmd === "groups") {
    if (!sub || sub === "list" || sub === "ls") {
      const groups = ctx.treeStore.listGroups();
      if (asJson) print(JSON.stringify(groups, null, 2));
      else for (const g of groups) print(`${g.id}  ${g.slug}  ${g.name}${g.parentGroupId ? ` (parent:${g.parentGroupId})` : ""}`);
      return 0;
    }
    if (sub === "create" || sub === "add") {
      const name = rest[0] || flags.name;
      const g = ctx.treeStore.createGroup({
        name,
        slug: flags.slug,
        parentGroupId: flags.parent || "",
        owner: flags.owner || "",
        description: flags.description || flags.desc || "",
        defaults: templateFlags(flags),
      });
      if (asJson) print(JSON.stringify(g, null, 2));
      else print(`Created group ${g.name} (${g.slug}, ${g.id})`);
      return 0;
    }
    if (sub === "edit") {
      const target = rest[0];
      const patch = {};
      const overrides = templateFlags(flags);
      if (Object.keys(overrides).length) {
        patch.defaults = { ...ctx.treeStore.getGroup(target)?.defaults, ...overrides };
      }
      if (flags.name) patch.name = flags.name;
      if (flags.parent !== undefined) patch.parentGroupId = flags.parent === "none" ? "" : flags.parent;
      if (flags.owner !== undefined) patch.owner = flags.owner;
      if (flags.description !== undefined) patch.description = flags.description;
      const g = ctx.treeStore.updateGroup(target, patch);
      if (asJson) print(JSON.stringify(g, null, 2));
      else print(`Updated group ${g.name} (${g.id})`);
      return 0;
    }
    if (sub === "off" || sub === "on") {
      const target = ctx.treeStore.getGroup(rest[0]);
      if (!target) throw new Error(`Group "${rest[0]}" not found`);
      const tree = ctx.treeStore.load();
      const subIds = collectSubtreeGroupIds(target.id, tree.groups);
      const ids = Object.entries(tree.keyAssignments).filter(([, a]) => a.groupId && subIds.has(a.groupId)).map(([k]) => k);
      const enabled = sub === "on";
      for (const kid of ids) await ctx.client.setKeyEnabled(kid, enabled);
      print(`${enabled ? "Resumed" : "Paused"} ${ids.length} Magpie key(s) in group "${target.name}"`);
      return 0;
    }
    if (sub === "delete" || sub === "rm") {
      const g = ctx.treeStore.removeGroup(rest[0]);
      print(`Removed group ${g.name} (${g.id}); keys preserved in Magpie.`);
      return 0;
    }
  }

  if (cmd === "keys") {
    if (!sub || sub === "list" || sub === "ls") {
      const { keys = [] } = await ctx.client.listKeys();
      const tree = ctx.treeStore.load();
      const usable = keys.filter(ordinaryKey).map((k) => ({
        ...k,
        groupId: tree.keyAssignments[k.id]?.groupId || "",
      }));
      if (asJson) print(JSON.stringify(usable, null, 2));
      else for (const k of usable) print(`${k.id}  ${k.name}  ${k.masked || ""}  ${k.off ? "OFF" : "ON"}${k.groupId ? `  group:${k.groupId}` : ""}`);
      return 0;
    }
    if (sub === "create" || sub === "add") {
      const name = (rest[0] || flags.name || "").trim();
      if (!name) throw new Error("Key name is required");
      const tree = ctx.treeStore.load();
      const grp = flags.group ? ctx.treeStore.getGroup(flags.group) : null;
      if (flags.group && !grp) throw new Error(`Group "${flags.group}" not found`);
      const defaults = { ...resolveGroupDefaults(grp?.id, tree), ...templateFlags(flags) };

      // Magpie allows duplicate names and returns the entire list after add.
      // Only apply a policy to the new ID, never an existing key with that name.
      const before = await ctx.client.listKeys();
      const previous = new Set(before.keys.map((key) => key.id));
      const added = await ctx.client.addKey({ name });
      const matches = (added.keys || []).filter((key) =>
        ordinaryKey(key) && key.name === name && !previous.has(key.id));
      if (matches.length !== 1 || !added.secret) {
        throw new Error("Could not identify the new key. Inspect Magpie Gateway Keys before retrying.");
      }
      const created = matches[0];
      try {
        await ctx.client.applyTemplate(created.id, defaults);
      } catch (error) {
        // Keep a newly created key with an incomplete policy out of service.
        const state = await ctx.client.setKeyEnabled(created.id, false)
          .then(() => "paused", () => "possibly still active");
        throw new Error(`New key ${created.id} has an incomplete policy and is ${state}. Check it in Magpie. ${error.message}`);
      }
      if (grp || flags.owner || flags.note) {
        ctx.treeStore.assignKey(created.id, { groupId: grp?.id || "", owner: flags.owner || "", note: flags.note || "" });
      }

      if (flags["write-env"]) {
        const base = ctx.publicUrl.replace(/\/+$/, "");
        const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
        const written = writeEnvFile(flags["write-env"], {
          OPENAI_BASE_URL: v1,
          OPENAI_API_KEY: added.secret,
        });
        print(`Created Magpie key "${created.name}" (${created.id}) and wrote credentials to ${written}`);
        return 0;
      }
      if (asJson) print(JSON.stringify({ key: created, secret: added.secret }, null, 2));
      else {
        print(`Created Magpie key "${created.name}" (${created.id})`);
        print(`Secret (save now): ${added.secret}`);
      }
      return 0;
    }
    if (sub === "move") {
      const kid = rest[0];
      if (!flags.group) throw new Error("Specify --group <id-or-slug> or --group none.");
      const grp = flags.group && flags.group !== "none" ? ctx.treeStore.getGroup(flags.group) : null;
      if (flags.group && flags.group !== "none" && !grp) throw new Error(`Group "${flags.group}" not found`);
      ctx.treeStore.assignKey(kid, { groupId: grp?.id || "" });
      print(`Moved key ${kid} -> ${grp ? grp.name : "ungrouped"}`);
      return 0;
    }
    if (sub === "rotate") {
      const res = await ctx.client.rotateKey(rest[0]);
      if (flags["write-env"]) {
        const written = writeEnvFile(flags["write-env"], { OPENAI_API_KEY: res.secret });
        print(`Rotated key ${rest[0]} and updated ${written}`);
      } else if (asJson) print(JSON.stringify(res, null, 2));
      else print(`Rotated key ${rest[0]}\nNew secret: ${res.secret}`);
      return 0;
    }
    if (sub === "off" || sub === "on") {
      await ctx.client.setKeyEnabled(rest[0], sub === "on");
      print(`Key ${rest[0]} -> ${sub.toUpperCase()}`);
      return 0;
    }
    if (sub === "delete" || sub === "rm") {
      await ctx.client.removeKey(rest[0]);
      ctx.treeStore.unassignKey(rest[0]);
      print(`Deleted Magpie key ${rest[0]}`);
      return 0;
    }
  }

  throw new Error(`Unknown command: ${positionals.join(" ")}. Run "magpie-keyhub --help".`);
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`Error: ${err?.message || err}\n`);
    process.exit(1);
  });
}
