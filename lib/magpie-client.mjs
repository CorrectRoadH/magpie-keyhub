import http from "node:http";
import https from "node:https";

// Magpie's administration API accepts non-browser
// requests, so use Node's HTTP client without browser origin/fetch headers.
export class MagpieClient {
  constructor({ baseUrl, adminKey }) {
    this.baseUrl = baseUrl;
    this.adminKey = adminKey;
  }

  async request(path, { body, timeout = 20_000 } = {}) {
    if (!this.adminKey) {
      throw new Error("Set MAGPIE_ADMIN_KEY or enable a local Admin Gateway Key in Magpie.");
    }
    const url = new URL(this.baseUrl + "/v1/magpie/" + path);
    const transport = url.protocol === "https:" ? https : http;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers = { Authorization: "Bearer " + this.adminKey, Accept: "application/json" };
    if (payload !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    const response = await new Promise((resolve, reject) => {
      const req = transport.request(url, {
        method: payload === undefined ? "GET" : "POST",
        headers,
        timeout,
      }, resolve);
      req.on("timeout", () => req.destroy(new Error("Magpie request timed out")));
      req.on("error", reject);
      req.end(payload);
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    let result;
    try {
      result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new Error(`Expected JSON from Magpie (HTTP ${response.statusCode}). Check the gateway URL.`);
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      const message = result?.error?.message || result?.error || result?.message;
      throw new Error(typeof message === "string" ? message : "Magpie returned HTTP " + response.statusCode);
    }
    return result;
  }

  listKeys() {
    return this.request("admin/gateway-keys");
  }

  listModels() {
    return this.request("admin/gateway-keys/models");
  }

  listAccountWindows() {
    return this.request("admin/gateway-keys/account-windows");
  }

  getKeyUsage(key, period) {
    const query = new URLSearchParams({ period, callerKey: key });
    return this.request("usage?" + query, { timeout: 90_000 });
  }

  getUsage(period) {
    // Magpie may need to aggregate a cold history before it sends any bytes.
    return this.request("usage?period=" + encodeURIComponent(period), { timeout: 90_000 });
  }

  keyAction(action, body) {
    return this.request("admin/gateway-keys/" + action, { body });
  }

  addKey({ name }) {
    return this.keyAction("add-key", { name });
  }

  renameKey(key, name) {
    return this.keyAction("rename-key", { key, name });
  }

  rotateKey(key) {
    return this.keyAction("rotate-key", { key });
  }

  setKeyEnabled(key, enabled) {
    return this.keyAction(enabled ? "on-key" : "off-key", { key });
  }

  removeKey(key) {
    return this.keyAction("remove-key", { key });
  }

  // Without an index Magpie replaces every limit of the key.
  setLimit(key, index, limit) {
    return this.keyAction("limit-key", { key, index, limit });
  }

  // A new key has no settings, so empty template fields need no request.
  applyTemplate(key, { models, aliases, accounts, maxConcurrency, maxSessions, budget }) {
    return this.applyPolicy(key, {
      models: models.length ? models : undefined,
      aliases: Object.keys(aliases).length ? aliases : undefined,
      accounts: accounts.length ? accounts : undefined,
      maxConcurrency: maxConcurrency || undefined,
      maxSessions: maxSessions || undefined,
      budget: budget || undefined,
    });
  }

  // undefined leaves a setting alone. An empty value, 0 or a null budget clears it.
  // Models go first: Magpie checks that an alias names an allowed model.
  async applyPolicy(key, { models, aliases, accounts, maxConcurrency, maxSessions, budget }) {
    if (models !== undefined) await this.keyAction("models-key", { key, models });
    if (aliases !== undefined) await this.keyAction("aliases-key", { key, aliases });
    if (accounts !== undefined) await this.keyAction("accounts-key", { key, accounts });
    if (maxConcurrency !== undefined) await this.keyAction("concurrency-key", { key, maxConcurrency });
    if (maxSessions !== undefined) await this.keyAction("sessions-key", { key, maxSessions });
    if (budget === undefined) return;
    if (budget === null) return void await this.keyAction("limit-key", { key });
    const limit = { period: budget.period };
    if (budget.cost) limit.cost = budget.cost;
    if (budget.tokens) limit.tokens = budget.tokens;
    await this.keyAction("limit-key", { key, limit });
  }
}
