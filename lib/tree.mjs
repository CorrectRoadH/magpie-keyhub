import crypto from "node:crypto";
import path from "node:path";
import { keyhubDataDir, readJsonFile, writeJsonAtomic } from "./config.mjs";

/**
 * Hierarchical Virtual Key Tree for magpie-keyhub (v0.2+).
 *
 * Architecture:
 *   Root (Magpie Upstream Key, e.g. "keyhub")
 *     ├── Group (Project / Team / Env — shared budget, policy template, owner/purpose metadata)
 *     │     ├── Sub-Group (optional arbitrary nesting)
 *     │     └── Virtual Key (kh_... — permanent or TTL, hashed at rest, own budget + inherited policy)
 *     └── Virtual Key (directly under Root)
 *
 * Stored in <magpie-config-dir>/keyhub/tree.json (0600).
 * Virtual key secrets are stored ONLY as SHA-256 hashes (keyHash) + masked preview; never plaintext.
 */

export const KEY_PREFIX = "kh_";

export function hashSecret(secret) {
  return crypto.createHash("sha256").update(String(secret || "")).digest("hex");
}

export function generateVirtualSecret() {
  return KEY_PREFIX + crypto.randomBytes(24).toString("hex");
}

export function maskVirtualSecret(secret) {
  if (!secret || secret.length <= 12) return "kh_***";
  return `${secret.slice(0, 8)}...${secret.slice(-4)}`;
}

export class TreeStore {
  constructor(configDir) {
    this.filePath = path.join(keyhubDataDir(configDir), "tree.json");
  }

  load() {
    const raw = readJsonFile(this.filePath, { version: 2, roots: [], groups: [], keys: [] });
    return {
      version: 2,
      roots: Array.isArray(raw.roots) ? raw.roots : [],
      groups: Array.isArray(raw.groups) ? raw.groups : [],
      keys: Array.isArray(raw.keys) ? raw.keys : [],
    };
  }

  save(data) {
    writeJsonAtomic(
      this.filePath,
      {
        version: 2,
        roots: data.roots || [],
        groups: data.groups || [],
        keys: data.keys || [],
      },
      0o600,
    );
  }

  // ---- Roots (Upstream Magpie Gateway Keys) ----

  listRoots() {
    return this.load().roots;
  }

  getRoot(id) {
    return this.load().roots.find((r) => r.id === id) || null;
  }

  upsertRoot({ id, name, magpieKeyId, magpieKeyName, magpieKeyMasked, description = "", budget = null, isDefault = false }) {
    const data = this.load();
    const now = new Date().toISOString();
    const existingIdx = id
      ? data.roots.findIndex((r) => r.id === id)
      : data.roots.findIndex((r) => r.magpieKeyId && r.magpieKeyId === magpieKeyId);

    if (isDefault || data.roots.length === 0) {
      for (const r of data.roots) r.isDefault = false;
    }

    if (existingIdx >= 0) {
      const prev = data.roots[existingIdx];
      data.roots[existingIdx] = {
        ...prev,
        name: name !== undefined ? String(name).trim() || prev.name : prev.name,
        magpieKeyId: magpieKeyId !== undefined ? String(magpieKeyId).trim() : prev.magpieKeyId,
        magpieKeyName: magpieKeyName !== undefined ? String(magpieKeyName).trim() : prev.magpieKeyName,
        magpieKeyMasked: magpieKeyMasked !== undefined ? String(magpieKeyMasked).trim() : prev.magpieKeyMasked,
        description: description !== undefined ? String(description).trim() : prev.description,
        budget: budget !== undefined ? normalizeBudget(budget) : prev.budget,
        isDefault: isDefault || prev.isDefault,
        updatedAt: now,
      };
      this.save(data);
      return data.roots[existingIdx];
    }

    const root = {
      id: "root_" + crypto.randomBytes(5).toString("hex"),
      name: String(name || magpieKeyName || "keyhub").trim(),
      magpieKeyId: String(magpieKeyId || "").trim(),
      magpieKeyName: String(magpieKeyName || name || "keyhub").trim(),
      magpieKeyMasked: String(magpieKeyMasked || "").trim(),
      description: String(description || "").trim(),
      budget: normalizeBudget(budget),
      isDefault: isDefault || data.roots.length === 0,
      createdAt: now,
      updatedAt: now,
    };
    data.roots.push(root);
    this.save(data);
    return root;
  }

  removeRoot(rootId) {
    const data = this.load();
    const idx = data.roots.findIndex((r) => r.id === rootId);
    if (idx < 0) throw new Error(`Root "${rootId}" not found`);
    const hasChildren = data.groups.some((g) => g.rootId === rootId) || data.keys.some((k) => k.rootId === rootId);
    if (hasChildren) {
      throw new Error("Cannot remove a root that still has groups or virtual keys under it");
    }
    const [removed] = data.roots.splice(idx, 1);
    if (removed.isDefault && data.roots.length > 0) data.roots[0].isDefault = true;
    this.save(data);
    return removed;
  }

  // ---- Groups (Tree Branches) ----

  listGroups() {
    return this.load().groups;
  }

  getGroup(idOrSlug) {
    const q = String(idOrSlug || "").trim().toLowerCase();
    return this.load().groups.find((g) => g.id === idOrSlug || g.slug.toLowerCase() === q) || null;
  }

  createGroup(input) {
    const data = this.load();
    const name = String(input?.name || "").trim();
    if (!name) throw new Error("Group name is required");
    const slug = slugify(input?.slug || name);
    if (!slug) throw new Error("Group slug is invalid");
    if (data.groups.some((g) => g.slug === slug)) {
      throw new Error(`Group with slug "${slug}" already exists`);
    }

    let parentGroupId = String(input?.parentGroupId || "").trim();
    let rootId = String(input?.rootId || "").trim();
    if (parentGroupId) {
      const parent = data.groups.find((g) => g.id === parentGroupId || g.slug === parentGroupId);
      if (!parent) throw new Error(`Parent group "${parentGroupId}" not found`);
      parentGroupId = parent.id;
      if (!rootId) rootId = parent.rootId;
    } else if (!rootId) {
      const def = data.roots.find((r) => r.isDefault) || data.roots[0];
      rootId = def ? def.id : "";
    }

    const labelVal = String(input?.label ?? input?.purpose ?? "").trim();
    const now = new Date().toISOString();
    const group = {
      id: "grp_" + crypto.randomBytes(5).toString("hex"),
      rootId,
      parentGroupId,
      name,
      slug,
      description: String(input?.description || "").trim(),
      color: normalizeColor(input?.color),
      owner: String(input?.owner || "").trim(),
      label: labelVal,
      purpose: labelVal,
      off: false,
      policy: normalizePolicy(input?.policy),
      createdAt: now,
      updatedAt: now,
    };
    data.groups.push(group);
    this.save(data);
    return group;
  }

  updateGroup(idOrSlug, patch) {
    const data = this.load();
    const q = String(idOrSlug || "").trim().toLowerCase();
    const idx = data.groups.findIndex((g) => g.id === idOrSlug || g.slug.toLowerCase() === q);
    if (idx < 0) throw new Error(`Group "${idOrSlug}" not found`);

    const prev = data.groups[idx];
    const nextSlug = patch.slug !== undefined ? slugify(patch.slug) : prev.slug;
    if (!nextSlug) throw new Error("Group slug is invalid");
    if (nextSlug !== prev.slug && data.groups.some((g, i) => i !== idx && g.slug === nextSlug)) {
      throw new Error(`Group with slug "${nextSlug}" already exists`);
    }

    // Prevent circular parentGroupId
    let nextParent = patch.parentGroupId !== undefined ? String(patch.parentGroupId || "").trim() : prev.parentGroupId;
    if (nextParent === prev.id) throw new Error("Group cannot be its own parent");
    if (nextParent) {
      let cursor = nextParent;
      const seen = new Set([prev.id]);
      while (cursor) {
        if (seen.has(cursor)) throw new Error("Circular group hierarchy detected");
        seen.add(cursor);
        const pg = data.groups.find((g) => g.id === cursor);
        cursor = pg?.parentGroupId || "";
      }
    }

    const nextLabel =
      patch.label !== undefined
        ? String(patch.label).trim()
        : patch.purpose !== undefined
          ? String(patch.purpose).trim()
          : (prev.label ?? prev.purpose ?? "");
    const next = {
      ...prev,
      rootId: patch.rootId !== undefined ? String(patch.rootId || "").trim() : prev.rootId,
      parentGroupId: nextParent,
      name: patch.name !== undefined ? String(patch.name).trim() || prev.name : prev.name,
      slug: nextSlug,
      description: patch.description !== undefined ? String(patch.description).trim() : prev.description,
      color: patch.color !== undefined ? normalizeColor(patch.color) : prev.color,
      owner: patch.owner !== undefined ? String(patch.owner).trim() : prev.owner,
      label: nextLabel,
      purpose: nextLabel,
      off: patch.off !== undefined ? Boolean(patch.off) : prev.off,
      policy: patch.policy !== undefined ? normalizePolicy(patch.policy) : prev.policy,
      updatedAt: new Date().toISOString(),
    };
    data.groups[idx] = next;
    this.save(data);
    return next;
  }

  removeGroup(idOrSlug) {
    const data = this.load();
    const q = String(idOrSlug || "").trim().toLowerCase();
    const idx = data.groups.findIndex((g) => g.id === idOrSlug || g.slug.toLowerCase() === q);
    if (idx < 0) throw new Error(`Group "${idOrSlug}" not found`);
    const target = data.groups[idx];
    // Re-parent direct children to target's parent (never silently delete keys)
    for (const g of data.groups) {
      if (g.parentGroupId === target.id) g.parentGroupId = target.parentGroupId;
    }
    for (const k of data.keys) {
      if (k.groupId === target.id) k.groupId = target.parentGroupId;
    }
    data.groups.splice(idx, 1);
    this.save(data);
    return target;
  }

  // ---- Virtual Keys (Leaf Nodes) ----

  listKeys() {
    return this.load().keys;
  }

  getKey(id) {
    return this.load().keys.find((k) => k.id === id) || null;
  }

  findKeyBySecret(secret) {
    if (!secret) return null;
    const h = hashSecret(secret);
    const data = this.load();
    const key = data.keys.find((k) => k.keyHash === h);
    if (!key) return null;
    return { key, data };
  }

  createKey(input) {
    const data = this.load();
    const name = String(input?.name || "").trim();
    if (!name) throw new Error("Key name is required");

    let groupId = String(input?.groupId || "").trim();
    let rootId = String(input?.rootId || "").trim();
    if (groupId) {
      const grp = data.groups.find((g) => g.id === groupId || g.slug === groupId);
      if (!grp) throw new Error(`Group "${groupId}" not found`);
      groupId = grp.id;
      if (!rootId) rootId = grp.rootId;
    } else if (!rootId) {
      const def = data.roots.find((r) => r.isDefault) || data.roots[0];
      rootId = def ? def.id : "";
    }

    const secret = input?.secret ? String(input.secret).trim() : generateVirtualSecret();
    const keyHash = hashSecret(secret);
    if (data.keys.some((k) => k.keyHash === keyHash)) {
      throw new Error("A virtual key with this secret already exists");
    }

    let expiresAt = "";
    if (input?.ttl) {
      const ms = parseDurationMs(input.ttl);
      if (ms <= 0) throw new Error(`Invalid TTL "${input.ttl}" (use e.g. 1h, 24h, 7d, 30d)`);
      expiresAt = new Date(Date.now() + ms).toISOString();
    } else if (input?.expiresAt) {
      expiresAt = new Date(input.expiresAt).toISOString();
    }

    const labelVal = String(input?.label ?? input?.purpose ?? "").trim();
    const now = new Date().toISOString();
    const key = {
      id: "vk_" + crypto.randomBytes(6).toString("hex"),
      rootId,
      groupId,
      name,
      masked: maskVirtualSecret(secret),
      keyHash,
      owner: String(input?.owner || "").trim(),
      label: labelVal,
      purpose: labelVal,
      off: false,
      expiresAt,
      policy: normalizePolicy(input?.policy),
      createdAt: now,
      updatedAt: now,
    };

    data.keys.push(key);
    this.save(data);
    return { key: sanitizeKey(key), secret };
  }

  updateKey(id, patch) {
    const data = this.load();
    const idx = data.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error(`Virtual key "${id}" not found`);
    const prev = data.keys[idx];

    let groupId = patch.groupId !== undefined ? String(patch.groupId || "").trim() : prev.groupId;
    const explicitRoot = patch.rootId !== undefined ? String(patch.rootId || "").trim() : undefined;
    let rootId = explicitRoot !== undefined ? explicitRoot : prev.rootId;
    if (patch.groupId !== undefined && groupId) {
      const grp = data.groups.find((g) => g.id === groupId || g.slug === groupId);
      if (!grp) throw new Error(`Group "${groupId}" not found`);
      groupId = grp.id;
      if (explicitRoot === undefined || !explicitRoot) rootId = grp.rootId;
    }

    const nextLabel =
      patch.label !== undefined
        ? String(patch.label).trim()
        : patch.purpose !== undefined
          ? String(patch.purpose).trim()
          : (prev.label ?? prev.purpose ?? "");
    const next = {
      ...prev,
      rootId,
      groupId,
      name: patch.name !== undefined ? String(patch.name).trim() || prev.name : prev.name,
      owner: patch.owner !== undefined ? String(patch.owner).trim() : prev.owner,
      label: nextLabel,
      purpose: nextLabel,
      off: patch.off !== undefined ? Boolean(patch.off) : (patch.enabled !== undefined ? !patch.enabled : prev.off),
      expiresAt: patch.expiresAt !== undefined ? String(patch.expiresAt || "") : prev.expiresAt,
      policy: patch.policy !== undefined ? normalizePolicy(patch.policy) : prev.policy,
      updatedAt: new Date().toISOString(),
    };
    data.keys[idx] = next;
    this.save(data);
    return sanitizeKey(next);
  }

  rotateKey(id, customSecret) {
    const data = this.load();
    const idx = data.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error(`Virtual key "${id}" not found`);
    const secret = customSecret ? String(customSecret).trim() : generateVirtualSecret();
    const keyHash = hashSecret(secret);
    if (data.keys.some((k, i) => i !== idx && k.keyHash === keyHash)) {
      throw new Error("A virtual key with this secret already exists");
    }
    data.keys[idx] = {
      ...data.keys[idx],
      masked: maskVirtualSecret(secret),
      keyHash,
      updatedAt: new Date().toISOString(),
    };
    this.save(data);
    return { key: sanitizeKey(data.keys[idx]), secret };
  }

  removeKey(id) {
    const data = this.load();
    const idx = data.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error(`Virtual key "${id}" not found`);
    const [removed] = data.keys.splice(idx, 1);
    this.save(data);
    return sanitizeKey(removed);
  }
}

export function sanitizeKey(k) {
  if (!k) return null;
  const { keyHash: _omit, ...rest } = k;
  return rest;
}

/**
 * Walk from a virtual key up through its ancestor groups to the root node.
 * Returns { root, ancestors (nearest-first), groupPath, effectivePolicy, disabledBy }.
 */
export function resolveKeyChain(key, data) {
  const groupMap = new Map((data.groups || []).map((g) => [g.id, g]));
  const rootMap = new Map((data.roots || []).map((r) => [r.id, r]));

  const ancestors = [];
  const seen = new Set();
  let cursor = key.groupId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const g = groupMap.get(cursor);
    if (!g) break;
    ancestors.push(g);
    cursor = g.parentGroupId;
  }

  const rootId = key.rootId || ancestors[ancestors.length - 1]?.rootId || data.roots?.[0]?.id || "";
  const root = rootMap.get(rootId) || null;

  let disabledBy = "";
  if (key.off) disabledBy = `key "${key.name}" is disabled`;
  else if (key.expiresAt && Date.now() >= Date.parse(key.expiresAt)) disabledBy = `key "${key.name}" has expired`;
  else {
    for (const g of ancestors) {
      if (g.off) {
        disabledBy = `group "${g.name}" is paused`;
        break;
      }
    }
  }

  // Merge policy: root -> outermost group -> ... -> key (models intersect/narrow; aliases merge child-wins)
  const orderedGroups = [...ancestors].reverse();
  const aliases = {};
  let allowedModels = null; // null = all
  let maxConcurrency = 0;

  for (const node of [...orderedGroups, key]) {
    const pol = node.policy || {};
    if (pol.aliases) Object.assign(aliases, pol.aliases);
    if (Array.isArray(pol.models) && pol.models.length > 0) {
      if (allowedModels === null) {
        allowedModels = [...pol.models];
      } else {
        // Intersect with ancestor allowlist (supporting wildcard patterns like provider/*)
        allowedModels = pol.models.filter((m) => modelAllowedByList(m, allowedModels));
      }
    }
    if (pol.maxConcurrency > 0) {
      maxConcurrency = maxConcurrency === 0 ? pol.maxConcurrency : Math.min(maxConcurrency, pol.maxConcurrency);
    }
  }

  const groupPath = orderedGroups.map((g) => g.slug).join("/");
  return {
    root,
    ancestors,
    groupPath,
    disabledBy,
    effectivePolicy: {
      models: allowedModels || [],
      aliases,
      maxConcurrency,
    },
  };
}

export function modelAllowedByList(model, allowList) {
  if (!allowList || allowList.length === 0) return true;
  const m = String(model || "").trim();
  for (const pat of allowList) {
    if (pat === "*" || pat === m) return true;
    if (pat.endsWith("/*")) {
      const prefix = pat.slice(0, -1);
      if (m.startsWith(prefix)) return true;
    }
  }
  return false;
}

export function parseDurationMs(str) {
  if (typeof str === "number" && str > 0) return str * 1000;
  const s = String(str || "").trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d)$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === "s") return Math.round(n * 1000);
  if (unit === "m") return Math.round(n * 60 * 1000);
  if (unit === "h") return Math.round(n * 3600 * 1000);
  if (unit === "d") return Math.round(n * 86400 * 1000);
  return 0;
}

export function slugify(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function normalizeColor(c) {
  const s = String(c || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  const palette = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4"];
  return palette[Math.floor(Math.random() * palette.length)];
}

export function normalizeBudget(raw) {
  if (!raw || typeof raw !== "object" || !raw.period) return null;
  const cost = Number(raw.cost) || 0;
  const tokens = Number(raw.tokens) || 0;
  if (cost <= 0 && tokens <= 0) return null;
  return {
    period: String(raw.period), // day | week | month | total
    ...(cost > 0 ? { cost } : {}),
    ...(tokens > 0 ? { tokens } : {}),
  };
}

export function normalizePolicy(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const models = Array.isArray(p.models)
    ? [...new Set(p.models.map((x) => String(x || "").trim()).filter(Boolean))]
    : [];
  const aliases = {};
  if (p.aliases && typeof p.aliases === "object") {
    for (const [k, v] of Object.entries(p.aliases)) {
      const ak = String(k || "").trim();
      const av = String(v || "").trim();
      if (ak && av) aliases[ak] = av;
    }
  }
  return {
    models,
    aliases,
    budget: normalizeBudget(p.budget || p.limit),
    maxConcurrency: Math.max(0, parseInt(p.maxConcurrency, 10) || 0),
  };
}
