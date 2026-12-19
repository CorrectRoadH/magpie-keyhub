import fs from "node:fs";
import path from "node:path";
import { ensureDir, keyhubDataDir } from "./config.mjs";

/**
 * Immutable append-only ledger for KeyHub Virtual Keys (<configDir>/keyhub/ledger.jsonl).
 *
 * Every entry stamps { keyId, groupIds, rootId, owner, purpose } AT REQUEST TIME, so moving a
 * virtual key to a different group later NEVER rewrites or shifts historical billing!
 */
export class LedgerStore {
  constructor(configDir) {
    this.filePath = path.join(keyhubDataDir(configDir), "ledger.jsonl");
    this._records = null;
  }

  _ensureLoaded() {
    if (this._records !== null) return this._records;
    this._records = [];
    if (!fs.existsSync(this.filePath)) return this._records;
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      for (const line of raw.split("\n")) {
        const s = line.trim();
        if (!s || s[0] !== "{") continue;
        try {
          const r = JSON.parse(s);
          if (r && r.t) this._records.push(r);
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // ignore read errors
    }
    return this._records;
  }

  append(record) {
    const rec = {
      t: record.t || new Date().toISOString(),
      keyId: record.keyId || "",
      keyName: record.keyName || "",
      rootId: record.rootId || "",
      groupIds: Array.isArray(record.groupIds) ? record.groupIds : [],
      groupPath: record.groupPath || "",
      owner: record.owner || "",
      purpose: record.purpose || "",
      model: record.model || "",
      requestedModel: record.requestedModel || "",
      path: record.path || "",
      input: Number(record.input) || 0,
      output: Number(record.output) || 0,
      cacheRead: Number(record.cacheRead) || 0,
      cacheWrite: Number(record.cacheWrite) || 0,
      cost: Number(record.cost) || 0,
      ms: Number(record.ms) || 0,
      status: Number(record.status) || 200,
    };
    const list = this._ensureLoaded();
    list.push(rec);
    ensureDir(path.dirname(this.filePath), 0o700);
    fs.appendFileSync(this.filePath, JSON.stringify(rec) + "\n", { mode: 0o600 });
    return rec;
  }

  _resolveRecordMetrics(r, pricing) {
    let inp = Number(r.input) || 0;
    const out = Number(r.output) || 0;
    const cr = Number(r.cacheRead) || 0;
    const cw = Number(r.cacheWrite) || 0;
    let cost = Number(r.cost) || 0;

    // Backfill cost for historical ledger entries recorded before pricing calibration (cost === 0).
    // Also normalize legacy OpenAI records where prompt_tokens included cached_tokens.
    if (cost <= 0 && pricing && r.model) {
      const m = String(r.model).toLowerCase();
      const isAnthropic = m.includes("claude") || cw > 0;
      if (!isAnthropic && cr > 0 && inp >= cr) {
        inp = Math.max(0, inp - cr);
      }
      cost = pricing.estimateCost(r.model, { input: inp, output: out, cacheRead: cr, cacheWrite: cw });
    }
    return { tokens: inp + out + cr + cw, cost };
  }

  /**
   * Compute usage for a node (keyId, groupId, or rootId) inside a budget period window.
   */
  usageForNode(nodeId, kind, period, now = new Date(), pricing = null) {
    const startMs = periodStartMs(period, now);
    const records = this._ensureLoaded();
    let calls = 0;
    let tokens = 0;
    let cost = 0;
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i];
      const ts = Date.parse(r.t);
      if (startMs > 0 && ts < startMs) break;
      const hit =
        kind === "key"
          ? r.keyId === nodeId
          : kind === "group"
            ? r.groupIds?.includes(nodeId)
            : r.rootId === nodeId;
      if (!hit) continue;
      const m = this._resolveRecordMetrics(r, pricing);
      calls += 1;
      tokens += m.tokens;
      cost += m.cost;
    }
    return { calls, tokens, cost: Number(cost.toFixed(6)) };
  }

  /**
   * Enforce hierarchical budgets along key -> parent groups -> root.
   * Returns { ok: true } or { ok: false, nodeKind, nodeName, period, used, limit }.
   */
  checkBudgets(key, ancestors, root, now = new Date(), pricing = null) {
    const checks = [
      { kind: "key", id: key.id, name: key.name, budget: key.policy?.budget },
      ...ancestors.map((g) => ({ kind: "group", id: g.id, name: g.name, budget: g.policy?.budget })),
      ...(root ? [{ kind: "root", id: root.id, name: root.name, budget: root.budget }] : []),
    ];

    for (const c of checks) {
      if (!c.budget) continue;
      const used = this.usageForNode(c.id, c.kind, c.budget.period, now, pricing);
      if (c.budget.cost > 0 && used.cost >= c.budget.cost) {
        return {
          ok: false,
          nodeKind: c.kind,
          nodeName: c.name,
          period: c.budget.period,
          unit: "USD",
          used: used.cost,
          limit: c.budget.cost,
        };
      }
      if (c.budget.tokens > 0 && used.tokens >= c.budget.tokens) {
        return {
          ok: false,
          nodeKind: c.kind,
          nodeName: c.name,
          period: c.budget.period,
          unit: "tokens",
          used: used.tokens,
          limit: c.budget.tokens,
        };
      }
    }
    return { ok: true };
  }

  /**
   * Precompute today / month / total stats for every root, group, and key in one pass.
   */
  summarizeTree(now = new Date(), pricing = null) {
    const dayStart = periodStartMs("day", now);
    const monthStart = periodStartMs("month", now);
    const weekStart = periodStartMs("week", now);

    const make = () => ({
      today: { calls: 0, tokens: 0, cost: 0 },
      week: { calls: 0, tokens: 0, cost: 0 },
      month: { calls: 0, tokens: 0, cost: 0 },
      total: { calls: 0, tokens: 0, cost: 0 },
    });

    const add = (target, tok, cost, ts) => {
      const bump = (b) => {
        b.calls += 1;
        b.tokens += tok;
        b.cost = Number((b.cost + cost).toFixed(6));
      };
      bump(target.total);
      if (ts >= monthStart) bump(target.month);
      if (ts >= weekStart) bump(target.week);
      if (ts >= dayStart) bump(target.today);
    };

    const totals = make();
    const byRoot = new Map();
    const byGroup = new Map();
    const byKey = new Map();

    const getOr = (map, id) => {
      if (!map.has(id)) map.set(id, make());
      return map.get(id);
    };

    for (const r of this._ensureLoaded()) {
      const ts = Date.parse(r.t);
      if (Number.isNaN(ts)) continue;
      const { tokens: tok, cost } = this._resolveRecordMetrics(r, pricing);
      add(totals, tok, cost, ts);
      if (r.rootId) add(getOr(byRoot, r.rootId), tok, cost, ts);
      if (r.keyId) add(getOr(byKey, r.keyId), tok, cost, ts);
      for (const gid of r.groupIds || []) {
        add(getOr(byGroup, gid), tok, cost, ts);
      }
    }

    return { totals, byRoot, byGroup, byKey };
  }
}

export function periodStartMs(period, now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  if (period === "day") return new Date(y, m, d).getTime();
  if (period === "week") {
    const dow = (now.getDay() + 6) % 7; // Monday = 0
    return new Date(y, m, d - dow).getTime();
  }
  if (period === "month") return new Date(y, m, 1).getTime();
  return 0; // total
}
