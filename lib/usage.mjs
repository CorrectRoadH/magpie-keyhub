import fs from "node:fs";
import path from "node:path";
import { resolveKeyProject } from "./projects.mjs";

/**
 * Read-only parser & aggregator for Magpie's usage.jsonl ledger.
 * Caches parsed records by file mtime+size so dashboards stay instant.
 */
export class UsageReader {
  constructor(configDir, { usageFile } = {}) {
    this.filePath = usageFile || path.join(configDir, "usage.jsonl");
    this._cacheKey = "";
    this._records = [];
  }

  readRecords() {
    if (!fs.existsSync(this.filePath)) return [];
    let stat;
    try {
      stat = fs.statSync(this.filePath);
    } catch {
      return [];
    }
    const cacheKey = `${stat.size}:${stat.mtimeMs}`;
    if (cacheKey === this._cacheKey) {
      return this._records;
    }

    const records = [];
    try {
      const content = fs.readFileSync(this.filePath, "utf8");
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line[0] !== "{") continue;
        try {
          const r = JSON.parse(line);
          if (r && r.t) records.push(r);
        } catch {
          // skip partial or malformed trailing line
        }
      }
    } catch {
      return [];
    }

    this._cacheKey = cacheKey;
    this._records = records;
    return records;
  }
}

export function summarizeUsage(records, { keys = [], projects = [], days = 7, projectId = "", keyId = "", limit = 100 } = {}) {
  const now = Date.now();
  const windowMs = days > 0 ? days * 24 * 60 * 60 * 1000 : 0;
  const cutoff = windowMs > 0 ? now - windowMs : 0;

  const keyById = new Map();
  const keyByName = new Map();
  for (const k of keys) {
    keyById.set(k.id, k);
    if (k.name) keyByName.set(k.name, k);
  }

  const projectForRecord = (r) => {
    const k = (r.callerKeyId && keyById.get(r.callerKeyId)) || (r.callerKeyName && keyByName.get(r.callerKeyName));
    if (k) return resolveKeyProject(k, projects);
    if (r.callerIssuerId) {
      const parent = keyById.get(r.callerIssuerId);
      if (parent) return resolveKeyProject(parent, projects);
    }
    if (r.callerKeyName) {
      return resolveKeyProject({ id: r.callerKeyId || "", name: r.callerKeyName, issuer: r.callerIssuerId || "" }, projects);
    }
    return null;
  };

  const totals = emptyBucket();
  const byProject = new Map();
  const byKey = new Map();
  const byModel = new Map();
  const byDay = new Map();
  const recent = [];

  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    const ts = Date.parse(r.t);
    if (Number.isNaN(ts)) continue;
    if (cutoff > 0 && ts < cutoff) continue;

    const proj = projectForRecord(r);
    const rProjId = proj ? proj.id : "__unassigned__";
    const rProjName = proj ? proj.name : "Unassigned";

    if (projectId && rProjId !== projectId) continue;
    if (keyId && r.callerKeyId !== keyId && r.callerIssuerId !== keyId) continue;

    addRecord(totals, r);

    // Project bucket
    if (!byProject.has(rProjId)) {
      byProject.set(rProjId, {
        id: rProjId,
        name: rProjName,
        color: proj?.color || "#64748b",
        ...emptyBucket(),
      });
    }
    addRecord(byProject.get(rProjId), r);

    // Key bucket
    const kBucketId = r.callerKeyId || r.callerKeyName || "__local__";
    if (!byKey.has(kBucketId)) {
      byKey.set(kBucketId, {
        id: r.callerKeyId || "",
        name: r.callerKeyName || (r.callerKeyId ? r.callerKeyId : "Local / Unkeyed"),
        issuerId: r.callerIssuerId || "",
        projectId: rProjId,
        projectName: rProjName,
        ...emptyBucket(),
      });
    }
    addRecord(byKey.get(kBucketId), r);

    // Model bucket
    const modelName = r.model || r.req || "unknown";
    if (!byModel.has(modelName)) {
      byModel.set(modelName, {
        model: modelName,
        provider: r.provider || "",
        ...emptyBucket(),
      });
    }
    addRecord(byModel.get(modelName), r);

    // Day bucket (YYYY-MM-DD UTC/local ISO slice)
    const dayKey = String(r.t).slice(0, 10);
    if (!byDay.has(dayKey)) {
      byDay.set(dayKey, { day: dayKey, ...emptyBucket() });
    }
    addRecord(byDay.get(dayKey), r);

    if (recent.length < limit) {
      recent.push({
        time: r.t,
        projectId: rProjId,
        projectName: rProjName,
        projectColor: proj?.color || "#64748b",
        callerKeyId: r.callerKeyId || "",
        callerKeyName: r.callerKeyName || "Local",
        callerIssuerId: r.callerIssuerId || "",
        agent: r.agent || "",
        provider: r.provider || "",
        model: r.model || "",
        requested: r.req || "",
        served: r.served || "",
        input: Number(r.in) || 0,
        output: Number(r.out) || 0,
        cacheRead: Number(r.cache_read) || 0,
        cacheWrite: Number(r.cache_write) || 0,
        cost: Number(r.cost) || 0,
        ms: Number(r.ms) || 0,
        ttftMs: Number(r.ttft_ms) || 0,
        status: Number(r.status) || (r.err_type ? 500 : 200),
        errType: r.err_type || "",
      });
    }
  }

  return {
    days,
    totals: finalizeBucket(totals),
    byProject: [...byProject.values()].map(finalizeBucket).sort((a, b) => b.cost - a.cost || b.calls - a.calls),
    byKey: [...byKey.values()].map(finalizeBucket).sort((a, b) => b.cost - a.cost || b.calls - a.calls),
    byModel: [...byModel.values()].map(finalizeBucket).sort((a, b) => b.cost - a.cost || b.calls - a.calls),
    byDay: [...byDay.values()].map(finalizeBucket).sort((a, b) => a.day.localeCompare(b.day)),
    recent,
  };
}

function emptyBucket() {
  return {
    calls: 0,
    errors: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
    totalMs: 0,
    totalTtftMs: 0,
    ttftCount: 0,
    _cachePromptKnown: 0,
    _cacheReadKnown: 0,
  };
}

function addRecord(b, r) {
  b.calls += 1;
  if (r.err_type || (Number(r.status) >= 400)) b.errors += 1;
  const inp = Number(r.in) || 0;
  const out = Number(r.out) || 0;
  const cr = Number(r.cache_read) || 0;
  const cw = Number(r.cache_write) || 0;
  b.input += inp;
  b.output += out;
  b.cacheRead += cr;
  b.cacheWrite += cw;
  b.cost += Number(r.cost) || 0;
  b.totalMs += Number(r.ms) || 0;
  if (Number(r.ttft_ms) > 0) {
    b.totalTtftMs += Number(r.ttft_ms);
    b.ttftCount += 1;
  }
  if (!r.cache_unknown) {
    b._cachePromptKnown += inp + cr + cw;
    b._cacheReadKnown += cr;
  }
}

function finalizeBucket(b) {
  const { _cachePromptKnown, _cacheReadKnown, totalMs, totalTtftMs, ttftCount, ...rest } = b;
  const avgMs = b.calls > 0 ? Math.round(totalMs / b.calls) : 0;
  const avgTtftMs = ttftCount > 0 ? Math.round(totalTtftMs / ttftCount) : 0;
  const cacheHitRate = _cachePromptKnown > 0 ? _cacheReadKnown / _cachePromptKnown : 0;
  return {
    ...rest,
    cost: Number(b.cost.toFixed(6)),
    totalTokens: b.input + b.output + b.cacheRead + b.cacheWrite,
    avgMs,
    avgTtftMs,
    cacheHitRate: Number(cacheHitRate.toFixed(4)),
  };
}
