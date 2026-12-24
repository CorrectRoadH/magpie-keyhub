import { isDeepStrictEqual } from "node:util";

import { connection, listLocalMagpieKeys, ordinaryKey, resolveMagpieConfigDir } from "./config.mjs";
import { MagpieClient } from "./magpie-client.mjs";
import { TreeStore, collectSubtreeGroupIds, orphanedKeyIds, resolveGroupDefaults } from "./tree.mjs";

// Every operation of the page and the CLI. Magpie stays the owner of keys;
// the tree only records groups, assignments and creation templates.

const usagePeriods = new Set(["today", "7d", "30d", "all"]);
const budgetPeriods = new Set(["day", "week", "month"]);
const limitPeriods = new Set([...budgetPeriods, "days", "hours", "total", "account"]);
const MAX_LIMITS = 5;

export function createContext(flags = {}) {
  const configDir = resolveMagpieConfigDir(flags["config-dir"]);
  const settings = connection(configDir, flags);
  const client = new MagpieClient({ baseUrl: settings.gatewayUrl, adminKey: settings.adminKey });
  return { configDir, ...settings, client, treeStore: new TreeStore(configDir) };
}

function refuse(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

// Keeps only the fields given, so an update never touches the others.
export function normalizePolicy(raw = {}) {
  const out = {};
  for (const field of ["models", "accounts"]) {
    if (raw[field] === undefined) continue;
    if (!Array.isArray(raw[field])) refuse(`Invalid ${field}`);
    out[field] = [...new Set(raw[field].map((value) => String(value).trim()).filter(Boolean))];
  }
  if (raw.aliases !== undefined) {
    if (!raw.aliases || typeof raw.aliases !== "object" || Array.isArray(raw.aliases)) refuse("Invalid aliases");
    out.aliases = {};
    for (const [name, model] of Object.entries(raw.aliases)) {
      if (!name.trim() || !String(model || "").trim()) refuse("Each alias needs a name and a model.");
      out.aliases[name.trim()] = String(model).trim();
    }
  }
  for (const field of ["maxConcurrency", "maxSessions"]) {
    if (raw[field] === undefined) continue;
    const value = Number(raw[field]);
    if (!Number.isSafeInteger(value) || value < 0) refuse(`Invalid ${field}`);
    out[field] = value;
  }
  if (raw.budget !== undefined) {
    if (raw.budget === null) out.budget = null;
    else {
      const cost = Number(raw.budget.cost || 0);
      const tokens = Number(raw.budget.tokens || 0);
      const { period } = raw.budget;
      if (!Number.isFinite(cost) || cost < 0 || !Number.isSafeInteger(tokens) || tokens < 0 ||
          !(cost || tokens) || !budgetPeriods.has(period)) {
        refuse("Use a positive budget or token limit and a day, week or month period.");
      }
      out.budget = { cost, tokens, period };
    }
  }
  if (raw.limits !== undefined) {
    if (!Array.isArray(raw.limits) || raw.limits.length > MAX_LIMITS) refuse(`A key can have at most ${MAX_LIMITS} limits.`);
    out.limits = raw.limits.map((limit) => {
      if (!limit || typeof limit !== "object") refuse("Invalid limit");
      const clean = canonicalLimit(limit);
      const amounts = [clean.cost, clean.tokens, clean.usedPct].filter((value) => value !== undefined);
      if (!limitPeriods.has(clean.period) || !amounts.length || amounts.some((value) => !Number.isFinite(value) || value <= 0)) {
        refuse("Each limit needs a period and a positive amount.");
      }
      return Number.isSafeInteger(limit.from) ? { ...clean, from: limit.from } : clean;
    });
  }
  return out;
}

// Magpie's limit without its bookkeeping, in one field order, so two can be compared.
const limitFields = ["period", "days", "hours", "monthly", "cost", "tokens", "cacheReads", "models", "account", "accountWindow", "usedPct"];
function canonicalLimit(limit) {
  const used = limitFields.filter((name) => Array.isArray(limit[name]) ? limit[name].length : limit[name]);
  return Object.fromEntries(used.map((name) => [name, limit[name]]));
}

function limitsOf(key) {
  return [key.limit, ...(Array.isArray(key.moreLimits) ? key.moreLimits : [])].filter(Boolean).map(canonicalLimit);
}

// Edits by position, so an unchanged window keeps what it has counted.
// Each desired limit names the one it continues in `from`; others are new.
async function applyLimits(ctx, id, current, desired) {
  const plain = ({ from, ...limit }) => limit;
  const kept = desired.filter(({ from }) => from !== undefined).sort((a, b) => a.from - b.from);
  const origins = kept.map(({ from }) => from);
  if (new Set(origins).size !== origins.length || origins.some((from) => !current[from])) refuse("Invalid limit position");
  for (let index = current.length - 1; index >= 0; index--) {
    if (!origins.includes(index)) await ctx.client.setLimit(id, index);
  }
  for (const [index, limit] of kept.entries()) {
    if (!isDeepStrictEqual(plain(limit), current[limit.from])) await ctx.client.setLimit(id, index, plain(limit));
  }
  let index = kept.length;
  for (const limit of desired) if (limit.from === undefined) await ctx.client.setLimit(id, index++, limit);
}

function keyView(key, groupId) {
  return {
    id: String(key.id),
    name: String(key.name || key.id),
    groupId,
    off: Boolean(key.off),
    shared: Boolean(key.lan),
    totalCalls: key.spend?.total?.calls ?? null,
    models: key.models || [],
    aliases: key.aliases || {},
    accounts: key.accounts || [],
    limits: limitsOf(key),
    used: (key.usedAll || []).map(({ cost, tokens, costLimit, tokenLimit, usedPct, accountUsed, reset, spent, stopped }) =>
      ({ cost, tokens, costLimit: costLimit || 0, tokenLimit: tokenLimit || 0, usedPct: usedPct || 0, accountUsed: accountUsed || 0, reset, spent: Boolean(spent || stopped) })),
    maxConcurrency: key.maxConcurrency || 0,
    maxSessions: key.maxSessions || 0,
  };
}

async function allKeys(ctx) {
  const result = await ctx.client.listKeys();
  if (!Array.isArray(result?.keys)) throw new Error("Magpie did not return a key list.");
  return result.keys;
}

async function ordinaryKeys(ctx) {
  return (await allKeys(ctx)).filter(ordinaryKey);
}

async function requireKey(ctx, id) {
  const key = (await ordinaryKeys(ctx)).find((item) => item.id === id);
  if (!key) throw Object.assign(new Error(`Key ${id} was not found or cannot be managed here.`), { status: 404 });
  return key;
}

export async function readState(ctx) {
  const tree = ctx.treeStore.load();
  let keys = [], canManage = false, problem = "", orphans = 0;
  if (ctx.adminKey) {
    try {
      const all = await allKeys(ctx);
      keys = all.filter(ordinaryKey);
      orphans = orphanedKeyIds(tree, new Set(all.map(({ id }) => id))).length;
      canManage = true;
    } catch (error) {
      problem = error.message;
    }
  }
  if (!canManage && ctx.local) keys = listLocalMagpieKeys(ctx.configDir);
  const ids = new Set(tree.groups.map((group) => group.id));
  return {
    canManage, problem, orphans, publicUrl: ctx.publicUrl,
    groups: tree.groups.map(({ id, parentGroupId, name, slug, defaults }) => ({
      id, name, slug, parentGroupId: ids.has(parentGroupId) ? parentGroupId : "",
      defaults, effective: resolveGroupDefaults(id, tree),
    })),
    keys: keys.map((key) => {
      const groupId = tree.keyAssignments[key.id]?.groupId;
      return keyView(key, ids.has(groupId) ? groupId : "");
    }),
  };
}

function addUsage(total, row) {
  total.calls += Number(row.calls) || 0;
  total.cost += Number(row.cost) || 0;
  for (const value of [row.input, row.output, row.cache_read ?? row.cacheRead, row.cache_write ?? row.cacheWrite]) {
    total.tokens += Number(value) || 0;
  }
  return total;
}

const usageOf = (row) => addUsage({ calls: 0, tokens: 0, cost: 0 }, row);

// Trend, models and last call of one key. Magpie scans its log for this, which
// takes seconds on a long history, so the page asks for one key at a time.
export async function readKeyUsage(ctx, id, period = "30d") {
  if (!usagePeriods.has(period)) refuse("Choose a usage period of today, 7d, 30d or all.");
  await requireKey(ctx, id);
  const report = await ctx.client.getKeyUsage(id, period);
  const models = new Map();
  for (const row of report.models || []) {
    const name = row.model || row.id;
    models.set(name, addUsage(models.get(name) || { calls: 0, tokens: 0, cost: 0 }, row));
  }
  return {
    period, bucket: report.bucket || "",
    last: (report.agents || []).map(({ last }) => last).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) || "",
    series: (report.series || []).map((row) => ({ time: row.time, label: row.label, ...usageOf(row) })),
    models: [...models].map(([model, usage]) => ({ model, ...usage })).sort((a, b) => b.cost - a.cost || b.calls - a.calls),
  };
}

export async function readUsage(ctx, period = "30d") {
  if (!usagePeriods.has(period)) refuse("Choose a usage period of today, 7d, 30d or all.");
  const report = await ctx.client.getUsage(period);
  if (!Array.isArray(report?.callerKeys)) throw new Error("Magpie did not return usage by key.");
  const keys = Object.create(null);
  for (const row of report.callerKeys) addUsage(keys[row.callerKeyId || row.id] ||= { calls: 0, tokens: 0, cost: 0 }, row);
  return { period, keys };
}

export async function readModels(ctx) {
  const [{ models, accounts, groups }, windows] = await Promise.all([
    ctx.client.listModels(),
    ctx.client.listAccountWindows().catch(() => ({})),
  ]);
  return {
    models: (models || []).map(({ id, name, group }) => ({ id, name, group: Boolean(group) })),
    accounts: [
      ...(groups || []).map(({ id, name }) => ({ id: "@" + id, name, provider: "" })),
      ...(accounts || []).map(({ id, name, providerName }) => ({ id, name, provider: providerName || "" })),
    ],
    windows: (windows.windows || []).map(({ account, window, user, provider }) => ({ account, window, name: user || account, provider })),
  };
}

function requireGroup(ctx, idOrSlug) {
  const group = ctx.treeStore.getGroup(idOrSlug);
  if (!group) throw Object.assign(new Error(`Group "${idOrSlug}" not found`), { status: 404 });
  return group;
}

export async function createKey(ctx, { name, group, policy = {}, owner = "", note = "" }) {
  name = String(name || "").trim();
  if (!name) refuse("Key name is required");
  const target = group ? requireGroup(ctx, group) : null;
  const { limits, ...overrides } = normalizePolicy(policy);
  const template = { ...resolveGroupDefaults(target?.id, ctx.treeStore.load()), ...overrides };
  if (limits) template.budget = null;

  // Magpie allows duplicate names and returns the entire list after add.
  // Only apply a policy to the new ID, never an existing key with that name.
  const previous = new Set((await ctx.client.listKeys()).keys.map((key) => key.id));
  const added = await ctx.client.addKey({ name });
  const matches = (added.keys || []).filter((key) => ordinaryKey(key) && key.name === name && !previous.has(key.id));
  if (matches.length !== 1 || !added.secret) {
    throw new Error("Could not identify the new key. Inspect Magpie Gateway Keys before retrying.");
  }
  const key = matches[0];
  try {
    await ctx.client.applyTemplate(key.id, template);
    if (limits) await applyLimits(ctx, key.id, [], limits);
  } catch (error) {
    // Keep a newly created key with an incomplete policy out of service.
    const state = await ctx.client.setKeyEnabled(key.id, false).then(() => "paused", () => "possibly still active");
    throw new Error(`New key ${key.id} has an incomplete policy and is ${state}. Check it in Magpie. ${error.message}`);
  }
  if (target || owner || note) ctx.treeStore.assignKey(key.id, { groupId: target?.id || "", owner, note });
  return { key, secret: added.secret };
}

export async function updateKey(ctx, id, { name, groupId, baseLimits, ...policy }) {
  const key = await requireKey(ctx, id);
  const { limits, ...changes } = normalizePolicy(policy);
  if (changes.budget !== undefined) refuse("Send limits instead of a budget.");
  // Limits are edited by position, so they must still be the ones that were shown.
  if (limits && !isDeepStrictEqual(limitsOf(key), baseLimits)) refuse("The limits of this key changed meanwhile. Reopen it and try again.", 409);
  if (name !== undefined && !String(name).trim()) refuse("Key name is required");
  if (groupId) requireGroup(ctx, groupId);
  if (name !== undefined) await ctx.client.renameKey(id, String(name).trim());
  await ctx.client.applyPolicy(id, changes);
  if (limits) await applyLimits(ctx, id, limitsOf(key), limits);
  if (groupId !== undefined) ctx.treeStore.assignKey(id, { groupId });
}

// One failure does not stop the rest. The caller shows which keys failed.
async function forEachKey(ctx, ids, work) {
  if (!Array.isArray(ids) || !ids.length) refuse("Select at least one key.");
  const keys = new Map((await ordinaryKeys(ctx)).map((key) => [key.id, key]));
  const done = [], failed = [];
  for (const id of new Set(ids)) {
    try {
      if (!keys.has(id)) throw new Error("This key was not found or cannot be managed here.");
      await work(keys.get(id));
      done.push(id);
    } catch (error) {
      failed.push({ id, name: keys.get(id)?.name || id, error: error.message });
    }
  }
  return { done, failed };
}

export function moveKeys(ctx, ids, groupId) {
  if (groupId) requireGroup(ctx, groupId);
  return forEachKey(ctx, ids, (key) => { ctx.treeStore.assignKey(key.id, { groupId: groupId || "" }); });
}

export function setKeysEnabled(ctx, ids, enabled) {
  return forEachKey(ctx, ids, async (key) => {
    if (Boolean(key.off) === enabled) await ctx.client.setKeyEnabled(key.id, enabled);
  });
}

export function removeKeys(ctx, ids) {
  return forEachKey(ctx, ids, async (key) => {
    await ctx.client.removeKey(key.id);
    ctx.treeStore.unassignKey(key.id);
  });
}

// What a template would change on an existing key. Settings the template
// leaves empty stay as they are, and aliases are added to the key's own.
function templateChanges(key, template) {
  const view = keyView(key, "");
  const sorted = (list) => [...list].sort();
  const after = {};
  for (const field of ["models", "accounts"]) {
    if (template[field].length && !isDeepStrictEqual(sorted(template[field]), sorted(view[field]))) after[field] = template[field];
  }
  const aliases = { ...view.aliases, ...template.aliases };
  if (!isDeepStrictEqual(aliases, view.aliases)) after.aliases = aliases;
  for (const field of ["maxConcurrency", "maxSessions"]) {
    if (template[field] && template[field] !== view[field]) after[field] = template[field];
  }
  if (template.budget) {
    // The budget takes the place of plain daily, weekly or monthly limits.
    const plain = (limit) => budgetPeriods.has(limit.period) && !limit.models && !limit.monthly;
    const indexes = view.limits.flatMap((limit, index) => plain(limit) ? [index] : []);
    const from = indexes.find((index) => view.limits[index].period === template.budget.period) ?? indexes[0];
    const { cost, tokens, period } = template.budget;
    const budget = canonicalLimit({ ...view.limits[from], cost, tokens, period });
    const custom = view.limits.flatMap((limit, index) => plain(limit) ? [] : [{ ...limit, from: index }]);
    const limits = [from === undefined ? budget : { ...budget, from }, ...custom].sort((a, b) => (a.from ?? Infinity) - (b.from ?? Infinity));
    if (!isDeepStrictEqual(limits.map(({ from: _, ...limit }) => limit), view.limits)) after.limits = limits;
  }
  const before = Object.fromEntries(Object.keys(after).map((field) => [field, view[field]]));
  return { before, after };
}

async function templatePlans(ctx, groupId) {
  const tree = ctx.treeStore.load();
  const inside = collectSubtreeGroupIds(requireGroup(ctx, groupId).id, tree.groups);
  return (await ordinaryKeys(ctx)).flatMap((key) => {
    const own = tree.keyAssignments[key.id]?.groupId;
    // A key in a subgroup follows that subgroup's own template.
    return inside.has(own) ? [{ key, ...templateChanges(key, resolveGroupDefaults(own, tree)) }] : [];
  });
}

export async function previewTemplate(ctx, groupId) {
  const plans = await templatePlans(ctx, groupId);
  return {
    total: plans.length,
    keys: plans.filter(({ after }) => Object.keys(after).length).map(({ key, before, after }) => ({ id: key.id, name: key.name, before, after })),
  };
}

// Writes only what was previewed: a key or template changed since is skipped.
export async function applyTemplate(ctx, groupId, previewed) {
  if (!Array.isArray(previewed)) refuse("Preview the changes first.");
  const plans = new Map((await templatePlans(ctx, groupId)).map((plan) => [plan.key.id, plan]));
  return forEachKey(ctx, previewed.map(({ id }) => id), async (key) => {
    const { before, after } = plans.get(key.id) || {};
    const shown = previewed.find(({ id }) => id === key.id);
    if (!after || !isDeepStrictEqual({ before, after }, { before: shown.before, after: shown.after })) {
      throw new Error("Changed since the preview. Preview it again.");
    }
    const { limits, ...policy } = after;
    await ctx.client.applyPolicy(key.id, policy);
    if (limits) await applyLimits(ctx, key.id, before.limits, limits);
  });
}

export async function pruneAssignments(ctx) {
  const listedAt = Date.now();
  const existing = new Set((await allKeys(ctx)).map(({ id }) => id));
  return { count: ctx.treeStore.pruneAssignments(existing, listedAt) };
}

export async function setKeyEnabled(ctx, id, enabled) {
  await requireKey(ctx, id);
  await ctx.client.setKeyEnabled(id, enabled);
}

export async function rotateKey(ctx, id) {
  await requireKey(ctx, id);
  const result = await ctx.client.rotateKey(id);
  if (!result.secret) throw new Error("Magpie did not return the new secret. Rotate the key again.");
  return { secret: result.secret };
}

export async function removeKey(ctx, id) {
  await requireKey(ctx, id);
  await ctx.client.removeKey(id);
  ctx.treeStore.unassignKey(id);
}

export async function setGroupEnabled(ctx, idOrSlug, enabled) {
  const group = requireGroup(ctx, idOrSlug);
  const tree = ctx.treeStore.load();
  const inside = collectSubtreeGroupIds(group.id, tree.groups);
  // Assignments can outlive a key that was deleted in Magpie. Skip those.
  const keys = (await ordinaryKeys(ctx)).filter((key) => inside.has(tree.keyAssignments[key.id]?.groupId));
  for (const key of keys) {
    if (Boolean(key.off) === enabled) await ctx.client.setKeyEnabled(key.id, enabled);
  }
  return { group, count: keys.length };
}

export function createGroup(ctx, { name, slug, parentGroupId, defaults, owner, description }) {
  if (!String(name || "").trim()) refuse("Group name is required");
  return ctx.treeStore.createGroup({ name, slug, parentGroupId, owner, description, defaults: normalizePolicy(defaults) });
}

export function updateGroup(ctx, idOrSlug, { defaults, ...patch }) {
  const group = requireGroup(ctx, idOrSlug);
  const overrides = normalizePolicy(defaults);
  if (Object.keys(overrides).length) patch.defaultOverrides = overrides;
  return ctx.treeStore.updateGroup(group.id, patch);
}

export function removeGroup(ctx, idOrSlug) {
  return ctx.treeStore.removeGroup(requireGroup(ctx, idOrSlug).id);
}
