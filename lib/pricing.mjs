import fs from "node:fs";
import path from "node:path";
import { ensureDir, keyhubDataDir } from "./config.mjs";

/**
 * Zero-dependency model pricing engine calibrated from Magpie's own `/v1/magpie/usage`
 * endpoint, with a small built-in fallback table for offline / first-request estimates.
 *
 * Prices are stored in USD per 1M tokens:
 *   { inPerM, outPerM, cacheReadPerM, cacheWritePerM }
 */

// Standard built-in fallback rates (USD per 1M tokens) used only when Magpie hasn't
// reported a model in /v1/magpie/usage yet.
const BUILTIN_RULES = [
  // OpenAI / Codex families
  { match: /gpt-6\.3|gpt-6-3/i, rate: { inPerM: 8, outPerM: 40, cacheReadPerM: 0.4, cacheWritePerM: 8 } },
  { match: /gpt-6\.2|gpt-6-2/i, rate: { inPerM: 5, outPerM: 25, cacheReadPerM: 0.5, cacheWritePerM: 5 } },
  { match: /gpt-6/i, rate: { inPerM: 5, outPerM: 25, cacheReadPerM: 0.5, cacheWritePerM: 5 } },
  { match: /gpt-5\.4|gpt-5\.3|gpt-5\.2|gpt-5/i, rate: { inPerM: 2.5, outPerM: 15, cacheReadPerM: 0.25, cacheWritePerM: 2.5 } },
  { match: /gpt-4\.1-mini|gpt-4o-mini/i, rate: { inPerM: 0.15, outPerM: 0.6, cacheReadPerM: 0.075, cacheWritePerM: 0.15 } },
  { match: /gpt-4\.1-nano/i, rate: { inPerM: 0.1, outPerM: 0.4, cacheReadPerM: 0.025, cacheWritePerM: 0.1 } },
  { match: /gpt-4\.1|gpt-4o/i, rate: { inPerM: 2.0, outPerM: 8.0, cacheReadPerM: 0.5, cacheWritePerM: 2.0 } },
  { match: /text-embedding-3-large/i, rate: { inPerM: 0.13, outPerM: 0, cacheReadPerM: 0, cacheWritePerM: 0 } },
  { match: /text-embedding-3-small/i, rate: { inPerM: 0.02, outPerM: 0, cacheReadPerM: 0, cacheWritePerM: 0 } },
  // Anthropic Claude families
  { match: /claude.*opus/i, rate: { inPerM: 15, outPerM: 75, cacheReadPerM: 1.5, cacheWritePerM: 18.75 } },
  { match: /claude.*sonnet/i, rate: { inPerM: 3, outPerM: 15, cacheReadPerM: 0.3, cacheWritePerM: 3.75 } },
  { match: /claude.*haiku/i, rate: { inPerM: 0.8, outPerM: 4, cacheReadPerM: 0.08, cacheWritePerM: 1.0 } },
  // Google Gemini families
  { match: /gemini-embedding/i, rate: { inPerM: 0.15, outPerM: 0, cacheReadPerM: 0, cacheWritePerM: 0 } },
  { match: /gemini.*pro/i, rate: { inPerM: 1.25, outPerM: 10, cacheReadPerM: 0.31, cacheWritePerM: 1.25 } },
  { match: /gemini.*flash-lite/i, rate: { inPerM: 0.075, outPerM: 0.3, cacheReadPerM: 0.018, cacheWritePerM: 0.075 } },
  { match: /gemini.*flash/i, rate: { inPerM: 0.3, outPerM: 2.5, cacheReadPerM: 0.075, cacheWritePerM: 0.3 } },
  // DeepSeek / Grok / Qwen
  { match: /deepseek/i, rate: { inPerM: 0.28, outPerM: 0.42, cacheReadPerM: 0.028, cacheWritePerM: 0.28 } },
  { match: /grok.*fast/i, rate: { inPerM: 0.2, outPerM: 0.5, cacheReadPerM: 0.05, cacheWritePerM: 0.2 } },
  { match: /grok/i, rate: { inPerM: 3, outPerM: 15, cacheReadPerM: 0.75, cacheWritePerM: 3 } },
];

export function normalizeModelKey(model) {
  return String(model || "").trim().toLowerCase();
}

export function stripProviderPrefix(model) {
  const s = normalizeModelKey(model);
  const idx = s.indexOf("/");
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function familyRatios(modelName) {
  const m = normalizeModelKey(modelName);
  if (m.includes("claude")) return { out: 5, cacheRead: 0.1, cacheWrite: 1.25 };
  if (m.includes("gpt-6.3") || m.includes("gpt-6-3")) return { out: 5, cacheRead: 0.05, cacheWrite: 1.0 };
  if (m.includes("gemini")) return { out: 4, cacheRead: 0.1, cacheWrite: 1.0 };
  if (m.includes("deepseek")) return { out: 2, cacheRead: 0.1, cacheWrite: 1.0 };
  return { out: 5, cacheRead: 0.1, cacheWrite: 1.0 };
}

/**
 * Calibrate a per-1M-token rate directly from a Magpie `/v1/magpie/usage` model row.
 * Guarantees that total estimated cost over that model's calls matches Magpie's reported `$`.
 */
export function calibrateRateFromMagpieModel(row) {
  if (!row || !(Number(row.cost) > 0)) return null;
  const cost = Number(row.cost);
  const inp = Number(row.input) || 0;
  const out = Number(row.output) || 0;
  const cr = Number(row.cache_read ?? row.cacheRead) || 0;
  const cw = Number(row.cache_write ?? row.cacheWrite) || 0;

  // Pure input / embedding model: exact 100% rate
  if (inp > 0 && out === 0 && cr === 0 && cw === 0) {
    return {
      inPerM: (cost * 1e6) / inp,
      outPerM: 0,
      cacheReadPerM: 0,
      cacheWritePerM: 0,
    };
  }

  const ratios = familyRatios(row.model || row.id);
  const eq = inp + ratios.out * out + ratios.cacheRead * cr + ratios.cacheWrite * cw;
  if (eq <= 0) return null;
  const inPerM = (cost * 1e6) / eq;
  return {
    inPerM,
    outPerM: inPerM * ratios.out,
    cacheReadPerM: inPerM * ratios.cacheRead,
    cacheWritePerM: inPerM * ratios.cacheWrite,
  };
}

export class PricingEngine {
  constructor(configDir) {
    this.filePath = configDir ? path.join(keyhubDataDir(configDir), "pricing-cache.json") : "";
    this.rates = new Map(); // normalized model/id -> { inPerM, outPerM, cacheReadPerM, cacheWritePerM }
    this.lastSyncAt = 0;
    this._syncPromise = null;
    this._loadCache();
  }

  _loadCache() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (parsed && typeof parsed.rates === "object") {
        for (const [k, v] of Object.entries(parsed.rates)) {
          if (v && typeof v.inPerM === "number") this.rates.set(k, v);
        }
      }
      this.lastSyncAt = Number(parsed?.syncedAt) || 0;
    } catch {
      // ignore corrupt cache
    }
  }

  _saveCache() {
    if (!this.filePath) return;
    try {
      ensureDir(path.dirname(this.filePath), 0o700);
      const obj = { syncedAt: this.lastSyncAt, rates: Object.fromEntries(this.rates) };
      fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
    } catch {
      // ignore write errors
    }
  }

  ingestMagpieUsage(usagePayload) {
    const models = Array.isArray(usagePayload?.models) ? usagePayload.models : [];
    let updated = 0;
    for (const m of models) {
      const rate = calibrateRateFromMagpieModel(m);
      if (!rate) continue;
      if (m.id) this.rates.set(normalizeModelKey(m.id), rate);
      if (m.model) this.rates.set(normalizeModelKey(m.model), rate);
      updated += 1;
    }
    if (updated > 0) {
      this.lastSyncAt = Date.now();
      this._saveCache();
    }
    return updated;
  }

  async syncFromMagpie(client, { period = "today", minIntervalMs = 5 * 60 * 1000 } = {}) {
    if (!client || typeof client.getUsage !== "function") return 0;
    if (this._syncPromise) return this._syncPromise;
    if (this.lastSyncAt > 0 && Date.now() - this.lastSyncAt < minIntervalMs) return 0;

    this._syncPromise = (async () => {
      try {
        const usage = await client.getUsage(period);
        return this.ingestMagpieUsage(usage);
      } catch {
        return 0;
      } finally {
        this._syncPromise = null;
      }
    })();
    return this._syncPromise;
  }

  getRate(model) {
    const full = normalizeModelKey(model);
    if (!full) return null;
    if (this.rates.has(full)) return this.rates.get(full);
    const bare = stripProviderPrefix(full);
    if (bare && this.rates.has(bare)) return this.rates.get(bare);
    for (const rule of BUILTIN_RULES) {
      if (rule.match.test(full) || (bare && rule.match.test(bare))) return rule.rate;
    }
    return null;
  }

  estimateCost(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = {}) {
    const rate = this.getRate(model);
    if (!rate) return 0;
    const usd =
      ((Number(input) || 0) * (rate.inPerM || 0) +
        (Number(output) || 0) * (rate.outPerM || 0) +
        (Number(cacheRead) || 0) * (rate.cacheReadPerM || 0) +
        (Number(cacheWrite) || 0) * (rate.cacheWritePerM || 0)) /
      1e6;
    return Number(usd.toFixed(6));
  }
}
