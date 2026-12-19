import fs from "node:fs";
import path from "node:path";
import { resolveKeyProject } from "./projects.mjs";

const DEFAULT_MAX_TAIL_BYTES = 8 * 1024 * 1024; // 8 MiB tail cap (fast over NFS even for multi-GB usage.jsonl)
const CHUNK_BYTES = 1024 * 1024; // 1 MiB read chunks
const CACHE_TTL_MS = 30 * 1000; // 30s TTL so constantly-appending usage.jsonl doesn't thrash NFS

/**
 * Read-only tail parser & aggregator for Magpie's usage.jsonl ledger.
 * Reads backwards from EOF in chunks so multi-GB usage.jsonl files load in milliseconds
 * without hitting V8's max string length or high memory usage.
 */
export class UsageReader {
  constructor(configDir, { usageFile, maxTailBytes = DEFAULT_MAX_TAIL_BYTES } = {}) {
    this.filePath = usageFile || path.join(configDir, "usage.jsonl");
    this.maxTailBytes = maxTailBytes;
    this._cacheKey = "";
    this._cacheAt = 0;
    this._records = [];
    this._truncated = false;
  }

  readRecords({ days = 7, fresh = false } = {}) {
    if (!fs.existsSync(this.filePath)) return [];
    let stat;
    try {
      stat = fs.statSync(this.filePath);
    } catch {
      return [];
    }
    if (stat.size === 0) return [];

    const now = Date.now();
    const cacheKey = `${days}:${stat.size}:${stat.mtimeMs}`;
    if (!fresh && (cacheKey === this._cacheKey || (this._cacheKey.startsWith(`${days}:`) && now - this._cacheAt < CACHE_TTL_MS))) {
      return this._records;
    }

    const cutoffMs = days > 0 ? Date.now() - days * 86400 * 1000 : 0;
    const minOffset = Math.max(0, stat.size - this.maxTailBytes);
    const recordsReversed = [];
    let truncated = minOffset > 0;

    let fd;
    try {
      fd = fs.openSync(this.filePath, "r");
      let pos = stat.size;
      let carry = "";
      let reachedCutoff = false;

      while (pos > minOffset && !reachedCutoff) {
        const readSize = Math.min(CHUNK_BYTES, pos - minOffset);
        pos -= readSize;
        const buf = Buffer.allocUnsafe(readSize);
        const bytesRead = fs.readSync(fd, buf, 0, readSize, pos);
        if (bytesRead <= 0) break;

        const text = buf.toString("utf8", 0, bytesRead) + carry;
        const lines = text.split("\n");
        // First element may be a partial line unless we reached start of file (pos === 0)
        carry = pos > 0 ? lines.shift() : "";

        for (let i = lines.length - 1; i >= 0; i--) {
          const line = lines[i].trim();
          if (!line || line[0] !== "{") continue;
          try {
            const r = JSON.parse(line);
            if (!r || !r.t) continue;
            if (cutoffMs > 0) {
              const ts = Date.parse(r.t);
              if (!Number.isNaN(ts) && ts < cutoffMs) {
                reachedCutoff = true;
                truncated = false;
                break;
              }
            }
            recordsReversed.push(r);
          } catch {
            // skip malformed or partial line
          }
        }
      }

      if (!reachedCutoff && pos === 0 && carry.trim().startsWith("{")) {
        try {
          const r = JSON.parse(carry.trim());
          if (r && r.t) {
            const ts = Date.parse(r.t);
            if (!cutoffMs || Number.isNaN(ts) || ts >= cutoffMs) {
              recordsReversed.push(r);
            }
          }
        } catch {
          // ignore
        }
      }
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }

    recordsReversed.reverse();
    this._cacheKey = cacheKey;
    this._cacheAt = Date.now();
    this._records = recordsReversed;
    this._truncated = truncated;
    return recordsReversed;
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

    if (!byProject.has(rProjId)) {
      byProject.set(rProjId, {
        id: rProjId,
        name: rProjName,
        color: proj?.color || "#64748b",
        ...emptyBucket(),
      });
    }
    addRecord(byProject.get(rProjId), r);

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

    const modelName = r.model || r.req || "unknown";
    if (!byModel.has(modelName)) {
      byModel.set(modelName, {
        model: modelName,
        provider: r.provider || "",
        ...emptyBucket(),
      });
    }
    addRecord(byModel.get(modelName), r);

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
