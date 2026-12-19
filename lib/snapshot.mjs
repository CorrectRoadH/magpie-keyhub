import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { defaultMagpieConfigDir, listLocalMagpieKeys, ordinaryKey } from "./config.mjs";
import { resolveGroupDefaults } from "./tree.mjs";

const periods = new Set(["today", "7d", "30d", "all"]);

function usageByKey(report) {
  if (!Array.isArray(report?.callerKeys)) return null;
  const totals = new Map();
  for (const row of report.callerKeys) {
    const id = row.callerKeyId || row.id;
    const usage = totals.get(id) || { calls: 0, tokens: 0, cost: 0 };
    usage.calls += Number(row.calls) || 0;
    usage.cost += Number(row.cost) || 0;
    for (const value of [row.input, row.output, row.cache_read ?? row.cacheRead, row.cache_write ?? row.cacheWrite]) {
      usage.tokens += Number(value) || 0;
    }
    totals.set(id, usage);
  }
  return totals;
}

// The page gets a display projection only. Never spread a key, assignment,
// group, usage record or connection settings into Magpie's plugin options.
export async function snapshot(ctx, period = "30d") {
  if (!periods.has(period)) throw new Error("Choose a usage period of today, 7d, 30d or all.");
  const tree = ctx.treeStore.load();
  const groups = tree.groups.map(({ id, parentGroupId, name, slug }) => {
    const defaults = resolveGroupDefaults(id, tree);
    return {
      id, parentGroupId, name, slug,
      models: defaults.models,
      aliases: Object.keys(defaults.aliases).length,
      budget: defaults.budget,
      maxConcurrency: defaults.maxConcurrency,
      maxSessions: defaults.maxSessions,
    };
  });
  const ids = new Set(groups.map((group) => group.id));
  let rawKeys, usage = null;
  if (ctx.adminKey || !ctx.local) {
    const result = await ctx.client.listKeys();
    if (!Array.isArray(result?.keys)) throw new Error("Magpie did not return a key list.");
    rawKeys = result.keys.filter(ordinaryKey);
    usage = usageByKey(await ctx.client.getUsage(period).catch(() => null));
  } else {
    rawKeys = listLocalMagpieKeys(ctx.configDir);
  }

  const keys = rawKeys.map((key) => {
    const group = tree.keyAssignments[key.id]?.groupId;
    return {
      id: String(key.id),
      name: String(key.name || key.id),
      groupId: ids.has(group) ? group : "",
      off: Boolean(key.off),
      usage: usage ? usage.get(key.id) || { calls: 0, tokens: 0, cost: 0 } : null,
    };
  });
  return { version: 1, asOf: new Date().toISOString(), period, hasUsage: Boolean(usage), groups, keys };
}

function pluginOptions(value) {
  const args = ["plugin", "options", "magpie-keyhub"];
  if (value) args.push(value);
  const result = spawnSync("magpie", args, {
    encoding: "utf8", timeout: 15000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: "1" },
  });
  if (result.status !== 0) {
    throw new Error("Could not access KeyHub options. Check that magpie is on PATH and magpie-keyhub is installed.");
  }
  if (value) return;
  const text = result.stdout.trim();
  if (text === "No options set.") return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Older hosts may print a suggestion. Never echo option text or overwrite it.
  }
  throw new Error("Cannot verify the current KeyHub options. No changes made.");
}

export function publishSnapshot(configDir, data) {
  if (configDir !== defaultMagpieConfigDir()) {
    throw new Error("Sync only targets the active Magpie profile. Use XDG_CONFIG_HOME to select it for both commands.");
  }
  const payload = { keyhubSnapshot: data };
  const value = JSON.stringify(payload);
  // The options are a single OS argument. Keep below the Linux argument limit.
  if (Buffer.byteLength(value) > 120 * 1024) throw new Error("The snapshot is too large to pass to magpie plugin options.");
  const current = pluginOptions();
  if (Object.keys(current).some((key) => key !== "keyhubSnapshot") ||
      ("keyhubSnapshot" in current && current.keyhubSnapshot?.version !== 1)) {
    throw new Error("Existing KeyHub options would be overwritten. Review and back them up before syncing.");
  }
  pluginOptions(value);
  if (!isDeepStrictEqual(pluginOptions(), payload)) throw new Error("Could not verify the saved KeyHub snapshot.");
}
