import http from "node:http";
import https from "node:https";

// Only the CLI talks to Magpie. Its administration API accepts non-browser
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

  rotateKey(key) {
    return this.keyAction("rotate-key", { key });
  }

  setKeyEnabled(key, enabled) {
    return this.keyAction(enabled ? "on-key" : "off-key", { key });
  }

  removeKey(key) {
    return this.keyAction("remove-key", { key });
  }

  async applyTemplate(key, defaults) {
    const { models, aliases, accounts, maxConcurrency, maxSessions, budget } = defaults;
    if (models.length) await this.keyAction("models-key", { key, models });
    if (Object.keys(aliases).length) await this.keyAction("aliases-key", { key, aliases });
    if (accounts.length) await this.keyAction("accounts-key", { key, accounts });
    if (maxConcurrency) await this.keyAction("concurrency-key", { key, maxConcurrency });
    if (maxSessions) await this.keyAction("sessions-key", { key, maxSessions });
    if (budget) {
      const limit = { period: budget.period };
      if (budget.cost) limit.cost = budget.cost;
      if (budget.tokens) limit.tokens = budget.tokens;
      await this.keyAction("limit-key", { key, limit });
    }
  }
}
