import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "magpie-keyhub-v3-test-"));
}

export function fixture(t) {
  const dir = mkTmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "caller-keys.json"), JSON.stringify([
    { id: "k_admin", admin: "local", secret: "sk-magpie-admin-test" },
    { id: "k_existing", name: "existing-prod", secret: "sk-magpie-existing" },
  ]));
  return dir;
}

// This server stands in for Magpie itself.
export async function fakeMagpie(t) {
  const keys = [
    { id: "admin", admin: "any", name: "internal-admin" },
    { id: "readonly", readOnly: true, name: "internal-stats" },
    { id: "browser", browser: true, name: "internal-browser" },
    { id: "library", library: "any", name: "internal-library" },
    { id: "k_existing", name: "existing-prod", masked: "masked-value", models: [], accounts: ["private-account"] },
  ];
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://localhost");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    requests.push({ pathname, body });
    const send = (data, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== "Bearer sk-magpie-admin-test" || req.headers.origin || req.headers["sec-fetch-mode"]) {
      return send({ error: "unauthorized" }, 401);
    }
    if (pathname === "/v1/magpie/usage") {
      if (searchParams.get("period") === "all") return send({ error: "not available" }, 503);
      if (searchParams.get("callerKey")) {
        return send({
          bucket: "day",
          series: [{ label: "Dec 1", time: "2026-12-01T00:00:00Z", calls: 2, cost: 0.5, input: 10 }, { label: "Dec 2", time: "2026-12-02T00:00:00Z", calls: 12, cost: 1, output: 20 }],
          models: [{ model: "openai/small", calls: 10, cost: 0.1 }, { model: "openai/large", calls: 4, cost: 1.4 }],
          agents: [{ last: "2026-12-01T09:00:00Z" }, { last: "2026-12-02T09:00:00Z" }],
        });
      }
      return send({ callerKeys: [
        { callerKeyId: "k_existing", calls: 12, cost: 1.25, input: 1000, output: 200, cache_read: 500 },
        { callerKeyId: "k_existing", calls: 2, cost: 0.25, cacheWrite: 100 },
        { callerKeyId: "admin", calls: 45, cost: 500 },
      ] });
    }
    const base = "/v1/magpie/admin/gateway-keys";
    if (req.method === "GET" && pathname === base) return send({ keys });
    if (req.method === "GET" && pathname === base + "/models") return send({
      models: [{ id: "group/fast", name: "Fast", group: true }],
      accounts: [{ id: "openai/team", name: "Team account", providerName: "OpenAI", key: "sk-magpie-never-shown" }],
    });
    if (req.method === "GET" && pathname === base + "/account-windows") return send({ windows: [{ account: "openai/team", window: "5h", user: "Team account" }] });
    if (req.method !== "POST" || !pathname.startsWith(base + "/")) return send({}, 404);
    const action = pathname.slice(base.length + 1);
    if (action === "add-key") {
      const id = "k_new_" + keys.length;
      keys.push({ id, name: body.name, off: false });
      return send({ keys, secret: "sk-magpie-" + id });
    }
    const key = keys.find((k) => k.id === body.key);
    if (!key) return send({ error: "key not found" }, 404);
    switch (action) {
      case "rotate-key": return send({ keys, secret: "sk-magpie-rotated" });
      case "models-key":
        if (body.models.includes("invalid-model")) return send({ error: "invalid model" }, 400);
        key.models = body.models;
        break;
      case "aliases-key": key.aliases = body.aliases; break;
      case "accounts-key": key.accounts = body.accounts; break;
      case "limit-key": {
        const limits = [key.limit, ...(key.moreLimits || [])].filter(Boolean);
        if (body.index === undefined) limits.splice(0, limits.length, ...(body.limit ? [body.limit] : []));
        else if (body.index > limits.length || body.index > 4) return send({ error: "no such limit" }, 400);
        else limits.splice(body.index, 1, ...(body.limit ? [body.limit] : []));
        [key.limit, ...key.moreLimits] = limits;
        break;
      }
      case "rename-key": key.name = body.name; break;
      case "concurrency-key": key.maxConcurrency = body.maxConcurrency; break;
      case "sessions-key": key.maxSessions = body.maxSessions; break;
      case "off-key": key.off = true; break;
      case "on-key": key.off = false; break;
      case "remove-key": keys.splice(keys.indexOf(key), 1); break;
      default: return send({}, 404);
    }
    send({ keys });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { keys, requests, url: "http://127.0.0.1:" + server.address().port };
}
