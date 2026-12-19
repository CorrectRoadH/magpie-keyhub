#!/usr/bin/env node
// magpie-keyhub v0.3 CLI — Zero-proxy hierarchical tree & creation wrapper for native Magpie Gateway Keys.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PORT,
  SettingsStore,
  discoverMagpieAdminKey,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "../lib/config.mjs";
import { MagpieClient } from "../lib/magpie-client.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "../lib/tree.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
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
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a === "-h") {
      flags.help = true;
    } else if (a === "-p" && argv[i + 1]) {
      flags.port = argv[++i];
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

export function writeEnvFile(envPath, vars) {
  const abs = path.resolve(envPath);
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
    if (idx > 0) out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
  }
  return out;
}

function buildContext(flags) {
  const configDir = resolveMagpieConfigDir(flags["config-dir"], ROOT);
  const candidates = resolveGatewayCandidates(flags.gateway);
  const settingsStore = new SettingsStore(configDir, {
    gatewayUrl: candidates[0] || "http://127.0.0.1:3425",
    adminKey: flags["admin-key"] || process.env.MAGPIE_ADMIN_KEY || "",
    publicUrl: flags["public-url"] || process.env.MAGPIE_PUBLIC_URL || "",
  });
  const settings = settingsStore.read();
  const gatewayUrl = flags.gateway || settings.gatewayUrl || candidates[0] || "http://127.0.0.1:3425";
  const publicUrl = flags["public-url"] || settings.publicUrl || process.env.MAGPIE_PUBLIC_URL || gatewayUrl;
  const discovered = discoverMagpieAdminKey(configDir);
  const adminKey = flags["admin-key"] || process.env.MAGPIE_ADMIN_KEY || settings.adminKey || discovered?.secret || "";
  const client = new MagpieClient({ baseUrl: gatewayUrl, adminKey });
  const treeStore = new TreeStore(configDir);
  return { configDir, gatewayUrl, publicUrl, adminKey, client, treeStore };
}

function helpText() {
  return `magpie-keyhub v0.3 — Zero-proxy hierarchical tree & creation wrapper for native Magpie Gateway Keys

USAGE
  magpie-keyhub status [--json]
  magpie-keyhub groups list|create|edit|delete|off|on [...]
  magpie-keyhub keys   list|create|move|rotate|off|on|delete [...]
  magpie-keyhub serve  [--port 3517] [--mock]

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

  if (cmd === "serve") {
    const { startServer } = await import("../server.mjs");
    const port = flags.port !== undefined ? Number(flags.port) : DEFAULT_PORT;
    const svc = await startServer({
      port,
      mock: Boolean(flags.mock),
      gateway: typeof flags.gateway === "string" ? flags.gateway : undefined,
      adminKey: typeof flags["admin-key"] === "string" ? flags["admin-key"] : undefined,
      publicUrl: typeof flags["public-url"] === "string" ? flags["public-url"] : undefined,
      configDir: typeof flags["config-dir"] === "string" ? flags["config-dir"] : undefined,
      returnServer: true,
    });
    print(`[magpie-keyhub] UI running at ${svc.url}${flags.mock ? " (mock)" : ""}`);
    return 0;
  }

  const ctx = buildContext(flags);

  if (cmd === "status") {
    const tree = ctx.treeStore.load();
    let magpieOk = false;
    let magpieKeysCount = 0;
    try {
      const r = await ctx.client.listKeys();
      magpieOk = true;
      magpieKeysCount = (r.keys || []).filter((k) => !k.admin && !k.browser && !k.readOnly).length;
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
      const budget = Number(flags.budget) > 0 ? { period: flags.period || "month", cost: Number(flags.budget) } : null;
      const g = ctx.treeStore.createGroup({
        name,
        slug: flags.slug,
        parentGroupId: flags.parent || "",
        owner: flags.owner || "",
        description: flags.description || flags.desc || "",
        defaults: {
          models: splitList(flags.models),
          aliases: parseAliasesFlag(flags.aliases),
          budget,
        },
      });
      if (asJson) print(JSON.stringify(g, null, 2));
      else print(`Created group ${g.name} (${g.slug}, ${g.id})`);
      return 0;
    }
    if (sub === "edit") {
      const target = rest[0];
      const patch = {};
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
      const usable = keys.filter((k) => !k.admin && !k.browser && !k.readOnly).map((k) => ({
        ...k,
        groupId: tree.keyAssignments[k.id]?.groupId || "",
      }));
      if (asJson) print(JSON.stringify(usable, null, 2));
      else for (const k of usable) print(`${k.id}  ${k.name}  ${k.masked || ""}  ${k.off ? "OFF" : "ON"}${k.groupId ? `  group:${k.groupId}` : ""}`);
      return 0;
    }
    if (sub === "create" || sub === "add") {
      const name = rest[0] || flags.name;
      if (!name) throw new Error("Key name is required");
      const tree = ctx.treeStore.load();
      const grp = flags.group ? ctx.treeStore.getGroup(flags.group) : null;
      if (flags.group && !grp) throw new Error(`Group "${flags.group}" not found`);
      const defs = grp ? resolveGroupDefaults(grp.id, tree) : { models: [], aliases: {}, budget: null };

      const added = await ctx.client.addKey({ name });
      const created = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
      if (!created) throw new Error("Magpie did not return created key");

      const models = flags.models ? splitList(flags.models) : defs.models;
      const aliases = flags.aliases ? parseAliasesFlag(flags.aliases) : defs.aliases;
      const budget = Number(flags.budget) > 0 ? { period: flags.period || "month", cost: Number(flags.budget) } : defs.budget;

      if (models.length) await ctx.client.setKeyModels(created.id, models);
      if (Object.keys(aliases).length) await ctx.client.setKeyAliases(created.id, aliases);
      if (budget) await ctx.client.setKeyLimit(created.id, { period: budget.period, cost: budget.cost });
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`Error: ${err?.message || err}\n`);
    process.exit(1);
  });
}
