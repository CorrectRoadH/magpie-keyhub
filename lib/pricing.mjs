import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDir, keyhubDataDir } from "./config.mjs";

/**
 * Zero-dependency pricing engine that directly reuses Magpie's own synced model catalog
 * (`<cache>/magpie/models.json`, kept fresh by `magpie sync`) — no hardcoded price tables!
 *
 * When Magpie runs remotely (so `models.json` is not on the local filesystem) or a custom
 * model is absent from the catalog, falls back to calibrating rates from Magpie's own
 * `/v1/magpie/usage` endpoint.
 */

// Canonical first-party providers checked first when a model is referenced without a
// catalog-matching provider prefix (e.g. `codex/gpt-6.3-astra` -> `openai/gpt-6.3-astra`).
const PREFERRED_CATALOG_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "google-vertex",
  "deepseek",
  "xai",
  "mistral",
  "alibaba",
  "moonshotai",
  "zhipuai",
  "openrouter",
];

export function normalizeModelKey(model) {
  return String(model || "").trim().toLowerCase();
}

export function stripProviderPrefix(model) {
  const s = normalizeModelKey(model);
  const idx = s.indexOf("/");
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function resolveMagpieCatalogPaths(configDir) {
  const home = os.homedir();
  const candidates = [];
  if (process.env.MAGPIE_MODELS_CATALOG) candidates.push(process.env.MAGPIE_MODELS_CATALOG);
  if (process.env.XDG_CACHE_HOME) {
    candidates.push(path.join(process.env.XDG_CACHE_HOME, "magpie", "models.json"));
  }
  if (configDir) {
    // Container layout: XDG_CONFIG_HOME=/config -> configDir=/config/magpie, cache=/config/cache/magpie/models.json
    candidates.push(path.resolve(configDir, "..", "cache", "magpie", "models.json"));
    candidates.push(path.resolve(configDir, "models.json"));
  }
  if (process.platform === "darwin") {
    candidates.push(path.join(home, "Library", "Caches", "magpie", "models.json"));
  } else if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "magpie", "models.json"));
  }
  candidates.push(path.join(home, ".cache", "magpie", "models.json"));
  return [...new Set(candidates)];
}

function parseCatalogCost(cost) {
  if (!cost || typeof cost !== "object") return null;
  const inPerM = Number(cost.input) || 0;
  const outPerM = Number(cost.output) || 0;
  const cacheReadPerM = Number(cost.cache_read ?? cost.cacheRead) || 0;
  const cacheWritePerM = Number(cost.cache_write ?? cost.cacheWrite) || 0;
  if (inPerM <= 0 && outPerM <= 0 && cacheReadPerM <= 0 && cacheWritePerM <= 0) return null;

  const tiers = [];
  if (Array.isArray(cost.tiers)) {
    for (const t of cost.tiers) {
      const size = Number(t?.tier?.size ?? t?.size) || 0;
      if (size > 0 && (Number(t.input) > 0 || Number(t.output) > 0)) {
        tiers.push({
          minContext: size,
          inPerM: Number(t.input) || inPerM,
          outPerM: Number(t.output) || outPerM,
          cacheReadPerM: Number(t.cache_read ?? t.cacheRead) || cacheReadPerM,
          cacheWritePerM: Number(t.cache_write ?? t.cacheWrite) || cacheWritePerM,
        });
      }
    }
    tiers.sort((a, b) => a.minContext - b.minContext);
  } else if (cost.context_over_200k && typeof cost.context_over_200k === "object") {
    const t = cost.context_over_200k;
    tiers.push({
      minContext: 200000,
      inPerM: Number(t.input) || inPerM,
      outPerM: Number(t.output) || outPerM,
      cacheReadPerM: Number(t.cache_read ?? t.cacheRead) || cacheReadPerM,
      cacheWritePerM: Number(t.cache_write ?? t.cacheWrite) || cacheWritePerM,
    });
  }

  return { inPerM, outPerM, cacheReadPerM, cacheWritePerM, tiers };
}

/**
 * Fallback rate calibration from a Magpie `/v1/magpie/usage` model row (used only when
 * Magpie's local `models.json` catalog is unavailable or lacks a custom model).
 */
export function calibrateRateFromMagpieModel(row) {
  if (!row || !(Number(row.cost) > 0)) return null;
  const cost = Number(row.cost);
  const inp = Number(row.input) || 0;
  const out = Number(row.output) || 0;
  const cr = Number(row.cache_read ?? row.cacheRead) || 0;
  const cw = Number(row.cache_write ?? row.cacheWrite) || 0;

  if (inp > 0 && out === 0 && cr === 0 && cw === 0) {
    return { inPerM: (cost * 1e6) / inp, outPerM: 0, cacheReadPerM: 0, cacheWritePerM: 0, tiers: [] };
  }
  const eq = inp + 5 * out + 0.1 * cr + 1.25 * cw;
  if (eq <= 0) return null;
  const inPerM = (cost * 1e6) / eq;
  return { inPerM, outPerM: inPerM * 5, cacheReadPerM: inPerM * 0.1, cacheWritePerM: inPerM * 1.25, tiers: [] };
}

export class PricingEngine {
  constructor(configDir, { catalogPaths } = {}) {
    this.configDir = configDir || "";
    this.catalogPaths = catalogPaths || resolveMagpieCatalogPaths(configDir);
    this.cacheFile = configDir ? path.join(keyhubDataDir(configDir), "pricing-cache.json") : "";

    this.catalogExact = new Map(); // "provider/model" -> rate (from Magpie models.json)
    this.catalogBare = new Map(); // "model" -> rate (from Magpie models.json, preferred providers win)
    this.catalogPath = "";
    this.catalogMtime = 0;

    this.usageRates = new Map(); // fallback calibrated rates from /v1/magpie/usage
    this.lastSyncAt = 0;
    this._syncPromise = null;

    this._loadCatalog();
    this._loadUsageCache();
  }

  _loadCatalog() {
    let foundPath = "";
    let mtime = 0;
    for (const p of this.catalogPaths) {
      try {
        if (fs.existsSync(p)) {
          const st = fs.statSync(p);
          if (st.isFile() && st.size > 2) {
            foundPath = p;
            mtime = st.mtimeMs;
            break;
          }
        }
      } catch {
        // ignore unreadable path
      }
    }
    if (!foundPath) return false;
    if (foundPath === this.catalogPath && mtime === this.catalogMtime) return true;

    try {
      const raw = JSON.parse(fs.readFileSync(foundPath, "utf8"));
      if (!raw || typeof raw !== "object") return false;

      const exact = new Map();
      const bare = new Map();
      const bareRank = new Map();

      const rankOf = (pid) => {
        const idx = PREFERRED_CATALOG_PROVIDERS.indexOf(pid);
        return idx >= 0 ? idx : 999;
      };

      for (const [provKey, provObj] of Object.entries(raw)) {
        const pid = normalizeModelKey(provKey);
        const models = provObj?.models;
        if (!models || typeof models !== "object") continue;
        const rank = rankOf(pid);

        for (const [mKey, mObj] of Object.entries(models)) {
          const rate = parseCatalogCost(mObj?.cost);
          if (!rate) continue;
          const mid = normalizeModelKey(mKey);
          exact.set(`${pid}/${mid}`, rate);
          const prevRank = bareRank.has(mid) ? bareRank.get(mid) : 1000;
          if (rank < prevRank) {
            bare.set(mid, rate);
            bareRank.set(mid, rank);
          }
        }
      }

      this.catalogExact = exact;
      this.catalogBare = bare;
      this.catalogPath = foundPath;
      this.catalogMtime = mtime;
      return true;
    } catch {
      return false;
    }
  }

  _loadUsageCache() {
    if (!this.cacheFile || !fs.existsSync(this.cacheFile)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.cacheFile, "utf8"));
      if (parsed && typeof parsed.rates === "object") {
        for (const [k, v] of Object.entries(parsed.rates)) {
          if (v && typeof v.inPerM === "number") this.usageRates.set(k, v);
        }
      }
      this.lastSyncAt = Number(parsed?.syncedAt) || 0;
    } catch {
      // ignore corrupt cache
    }
  }

  _saveUsageCache() {
    if (!this.cacheFile) return;
    try {
      ensureDir(path.dirname(this.cacheFile), 0o700);
      const obj = { syncedAt: this.lastSyncAt, rates: Object.fromEntries(this.usageRates) };
      fs.writeFileSync(this.cacheFile, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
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
      if (m.id) this.usageRates.set(normalizeModelKey(m.id), rate);
      if (m.model) this.usageRates.set(normalizeModelKey(m.model), rate);
      updated += 1;
    }
    if (updated > 0) {
      this.lastSyncAt = Date.now();
      this._saveUsageCache();
    }
    return updated;
  }

  async syncFromMagpie(client, { period = "today", minIntervalMs = 5 * 60 * 1000 } = {}) {
    // Always hot-reload Magpie's local models.json if `magpie sync` updated it
    this._loadCatalog();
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
    const bare = stripProviderPrefix(full);

    // 1. Primary source: Magpie's own models.json catalog (exact provider/model, then canonical bare model)
    if (this.catalogExact.has(full)) return this.catalogExact.get(full);
    if (bare && this.catalogBare.has(bare)) return this.catalogBare.get(bare);

    // 2. Fallback: rates calibrated from Magpie /v1/magpie/usage (for remote Magpie or custom models)
    if (this.usageRates.has(full)) return this.usageRates.get(full);
    if (bare && this.usageRates.has(bare)) return this.usageRates.get(bare);
    return null;
  }

  estimateCost(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = {}) {
    const baseRate = this.getRate(model);
    if (!baseRate) return 0;

    const inp = Number(input) || 0;
    const out = Number(output) || 0;
    const cr = Number(cacheRead) || 0;
    const cw = Number(cacheWrite) || 0;
    const totalCtx = inp + cr + cw;

    let rate = baseRate;
    if (Array.isArray(baseRate.tiers) && baseRate.tiers.length > 0) {
      for (const tier of baseRate.tiers) {
        if (totalCtx > tier.minContext) rate = tier;
      }
    }

    const usd =
      (inp * (rate.inPerM || 0) +
        out * (rate.outPerM || 0) +
        cr * (rate.cacheReadPerM || 0) +
        cw * (rate.cacheWritePerM || 0)) /
      1e6;
    return Number(usd.toFixed(6));
  }
}
