// In-memory stand-in for KeyHub's service. Synthetic data, only in the demo.
(() => {
  const none = { models: [], aliases: {}, budget: null, maxConcurrency: 0, maxSessions: 0, accounts: 0 };
  const week = (cost) => ({ cost, tokens: 0, period: "week" });
  let next = 1;
  const groups = [
    { id: "g1", name: "Reader", slug: "reader", parentGroupId: "", defaults: { ...none, models: ["group/fast"], budget: week(80) } },
    { id: "g2", name: "Production", slug: "reader-prod", parentGroupId: "g1", defaults: { ...none } },
    { id: "g3", name: "Evaluation", slug: "eval", parentGroupId: "", defaults: { ...none, models: ["openai/*"], maxConcurrency: 3 } },
  ];
  const keys = [
    { ...none, id: "example-1", name: "reader-worker", groupId: "g2", models: ["group/fast"], budget: week(80), spent: 68.4 },
    { ...none, id: "example-2", name: "reader-dev", groupId: "g1", models: ["group/fast"], budget: week(20), spent: 0.48 },
    { ...none, id: "example-3", name: "baseline", groupId: "g3", models: ["openai/*"], maxConcurrency: 3 },
    { ...none, id: "example-4", name: "sandbox", groupId: "", off: true },
  ];
  const usage = {
    "example-1": { calls: 3140, tokens: 38400000, cost: 216.24 },
    "example-2": { calls: 73, tokens: 214000, cost: 0.48 },
    "example-3": { calls: 460, tokens: 1870000, cost: 9.73 },
  };
  const scale = { today: .04, "7d": .3, "30d": 1, all: 2.6 };
  const find = (list, id) => list.find((item) => item.id === id);
  const effective = (group) => {
    const above = group.parentGroupId ? effective(find(groups, group.parentGroupId)) : none;
    const own = group.defaults;
    return {
      models: own.models.length ? own.models : above.models, aliases: { ...above.aliases, ...own.aliases }, accounts: 0,
      budget: own.budget || above.budget, maxConcurrency: own.maxConcurrency || above.maxConcurrency, maxSessions: own.maxSessions || above.maxSessions,
    };
  };
  const inside = (id, root) => { for (; id; id = find(groups, id)?.parentGroupId) if (id === root) return true; return false; };
  const secret = () => "sk-magpie-example-only-" + next++;
  const actions = {
    "key-create": ({ name, groupId, policy }) => {
      const id = "new-" + next;
      keys.push({ ...none, ...(groupId && effective(find(groups, groupId))), ...policy, id, name, groupId });
      return { id, name, secret: secret() };
    },
    "key-update": ({ id, ...changes }) => Object.assign(find(keys, id), changes),
    "key-enable": ({ id, enabled }) => { find(keys, id).off = !enabled; },
    "key-rotate": () => ({ secret: secret() }),
    "key-remove": ({ id }) => { keys.splice(keys.indexOf(find(keys, id)), 1); },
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
  window.keyhubDemo = async (name, body) => {
    const copy = (value) => JSON.parse(JSON.stringify(value));
    if (body) return copy(actions[name](copy(body)) || { ok: true });
    if (name === "models") return { models: [{ id: "group/fast", name: "Fast", group: true }, { id: "openai/gpt-example", name: "GPT example" }] };
    if (name.startsWith("usage")) {
      const by = scale[name.split("=")[1]];
      return { keys: Object.fromEntries(Object.entries(usage).map(([id, use]) =>
        [id, { calls: Math.round(use.calls * by), tokens: Math.round(use.tokens * by), cost: use.cost * by }])) };
    }
    return copy({
      canManage: true, problem: "", publicUrl: "https://magpie.example.com",
      groups: groups.map((group) => ({ ...group, effective: effective(group) })),
      keys: keys.map(({ spent = 0, ...key }) => ({ off: false, shared: false, customLimits: false, ...key,
        used: key.budget ? [{ cost: spent, tokens: 0, costLimit: key.budget.cost, tokenLimit: key.budget.tokens }] : [] })),
    });
  };
})();
