// Browser-only interactive demo adapter for magpie-keyhub v0.2 (Upstream Magpie Root -> Virtual Key Tree).
(() => {
  const randHex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const genSecret = () => "kh_" + randHex(32);
  const mask = (s) => `${s.slice(0, 8)}...${s.slice(-4)}`;
  const futureDays = (d) => new Date(Date.now() + d * 86400 * 1000).toISOString();

  const makeSpend = (mCost) => ({
    today: { calls: Math.round(mCost * 5), tokens: Math.round(mCost * 14000), cost: Number((mCost * 0.2).toFixed(2)) },
    week: { calls: Math.round(mCost * 14), tokens: Math.round(mCost * 42000), cost: Number((mCost * 0.65).toFixed(2)) },
    month: { calls: Math.round(mCost * 25), tokens: Math.round(mCost * 75000), cost: mCost },
    total: { calls: Math.round(mCost * 40), tokens: Math.round(mCost * 120000), cost: Number((mCost * 1.5).toFixed(2)) },
  });

  const db = {
    settings: {
      gatewayUrl: "http://127.0.0.1:3425",
      publicUrl: "https://ai.example.com",
      hasAdminKey: true,
      adminKeySource: "magpie-caller-keys",
      adminKeyName: "ai-key-admin",
      adminKeyMasked: "sk-magp...894a",
    },
    magpieKeys: [{ id: "mk_keyhub", name: "keyhub", masked: "sk-magp...root", off: false }],
    roots: [
      {
        id: "root_main",
        name: "keyhub",
        magpieKeyId: "mk_keyhub",
        magpieKeyName: "keyhub",
        magpieKeyMasked: "sk-magp...root",
        description: "Single upstream Magpie key backing the entire virtual key tree",
        budget: { period: "month", cost: 500 },
        hasSecret: true,
        isDefault: true,
      },
    ],
    groups: [
      {
        id: "grp_reader",
        rootId: "root_main",
        parentGroupId: "",
        name: "Reader",
        slug: "reader",
        description: "Reader production, dev & eval services",
        color: "#3b82f6",
        owner: "team-reader",
        purpose: "prod",
        off: false,
        policy: { models: ["codex/gpt-6.3-astra", "google-vertex/gemini-embedding-001"], aliases: {}, budget: { period: "week", cost: 100 } },
      },
      {
        id: "grp_eval",
        rootId: "root_main",
        parentGroupId: "",
        name: "Eval & Sandboxes",
        slug: "eval",
        description: "Shared weekly cap for benchmark runners & CI",
        color: "#8b5cf6",
        owner: "",
        purpose: "eval",
        off: false,
        policy: { models: ["codex/gpt-6.3-astra", "codex/gpt-6-luna"], aliases: {}, budget: { period: "week", cost: 80 } },
      },
    ],
    keys: [
      { id: "vk_1", rootId: "root_main", groupId: "grp_reader", name: "reader-k3s", masked: "kh_7f2a1...91c4", owner: "team-reader", purpose: "prod", off: false, expiresAt: "", policy: { models: [], budget: { period: "week", cost: 80 } }, _mCost: 42.5 },
      { id: "vk_2", rootId: "root_main", groupId: "grp_reader", name: "reader-eval", masked: "kh_4e21a...77b8", owner: "alice", purpose: "eval", off: false, expiresAt: futureDays(6), policy: { models: ["codex/gpt-6.3-astra"], budget: { period: "week", cost: 20 } }, _mCost: 8.6 },
      { id: "vk_3", rootId: "root_main", groupId: "grp_eval", name: "niceeval-run", masked: "kh_9c10b...aa02", owner: "ci", purpose: "eval", off: false, expiresAt: futureDays(2), policy: { models: [], budget: { period: "week", cost: 40 } }, _mCost: 22.4 },
    ],
  };

  function sumSpend(list) {
    const out = makeSpend(0);
    for (const x of list) {
      for (const w of ["today", "week", "month", "total"]) {
        out[w].calls += x.spend[w].calls;
        out[w].tokens += x.spend[w].tokens;
        out[w].cost = Number((out[w].cost + x.spend[w].cost).toFixed(2));
      }
    }
    return out;
  }

  function buildState() {
    const keys = db.keys.map((k) => ({ ...k, spend: makeSpend(k._mCost || 0) }));
    const groups = db.groups.map((g) => ({
      ...g,
      spend: sumSpend(keys.filter((k) => k.groupId === g.id)),
    }));
    const roots = db.roots.map((r) => ({
      ...r,
      spend: sumSpend(keys.filter((k) => k.rootId === r.id)),
    }));
    return {
      version: 2,
      mock: true,
      connected: true,
      listenLan: false,
      configDir: "~/.config/magpie (browser demo)",
      settings: db.settings,
      spendSummary: sumSpend(keys),
      roots,
      groups,
      keys,
      magpieKeys: db.magpieKeys,
      models: ["codex/gpt-6.3-astra", "codex/gpt-6-luna", "google-vertex/gemini-embedding-001"],
    };
  }

  window.__KEYHUB_DEMO_API__ = async (method, relPath, body = {}) => {
    const [p] = relPath.split("?");
    if (method === "GET" && p === "/state") return buildState();
    if (method === "PUT" && p === "/settings") {
      Object.assign(db.settings, { gatewayUrl: body.gatewayUrl || db.settings.gatewayUrl, publicUrl: body.publicUrl || db.settings.publicUrl });
      return { settings: db.settings, ping: { ok: true } };
    }
    if (method === "POST" && p === "/roots") {
      const r = { id: "root_" + randHex(5), name: body.name || "keyhub", magpieKeyId: "mk_" + randHex(4), magpieKeyName: body.name || "keyhub", magpieKeyMasked: "sk-magp..." + randHex(4), description: body.description || "", budget: body.budget || null, hasSecret: true, isDefault: db.roots.length === 0 };
      db.roots.push(r);
      return { root: r };
    }
    if (method === "POST" && p === "/groups") {
      const g = { id: "grp_" + randHex(5), rootId: body.rootId || db.roots[0]?.id || "", parentGroupId: body.parentGroupId || "", name: body.name || "Group", slug: (body.slug || body.name || "grp").toLowerCase().replace(/[^a-z0-9-]+/g, "-"), description: body.description || "", color: body.color || "#3b82f6", owner: body.owner || "", purpose: body.purpose || "", off: false, policy: body.policy || {} };
      db.groups.push(g);
      return { group: g };
    }
    const gm = p.match(/^\/groups\/([^/]+)$/);
    if (gm) {
      const idx = db.groups.findIndex((g) => g.id === gm[1]);
      if (method === "PUT" && idx >= 0) { db.groups[idx] = { ...db.groups[idx], ...body }; return { group: db.groups[idx] }; }
      if (method === "DELETE" && idx >= 0) { const [rem] = db.groups.splice(idx, 1); return { removed: rem }; }
    }
    if (method === "POST" && p === "/keys") {
      const secret = body.secret || genSecret();
      const k = { id: "vk_" + randHex(6), rootId: body.rootId || db.roots[0]?.id || "", groupId: body.groupId || "", name: body.name || "new-key", masked: mask(secret), owner: body.owner || "", purpose: body.purpose || "", off: false, expiresAt: body.ttl ? futureDays(7) : "", policy: body.policy || {}, _mCost: 0 };
      db.keys.push(k);
      return { key: k, secret };
    }
    const km = p.match(/^\/keys\/([^/]+)$/);
    if (km) {
      const idx = db.keys.findIndex((k) => k.id === km[1]);
      if (method === "PUT" && idx >= 0) { db.keys[idx] = { ...db.keys[idx], ...body }; return { key: db.keys[idx] }; }
      if (method === "DELETE" && idx >= 0) { const [rem] = db.keys.splice(idx, 1); return { removed: rem }; }
    }
    const rm = p.match(/^\/keys\/([^/]+)\/rotate$/);
    if (rm && method === "POST") {
      const k = db.keys.find((x) => x.id === rm[1]);
      const secret = genSecret();
      if (k) k.masked = mask(secret);
      return { key: k, secret };
    }
    return {};
  };
})();
