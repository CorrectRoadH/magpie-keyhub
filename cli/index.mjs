#!/usr/bin/env node
/**
 * magpie-keyhub CLI — Manage Magpie Projects (Key Groups), API Keys, Native Issuer child keys, and usage.
 * Talks directly to Magpie's Management API (/v1/magpie/admin/*) & Issuer API (/v1/magpie/keys),
 * sharing the exact same <magpie-config-dir>/keyhub/ store as the Magpie Page Plugin.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  IssuerSecretStore,
  SettingsStore,
  discoverMagpieAdminKey,
  discoverMagpieKeySecret,
  maskSecret,
  resolveGatewayCandidates,
  resolveMagpieConfigDir,
} from "../lib/config.mjs";
import { MagpieClient } from "../lib/magpie-client.mjs";
import {
  ProjectStore,
  applyPolicyToKey,
  resolveKeyProject,
  syncProjectPolicy,
} from "../lib/projects.mjs";
import { UsageReader, summarizeUsage } from "../lib/usage.mjs";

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
      if (eq > 0) {
        appendFlag(flags, a.slice(2, eq), a.slice(eq + 1));
      } else {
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
  if (k in flags) {
    flags[k] = Array.isArray(flags[k]) ? [...flags[k], v] : [flags[k], v];
  } else {
    flags[k] = v;
  }
}

function flagList(flags, k) {
  const v = flags[k];
  if (v === undefined || v === true) return [];
  const raw = Array.isArray(v) ? v : [v];
  return raw
    .flatMap((x) => String(x).split(","))
    .map((x) => x.trim())
    .filter(Boolean);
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
  for (const [k, v] of remaining.entries()) {
    out.push(`${k}=${v}`);
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, out.join("\n") + "\n", { mode: 0o600 });
  return resolved;
}

function parseLimitFlags(flags) {
  for (const period of ["day", "week", "month", "total"]) {
    const cost = Number(flagStr(flags, `cost-${period}`, "0"));
    const tokens = Number(flagStr(flags, `tokens-${period}`, "0"));
    if (cost > 0 || tokens > 0) {
      return {
        period,
        ...(cost > 0 ? { cost } : {}),
        ...(tokens > 0 ? { tokens } : {}),
      };
    }
  }
  return null;
}

function parseAliasesFlag(flags) {
  const out = {};
  for (const pair of flagList(flags, "alias")) {
    const idx = pair.indexOf("=");
    if (idx > 0) out[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return out;
}

function printTable(headers, rows, out = process.stdout) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length)));
  const fmt = (row) => row.map((c, i) => String(c ?? "").padEnd(widths[i])).join("  ");
  out.write(fmt(headers) + "\n");
  out.write(widths.map((w) => "-".repeat(w)).join("  ") + "\n");
  for (const r of rows) out.write(fmt(r) + "\n");
}

function printHelp(out = process.stdout) {
  out.write(`magpie-keyhub — Project (Key Group), API Key & Native Issuer CLI for Magpie

Usage:
  magpie-keyhub login --gateway <url> --admin-key <key> [--public-url <url>]
  magpie-keyhub status
  magpie-keyhub serve [--port 3517] [--mock]

  magpie-keyhub projects list [--json]
  magpie-keyhub projects create <name> [--slug <slug>] [--prefix <prod/>] [--accounts @pool]
                                       [--models m1,m2] [--alias a=b] [--cost-week 30]
  magpie-keyhub projects sync <slug> [--include-limit]
  magpie-keyhub projects on|off <slug>
  magpie-keyhub projects delete <slug>

  magpie-keyhub keys list [--project <slug>] [--json]
  magpie-keyhub keys create <name> [--project <slug>] [--cost-day|week|month|total <usd>]
                                   [--models m1,m2] [--accounts @pool] [--alias a=b]
                                   [--issuer] [--write-env <path>] [--env-key OPENAI_API_KEY]
                                   [--env-url-key OPENAI_BASE_URL] [--print-secret]
  magpie-keyhub keys rotate <id> [--write-env <path>] [--print-secret]
  magpie-keyhub keys on|off|remove <id>
  magpie-keyhub keys issuer <id> on|off
  magpie-keyhub keys issue <parent-id> --name <name> --ttl <24h> [--cost <usd>] [--models m1]
                                       [--parent-secret <key>] [--write-env <path>] [--print-secret]

  magpie-keyhub usage [--days 7] [--project <slug>] [--json]

Global flags:
  --config-dir <dir>   Override Magpie config directory
  --gateway <url>      Override Magpie gateway URL
  --admin-key <key>    Override Magpie Admin Key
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
  });
  const projectStore = new ProjectStore(configDir);
  const issuerSecrets = new IssuerSecretStore(configDir);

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
      mock: Boolean(flags.mock),
      configDir,
      gateway: flagStr(flags, "gateway") || undefined,
      adminKey: flagStr(flags, "admin-key") || undefined,
      returnServer: true,
    });
    io.stdout.write(`magpie-keyhub listening on ${svc.url}${flags.mock ? " (mock)" : ""}\n`);
    return 0;
  }

  if (cmd === "login") {
    const gatewayUrl = flagStr(flags, "gateway");
    const adminKey = flagStr(flags, "admin-key");
    const publicUrl = flagStr(flags, "public-url");
    if (!gatewayUrl && !adminKey && !publicUrl) {
      throw new Error("Provide at least one of --gateway, --admin-key, or --public-url");
    }
    const next = settingsStore.update({
      ...(gatewayUrl ? { gatewayUrl } : {}),
      ...(adminKey ? { adminKey } : {}),
      ...(publicUrl ? { publicUrl } : {}),
    });
    io.stdout.write(`Saved settings to ${settingsStore.filePath}\n`);
    io.stdout.write(`Gateway: ${next.gatewayUrl}\nAdmin Key: ${maskSecret(next.adminKey) || "(unset)"}\n`);
    return 0;
  }

  if (cmd === "status") {
    const s = settingsStore.read();
    const client = makeClient();
    let magpieOk = false;
    let keyCount = 0;
    let errMsg = "";
    try {
      const resp = await client.listKeys();
      magpieOk = true;
      keyCount = (resp.keys || []).length;
    } catch (e) {
      errMsg = e.message;
    }
    io.stdout.write(`Config dir: ${configDir}\n`);
    io.stdout.write(`Gateway:    ${client.baseUrl}\n`);
    io.stdout.write(`Admin key:  ${maskSecret(s.adminKey) || "(unset)"}\n`);
    io.stdout.write(`Magpie API: ${magpieOk ? `OK (${keyCount} keys)` : `FAIL (${errMsg})`}\n`);
    io.stdout.write(`Projects:   ${projectStore.list().length}\n`);
    return magpieOk ? 0 : 1;
  }

  if (cmd === "projects" || cmd === "project" || cmd === "group") {
    const sub = positionals[1] || "list";
    if (sub === "list") {
      const projects = projectStore.list();
      if (flags.json) {
        io.stdout.write(JSON.stringify(projects, null, 2) + "\n");
        return 0;
      }
      printTable(
        ["SLUG", "NAME", "PREFIX", "ACCOUNTS", "LIMIT", "ISSUER"],
        projects.map((p) => [
          p.slug,
          p.name,
          p.keyPrefix || "-",
          (p.policy?.accounts || []).join(",") || "*",
          p.policy?.limit ? `$${p.policy.limit.cost || 0}/${p.policy.limit.period}` : "-",
          p.issuerKeyId || "-",
        ]),
        io.stdout,
      );
      return 0;
    }
    if (sub === "create") {
      const name = positionals[2];
      if (!name) throw new Error("Usage: magpie-keyhub projects create <name> [flags]");
      const p = projectStore.create({
        name,
        slug: flagStr(flags, "slug") || undefined,
        description: flagStr(flags, "description"),
        keyPrefix: flags.prefix !== undefined ? flagStr(flags, "prefix") : undefined,
        policy: {
          accounts: flagList(flags, "accounts"),
          models: flagList(flags, "models"),
          aliases: parseAliasesFlag(flags),
          limit: parseLimitFlags(flags),
          maxConcurrency: Number(flagStr(flags, "concurrency", "0")) || 0,
          maxSessions: Number(flagStr(flags, "sessions", "0")) || 0,
        },
      });
      io.stdout.write(`Created project "${p.name}" (slug: ${p.slug}, id: ${p.id})\n`);
      return 0;
    }
    if (sub === "sync" || sub === "apply") {
      const target = positionals[2];
      const project = projectStore.get(target);
      if (!project) throw new Error(`Project "${target}" not found`);
      const client = makeClient();
      const { keys = [] } = await client.listKeys();
      const res = await syncProjectPolicy(client, project, keys, {
        includeLimit: Boolean(flags["include-limit"]),
      });
      io.stdout.write(`Synced ${res.updated.length}/${res.total} keys in project "${project.slug}"\n`);
      if (res.failed.length) {
        for (const f of res.failed) io.stderr.write(`  failed ${f.name}: ${f.error}\n`);
        return 1;
      }
      return 0;
    }
    if (sub === "on" || sub === "off") {
      const target = positionals[2];
      const project = projectStore.get(target);
      if (!project) throw new Error(`Project "${target}" not found`);
      const enabled = sub === "on";
      const client = makeClient();
      const { keys = [] } = await client.listKeys();
      const members = keys.filter((k) => {
        if (k.admin || k.readOnly || k.browser) return false;
        return resolveKeyProject(k, [project])?.id === project.id;
      });
      for (const k of members) await client.setKeyEnabled(k.id, enabled);
      io.stdout.write(`${enabled ? "Enabled" : "Disabled"} ${members.length} keys in project "${project.slug}"\n`);
      return 0;
    }
    if (sub === "delete" || sub === "remove") {
      const removed = projectStore.remove(positionals[2]);
      io.stdout.write(`Removed project "${removed.slug}" (underlying Magpie keys untouched)\n`);
      return 0;
    }
    throw new Error(`Unknown projects subcommand: ${sub}`);
  }

  if (cmd === "keys" || cmd === "key") {
    const sub = positionals[1] || "list";
    const client = makeClient();
    const projects = projectStore.list();

    if (sub === "list") {
      const { keys = [] } = await client.listKeys();
      const filterProj = flagStr(flags, "project");
      const rows = keys
        .map((k) => ({ ...k, _proj: resolveKeyProject(k, projects) }))
        .filter((k) => !filterProj || k._proj?.slug === filterProj || k._proj?.id === filterProj);

      if (flags.json) {
        io.stdout.write(JSON.stringify(rows, null, 2) + "\n");
        return 0;
      }
      printTable(
        ["ID", "NAME", "PROJECT", "ROLE", "STATE", "LIMIT"],
        rows.map((k) => [
          k.id,
          k.name,
          k._proj?.slug || "-",
          k.issues ? "issuer" : k.issuer ? `child:${k.issuer}` : k.admin ? "admin" : "static",
          k.off ? "off" : "on",
          k.limit ? `$${k.limit.cost || 0}/${k.limit.period}` : "-",
        ]),
        io.stdout,
      );
      return 0;
    }

    if (sub === "create") {
      const rawName = positionals[2];
      if (!rawName) throw new Error("Usage: magpie-keyhub keys create <name> [flags]");
      const projFlag = flagStr(flags, "project");
      const project = projFlag ? projectStore.get(projFlag) : null;
      if (projFlag && !project) throw new Error(`Project "${projFlag}" not found`);

      const name =
        project?.keyPrefix && !rawName.startsWith(project.keyPrefix) && !flags["no-prefix"]
          ? `${project.keyPrefix}${rawName}`
          : rawName;

      const added = await client.addKey({ name, readOnly: Boolean(flags["read-only"]) });
      const created = (added.keys || []).find((k) => k.name === name) || (added.keys || []).slice(-1)[0];
      if (!created) throw new Error("Magpie did not return created key");

      const basePolicy = project?.policy || {};
      const mergedPolicy = {
        models: flagList(flags, "models").length ? flagList(flags, "models") : basePolicy.models || [],
        accounts: flagList(flags, "accounts").length ? flagList(flags, "accounts") : basePolicy.accounts || [],
        aliases: Object.keys(parseAliasesFlag(flags)).length ? parseAliasesFlag(flags) : basePolicy.aliases || {},
        limit: parseLimitFlags(flags) || basePolicy.limit || null,
        maxConcurrency: Number(flagStr(flags, "concurrency", String(basePolicy.maxConcurrency || 0))) || 0,
        maxSessions: Number(flagStr(flags, "sessions", String(basePolicy.maxSessions || 0))) || 0,
        serviceTier: flagStr(flags, "tier", basePolicy.serviceTier || ""),
      };

      if (!flags["read-only"]) {
        await applyPolicyToKey(client, created.id, mergedPolicy, { includeLimit: true });
      }
      if (flags.issuer) {
        await client.setKeyIssuer(created.id, true);
        if (added.secret) issuerSecrets.set(created.id, added.secret);
      }
      if (project) projectStore.attachKey(project.id, created.id);

      const writeEnv = flagStr(flags, "write-env");
      if (writeEnv && added.secret) {
        const s = settingsStore.read();
        const base = (s.publicUrl || client.baseUrl).replace(/\/+$/, "");
        const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
        const envKey = flagStr(flags, "env-key", "OPENAI_API_KEY");
        const envUrlKey = flagStr(flags, "env-url-key", "OPENAI_BASE_URL");
        const dest = writeEnvFile(writeEnv, { [envKey]: added.secret, [envUrlKey]: v1 });
        io.stdout.write(`Created key "${name}" (${created.id}) [${maskSecret(added.secret)}] -> wrote ${dest}\n`);
      } else {
        io.stdout.write(`Created key "${name}" (${created.id})\n`);
        io.stdout.write(
          flags["print-secret"] ? `${added.secret}\n` : `Secret: ${maskSecret(added.secret)} (pass --write-env or --print-secret)\n`,
        );
      }
      return 0;
    }

    if (sub === "rotate") {
      const id = positionals[2];
      const res = await client.rotateKey(id);
      if (res.secret && issuerSecrets.get(id)) issuerSecrets.set(id, res.secret);
      const writeEnv = flagStr(flags, "write-env");
      if (writeEnv && res.secret) {
        const dest = writeEnvFile(writeEnv, { [flagStr(flags, "env-key", "OPENAI_API_KEY")]: res.secret });
        io.stdout.write(`Rotated key ${id} [${maskSecret(res.secret)}] -> wrote ${dest}\n`);
      } else {
        io.stdout.write(`Rotated key ${id}: ${flags["print-secret"] ? res.secret : maskSecret(res.secret)}\n`);
      }
      return 0;
    }

    if (sub === "on" || sub === "off") {
      await client.setKeyEnabled(positionals[2], sub === "on");
      io.stdout.write(`Key ${positionals[2]} turned ${sub}\n`);
      return 0;
    }

    if (sub === "remove" || sub === "delete") {
      const id = positionals[2];
      await client.removeKey(id);
      projectStore.detachKey(id);
      issuerSecrets.remove(id);
      io.stdout.write(`Removed key ${id}\n`);
      return 0;
    }

    if (sub === "issuer") {
      const id = positionals[2];
      const mode = positionals[3];
      if (!id || !["on", "off"].includes(mode)) {
        throw new Error("Usage: magpie-keyhub keys issuer <id> on|off");
      }
      await client.setKeyIssuer(id, mode === "on");
      io.stdout.write(`Key ${id} native issuer turned ${mode}\n`);
      return 0;
    }

    if (sub === "issue") {
      const parentId = positionals[2];
      if (!parentId) throw new Error("Usage: magpie-keyhub keys issue <parent-id> --name <n> --ttl <24h>");
      const parentSecret =
        flagStr(flags, "parent-secret") || discoverMagpieKeySecret(configDir, parentId) || issuerSecrets.get(parentId);
      if (!parentSecret) {
        throw new Error(`No saved secret for Issuer key "${parentId}". Pass --parent-secret <key>`);
      }
      const issued = await client.issueChildKey(parentSecret, {
        name: flagStr(flags, "name", `child-${Date.now()}`),
        ttl: flagStr(flags, "ttl", "24h"),
        models: flagList(flags, "models"),
        accounts: flagList(flags, "accounts"),
        cost: Number(flagStr(flags, "cost", "0")) || 0,
        tokens: Number(flagStr(flags, "tokens", "0")) || 0,
        readOnly: Boolean(flags["read-only"]),
      });
      const writeEnv = flagStr(flags, "write-env");
      if (writeEnv && issued.key) {
        const s = settingsStore.read();
        const base = (s.publicUrl || client.baseUrl).replace(/\/+$/, "");
        const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
        const dest = writeEnvFile(writeEnv, {
          [flagStr(flags, "env-key", "OPENAI_API_KEY")]: issued.key,
          [flagStr(flags, "env-url-key", "OPENAI_BASE_URL")]: v1,
        });
        io.stdout.write(`Issued child key "${issued.name}" (expires ${issued.expires}) [${maskSecret(issued.key)}] -> wrote ${dest}\n`);
      } else {
        io.stdout.write(`Issued child key "${issued.name}" (${issued.id}, expires ${issued.expires})\n`);
        io.stdout.write(
          flags["print-secret"] ? `${issued.key}\n` : `Secret: ${maskSecret(issued.key)} (pass --write-env or --print-secret)\n`,
        );
      }
      return 0;
    }

    throw new Error(`Unknown keys subcommand: ${sub}`);
  }

  if (cmd === "usage") {
    const days = Number(flagStr(flags, "days", "7"));
    const projFlag = flagStr(flags, "project");
    const projects = projectStore.list();
    const targetProj = projFlag ? projectStore.get(projFlag) : null;
    const reader = new UsageReader(configDir);
    let keys = [];
    try {
      const resp = await makeClient().listKeys();
      keys = resp.keys || [];
    } catch {
      // allow offline usage.jsonl inspection
    }
    const summary = summarizeUsage(reader.readRecords(), {
      keys,
      projects,
      days: Number.isNaN(days) ? 7 : days,
      projectId: targetProj?.id || "",
    });
    if (flags.json) {
      io.stdout.write(JSON.stringify(summary, null, 2) + "\n");
      return 0;
    }
    io.stdout.write(
      `Usage (${days}d): $${summary.totals.cost.toFixed(4)} | ${summary.totals.calls} calls | ${(summary.totals.cacheHitRate * 100).toFixed(1)}% cache hit\n\n`,
    );
    printTable(
      ["PROJECT", "CALLS", "CACHE HIT", "SPEND"],
      summary.byProject.map((p) => [p.name, p.calls, `${(p.cacheHitRate * 100).toFixed(1)}%`, `$${p.cost.toFixed(4)}`]),
      io.stdout,
    );
    return 0;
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
