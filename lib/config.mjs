import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The CLI accepts an explicit profile. Otherwise use Magpie's installed
// profile, including XDG_CONFIG_HOME on headless machines.
export function defaultMagpieConfigDir() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".config"), "magpie");
}

export function resolveMagpieConfigDir(explicitDir) {
  const dir = explicitDir || process.env.MAGPIE_CONFIG_DIR;
  return dir ? path.resolve(dir) : defaultMagpieConfigDir();
}

function localGateway() {
  const addr = (process.env.MAGPIE_ADDR || "").trim()
    .replace(/^(?:0\.0\.0\.0|\[::\])?(?=:)/, "127.0.0.1");
  return /^(\[[0-9a-f:.]+\]|[\w.-]+):\d+$/i.test(addr)
    ? `http://${addr}` : "http://127.0.0.1:3425";
}

// Existing v3 settings remain readable. The page and CLI never write credentials here.
export function connection(configDir, flags) {
  const saved = readJsonFile(path.join(keyhubDataDir(configDir), "settings.json"), {});
  const gateway = flags.gateway || process.env.MAGPIE_GATEWAY || saved.gatewayUrl || process.env.GATEWAY || localGateway();
  const url = new URL(gateway);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Use an HTTP(S) gateway URL without credentials, query or fragment.");
  }
  const gatewayUrl = url.href.replace(/\/+$/, "");
  const publicUrl = flags["public-url"] || process.env.MAGPIE_PUBLIC_URL || saved.publicUrl || gatewayUrl;
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  // An override for another gateway must not receive a discovered local credential.
  const sameGateway = saved.gatewayUrl ? saved.gatewayUrl.replace(/\/+$/, "") === gatewayUrl : local;
  const savedAdmin = sameGateway ? saved.adminKey : "";
  const adminKey = flags["admin-key"] || process.env.MAGPIE_ADMIN_KEY || savedAdmin ||
    (local && discoverMagpieAdminKey(configDir)?.secret) || "";
  return { gatewayUrl, publicUrl, adminKey, local };
}

export function keyhubDataDir(configDir) {
  return path.join(configDir, "keyhub");
}

export function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    // Never treat a malformed tree as an empty tree on the next write.
    throw new Error(`Cannot read ${filePath}. Check the file and its permissions.`);
  }
}

export function writeJsonAtomic(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
  try {
    fs.chmodSync(tmp, mode);
  } catch {
    // ignore chmod failures on Windows/restricted FS
  }
  fs.renameSync(tmp, filePath);
}

export function maskSecret(secret) {
  if (!secret || typeof secret !== "string") return "";
  if (secret.length <= 12) return "***";
  return `${secret.slice(0, 7)}...${secret.slice(-4)}`;
}

// Only the CLI reads caller-keys.json. It never writes this file.
function readMagpieCallerKeys(configDir) {
  if (!configDir) return [];
  const filePath = path.join(configDir, "caller-keys.json");
  const list = readJsonFile(filePath, []);
  return Array.isArray(list) ? list : [];
}

export function ordinaryKey(k) {
  return k && k.id && !k.readOnly && !k.browser && !k.admin && !k.memory && !k.library;
}

// A display-only fallback for local profiles without an Admin Gateway Key.
export function listLocalMagpieKeys(configDir) {
  return readMagpieCallerKeys(configDir)
    .filter(ordinaryKey)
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
