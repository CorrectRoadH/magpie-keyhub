#!/usr/bin/env node
/**
 * magpie-keyhub CLI (v0.2) — Manage Upstream Magpie Root Key(s), Virtual Key Tree, and Groups.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SettingsStore,
  discoverMagpieAdminKey,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "../lib/config.mjs";
import { LedgerStore } from "../lib/ledger.mjs";
import { MagpieClient } from "../lib/magpie-client.mjs";
import { TreeStore } from "../lib/tree.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseArgs(argv) {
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
      if (eq > 0) appendFlag(flags, a.slice(2, eq), a.slice(eq + 1));
      else {
        const k = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          appendFlag(flags, k, next);
          i++;
        } else {
          appendFlag(flags, k, true);
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function appendFlag(flags, k, v) {
  flags[k] = k in flags ? (Array.isArray(flags[k]) ? [...flags[k], v] : [flags[k], v]) : v;
}

function flagList(flags, k) {
  const v = flags[k];
  if (v === undefined || v === true) return [];
  return (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(",")).map((x) => x.trim()).filter(Boolean);
}

function flagStr(flags, k, fallback = "") {
  const v = flags[k];
  if (v === undefined || v === true) return fallback;
  return String(Array.isArray(v) ? v[v.length - 1] : v).trim();
}

export function writeEnvFile(envPath, updates) {
  const resolved = path.resolve(envPath);
  const existing = fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : "";
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(updates));
  const out = lines.map((line) => {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/);
    if (m && remaining.has(m[1])) {
      const val = remaining.get(m[1]);
      remaining.delete(m[1]);
      return `${m[1]}=${val}`;
    }
    return line;
  });
  if (out.length > 0 && out[out.length - 1] === "") out.pop();
  for (const [k, v] of remaining.entries()) out.push(`${k}=${v}`);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, out.join("\n") + "\n", { mode: 0o600 });
  return resolved;
}

function parseBudgetFlags(flags) {
  for (const period of ["day", "week", "month", "total"]) {
    const cost = Number(flagStr(flags, `cost-${period}`, "0"));
    const tokens = Number(flagStr(flags, `tokens-${period}`, "0"));
    if (cost > 0 || tokens > 0) return { period, ...(cost > 0 ? { cost } : {}), ...(tokens > 0 ? { tokens } : {}) };
  }
  return null;
}

function printTable(headers, rows, out = process.stdout) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length)));
  const fmt = (row) => row.map((c, i) => String(c ?? "").padEnd(widths[i])).join("  ");
  out.write(fmt(headers) + "\n");
  out.write(widths.map((w) => "-".repeat(w)).join("  ") + "\n");
  for (const r of rows) out.write(fmt(r) + "\n");
}

function printHelp(out = process.stdout) {
  out.write(`magpie-keyhub — Virtual Key Tree & Zero-Copy Proxy CLI for Magpie

Usage:
  magpie-keyhub serve [--port 3517] [--lan] [--mock]
  magpie-keyhub status

  magpie-keyhub root init [--name keyhub] [--magpie-key <id>] [--cost-month 500]
  magpie-keyhub root list

  magpie-keyhub groups list [--json]
  magpie-keyhub groups create <name> [--slug <slug>] [--parent <slug>] [--owner <who>] [--purpose <prod|eval>]
                                     [--models m1,m2] [--cost-day|week|month|total <usd>]
  magpie-keyhub groups on|off|delete <slug>

  magpie-keyhub keys list [--group <slug>] [--json]
  magpie-keyhub keys create <name> [--group <slug>] [--owner <who>] [--purpose <prod|eval|ci>]
                                   [--ttl <24h|7d|30d>] [--models m1,m2] [--cost-day|week|month|total <usd>]
                                   [--secret <custom>] [--write-env <path>] [--env-key OPENAI_API_KEY]
                                   [--env-url-key OPENAI_BASE_URL] [--print-secret]
  magpie-keyhub keys rotate <id> [--write-env <path>] [--print-secret]
  magpie-keyhub keys on|off|remove <id>

Global flags:
  --config-dir <dir>   Override Magpie config directory
  --gateway <url>      Override Magpie loopback URL
  --admin-key <key>    Override Magpie Admin Key (auto-discovered from caller-keys.json by default)
`);
}

export async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0] || "";
  if (!cmd || cmd === "help" || flags.help || flags.h) {
    printHelp(io.stdout);
    return 0;
  }

  const configDir = resolveMagpieConfigDir(flagStr(flags, "config-dir"), ROOT);
  const candidates = resolveGatewayCandidates(flagStr(flags, "gateway"));
  const settingsStore = new SettingsStore(configDir, {
    gatewayUrl: candidates[0],
    adminKey: process.env.MAGPIE_ADMIN_KEY || "",
    publicUrl: process.env.KEYHUB_PUBLIC_URL || "http://127.0.0.1:3517",
  });
  const treeStore = new TreeStore(configDir);
  const ledger = new LedgerStore(configDir);

  const makeClient = () => {
    const s = settingsStore.read();
    const auto = !s.adminKey ? discoverMagpieAdminKey(configDir) : null;
    return new MagpieClient({
      baseUrl: flagStr(flags, "gateway") || s.gatewayUrl || candidates[0],
      adminKey: flagStr(flags, "admin-key") || s.adminKey || auto?.secret || "",
    });
  };

  if (cmd === "serve") {
    const { startServer } = await import("../server.mjs");
    const port = Number(flagStr(flags, "port", "3517")) || 3517;
    const svc = await startServer({
      port,
      listenLan: Boolean(flags.lan),
      mock: Boolean(flags.mock),
      configDir,
      gateway: flagStr(flags, "gateway") || undefined,
      adminKey: flagStr(flags, "admin-key") || undefined,
      returnServer: true,
    });
    io.stdout.write(`magpie-keyhub listening on ${svc.url}${flags.lan ? " (LAN /v1 proxy)" : ""}\n`);
    return 0;
  }

  if (cmd === "status") {
    const tree = treeStore.load();
    const stats = ledger.summarizeTree();
    io.stdout.write(`Config dir:   ${configDir}\n`);
    io.stdout.write(`Roots:        ${tree.roots.length}\n`);
    io.stdout.write(`Groups:       ${tree.groups.length}\n`);
    io.stdout.write(`Virtual keys: ${tree.keys.length}\n`);
    io.stdout.write(`Month ledger: ${stats.totals.month.calls} calls, ${stats.totals.month.tokens} tokens\n`);
    return 0;
  }

  if (cmd === "root" || cmd === "roots") {
    const sub = positionals[1] || "list";
    if (sub === "list") {
      const roots = treeStore.listRoots();
      printTable(
        ["ID", "NAME", "MAGPIE KEY", "MASKED", "DEFAULT"],
        roots.map((r) => [r.id, r.name, r.magpieKeyName, r.magpieKeyMasked || "-", r.isDefault ? "yes" : ""]),
        io.stdout,
      );
      return 0;
    }
    if (sub === "init" || sub === "create") {
      const name = flagStr(flags, "name", "keyhub");
      const existingId = flagStr(flags, "magpie-key");
      const client = makeClient();
      let magpieKeyId = existingId;
      let magpieKeyName = name;
      let magpieKeyMasked = "";
      if (!magpieKeyId) {
        const added = await client.addKey({ name });
        const created = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
        if (!created) throw new Error("Magpie did not return created root key");
        magpieKeyId = created.id;
        magpieKeyName = created.name;
        magpieKeyMasked = created.masked || "";
      } else {
        const { keys = [] } = await client.listKeys();
        const found = keys.find((k) => k.id === magpieKeyId);
        if (!found) throw new Error(`Magpie key "${magpieKeyId}" not found`);
        magpieKeyName = found.name;
        magpieKeyMasked = found.masked || "";
      }
      const root = treeStore.upsertRoot({
        name,
        magpieKeyId,
        magpieKeyName,
        magpieKeyMasked,
        budget: parseBudgetFlags(flags),
        isDefault: true,
      });
      io.stdout.write(`Root "${root.name}" ready (${root.id} -> Magpie key ${root.magpieKeyName})\n`);
      return 0;
    }
    throw new Error(`Unknown root subcommand: ${sub}`);
  }

  if (cmd === "groups" || cmd === "group") {
    const sub = positionals[1] || "list";
    if (sub === "list") {
      const groups = treeStore.listGroups();
      if (flags.json) { io.stdout.write(JSON.stringify(groups, null, 2) + "\n"); return 0; }
      printTable(
        ["SLUG", "NAME", "PARENT", "PURPOSE", "BUDGET", "STATE"],
        groups.map((g) => [
          g.slug, g.name, g.parentGroupId || "-", g.purpose || "-",
          g.policy?.budget ? `$${g.policy.budget.cost || 0}/${g.policy.budget.period}` : "-",
          g.off ? "paused" : "active",
        ]),
        io.stdout,
      );
      return 0;
    }
    if (sub === "create") {
      const name = positionals[2];
      if (!name) throw new Error("Usage: magpie-keyhub groups create <name> [flags]");
      const g = treeStore.createGroup({
        name,
        slug: flagStr(flags, "slug") || undefined,
        parentGroupId: flagStr(flags, "parent"),
        owner: flagStr(flags, "owner"),
        purpose: flagStr(flags, "purpose"),
        description: flagStr(flags, "description"),
        policy: { models: flagList(flags, "models"), budget: parseBudgetFlags(flags) },
      });
      if (flags.json) {
        io.stdout.write(JSON.stringify(g, null, 2) + "\n");
      } else {
        io.stdout.write(`Created group "${g.name}" (slug: ${g.slug}, id: ${g.id})\n`);
      }
      return 0;
    }
    if (sub === "on" || sub === "off") {
      const g = treeStore.updateGroup(positionals[2], { off: sub === "off" });
      io.stdout.write(`Group "${g.slug}" ${sub === "off" ? "paused" : "resumed"}\n`);
      return 0;
    }
    if (sub === "delete" || sub === "remove") {
      const removed = treeStore.removeGroup(positionals[2]);
      io.stdout.write(`Removed group "${removed.slug}"\n`);
      return 0;
    }
    throw new Error(`Unknown groups subcommand: ${sub}`);
  }

  if (cmd === "keys" || cmd === "key") {
    const sub = positionals[1] || "list";
    if (sub === "list") {
      const tree = treeStore.load();
      const gMap = new Map(tree.groups.map((g) => [g.id, g]));
      const gFilter = flagStr(flags, "group");
      const rows = tree.keys.filter((k) => {
        if (!gFilter) return true;
        const g = gMap.get(k.groupId);
        return g?.slug === gFilter || g?.id === gFilter;
      });
      if (flags.json) { io.stdout.write(JSON.stringify(rows, null, 2) + "\n"); return 0; }
      printTable(
        ["ID", "NAME", "GROUP", "PURPOSE", "MASKED", "STATE"],
        rows.map((k) => [k.id, k.name, gMap.get(k.groupId)?.slug || "-", k.purpose || "-", k.masked, k.off ? "off" : "on"]),
        io.stdout,
      );
      return 0;
    }
    if (sub === "create") {
      const name = positionals[2];
      if (!name) throw new Error("Usage: magpie-keyhub keys create <name> [flags]");
      const { key, secret } = treeStore.createKey({
        name,
        groupId: flagStr(flags, "group"),
        owner: flagStr(flags, "owner"),
        purpose: flagStr(flags, "purpose"),
        ttl: flagStr(flags, "ttl") || undefined,
        secret: flagStr(flags, "secret") || undefined,
        policy: { models: flagList(flags, "models"), budget: parseBudgetFlags(flags) },
      });
      const writeEnv = flagStr(flags, "write-env");
      if (writeEnv) {
        const s = settingsStore.read();
        const base = (s.publicUrl || "http://127.0.0.1:3517").replace(/\/+$/, "");
        const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
        const dest = writeEnvFile(writeEnv, {
          [flagStr(flags, "env-key", "OPENAI_API_KEY")]: secret,
          [flagStr(flags, "env-url-key", "OPENAI_BASE_URL")]: v1,
        });
        io.stdout.write(`Created virtual key "${key.name}" (${key.id}) [${maskSecret(secret)}] -> wrote ${dest}\n`);
      } else {
        io.stdout.write(`Created virtual key "${key.name}" (${key.id})\n`);
        io.stdout.write(flags["print-secret"] ? `${secret}\n` : `Secret: ${maskSecret(secret)} (pass --write-env or --print-secret)\n`);
      }
      return 0;
    }
    if (sub === "rotate") {
      const { key, secret } = treeStore.rotateKey(positionals[2]);
      const writeEnv = flagStr(flags, "write-env");
      if (writeEnv) {
        const dest = writeEnvFile(writeEnv, { [flagStr(flags, "env-key", "OPENAI_API_KEY")]: secret });
        io.stdout.write(`Rotated ${key.id} [${maskSecret(secret)}] -> wrote ${dest}\n`);
      } else {
        io.stdout.write(`Rotated ${key.id}: ${flags["print-secret"] ? secret : maskSecret(secret)}\n`);
      }
      return 0;
    }
    if (sub === "on" || sub === "off") {
      treeStore.updateKey(positionals[2], { off: sub === "off" });
      io.stdout.write(`Key ${positionals[2]} turned ${sub}\n`);
      return 0;
    }
    if (sub === "remove" || sub === "delete") {
      treeStore.removeKey(positionals[2]);
      io.stdout.write(`Removed key ${positionals[2]}\n`);
      return 0;
    }
    throw new Error(`Unknown keys subcommand: ${sub}`);
  }

  throw new Error(`Unknown command: ${cmd}. Run "magpie-keyhub --help" for usage.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      process.stderr.write(`Error: ${err.message}\n`);
      process.exit(1);
    });
}
