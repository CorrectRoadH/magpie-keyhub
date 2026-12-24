#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { maskSecret, ordinaryKey, resolveMagpieConfigDir } from "../lib/config.mjs";
import {
  createContext, createGroup, createKey, removeGroup, removeKey, rotateKey, setGroupEnabled, setKeyEnabled, updateGroup,
} from "../lib/operations.mjs";
import { TreeStore } from "../lib/tree.mjs";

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

  if (!["groups", "keys", "status"].includes(cmd)) {
    throw new Error(`Unknown command: ${cmd}. Run "magpie-keyhub --help".`);
  }
  const localOnly = (cmd === "groups" && !["on", "off"].includes(sub)) || (cmd === "keys" && sub === "move");
  const ctx = localOnly ? { treeStore: new TreeStore(resolveMagpieConfigDir(flags["config-dir"])) } : createContext(flags);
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
      const g = createGroup(ctx, {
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
      patch.defaults = templateFlags(flags);
      if (flags.name) patch.name = flags.name;
      if (flags.parent !== undefined) patch.parentGroupId = flags.parent === "none" ? "" : flags.parent;
      if (flags.owner !== undefined) patch.owner = flags.owner;
      if (flags.description !== undefined) patch.description = flags.description;
      const g = updateGroup(ctx, target, patch);
      if (asJson) print(JSON.stringify(g, null, 2));
      else print(`Updated group ${g.name} (${g.id})`);
      return 0;
    }
    if (sub === "off" || sub === "on") {
      const enabled = sub === "on";
      const { group, count } = await setGroupEnabled(ctx, rest[0], enabled);
      print(`${enabled ? "Resumed" : "Paused"} ${count} Magpie key(s) in group "${group.name}"`);
      return 0;
    }
    if (sub === "delete" || sub === "rm") {
      const g = removeGroup(ctx, rest[0]);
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
      const { key: created, secret } = await createKey(ctx, {
        name: rest[0] || flags.name, group: flags.group, policy: templateFlags(flags), owner: flags.owner, note: flags.note,
      });

      if (flags["write-env"]) {
        const base = ctx.publicUrl.replace(/\/+$/, "");
        const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
        const written = writeEnvFile(flags["write-env"], {
          OPENAI_BASE_URL: v1,
          OPENAI_API_KEY: secret,
        });
        print(`Created Magpie key "${created.name}" (${created.id}) and wrote credentials to ${written}`);
        return 0;
      }
      if (asJson) print(JSON.stringify({ key: created, secret }, null, 2));
      else {
        print(`Created Magpie key "${created.name}" (${created.id})`);
        print(`Secret (save now): ${secret}`);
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
      const res = await rotateKey(ctx, rest[0]);
      if (flags["write-env"]) {
        const written = writeEnvFile(flags["write-env"], { OPENAI_API_KEY: res.secret });
        print(`Rotated key ${rest[0]} and updated ${written}`);
      } else if (asJson) print(JSON.stringify(res, null, 2));
      else print(`Rotated key ${rest[0]}\nNew secret: ${res.secret}`);
      return 0;
    }
    if (sub === "off" || sub === "on") {
      await setKeyEnabled(ctx, rest[0], sub === "on");
      print(`Key ${rest[0]} -> ${sub.toUpperCase()}`);
      return 0;
    }
    if (sub === "delete" || sub === "rm") {
      await removeKey(ctx, rest[0]);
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
