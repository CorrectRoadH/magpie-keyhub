// In-memory browser adapter for GitHub Pages interactive demo (KeyHub v0.3 zero-proxy native wrapper).
(() => {
  let seq = 10;
  const groups = [
    { id: "grp_reader", parentGroupId: "", name: "Reader", slug: "reader", description: "Reader production, dev & eval keys", owner: "team-reader", defaults: { models: ["codex/gpt-6.3-astra"], aliases: {}, budget: { period: "week", cost: 100 } } },
    { id: "grp_reader_prod", parentGroupId: "grp_reader", name: "prod", slug: "reader-prod", description: "K3s production services", owner: "", defaults: { models: [], aliases: {}, budget: null } },
    { id: "grp_niceeval", parentGroupId: "", name: "NiceEval", slug: "niceeval", description: "Benchmark & E2E suites", owner: "", defaults: { models: ["codex/gpt-6.3-astra", "group/deepseek-v4-1-flash"], aliases: {}, budget: { period: "week", cost: 50 } } },
  ];

  const keys = [
    { id: "mk_1", name: "reader-k3s", masked: "sk-magp…a3f1", off: false, groupId: "grp_reader_prod", owner: "", note: "", models: ["codex/gpt-6.3-astra"], aliases: {}, budget: { period: "week", cost: 100 }, spendByPeriod: { today: { calls: 412, tokens: 7_780_000, cost: 19.36 }, "7d": { calls: 2890, tokens: 51_640_000, cost: 133.6 }, "30d": { calls: 9840, tokens: 177_100_000, cost: 446.0 }, all: { calls: 15200, tokens: 270_000_000, cost: 682.4 } } },
    { id: "mk_2", name: "reader-embedding", masked: "sk-magp…9c04", off: false, groupId: "grp_reader_prod", owner: "", note: "", models: ["google-vertex/gemini-embedding-001"], aliases: {}, budget: null, spendByPeriod: { today: { calls: 2150, tokens: 520_000, cost: 0.078 }, "7d": { calls: 15200, tokens: 3_600_000, cost: 0.54 }, "30d": { calls: 48200, tokens: 11_400_000, cost: 1.71 }, all: { calls: 78000, tokens: 18_500_000, cost: 2.78 } } },
    { id: "mk_3", name: "niceeval-eval", masked: "sk-magp…5e12", off: false, groupId: "grp_niceeval", owner: "", note: "", models: ["codex/gpt-6.3-astra", "group/deepseek-v4-1-flash"], aliases: {}, budget: { period: "week", cost: 50 }, spendByPeriod: { today: { calls: 88, tokens: 1_304_000, cost: 5.64 }, "7d": { calls: 420, tokens: 5_880_000, cost: 24.84 }, "30d": { calls: 1210, tokens: 16_510_000, cost: 70.6 }, all: { calls: 2100, tokens: 28_400_000, cost: 121.0 } } },
  ];

  const models = ["group/deepseek-v4-1-flash", "group/fast-json", "codex/gpt-6.3-astra", "codex/gpt-6-luna", "google-vertex/gemini-embedding-001"];
  const settings = { gatewayUrl: "http://127.0.0.1:3425", publicUrl: "https://magpie.example.com" };

  function subtreeIds(gid) {
    const out = new Set([gid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const g of groups) {
        if (g.parentGroupId && out.has(g.parentGroupId) && !out.has(g.id)) { out.add(g.id); changed = true; }
      }
    }
    return out;
  }

  function snapshot(period = "30d") {
    const outKeys = keys.map((k) => ({ ...k, spend: k.spendByPeriod[period] || { calls: 0, tokens: 0, cost: 0 } }));
    const spendSummary = outKeys.reduce((a, k) => ({ calls: a.calls + k.spend.calls, tokens: a.tokens + k.spend.tokens, cost: Number((a.cost + k.spend.cost).toFixed(4)) }), { calls: 0, tokens: 0, cost: 0 });
    const outGroups = groups.map((g) => {
      const ids = subtreeIds(g.id);
      const mem = outKeys.filter((k) => k.groupId && ids.has(k.groupId));
      const spend = mem.reduce((a, k) => ({ calls: a.calls + k.spend.calls, tokens: a.tokens + k.spend.tokens, cost: Number((a.cost + k.spend.cost).toFixed(4)) }), { calls: 0, tokens: 0, cost: 0 });
      return { ...g, allPaused: mem.length > 0 && mem.every((k) => k.off), spend };
    });
    return { version: 3, mock: false, connected: true, canWrite: true, period, settings, spendSummary, groups: outGroups, keys: outKeys, models };
  }

  window.__KEYHUB_DEMO_API__ = async (method, relPath, body = {}) => {
    const [p, qs] = relPath.split("?");
    const sp = new URLSearchParams(qs || "");
    if (method === "GET" && p === "/state") return snapshot(sp.get("period") || "30d");
    if (method === "PUT" && p === "/settings") {
      if (body.publicUrl !== undefined) settings.publicUrl = body.publicUrl;
      if (body.gatewayUrl !== undefined) settings.gatewayUrl = body.gatewayUrl;
      return { settings, ping: { ok: true } };
    }
    if (method === "POST" && p === "/groups") {
      const g = { id: "grp_" + ++seq, parentGroupId: body.parentGroupId || "", name: body.name || "Group", slug: (body.name || "group").toLowerCase().replace(/\W+/g, "-"), description: body.description || "", owner: body.owner || "", defaults: body.defaults || { models: [], aliases: {}, budget: null } };
      groups.push(g);
      return { group: g };
    }
    const gTog = p.match(/^\/groups\/([^/]+)\/toggle$/);
    if (gTog && method === "POST") {
      const ids = subtreeIds(gTog[1]);
      let n = 0;
      for (const k of keys) { if (k.groupId && ids.has(k.groupId)) { k.off = !body.enabled; n++; } }
      return { updated: n, enabled: Boolean(body.enabled) };
    }
    const gSync = p.match(/^\/groups\/([^/]+)\/sync-defaults$/);
    if (gSync && method === "POST") {
      const g = groups.find((x) => x.id === gSync[1]);
      const ids = subtreeIds(gSync[1]);
      let n = 0;
      for (const k of keys) { if (k.groupId && ids.has(k.groupId) && g) { k.models = [...(g.defaults?.models || [])]; k.budget = g.defaults?.budget || null; n++; } }
      return { synced: n };
    }
    const gM = p.match(/^\/groups\/([^/]+)$/);
    if (gM) {
      const i = groups.findIndex((x) => x.id === gM[1]);
      if (method === "PUT" && i >= 0) { groups[i] = { ...groups[i], ...body }; return { group: groups[i] }; }
      if (method === "DELETE" && i >= 0) {
        const t = groups.splice(i, 1)[0];
        for (const k of keys) if (k.groupId === t.id) k.groupId = t.parentGroupId;
        return { removed: t };
      }
    }
    if (method === "POST" && p === "/keys") {
      const secret = `sk-magpie-key-demo-${Math.random().toString(16).slice(2, 14)}`;
      const k = { id: "mk_" + ++seq, name: body.name || "new-key", masked: `${secret.slice(0, 10)}…${secret.slice(-4)}`, off: false, groupId: body.groupId || "", owner: body.owner || "", note: body.note || "", models: body.models || [], aliases: body.aliases || {}, budget: body.budget || null, spendByPeriod: {} };
      keys.push(k);
      return { key: k, secret };
    }
    const kRot = p.match(/^\/keys\/([^/]+)\/rotate$/);
    if (kRot && method === "POST") {
      const k = keys.find((x) => x.id === kRot[1]);
      const secret = `sk-magpie-key-rot-${Math.random().toString(16).slice(2, 14)}`;
      if (k) k.masked = `${secret.slice(0, 10)}…${secret.slice(-4)}`;
      return { secret };
    }
    const kM = p.match(/^\/keys\/([^/]+)$/);
    if (kM) {
      const i = keys.findIndex((x) => x.id === kM[1]);
      if (method === "PUT" && i >= 0) { keys[i] = { ...keys[i], ...body }; return { ok: true }; }
      if (method === "DELETE" && i >= 0) { keys.splice(i, 1); return { removed: kM[1] }; }
    }
    throw new Error("Unsupported demo action");
  };
})();
