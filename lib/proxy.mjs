import http from "node:http";
import https from "node:https";
import { modelAllowedByList, resolveKeyChain } from "./tree.mjs";

/**
 * Zero-copy loopback streaming proxy for /v1/* and /v1beta/* requests.
 *
 * Flow:
 *   Client (Bearer kh_...) -> KeyHub validates Virtual Key Tree (active, expiry, model allowlist,
 *   hierarchical ancestor budgets, concurrency) -> swaps auth header to the Root's single Magpie
 *   Gateway Key (e.g. "keyhub") -> streams directly to Magpie loopback without altering messages
 *   or session headers (preserving sticky-session KV Cache) -> records tokens to KeyHub's immutable
 *   ledger.jsonl.
 */

const activeInFlight = new Map(); // keyId -> count

export function stripProxyPrefix(pathname) {
  const p = String(pathname || "");
  if (p === "/kh/v1" || p.startsWith("/kh/v1/") || p.startsWith("/kh/v1beta/")) {
    return p.slice(3);
  }
  return p;
}

export function isInferencePath(pathname) {
  const p = stripProxyPrefix(pathname);
  return (
    (p.startsWith("/v1/") || p === "/v1" || p.startsWith("/v1beta/")) &&
    !p.startsWith("/v1/magpie/admin")
  );
}

function extractCallerSecret(req) {
  const auth = req.headers.authorization || "";
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  if (req.headers["x-api-key"]) return String(req.headers["x-api-key"]).trim();
  if (req.headers["x-goog-api-key"]) return String(req.headers["x-goog-api-key"]).trim();
  try {
    const u = new URL(req.url || "/", "http://localhost");
    const qk = u.searchParams.get("key");
    if (qk) return qk.trim();
  } catch {
    // ignore
  }
  return "";
}

function writeOpenAIError(res, status, code, message) {
  const body = JSON.stringify({
    error: { message, type: status === 429 ? "rate_limit_error" : "authentication_error", code },
  });
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Parse token usage from either a JSON completion body or streamed SSE chunks.
 */
export function extractUsageFromJson(obj) {
  if (!obj || typeof obj !== "object") return null;
  // OpenAI Chat Completions / Responses / Anthropic Messages
  const u = obj.usage || obj.response?.usage || obj.message?.usage;
  if (u && typeof u === "object") {
    const rawInput = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
    const output = Number(u.completion_tokens ?? u.output_tokens ?? 0);
    const openAICached = u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens;
    const isAnthropic = u.cache_read_input_tokens !== undefined || u.cache_creation_input_tokens !== undefined;
    const cacheRead = Number(openAICached ?? u.cache_read_input_tokens ?? 0);
    const cacheWrite = Number(u.cache_creation_input_tokens ?? 0);
    // OpenAI prompt_tokens / input_tokens INCLUDES cached_tokens; Anthropic input_tokens is already uncached.
    const input = !isAnthropic && openAICached !== undefined ? Math.max(0, rawInput - cacheRead) : rawInput;
    if (input || output || cacheRead || cacheWrite) {
      return { input, output, cacheRead, cacheWrite };
    }
  }
  // Gemini generateContent usageMetadata (promptTokenCount includes cachedContentTokenCount)
  if (obj.usageMetadata && typeof obj.usageMetadata === "object") {
    const m = obj.usageMetadata;
    const rawInput = Number(m.promptTokenCount || 0);
    const cacheRead = Number(m.cachedContentTokenCount || 0);
    return {
      input: Math.max(0, rawInput - cacheRead),
      output: Number(m.candidatesTokenCount || 0),
      cacheRead,
      cacheWrite: 0,
    };
  }
  return null;
}

export async function handleInferenceProxy(req, res, { treeStore, ledger, pricing, resolveUpstream, resolveRootSecret }) {
  const startedAt = Date.now();
  const secret = extractCallerSecret(req);
  if (!secret) {
    return writeOpenAIError(res, 401, "api_key_required", "Missing API key. Pass Authorization: Bearer kh_...");
  }

  const found = treeStore.findKeyBySecret(secret);
  if (!found) {
    return writeOpenAIError(res, 401, "invalid_api_key", "Unknown or revoked KeyHub virtual key");
  }

  const { key, data } = found;
  const chain = resolveKeyChain(key, data);

  if (chain.disabledBy) {
    return writeOpenAIError(res, 401, "key_disabled", `Key refused: ${chain.disabledBy}`);
  }
  if (!chain.root) {
    return writeOpenAIError(res, 503, "no_upstream_root", "No upstream Magpie Root Key is linked to this virtual key");
  }

  const rootSecret = resolveRootSecret(chain.root);
  if (!rootSecret) {
    return writeOpenAIError(
      res,
      503,
      "root_secret_unavailable",
      `Upstream Magpie key "${chain.root.magpieKeyName}" secret is unavailable`,
    );
  }

  // Hierarchical budget check (leaf key -> parent groups -> root)
  const budgetRes = ledger.checkBudgets(key, chain.ancestors, chain.root, new Date(), pricing);
  if (!budgetRes.ok) {
    return writeOpenAIError(
      res,
      429,
      "budget_exceeded",
      `Budget exceeded on ${budgetRes.nodeKind} "${budgetRes.nodeName}" (${budgetRes.used}/${budgetRes.limit} ${budgetRes.unit} per ${budgetRes.period})`,
    );
  }

  // Concurrency check
  const maxConc = chain.effectivePolicy.maxConcurrency;
  const curConc = activeInFlight.get(key.id) || 0;
  if (maxConc > 0 && curConc >= maxConc) {
    return writeOpenAIError(res, 429, "concurrency_limit", `Key "${key.name}" reached max concurrency (${maxConc})`);
  }

  // Buffer request body ONLY when POST/PUT/PATCH so we can check model allowlist / alias without touching messages
  let bodyBuf = null;
  let requestedModel = "";
  let effectiveModel = "";

  if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    bodyBuf = Buffer.concat(chunks);

    const ct = String(req.headers["content-type"] || "").toLowerCase();
    if (bodyBuf.length > 0 && ct.includes("application/json")) {
      try {
        const parsed = JSON.parse(bodyBuf.toString("utf8"));
        if (parsed && typeof parsed.model === "string") {
          requestedModel = parsed.model.trim();
          const aliased = chain.effectivePolicy.aliases[requestedModel];
          effectiveModel = aliased || requestedModel;

          if (!modelAllowedByList(effectiveModel, chain.effectivePolicy.models)) {
            return writeOpenAIError(
              res,
              403,
              "model_not_allowed",
              `Key "${key.name}" is not allowed to use model "${requestedModel}"`,
            );
          }

          // Only re-serialize if an alias actually rewrote the model name
          if (aliased && aliased !== requestedModel) {
            parsed.model = aliased;
            bodyBuf = Buffer.from(JSON.stringify(parsed), "utf8");
          }
        }
      } catch {
        // non-JSON or malformed; pass straight through to Magpie
      }
    }
  }

  const upstreamBase = resolveUpstream().replace(/\/+$/, "");
  const rawUrl = new URL(req.url || "/v1", upstreamBase);
  rawUrl.pathname = stripProxyPrefix(rawUrl.pathname);
  const upstreamUrl = rawUrl;
  const hadQueryKey = upstreamUrl.searchParams.has("key");
  if (hadQueryKey) upstreamUrl.searchParams.delete("key");
  const isHttps = upstreamUrl.protocol === "https:";
  const transport = isHttps ? https : http;

  const outHeaders = { ...req.headers };
  delete outHeaders.host;
  delete outHeaders["content-length"];
  delete outHeaders["x-api-key"];
  delete outHeaders["x-goog-api-key"];
  outHeaders.authorization = `Bearer ${rootSecret}`;
  if (req.headers["x-api-key"]) outHeaders["x-api-key"] = rootSecret;
  if (req.headers["x-goog-api-key"] || hadQueryKey) outHeaders["x-goog-api-key"] = rootSecret;
  // Pass through client identity for Magpie logs without leaking secret
  outHeaders["x-keyhub-key"] = key.name;
  if (bodyBuf !== null) {
    outHeaders["content-length"] = String(bodyBuf.length);
  }

  activeInFlight.set(key.id, curConc + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (activeInFlight.get(key.id) || 1) - 1;
    if (n <= 0) activeInFlight.delete(key.id);
    else activeInFlight.set(key.id, n);
  };

  await new Promise((resolve) => {
    const upReq = transport.request(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (isHttps ? 443 : 80),
        path: upstreamUrl.pathname + upstreamUrl.search,
        method: req.method,
        headers: outHeaders,
      },
      (upRes) => {
        const respHeaders = { ...upRes.headers };
        res.writeHead(upRes.statusCode || 502, respHeaders);

        const isSSE = String(upRes.headers["content-type"] || "").toLowerCase().includes("text/event-stream");
        const isJSON = String(upRes.headers["content-type"] || "").toLowerCase().includes("application/json");
        let capturedUsage = null;
        let sseTail = "";
        const jsonChunks = isJSON ? [] : null;
        let jsonSize = 0;

        upRes.on("data", (chunk) => {
          res.write(chunk);
          if (isSSE) {
            sseTail += chunk.toString("utf8");
            // Keep tail bounded and parse data: lines for usage
            const lines = sseTail.split("\n");
            sseTail = lines.pop() || "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === "[DONE]" || payload[0] !== "{") continue;
              if (!payload.includes("usage")) continue;
              try {
                const u = extractUsageFromJson(JSON.parse(payload));
                if (u) capturedUsage = u;
              } catch {
                // ignore
              }
            }
          } else if (jsonChunks && jsonSize < 2 * 1024 * 1024) {
            jsonChunks.push(chunk);
            jsonSize += chunk.length;
          }
        });

        upRes.on("end", () => {
          res.end();
          release();
          if (jsonChunks && jsonChunks.length) {
            try {
              capturedUsage = extractUsageFromJson(JSON.parse(Buffer.concat(jsonChunks).toString("utf8")));
            } catch {
              // ignore
            }
          }
          // Record immutable ledger entry (skip /v1/models health probes unless error)
          const p = upstreamUrl.pathname;
          if (req.method === "POST" || (upRes.statusCode || 200) >= 400) {
            const finalModel = effectiveModel || requestedModel;
            const usage = {
              input: capturedUsage?.input || 0,
              output: capturedUsage?.output || 0,
              cacheRead: capturedUsage?.cacheRead || 0,
              cacheWrite: capturedUsage?.cacheWrite || 0,
            };
            const estimatedCost = pricing ? pricing.estimateCost(finalModel, usage) : 0;
            ledger.append({
              keyId: key.id,
              keyName: key.name,
              rootId: chain.root.id,
              groupIds: chain.ancestors.map((g) => g.id),
              groupPath: chain.groupPath,
              owner: key.owner || chain.ancestors.find((g) => g.owner)?.owner || "",
              purpose: key.purpose || chain.ancestors.find((g) => g.purpose)?.purpose || "",
              model: finalModel,
              requestedModel,
              path: p,
              ...usage,
              cost: estimatedCost,
              ms: Date.now() - startedAt,
              status: upRes.statusCode || 200,
            });
          }
          resolve();
        });

        upRes.on("error", () => {
          release();
          if (!res.writableEnded) res.end();
          resolve();
        });
      },
    );

    upReq.on("error", (err) => {
      release();
      if (!res.headersSent) {
        writeOpenAIError(res, 502, "upstream_error", `Upstream Magpie error: ${err.message}`);
      } else if (!res.writableEnded) {
        res.end();
      }
      resolve();
    });

    if (bodyBuf !== null) upReq.write(bodyBuf);
    upReq.end();
  });
}
