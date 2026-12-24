import { connection, listLocalMagpieKeys, ordinaryKey, resolveMagpieConfigDir } from "./config.mjs";
import { MagpieClient } from "./magpie-client.mjs";
import { TreeStore, collectSubtreeGroupIds, resolveGroupDefaults } from "./tree.mjs";

// Every operation of the page and the CLI. Magpie stays the owner of keys;
// the tree only records groups, assignments and creation templates.

const usagePeriods = new Set(["today", "7d", "30d", "all"]);
const budgetPeriods = new Set(["day", "week", "month"]);

export function createContext(flags = {}) {
  const configDir = resolveMagpieConfigDir(flags["config-dir"]);
  const settings = connection(configDir, flags);
  const client = new MagpieClient({ baseUrl: settings.gatewayUrl, adminKey: settings.adminKey });
  return { configDir, ...settings, client, treeStore: new TreeStore(configDir) };
}

function refuse(message) {
  throw Object.assign(new Error(message), { status: 400 });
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
  return out;
}

function limitsOf(key) {
  return [key.limit, ...(Array.isArray(key.moreLimits) ? key.moreLimits : [])].filter(Boolean);
}

// Limits the form can show and write back without losing anything.
function simpleLimits(key) {
  const limits = limitsOf(key);
  return limits.length === 0 || (limits.length === 1 && budgetPeriods.has(limits[0].period) &&
    !limits[0].models?.length && !limits[0].monthly && !limits[0].cacheReads && !limits[0].account);
}

function keyView(key, groupId) {
  const simple = simpleLimits(key);
  const [limit] = limitsOf(key);
  return {
    id: String(key.id),
    name: String(key.name || key.id),
    groupId,
    off: Boolean(key.off),
    shared: Boolean(key.lan),
    models: key.models || [],
    aliases: key.aliases || {},
    accounts: (key.accounts || []).length,
    budget: simple && limit ? { cost: limit.cost || 0, tokens: limit.tokens || 0, period: limit.period } : null,
    customLimits: !simple,
    used: (key.usedAll || []).map(({ cost, tokens, costLimit, tokenLimit, reset, spent, stopped }) =>
      ({ cost, tokens, costLimit: costLimit || 0, tokenLimit: tokenLimit || 0, reset, spent: Boolean(spent || stopped) })),
    maxConcurrency: key.maxConcurrency || 0,
    maxSessions: key.maxSessions || 0,
  };
}

async function ordinaryKeys(ctx) {
  const result = await ctx.client.listKeys();
  if (!Array.isArray(result?.keys)) throw new Error("Magpie did not return a key list.");
  return result.keys.filter(ordinaryKey);
}

async function requireKey(ctx, id) {
  const key = (await ordinaryKeys(ctx)).find((item) => item.id === id);
  if (!key) throw Object.assign(new Error(`Key ${id} was not found or cannot be managed here.`), { status: 404 });
  return key;
}

export async function readState(ctx) {
  const tree = ctx.treeStore.load();
  let keys = [], canManage = false, problem = "";
  if (ctx.adminKey) {
    try {
      keys = await ordinaryKeys(ctx);
      canManage = true;
    } catch (error) {
      problem = error.message;
    }
  }
  if (!canManage && ctx.local) keys = listLocalMagpieKeys(ctx.configDir);
  const ids = new Set(tree.groups.map((group) => group.id));
  return {
    canManage, problem, publicUrl: ctx.publicUrl,
    groups: tree.groups.map(({ id, parentGroupId, name, slug, defaults }) => ({
      id, name, slug, parentGroupId: ids.has(parentGroupId) ? parentGroupId : "",
      defaults: templateView(defaults), effective: templateView(resolveGroupDefaults(id, tree)),
    })),
    keys: keys.map((key) => {
      const groupId = tree.keyAssignments[key.id]?.groupId;
      return keyView(key, ids.has(groupId) ? groupId : "");
    }),
  };
}

function templateView({ accounts, ...template }) {
  return { ...template, accounts: accounts.length };
}

export async function readUsage(ctx, period = "30d") {
  if (!usagePeriods.has(period)) refuse("Choose a usage period of today, 7d, 30d or all.");
  const report = await ctx.client.getUsage(period);
  if (!Array.isArray(report?.callerKeys)) throw new Error("Magpie did not return usage by key.");
  const keys = Object.create(null);
  for (const row of report.callerKeys) {
    const usage = keys[row.callerKeyId || row.id] ||= { calls: 0, tokens: 0, cost: 0 };
    usage.calls += Number(row.calls) || 0;
    usage.cost += Number(row.cost) || 0;
    for (const value of [row.input, row.output, row.cache_read ?? row.cacheRead, row.cache_write ?? row.cacheWrite]) {
      usage.tokens += Number(value) || 0;
    }
  }
  return { period, keys };
}

export async function readModels(ctx) {
  const { models } = await ctx.client.listModels();
  return { models: (models || []).map(({ id, name, group }) => ({ id, name, group: Boolean(group) })) };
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
  const template = { ...resolveGroupDefaults(target?.id, ctx.treeStore.load()), ...normalizePolicy(policy) };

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
  } catch (error) {
    // Keep a newly created key with an incomplete policy out of service.
    const state = await ctx.client.setKeyEnabled(key.id, false).then(() => "paused", () => "possibly still active");
    throw new Error(`New key ${key.id} has an incomplete policy and is ${state}. Check it in Magpie. ${error.message}`);
  }
  if (target || owner || note) ctx.treeStore.assignKey(key.id, { groupId: target?.id || "", owner, note });
  return { key, secret: added.secret };
}

export async function updateKey(ctx, id, { name, groupId, ...policy }) {
  const key = await requireKey(ctx, id);
  const changes = normalizePolicy(policy);
  if (changes.budget !== undefined && !simpleLimits(key)) refuse("This key has custom limits. Change them on Magpie's Gateway page.");
  if (name !== undefined && !String(name).trim()) refuse("Key name is required");
  if (groupId) requireGroup(ctx, groupId);
  if (name !== undefined) await ctx.client.renameKey(id, String(name).trim());
  await ctx.client.applyPolicy(id, changes);
  if (groupId !== undefined) ctx.treeStore.assignKey(id, { groupId });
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
  if (Object.keys(overrides).length) patch.defaults = { ...group.defaults, ...overrides };
  return ctx.treeStore.updateGroup(group.id, patch);
}

export function removeGroup(ctx, idOrSlug) {
  return ctx.treeStore.removeGroup(requireGroup(ctx, idOrSlug).id);
}
