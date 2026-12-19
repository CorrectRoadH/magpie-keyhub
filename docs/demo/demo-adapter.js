// Browser-only interactive mock API adapter for the GitHub Pages live demo (no backend needed).
(() => {
  const now = Date.now();
  const h = (hrs) => new Date(now - hrs * 3600 * 1000).toISOString();
  const futureDays = (d) => new Date(now + d * 86400 * 1000).toISOString();
  const randHex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const genSecret = () => "mgp_" + randHex(32);
  const mask = (s) => `${s.slice(0, 7)}...${s.slice(-4)}`;

  const db = {
    settings: {
      gatewayUrl: "http://127.0.0.1:3425",
      publicUrl: "https://ai.example.com",
      hasAdminKey: true,
      adminKeyMasked: "mgp_adm...demo",
    },
    accountNames: {
      "codex/acct-pro-1": "Codex Pro #1",
      "codex/acct-pro-2": "Codex Pro #2",
      "codex/acct-eval-1": "Codex Eval #1",
      "vertex/sa-main": "GCP Vertex Main",
      "deepseek/key-batch": "DeepSeek Batch",
    },
    accountGroups: [
      { id: "prod-pool", name: "Production Pool", accounts: ["codex/acct-pro-1", "codex/acct-pro-2", "vertex/sa-main"] },
      { id: "eval-pool", name: "Eval & Sandbox Pool", accounts: ["codex/acct-eval-1", "deepseek/key-batch"] },
      { id: "partner-pool", name: "External Partner Pool", accounts: ["vertex/sa-main", "deepseek/key-batch"] },
    ],
    routingGroups: [
      { id: "chat-main", name: "Chat Main (Failover)", routing: "smart", members: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6"] },
      { id: "fast-cheap", name: "Fast & Cheap", routing: "free-cheap", members: ["deepseek/deepseek-chat", "gemini/gemini-2.5-flash"] },
    ],
    projects: [
      {
        id: "prj_prod",
        name: "Production Services",
        slug: "prod",
        description: "K3s microservices with shared @prod-pool accounts & failover routing",
        color: "#3b82f6",
        keyPrefix: "prod/",
        keyIds: ["key_prod_reader", "key_prod_market"],
        issuerKeyId: "",
        policy: {
          models: ["group/chat-main", "codex/gpt-5.4"],
          aliases: { "gpt-main": "codex/gpt-5.4" },
          accounts: ["@prod-pool"],
          limit: { period: "week", cost: 80 },
          maxConcurrency: 12,
          maxSessions: 40,
          serviceTier: "",
        },
      },
      {
        id: "prj_eval",
        name: "Eval & Sandboxes",
        slug: "eval",
        description: "Shared $120/wk Native Issuer parent issuing 1m–30d child keys for benchmarks & CI",
        color: "#8b5cf6",
        keyPrefix: "eval/",
        keyIds: [],
        issuerKeyId: "key_eval_issuer",
        policy: {
          models: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6", "group/fast-cheap"],
          aliases: { "judge-model": "codex/gpt-5.4" },
          accounts: ["@eval-pool"],
          limit: { period: "week", cost: 30 },
          maxConcurrency: 16,
          maxSessions: 0,
          serviceTier: "priority",
        },
      },
      {
        id: "prj_partner",
        name: "External Partners",
        slug: "partner",
        description: "Customer API keys with monthly caps and fast-cheap routing",
        color: "#10b981",
        keyPrefix: "partner/",
        keyIds: ["key_partner_a", "key_partner_b"],
        issuerKeyId: "",
        policy: {
          models: ["group/fast-cheap"],
          aliases: { "acme-chat": "group/fast-cheap" },
          accounts: ["@partner-pool"],
          limit: { period: "month", cost: 50 },
          maxConcurrency: 4,
          maxSessions: 10,
          serviceTier: "",
        },
      },
    ],
    keys: [
      { id: "key_prod_reader", name: "prod/reader-api", masked: "mgp_7f2a...91c4", off: false, models: ["group/chat-main", "codex/gpt-5.4"], aliases: { "gpt-main": "codex/gpt-5.4" }, accounts: ["@prod-pool"], limit: { period: "week", cost: 80, usedCost: 34.28 }, maxConcurrency: 12, maxSessions: 40, issues: false },
      { id: "key_prod_market", name: "prod/prediction-worker", masked: "mgp_3b9e...44d1", off: false, models: ["group/chat-main", "deepseek/deepseek-chat"], aliases: {}, accounts: ["@prod-pool"], limit: { period: "week", cost: 40, usedCost: 12.65 }, maxConcurrency: 8, maxSessions: 20, issues: false },
      { id: "key_eval_issuer", name: "eval/issuer-master", masked: "mgp_9c10...aa02", off: false, models: ["codex/gpt-5.4", "anthropic/claude-sonnet-4-6", "group/fast-cheap"], aliases: { "judge-model": "codex/gpt-5.4" }, accounts: ["@eval-pool"], limit: { period: "week", cost: 120, usedCost: 58.9 }, maxConcurrency: 16, maxSessions: 0, issues: true, hasStoredIssuerSecret: true },
      { id: "key_eval_child_1", name: "eval/niceeval-run-42", masked: "mgp_4e21...77b8", off: false, issuer: "key_eval_issuer", expires: futureDays(6), models: ["codex/gpt-5.4"], accounts: ["@eval-pool"], limit: { period: "hours", hours: 168, cost: 30, usedCost: 22.4 } },
      { id: "key_eval_child_2", name: "eval/sandbox-pr-189", masked: "mgp_8a12...c09f", off: false, issuer: "key_eval_issuer", expires: futureDays(1), models: ["anthropic/claude-sonnet-4-6"], accounts: ["@eval-pool"], limit: { period: "hours", hours: 24, cost: 10, usedCost: 4.15 } },
      { id: "key_partner_a", name: "partner/acme-bot", masked: "mgp_5d09...12ef", off: false, models: ["group/fast-cheap"], aliases: { "acme-chat": "group/fast-cheap" }, accounts: ["@partner-pool"], limit: { period: "month", cost: 50, usedCost: 18.72 }, maxConcurrency: 4, maxSessions: 10, issues: false },
      { id: "key_partner_b", name: "partner/beta-trial", masked: "mgp_1f88...00a1", off: true, models: ["group/fast-cheap"], aliases: {}, accounts: ["@partner-pool"], limit: { period: "day", cost: 5, usedCost: 5.0 }, maxConcurrency: 2, maxSessions: 5, issues: false },
    ],
    usage: [
      { t: h(0.2), agent: "reader-backend", provider: "codex", model: "gpt-5.4", req: "gpt-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 4200, out: 1450, cache_read: 28400, cache_write: 1200, cost: 0.142, ms: 2340, ttft_ms: 410, status: 200 },
      { t: h(0.5), agent: "niceeval", provider: "codex", model: "gpt-5.4", req: "gpt-5.4", callerKeyId: "key_eval_child_1", callerKeyName: "eval/niceeval-run-42", callerIssuerId: "key_eval_issuer", in: 6100, out: 2100, cache_read: 41200, cache_write: 0, cost: 0.215, ms: 3120, ttft_ms: 520, status: 200 },
      { t: h(1.1), agent: "acme-sdk", provider: "deepseek", model: "deepseek-chat", req: "acme-chat", callerKeyId: "key_partner_a", callerKeyName: "partner/acme-bot", in: 1800, out: 920, cache_read: 9400, cache_write: 0, cost: 0.018, ms: 1180, ttft_ms: 240, status: 200 },
      { t: h(2.4), agent: "instabox-ci", provider: "anthropic", model: "claude-sonnet-4-6", req: "claude-sonnet-4-6", callerKeyId: "key_eval_child_2", callerKeyName: "eval/sandbox-pr-189", callerIssuerId: "key_eval_issuer", in: 3500, out: 1840, cache_read: 22000, cache_write: 3100, cost: 0.168, ms: 2890, ttft_ms: 610, status: 200 },
      { t: h(4.0), agent: "prediction-job", provider: "codex", model: "gpt-5.4", req: "group/chat-main", callerKeyId: "key_prod_market", callerKeyName: "prod/prediction-worker", in: 5100, out: 980, cache_read: 19500, cache_write: 0, cost: 0.121, ms: 1960, ttft_ms: 380, status: 200 },
      { t: h(6.5), agent: "beta-app", provider: "deepseek", model: "deepseek-chat", req: "group/fast-cheap", callerKeyId: "key_partner_b", callerKeyName: "partner/beta-trial", in: 900, out: 0, cache_read: 0, cache_write: 0, cost: 0, ms: 42, ttft_ms: 0, status: 429, err_type: "gateway_key_limit" },
      { t: h(14), agent: "reader-backend", provider: "codex", model: "gpt-5.4", req: "gpt-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 8200, out: 3100, cache_read: 64000, cache_write: 2000, cost: 0.312, ms: 3420, ttft_ms: 450, status: 200 },
      { t: h(26), agent: "niceeval", provider: "codex", model: "gpt-5.4", req: "gpt-5.4", callerKeyId: "key_eval_child_1", callerKeyName: "eval/niceeval-run-42", callerIssuerId: "key_eval_issuer", in: 19000, out: 8200, cache_read: 145000, cache_write: 4000, cost: 0.892, ms: 4120, ttft_ms: 490, status: 200 },
      { t: h(50), agent: "reader-backend", provider: "anthropic", model: "claude-sonnet-4-6", req: "group/chat-main", callerKeyId: "key_prod_reader", callerKeyName: "prod/reader-api", in: 7400, out: 2900, cache_read: 51000, cache_write: 2500, cost: 0.278, ms: 2640, ttft_ms: 530, status: 200 },
      { t: h(76), agent: "acme-sdk", provider: "deepseek", model: "deepseek-chat", req: "acme-chat", callerKeyId: "key_partner_a", callerKeyName: "partner/acme-bot", in: 11200, out: 5400, cache_read: 48000, cache_write: 0, cost: 0.094, ms: 1620, ttft_ms: 280, status: 200 },
    ],
  };

  function resolveProj(k) {
    for (const p of db.projects) if (p.keyIds.includes(k.id)) return p;
    for (const p of db.projects) if (p.issuerKeyId && (k.id === p.issuerKeyId || k.issuer === p.issuerKeyId)) return p;
    for (const p of db.projects) if (p.keyPrefix && String(k.name || "").startsWith(p.keyPrefix)) return p;
    return null;
  }

  function buildState(days) {
    const cutoff = days > 0 ? Date.now() - days * 86400 * 1000 : 0;
    const keys = db.keys.map((k) => {
      const p = resolveProj(k);
      const usedCost = k.limit?.usedCost || 0;
      return {
        ...k,
        projectId: p?.id || "",
        projectName: p?.name || "",
        projectColor: p?.color || "",
        hasStoredIssuerSecret: Boolean(k.issues),
        used: k.limit ? { period: k.limit.period, cost: usedCost } : null,
        spend: {
          today: { calls: Math.round(usedCost * 4), tokens: Math.round(usedCost * 12000), cost: Number((usedCost * 0.25).toFixed(2)) },
          month: { calls: Math.round(usedCost * 18), tokens: Math.round(usedCost * 65000), cost: usedCost },
          total: { calls: Math.round(usedCost * 25), tokens: Math.round(usedCost * 90000), cost: Number((usedCost * 1.4).toFixed(2)) },
        },
      };
    });
    const sumSp = (arr) => {
      const o = { today: { calls: 0, tokens: 0, cost: 0 }, month: { calls: 0, tokens: 0, cost: 0 }, total: { calls: 0, tokens: 0, cost: 0 } };
      for (const k of arr) for (const b of ["today", "month", "total"]) { o[b].calls += k.spend[b].calls; o[b].tokens += k.spend[b].tokens; o[b].cost += k.spend[b].cost; }
      return o;
    };
    const projects = db.projects.map((p) => {
      const mem = keys.filter((k) => k.projectId === p.id);
      const ik = p.issuerKeyId ? keys.find((k) => k.id === p.issuerKeyId) : null;
      return {
        ...p,
        stats: { totalKeys: mem.length, activeKeys: mem.filter((x) => !x.off).length, hasIssuerSecret: Boolean(ik), spend: sumSp(mem) },
        issuerKey: ik ? { id: ik.id, name: ik.name, masked: ik.masked, issues: ik.issues, off: ik.off, limit: ik.limit, childCount: keys.filter((x) => x.issuer === ik.id).length } : null,
      };
    });

    const totals = { calls: 0, errors: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, totalTokens: 0, avgMs: 0, cacheHitRate: 0 };
    const byProject = new Map();
    const byModel = new Map();
    const byDay = new Map();
    const recent = [];
    let msSum = 0;

    for (const r of db.usage) {
      if (cutoff && Date.parse(r.t) < cutoff) continue;
      const k = keys.find((x) => x.id === r.callerKeyId) || { id: r.callerKeyId, name: r.callerKeyName, issuer: r.callerIssuerId };
      const p = resolveProj(k);
      const pid = p?.id || "__unassigned__";
      const pname = p?.name || "Unassigned";
      const pcolor = p?.color || "#64748b";

      totals.calls++;
      if (r.status >= 400 || r.err_type) totals.errors++;
      totals.input += r.in;
      totals.output += r.out;
      totals.cacheRead += r.cache_read;
      totals.cacheWrite += r.cache_write;
      totals.cost += r.cost;
      msSum += r.ms;

      const add = (map, id, seed) => {
        if (!map.has(id)) map.set(id, { ...seed, calls: 0, cost: 0, in: 0, cr: 0, cw: 0, ttft: 0, tn: 0 });
        const b = map.get(id);
        b.calls++;
        b.cost += r.cost;
        b.in += r.in;
        b.cr += r.cache_read;
        b.cw += r.cache_write;
        if (r.ttft_ms) { b.ttft += r.ttft_ms; b.tn++; }
      };
      add(byProject, pid, { id: pid, name: pname, color: pcolor });
      add(byModel, r.model, { model: r.model, provider: r.provider });
      add(byDay, r.t.slice(0, 10), { day: r.t.slice(0, 10) });

      recent.push({
        time: r.t, projectId: pid, projectName: pname, projectColor: pcolor,
        callerKeyId: r.callerKeyId, callerKeyName: r.callerKeyName, callerIssuerId: r.callerIssuerId || "",
        agent: r.agent, provider: r.provider, model: r.model, requested: r.req,
        input: r.in, output: r.out, cacheRead: r.cache_read, cacheWrite: r.cache_write,
        cost: r.cost, ms: r.ms, ttftMs: r.ttft_ms, status: r.status, errType: r.err_type || "",
      });
    }

    const fin = (b) => ({
      ...b,
      cacheHitRate: b.in + b.cr + b.cw > 0 ? b.cr / (b.in + b.cr + b.cw) : 0,
      avgTtftMs: b.tn ? Math.round(b.ttft / b.tn) : 0,
    });
    totals.totalTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
    totals.avgMs = totals.calls ? Math.round(msSum / totals.calls) : 0;
    totals.cacheHitRate = totals.input + totals.cacheRead + totals.cacheWrite > 0 ? totals.cacheRead / (totals.input + totals.cacheRead + totals.cacheWrite) : 0;

    return {
      mock: true,
      connected: true,
      configDir: "~/.config/magpie (browser demo)",
      settings: db.settings,
      spendSummary: sumSp(keys),
      projects,
      keys,
      accountNames: db.accountNames,
      accountGroups: db.accountGroups,
      routingGroups: db.routingGroups,
      usage: {
        totals,
        byProject: [...byProject.values()].map(fin).sort((a, b) => b.cost - a.cost),
        byModel: [...byModel.values()].map(fin).sort((a, b) => b.cost - a.cost),
        byDay: [...byDay.values()].map(fin).sort((a, b) => a.day.localeCompare(b.day)),
        recent,
      },
    };
  }

  window.__KEYHUB_DEMO_API__ = async (method, relPath, body = {}) => {
    const [pathOnly, qs] = relPath.split("?");
    const sp = new URLSearchParams(qs || "");

    if (method === "GET" && pathOnly === "/state") return buildState(Number(sp.get("days") || "7"));
    if (method === "GET" && pathOnly === "/usage") return buildState(Number(sp.get("days") || "7")).usage;
    if (method === "PUT" && pathOnly === "/settings") {
      db.settings.gatewayUrl = body.gatewayUrl || db.settings.gatewayUrl;
      db.settings.publicUrl = body.publicUrl || db.settings.publicUrl;
      return { settings: db.settings, ping: { ok: true } };
    }
    if (method === "POST" && pathOnly === "/projects") {
      const p = {
        id: "prj_" + randHex(6),
        name: body.name || "New Project",
        slug: (body.slug || body.name || "project").toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
        description: body.description || "",
        color: body.color || "#38bdf8",
        keyPrefix: body.keyPrefix || "",
        keyIds: [],
        issuerKeyId: body.issuerKeyId || "",
        policy: body.policy || {},
      };
      db.projects.push(p);
      return { project: p };
    }
    const pm = pathOnly.match(/^\/projects\/([^/]+)$/);
    if (pm) {
      const idx = db.projects.findIndex((p) => p.id === pm[1]);
      if (method === "PUT" && idx >= 0) {
        db.projects[idx] = { ...db.projects[idx], ...body };
        return { project: db.projects[idx] };
      }
      if (method === "DELETE" && idx >= 0) {
        const [removed] = db.projects.splice(idx, 1);
        return { removed };
      }
    }
    const pam = pathOnly.match(/^\/projects\/([^/]+)\/(sync|toggle|create-issuer)$/);
    if (pam && method === "POST") {
      const p = db.projects.find((x) => x.id === pam[1]);
      const mem = db.keys.filter((k) => resolveProj(k)?.id === p.id && !k.issuer);
      if (pam[2] === "sync") {
        for (const k of mem) {
          k.models = [...(p.policy?.models || [])];
          k.accounts = [...(p.policy?.accounts || [])];
          k.aliases = { ...(p.policy?.aliases || {}) };
        }
        return { total: mem.length, updated: mem.map((k) => ({ id: k.id, name: k.name })), failed: [] };
      }
      if (pam[2] === "toggle") {
        for (const k of mem) k.off = !body.enabled;
        return { enabled: body.enabled, updated: mem.map((k) => k.id) };
      }
      if (pam[2] === "create-issuer") {
        const secret = genSecret();
        const k = { id: "key_" + randHex(6), name: `${p.keyPrefix || `${p.slug}/`}issuer`, masked: mask(secret), off: false, issues: true, models: p.policy?.models || [], accounts: p.policy?.accounts || [], limit: p.policy?.limit || null };
        db.keys.push(k);
        p.issuerKeyId = k.id;
        return { project: p, key: k, secret };
      }
    }
    if (method === "POST" && pathOnly === "/keys") {
      const p = body.projectId ? db.projects.find((x) => x.id === body.projectId) : null;
      const secret = genSecret();
      const name = p?.keyPrefix && !String(body.name).startsWith(p.keyPrefix) ? `${p.keyPrefix}${body.name}` : body.name;
      const pol = body.policy || p?.policy || {};
      const k = { id: "key_" + randHex(6), name, masked: mask(secret), off: false, issues: Boolean(body.issues), models: pol.models || [], accounts: pol.accounts || [], aliases: pol.aliases || {}, limit: pol.limit || null };
      db.keys.push(k);
      if (p) p.keyIds.push(k.id);
      return { key: k, secret };
    }
    const km = pathOnly.match(/^\/keys\/([^/]+)$/);
    if (km) {
      const idx = db.keys.findIndex((k) => k.id === km[1]);
      if (method === "PUT" && idx >= 0) {
        const k = db.keys[idx];
        if (body.name !== undefined) k.name = body.name;
        if (body.models !== undefined) k.models = body.models;
        if (body.accounts !== undefined) k.accounts = body.accounts;
        if (body.limit !== undefined) k.limit = body.limit;
        if (body.issues !== undefined) k.issues = body.issues;
        if (body.enabled !== undefined) k.off = !body.enabled;
        if (body.projectId !== undefined) {
          for (const p of db.projects) p.keyIds = p.keyIds.filter((id) => id !== k.id);
          const np = db.projects.find((p) => p.id === body.projectId);
          if (np) np.keyIds.push(k.id);
        }
        return { key: k };
      }
      if (method === "DELETE" && idx >= 0) {
        db.keys.splice(idx, 1);
        return { removed: km[1] };
      }
    }
    const kam = pathOnly.match(/^\/keys\/([^/]+)\/(rotate|issue|issuer-secret)$/);
    if (kam && method === "POST") {
      const k = db.keys.find((x) => x.id === kam[1]);
      if (kam[2] === "rotate") {
        const secret = genSecret();
        k.masked = mask(secret);
        return { secret };
      }
      if (kam[2] === "issuer-secret") return { saved: true };
      if (kam[2] === "issue") {
        const secret = genSecret();
        const ttlHours = parseInt(body.ttl || "24h", 10) || 24;
        const expires = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
        const child = {
          id: "key_" + randHex(6),
          name: body.name || `child-${randHex(3)}`,
          masked: mask(secret),
          off: false,
          issuer: k.id,
          expires,
          models: body.models?.length ? body.models : k.models,
          accounts: k.accounts,
          limit: body.cost ? { period: "hours", hours: ttlHours, cost: body.cost, usedCost: 0 } : null,
        };
        db.keys.push(child);
        return { issued: { ...child, key: secret } };
      }
    }
    if (method === "POST" && pathOnly === "/account-groups") {
      const id = body.id || body.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      const idx = db.accountGroups.findIndex((g) => g.id === id);
      const saved = { id, name: body.name, accounts: body.accounts || [] };
      if (idx >= 0) db.accountGroups[idx] = saved;
      else db.accountGroups.push(saved);
      return { groups: db.accountGroups };
    }
    const agm = pathOnly.match(/^\/account-groups\/([^/]+)$/);
    if (agm && method === "DELETE") {
      db.accountGroups = db.accountGroups.filter((g) => g.id !== agm[1]);
      return { groups: db.accountGroups };
    }
    return {};
  };
})();
