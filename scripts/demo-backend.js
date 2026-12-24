// In-memory stand-in for KeyHub's service. Synthetic data, only in the demo.
(() => {
  const none = { models: [], aliases: {}, accounts: [], budget: null, maxConcurrency: 0, maxSessions: 0 };
  const week = (cost) => ({ cost, tokens: 0, period: "week" });
  let next = 1, orphans = 2;
  const groups = [
    { id: "g1", name: "Reader", slug: "reader", parentGroupId: "", defaults: { ...none, models: ["group/fast"], budget: week(80) } },
    { id: "g2", name: "Production", slug: "reader-prod", parentGroupId: "g1", defaults: { ...none } },
    { id: "g3", name: "Evaluation", slug: "eval", parentGroupId: "", defaults: { ...none, models: ["openai/*"], maxConcurrency: 3 } },
  ];
  const keys = [
    { id: "example-1", name: "reader-worker", groupId: "g2", models: ["group/fast"], limits: [{ period: "week", cost: 80 }, { period: "days", days: 3, tokens: 50000000 }], spent: 68.4 },
    { id: "example-2", name: "reader-dev", groupId: "g1", models: ["group/fast"], limits: [{ period: "week", cost: 20 }], spent: 0.48 },
    { id: "example-3", name: "baseline", groupId: "g3", models: ["openai/*"], maxConcurrency: 3, limits: [{ period: "month", cost: 9 }], spent: 9.73 },
    { id: "example-4", name: "sandbox", groupId: "", off: true },
  ];
  const usage = {
    "example-1": { calls: 3140, tokens: 38400000, cost: 216.24 },
    "example-2": { calls: 73, tokens: 214000, cost: 0.48 },
    "example-3": { calls: 460, tokens: 1870000, cost: 9.73 },
  };
  const scale = { today: .04, "7d": .3, "30d": 1, all: 2.6 };
  const find = (list, id) => list.find((item) => item.id === id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const effective = (group) => {
    if (!group) return none;
    const above = effective(find(groups, group.parentGroupId)), own = group.defaults;
    const pick = (name) => own[name]?.length ?? own[name] ? own[name] : above[name];
    return {
      models: pick("models"), aliases: { ...above.aliases, ...own.aliases }, accounts: pick("accounts"),
      budget: own.budget || above.budget, maxConcurrency: own.maxConcurrency || above.maxConcurrency, maxSessions: own.maxSessions || above.maxSessions,
    };
  };
  const limitOf = ({ period, cost, tokens }) => ({ period, ...(cost && { cost }), ...(tokens && { tokens }) });
  const view = ({ spent = 0, ...key }) => {
    const full = { ...none, limits: [], off: false, shared: false, totalCalls: usage[key.id]?.calls || 0, ...key };
    delete full.budget;
    full.used = full.limits.map((limit) => ({ cost: spent, tokens: 0, costLimit: limit.cost || 0, tokenLimit: limit.tokens || 0,
      usedPct: limit.usedPct || 0, accountUsed: 0, reset: "", spent: Boolean(limit.cost) && spent >= limit.cost }));
    return full;
  };
  const inside = (id, root) => { for (; id; id = find(groups, id)?.parentGroupId) if (id === root) return true; return false; };
  const secret = () => "sk-magpie-example-only-" + next++;
  const each = (ids, work) => { for (const id of ids) work(find(keys, id)); return { done: ids, failed: [] }; };
  const remove = (key) => keys.splice(keys.indexOf(key), 1);
  const plain = (limits) => limits.map(({ from, ...limit }) => limit);
  const preview = (id) => {
    const members = keys.filter((key) => inside(key.groupId, id));
    return { total: members.length, keys: members.flatMap((key) => {
      const now = view(key), want = effective(find(groups, key.groupId)), after = {};
      for (const name of ["models", "accounts"]) if (want[name].length && !same(want[name], now[name])) after[name] = want[name];
      const aliases = { ...now.aliases, ...want.aliases };
      if (!same(aliases, now.aliases)) after.aliases = aliases;
      for (const name of ["maxConcurrency", "maxSessions"]) if (want[name] && want[name] !== now[name]) after[name] = want[name];
      if (want.budget) {
        const limits = [limitOf(want.budget), ...now.limits.filter(({ period, models }) => models || !["day", "week", "month"].includes(period))];
        if (!same(limits, now.limits)) after.limits = limits;
      }
      const before = Object.fromEntries(Object.keys(after).map((name) => [name, now[name]]));
      return Object.keys(after).length ? [{ id: key.id, name: key.name, before, after }] : [];
    }) };
  };
  const actions = {
    "key-create": ({ name, groupId, policy }) => {
      const id = "new-" + next, { budget, ...template } = effective(find(groups, groupId));
      keys.push({ ...template, limits: budget ? [limitOf(budget)] : [], ...policy, id, name, groupId });
      return { id, name, secret: secret() };
    },
    "key-update": ({ id, baseLimits, ...changes }) => {
      if (changes.limits) changes.limits = plain(changes.limits);
      Object.assign(find(keys, id), changes);
    },
    "key-enable": ({ id, enabled }) => { find(keys, id).off = !enabled; },
    "key-rotate": () => ({ secret: secret() }),
    "key-remove": ({ id }) => { remove(find(keys, id)); },
    "keys-move": ({ ids, groupId }) => each(ids, (key) => { key.groupId = groupId; }),
    "keys-enable": ({ ids, enabled }) => each(ids, (key) => { key.off = !enabled; }),
    "keys-remove": ({ ids }) => each(ids, remove),
    "template-preview": ({ id }) => preview(id),
    "template-apply": ({ keys: picked }) => each(picked.map(({ id }) => id), (key) => Object.assign(key, find(picked, key.id).after)),
    "assignments-prune": () => { const count = orphans; orphans = 0; return { count }; },
    "group-create": ({ name, slug, parentGroupId, defaults }) => {
      const id = "group-" + next++;
      groups.push({ id, name, slug: slug || id, parentGroupId, defaults: { ...none, ...defaults } });
      return { id };
    },
    "group-update": ({ id, name, parentGroupId, defaults }) => {
      const group = find(groups, id);
      if (inside(parentGroupId, id)) throw new Error("Circular group hierarchy detected");
      Object.assign(group, { name, parentGroupId, defaults: { ...group.defaults, ...defaults } });
    },
    "group-enable": ({ id, enabled }) => { for (const key of keys) if (inside(key.groupId, id)) key.off = !enabled; },
    "group-remove": ({ id }) => {
      const { parentGroupId } = find(groups, id);
      for (const group of groups) if (group.parentGroupId === id) group.parentGroupId = parentGroupId;
      for (const key of keys) if (key.groupId === id) key.groupId = parentGroupId;
      groups.splice(groups.indexOf(find(groups, id)), 1);
    },
  };
  const scaled = (use, by) => ({ calls: Math.round(use.calls * by), tokens: Math.round(use.tokens * by), cost: use.cost * by });
  const reads = {
    models: () => ({
      models: [{ id: "group/fast", name: "Fast", group: true }, { id: "openai/gpt-example", name: "GPT example" }],
      accounts: [{ id: "openai/team", name: "Team account", provider: "OpenAI" }, { id: "openai/personal", name: "Personal account", provider: "OpenAI" }],
      windows: [{ account: "openai/team", window: "5h", name: "Team account", provider: "OpenAI" }],
    }),
    usage: ({ period }) => ({ period, keys: Object.fromEntries(Object.entries(usage).map(([id, use]) => [id, scaled(use, scale[period])])) }),
    "key-usage": ({ id, period }) => {
      const hourly = period === "today", count = { today: 24, "7d": 7, "30d": 30, all: 53 }[period];
      const weights = Array.from({ length: count }, (_, index) => index % 7 === 5 ? 0 : 2 + Math.sin(index * 1.7) + index / count);
      const total = weights.reduce((sum, weight) => sum + weight, 0), use = scaled(usage[id], scale[period]);
      const start = new Date();
      start.setUTCHours(0, 0, 0, 0);
      return {
        period, bucket: hourly ? "hour" : "day", last: new Date(Date.now() - 540_000).toISOString(),
        series: weights.map((weight, index) => ({ label: "", ...scaled(use, weight / total),
          time: new Date(+start + (hourly ? index * 3_600_000 : (index - count + 1) * 86_400_000)).toISOString() })),
        models: [{ model: "openai/gpt-example", ...scaled(use, .8) }, { model: "openai/gpt-example-mini", ...scaled(use, .2) }],
      };
    },
    state: () => ({
      canManage: true, problem: "", orphans, publicUrl: "https://magpie.example.com",
      groups: groups.map((group) => ({ ...group, effective: effective(group) })), keys: keys.map(view),
    }),
  };
  window.keyhubDemo = async (name, body) => {
    const copy = (value) => JSON.parse(JSON.stringify(value));
    if (body) return copy(actions[name](copy(body)) || { ok: true });
    const [read, query] = name.split("?");
    return copy(reads[read](Object.fromEntries(new URLSearchParams(query))));
  };
})();
