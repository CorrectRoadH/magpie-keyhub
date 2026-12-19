import http from "node:http";
import https from "node:https";

/**
 * Zero-dependency HTTP/HTTPS client for Magpie's Management API (/v1/magpie/admin/*)
 * and Native Issuer API (/v1/magpie/keys).
 *
 * Uses node:http / node:https directly (not fetch/undici) so no browser-like
 * Sec-Fetch-* or Origin headers are ever attached, matching Magpie's CSRF policy.
 */
export class MagpieError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = "MagpieError";
    this.status = status;
    this.body = body;
  }
}

export function rawRequest(urlStr, { method = "GET", headers = {}, body, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (err) {
      reject(new MagpieError(`Invalid URL: ${urlStr}`, 400, err.message));
      return;
    }

    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;
    const payload =
      body === undefined || body === null
        ? null
        : typeof body === "string"
          ? body
          : JSON.stringify(body);

    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders["Content-Type"]) {
      reqHeaders["Content-Type"] = "application/json";
    }
    if (payload !== null) {
      reqHeaders["Content-Length"] = Buffer.byteLength(payload);
    }

    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            // non-JSON response
          }
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            text,
            json,
          });
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on("error", (err) => {
      reject(new MagpieError(err.message || "Network error", 502, null));
    });

    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

export class MagpieClient {
  constructor({ baseUrl, adminKey }) {
    this.baseUrl = String(baseUrl || "").replace(/\/+$/, "");
    this.adminKey = String(adminKey || "").trim();
  }

  _requireBase() {
    if (!this.baseUrl) {
      throw new MagpieError("Magpie gateway URL is not configured", 400);
    }
  }

  _requireAdmin() {
    this._requireBase();
    if (!this.adminKey) {
      throw new MagpieError(
        "Magpie Admin Key is not configured. Open Settings to configure an Admin Gateway Key.",
        401,
      );
    }
  }

  async adminRequest(method, subPath, body) {
    this._requireAdmin();
    const url = `${this.baseUrl}/v1/magpie/admin${subPath}`;
    const res = await rawRequest(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.adminKey}`,
        Accept: "application/json",
      },
      body,
    });
    if (res.status < 200 || res.status >= 300) {
      const msg =
        res.json?.error?.message ||
        res.json?.error ||
        res.json?.message ||
        res.text ||
        `Magpie returned HTTP ${res.status}`;
      throw new MagpieError(String(msg), res.status, res.json || res.text);
    }
    return res.json;
  }

  async ping() {
    this._requireBase();
    const res = await rawRequest(`${this.baseUrl}/v1`, {
      method: "GET",
      headers: this.adminKey ? { Authorization: `Bearer ${this.adminKey}` } : {},
      timeoutMs: 4000,
    });
    return {
      ok: res.status >= 200 && res.status < 500,
      status: res.status,
      data: res.json,
    };
  }

  // ---- Gateway Keys ----

  async listKeys() {
    return this.adminRequest("GET", "/gateway-keys");
  }

  async listModels() {
    return this.adminRequest("GET", "/gateway-keys/models");
  }

  /**
   * Zero-auth loopback model & routing-group list via Magpie's public /v1/models endpoint.
   */
  async listPublicModels() {
    this._requireBase();
    const res = await rawRequest(`${this.baseUrl}/v1/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
      timeoutMs: 5000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new MagpieError(`Magpie /v1/models returned HTTP ${res.status}`, res.status, res.json || res.text);
    }
    return res.json;
  }

  async keyAction(action, payload) {
    return this.adminRequest("POST", `/gateway-keys/${encodeURIComponent(action)}`, payload);
  }

  async addKey({ name, readOnly = false, secret }) {
    const body = { name };
    if (readOnly) body.readOnly = true;
    if (secret) body.secret = secret;
    return this.keyAction("add-key", body);
  }

  async renameKey(keyId, name) {
    return this.keyAction("rename-key", { key: keyId, name });
  }

  async rotateKey(keyId, secret) {
    const body = { key: keyId };
    if (secret) body.secret = secret;
    return this.keyAction("rotate-key", body);
  }

  async setKeyEnabled(keyId, enabled) {
    return this.keyAction(enabled ? "on-key" : "off-key", { key: keyId });
  }

  async removeKey(keyId) {
    return this.keyAction("remove-key", { key: keyId });
  }

  async setKeyModels(keyId, models) {
    return this.keyAction("models-key", { key: keyId, models: models || [] });
  }

  async setKeyAliases(keyId, aliases) {
    return this.keyAction("aliases-key", { key: keyId, aliases: aliases || {} });
  }

  async setKeyAccounts(keyId, accounts) {
    return this.keyAction("accounts-key", { key: keyId, accounts: accounts || [] });
  }

  async setKeyLimit(keyId, limit, index) {
    const body = { key: keyId, limit: limit || null };
    if (index !== undefined && index !== null) body.index = index;
    return this.keyAction("limit-key", body);
  }

  async resetKeyLimit(keyId, index) {
    const body = { key: keyId };
    if (index !== undefined && index !== null) body.index = index;
    return this.keyAction("reset-limit-key", body);
  }

  async setKeyConcurrency(keyId, maxConcurrency) {
    return this.keyAction("concurrency-key", { key: keyId, maxConcurrency: Number(maxConcurrency) || 0 });
  }

  async setKeySessions(keyId, maxSessions) {
    return this.keyAction("sessions-key", { key: keyId, maxSessions: Number(maxSessions) || 0 });
  }

  async setKeyTier(keyId, serviceTier) {
    return this.keyAction("tier-key", { key: keyId, serviceTier: serviceTier || "" });
  }

  async setKeyIssuer(keyId, issues) {
    return this.keyAction("issuer-key", { key: keyId, issues: Boolean(issues) });
  }

  // ---- Account Groups & Routing Groups ----

  async listAccountGroups() {
    return this.adminRequest("GET", "/account-groups");
  }

  async saveAccountGroup(group) {
    return this.adminRequest("POST", "/account-groups/save", group);
  }

  async removeAccountGroup(id) {
    return this.adminRequest("POST", "/account-groups/remove", { id });
  }

  async listRoutingGroups() {
    return this.adminRequest("GET", "/routing-groups");
  }

  async listProviders() {
    return this.adminRequest("GET", "/providers");
  }

  async getUsage(period = "today") {
    this._requireAdmin();
    const q = period ? `?period=${encodeURIComponent(period)}` : "";
    const res = await rawRequest(`${this.baseUrl}/v1/magpie/usage${q}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.adminKey}`,
        Accept: "application/json",
      },
      timeoutMs: 20000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new MagpieError(String(res.json?.error || res.text || `HTTP ${res.status}`), res.status, res.json);
    }
    return res.json;
  }

  // ---- Native Issuer API (/v1/magpie/keys) ----

  async issueChildKey(parentSecret, { name, ttl, models, accounts, cost, tokens, readOnly }) {
    this._requireBase();
    const headers = { Accept: "application/json" };
    if (parentSecret) {
      headers.Authorization = `Bearer ${parentSecret}`;
    }
    const payload = {
      name: name || "",
      ttl: ttl || "24h",
    };
    if (models && models.length) payload.models = models;
    if (accounts && accounts.length) payload.accounts = accounts;
    if (Number(cost) > 0) payload.cost = Number(cost);
    if (Number(tokens) > 0) payload.tokens = Number(tokens);
    if (readOnly) payload.readOnly = true;

    const res = await rawRequest(`${this.baseUrl}/v1/magpie/keys`, {
      method: "POST",
      headers,
      body: payload,
    });
    if (res.status < 200 || res.status >= 300) {
      const msg =
        res.json?.error?.message ||
        res.json?.error ||
        res.text ||
        `Failed to issue child key (HTTP ${res.status})`;
      throw new MagpieError(String(msg), res.status, res.json || res.text);
    }
    return res.json;
  }

  async listIssuedKeys(parentSecret) {
    this._requireBase();
    const headers = { Accept: "application/json" };
    if (parentSecret) {
      headers.Authorization = `Bearer ${parentSecret}`;
    }
    const res = await rawRequest(`${this.baseUrl}/v1/magpie/keys`, {
      method: "GET",
      headers,
    });
    if (res.status < 200 || res.status >= 300) {
      const msg =
        res.json?.error?.message ||
        res.json?.error ||
        res.text ||
        `Failed to list issued keys (HTTP ${res.status})`;
      throw new MagpieError(String(msg), res.status, res.json || res.text);
    }
    return res.json;
  }

  async revokeIssuedKey(parentSecret, childKeyId) {
    this._requireBase();
    const headers = { Accept: "application/json" };
    if (parentSecret) {
      headers.Authorization = `Bearer ${parentSecret}`;
    }
    const res = await rawRequest(`${this.baseUrl}/v1/magpie/keys/${encodeURIComponent(childKeyId)}`, {
      method: "DELETE",
      headers,
    });
    if (res.status < 200 || res.status >= 300) {
      const msg =
        res.json?.error?.message ||
        res.json?.error ||
        res.text ||
        `Failed to revoke issued key (HTTP ${res.status})`;
      throw new MagpieError(String(msg), res.status, res.json || res.text);
    }
    return res.json;
  }
}
