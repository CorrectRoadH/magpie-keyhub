import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 3517;

/**
 * Resolve Magpie's config directory following Magpie's own precedence:
 * 1. Explicit configDir argument or MAGPIE_CONFIG_DIR env
 * 2. Current working directory (Magpie's Bun plugin host launches with settings.Dir() as cwd)
 * 3. $XDG_CONFIG_HOME/magpie or ~/.config/magpie
 */
export function resolveMagpieConfigDir(explicitDir, packageRoot) {
  if (explicitDir && String(explicitDir).trim()) {
    return path.resolve(String(explicitDir).trim());
  }
  if (process.env.MAGPIE_CONFIG_DIR && process.env.MAGPIE_CONFIG_DIR.trim()) {
    return path.resolve(process.env.MAGPIE_CONFIG_DIR.trim());
  }
  try {
    const cwd = process.cwd();
    const resolvedRoot = packageRoot ? path.resolve(packageRoot) : "";
    if (
      cwd !== resolvedRoot &&
      (fs.existsSync(path.join(cwd, "usage.jsonl")) ||
        fs.existsSync(path.join(cwd, "plugins.json")) ||
        fs.existsSync(path.join(cwd, "providers.json")) ||
        fs.existsSync(path.join(cwd, "gateway-keys.json")))
    ) {
      return cwd;
    }
  } catch {
    // ignore cwd probe errors
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && path.isAbsolute(xdg)) {
    return path.join(xdg, "magpie");
  }
  return path.join(os.homedir(), ".config", "magpie");
}

/**
 * Resolve candidate Magpie gateway base URLs.
 * Priority: explicit option -> MAGPIE_GATEWAY -> GATEWAY -> MAGPIE_ADDR -> http://127.0.0.1:3425
 */
export function resolveGatewayCandidates(optionGateway) {
  const out = [];
  const push = (val) => {
    const text = String(val || "").trim().replace(/\/+$/, "");
    if (text && /^https?:\/\//i.test(text) && !out.includes(text)) {
      out.push(text);
    }
  };
  push(optionGateway);
  push(process.env.MAGPIE_GATEWAY);
  push(process.env.GATEWAY);
  const addr = process.env.MAGPIE_ADDR;
  if (addr) {
    const normalized = String(addr)
      .trim()
      .replace(/^(0\.0\.0\.0|\[::\])(:|$)/, "127.0.0.1$2");
    if (/^(\[[0-9a-f:.]+\]|[\w.-]+):\d+$/i.test(normalized)) {
      push(`http://${normalized}`);
    }
  }
  push("http://127.0.0.1:3425");
  return out;
}

export function keyhubDataDir(configDir) {
  return path.join(configDir, "keyhub");
}

export function ensureDir(dir, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true, mode });
}

export function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return structuredClone(fallback);
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return structuredClone(fallback);
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

export function writeJsonAtomic(filePath, data, mode = 0o600) {
  ensureDir(path.dirname(filePath), 0o700);
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
  try {
    fs.chmodSync(tmp, mode);
  } catch {
    // ignore chmod failures on Windows/restricted FS
  }
  fs.renameSync(tmp, filePath);
}

/**
 * Persistent KeyHub settings stored inside <configDir>/keyhub/settings.json (0600).
 * Keeps adminKey & gatewayUrl configurable from the UI without modifying Magpie's core files.
 */
export class SettingsStore {
  constructor(configDir, defaults = {}) {
    this.filePath = path.join(keyhubDataDir(configDir), "settings.json");
    this.defaults = defaults;
  }

  read() {
    const saved = readJsonFile(this.filePath, {});
    return {
      gatewayUrl: saved.gatewayUrl || this.defaults.gatewayUrl || "",
      adminKey: saved.adminKey || this.defaults.adminKey || "",
      publicUrl: saved.publicUrl || this.defaults.publicUrl || "",
    };
  }

  update(patch) {
    const current = readJsonFile(this.filePath, {});
    const next = { ...current };
    if (patch.gatewayUrl !== undefined) {
      next.gatewayUrl = String(patch.gatewayUrl || "").trim().replace(/\/+$/, "");
    }
    if (patch.adminKey !== undefined && patch.adminKey !== "__KEEP__") {
      next.adminKey = String(patch.adminKey || "").trim();
    }
    if (patch.publicUrl !== undefined) {
      next.publicUrl = String(patch.publicUrl || "").trim().replace(/\/+$/, "");
    }
    writeJsonAtomic(this.filePath, next, 0o600);
    return this.read();
  }
}

/**
 * Local secret vault for Issuer parent keys (stored in <configDir>/keyhub/issuer-secrets.json, 0600).
 * Magpie only returns a newly created/rotated key secret once; keeping optional issuer secrets
 * server-side lets KeyHub issue short-lived child keys via POST /v1/magpie/keys without exposing
 * parent secrets to browser JavaScript.
 */
export class IssuerSecretStore {
  constructor(configDir) {
    this.filePath = path.join(keyhubDataDir(configDir), "issuer-secrets.json");
  }

  listIds() {
    const map = readJsonFile(this.filePath, {});
    return Object.keys(map).filter((id) => Boolean(map[id]));
  }

  get(keyId) {
    const map = readJsonFile(this.filePath, {});
    return map[keyId] || "";
  }

  set(keyId, secret) {
    const map = readJsonFile(this.filePath, {});
    if (!secret) {
      delete map[keyId];
    } else {
      map[keyId] = String(secret).trim();
    }
    writeJsonAtomic(this.filePath, map, 0o600);
  }

  remove(keyId) {
    const map = readJsonFile(this.filePath, {});
    if (keyId in map) {
      delete map[keyId];
      writeJsonAtomic(this.filePath, map, 0o600);
    }
  }
}

export function maskSecret(secret) {
  if (!secret || typeof secret !== "string") return "";
  if (secret.length <= 12) return "***";
  return `${secret.slice(0, 7)}...${secret.slice(-4)}`;
}

/**
 * Read Magpie's own caller-keys.json (read-only) inside configDir.
 * Used only server-side to reuse Magpie's existing Admin Gateway Key and Issuer Parent Keys
 * without requiring the user to duplicate credentials into a separate store.
 */
export function readMagpieCallerKeys(configDir) {
  if (!configDir) return [];
  const filePath = path.join(configDir, "caller-keys.json");
  const list = readJsonFile(filePath, []);
  return Array.isArray(list) ? list : [];
}

/**
 * List usable upstream Magpie Gateway Keys directly from local caller-keys.json
 * with zero Admin API auth (never exposes raw secrets).
 */
export function listLocalMagpieKeys(configDir) {
  return readMagpieCallerKeys(configDir)
    .filter((k) => k && k.id && !k.readOnly && !k.browser && !k.admin)
    .map((k) => ({
      id: k.id,
      name: k.name || k.id,
      masked: k.masked || maskSecret(k.secret || k.key || ""),
      off: Boolean(k.off),
    }));
}

/**
 * Auto-discover an enabled Admin Gateway Key from Magpie's own caller-keys.json.
 * Prefers admin="local" (loopback-only) then admin="any".
 */
export function discoverMagpieAdminKey(configDir) {
  const keys = readMagpieCallerKeys(configDir).filter(
    (k) => k && !k.off && typeof k.secret === "string" && k.secret.trim() && (k.admin === "local" || k.admin === "any"),
  );
  if (!keys.length) return null;
  const chosen = keys.find((k) => k.admin === "local") || keys[0];
  return {
    id: chosen.id || "",
    name: chosen.name || "Magpie Admin Key",
    admin: chosen.admin,
    secret: chosen.secret.trim(),
  };
}

/**
 * Look up a specific key's secret directly from Magpie's caller-keys.json (e.g. for Native Issuer).
 */
export function discoverMagpieKeySecret(configDir, keyId) {
  if (!keyId) return "";
  const match = readMagpieCallerKeys(configDir).find(
    (k) => k && k.id === keyId && !k.off && typeof k.secret === "string" && k.secret.trim(),
  );
  return match ? match.secret.trim() : "";
}
