import crypto from "node:crypto";
import path from "node:path";
import { keyhubDataDir, readJsonFile, writeJsonAtomic } from "./config.mjs";

/**
 * Project (Key Group) persistence & policy synchronization layer.
 *
 * Stored in <magpie-config-dir>/keyhub/projects.json (never stores key secrets).
 * Each project represents an AxonHub-style workspace / key group:
 *   - name, slug, description, color
 *   - keyPrefix (e.g. "prod/" — keys named "prod/*" auto-associate with this project)
 *   - keyIds: explicit Magpie Gateway Key IDs pinned to this project
 *   - issuerKeyId: optional Magpie Parent Issuer Key ID for shared-budget short-lived child keys
 *   - policy: default template pushed to new keys and via one-click "Sync Group Policy":
 *       models, aliases, accounts (supports "@<accountGroupId>"), limit, maxConcurrency,
 *       maxSessions, serviceTier
 */
export class ProjectStore {
  constructor(configDir) {
    this.filePath = path.join(keyhubDataDir(configDir), "projects.json");
  }

  list() {
    const data = readJsonFile(this.filePath, { version: 1, projects: [] });
    return Array.isArray(data.projects) ? data.projects : [];
  }

  get(idOrSlug) {
    const q = String(idOrSlug || "").trim().toLowerCase();
    return this.list().find((p) => p.id === idOrSlug || p.slug.toLowerCase() === q) || null;
  }

  saveAll(projects) {
    writeJsonAtomic(this.filePath, { version: 1, projects }, 0o600);
  }

  create(input) {
    const name = String(input?.name || "").trim();
    if (!name) throw new Error("Project name is required");
    const slug = slugify(input?.slug || name);
    if (!slug) throw new Error("Project slug is invalid");

    const projects = this.list();
    if (projects.some((p) => p.slug === slug)) {
      throw new Error(`Project with slug "${slug}" already exists`);
    }

    const now = new Date().toISOString();
    const project = {
      id: "prj_" + crypto.randomBytes(6).toString("hex"),
      name,
      slug,
      description: String(input?.description || "").trim(),
      color: normalizeColor(input?.color),
      keyPrefix: normalizePrefix(input?.keyPrefix !== undefined ? input.keyPrefix : `${slug}/`),
      keyIds: normalizeStringArray(input?.keyIds),
      issuerKeyId: String(input?.issuerKeyId || "").trim(),
      policy: normalizePolicy(input?.policy),
      createdAt: now,
      updatedAt: now,
    };

    projects.push(project);
    this.saveAll(projects);
    return project;
  }

  update(idOrSlug, patch) {
    const projects = this.list();
    const idx = projects.findIndex(
      (p) => p.id === idOrSlug || p.slug.toLowerCase() === String(idOrSlug || "").toLowerCase(),
    );
    if (idx < 0) throw new Error(`Project "${idOrSlug}" not found`);

    const prev = projects[idx];
    const nextSlug = patch.slug !== undefined ? slugify(patch.slug) : prev.slug;
    if (!nextSlug) throw new Error("Project slug is invalid");
    if (nextSlug !== prev.slug && projects.some((p, i) => i !== idx && p.slug === nextSlug)) {
      throw new Error(`Project with slug "${nextSlug}" already exists`);
    }

    const next = {
      ...prev,
      name: patch.name !== undefined ? String(patch.name).trim() || prev.name : prev.name,
      slug: nextSlug,
      description: patch.description !== undefined ? String(patch.description).trim() : prev.description,
      color: patch.color !== undefined ? normalizeColor(patch.color) : prev.color,
      keyPrefix: patch.keyPrefix !== undefined ? normalizePrefix(patch.keyPrefix) : prev.keyPrefix,
      keyIds: patch.keyIds !== undefined ? normalizeStringArray(patch.keyIds) : prev.keyIds,
      issuerKeyId: patch.issuerKeyId !== undefined ? String(patch.issuerKeyId || "").trim() : prev.issuerKeyId,
      policy: patch.policy !== undefined ? normalizePolicy(patch.policy) : prev.policy,
      updatedAt: new Date().toISOString(),
    };

    projects[idx] = next;
    this.saveAll(projects);
    return next;
  }

  remove(idOrSlug) {
    const projects = this.list();
    const idx = projects.findIndex(
      (p) => p.id === idOrSlug || p.slug.toLowerCase() === String(idOrSlug || "").toLowerCase(),
    );
    if (idx < 0) throw new Error(`Project "${idOrSlug}" not found`);
    const [removed] = projects.splice(idx, 1);
    this.saveAll(projects);
    return removed;
  }

  attachKey(projectId, keyId) {
    const projects = this.list();
    let changed = false;
    for (const p of projects) {
      const has = p.keyIds.includes(keyId);
      if (p.id === projectId && !has) {
        p.keyIds.push(keyId);
        p.updatedAt = new Date().toISOString();
        changed = true;
      } else if (p.id !== projectId && has) {
        p.keyIds = p.keyIds.filter((id) => id !== keyId);
        p.updatedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) this.saveAll(projects);
  }

  detachKey(keyId) {
    const projects = this.list();
    let changed = false;
    for (const p of projects) {
      if (p.keyIds.includes(keyId)) {
        p.keyIds = p.keyIds.filter((id) => id !== keyId);
        changed = true;
      }
      if (p.issuerKeyId === keyId) {
        p.issuerKeyId = "";
        changed = true;
      }
    }
    if (changed) this.saveAll(projects);
  }
}

/**
 * Determine which Project a Magpie Gateway Key belongs to:
 * 1. Explicit keyIds membership
 * 2. Linked as project.issuerKeyId OR issued under project.issuerKeyId (k.issuer === project.issuerKeyId)
 * 3. Name starts with project.keyPrefix (longest prefix wins)
 */
export function resolveKeyProject(key, projects) {
  if (!key || !projects?.length) return null;
  for (const p of projects) {
    if (p.keyIds?.includes(key.id)) return p;
  }
  for (const p of projects) {
    if (p.issuerKeyId && (key.id === p.issuerKeyId || key.issuer === p.issuerKeyId)) {
      return p;
    }
  }
  const name = String(key.name || "");
  let best = null;
  for (const p of projects) {
    if (p.keyPrefix && name.startsWith(p.keyPrefix)) {
      if (!best || p.keyPrefix.length > best.keyPrefix.length) {
        best = p;
      }
    }
  }
  return best;
}

/**
 * Apply a project's policy template onto a single Magpie Gateway Key via Management API.
 * Skips read-only, browser, and issued child keys (child keys inherit from their issuer dynamically).
 */
export async function applyPolicyToKey(client, keyId, policy, { includeLimit = true } = {}) {
  const p = normalizePolicy(policy);
  await client.setKeyModels(keyId, p.models);
  await client.setKeyAliases(keyId, p.aliases);
  await client.setKeyAccounts(keyId, p.accounts);
  if (includeLimit) {
    await client.setKeyLimit(keyId, p.limit);
  }
  await client.setKeyConcurrency(keyId, p.maxConcurrency);
  await client.setKeySessions(keyId, p.maxSessions);
  await client.setKeyTier(keyId, p.serviceTier);
}

/**
 * Sync a project's policy template across all eligible static member keys.
 */
export async function syncProjectPolicy(client, project, allKeys, { includeLimit = false } = {}) {
  const members = allKeys.filter((k) => {
    if (k.readOnly || k.browser || k.issuer || k.admin) return false;
    const resolved = resolveKeyProject(k, [project]);
    return Boolean(resolved && resolved.id === project.id);
  });

  const updated = [];
  const failed = [];
  for (const k of members) {
    try {
      await applyPolicyToKey(client, k.id, project.policy, { includeLimit });
      updated.push({ id: k.id, name: k.name });
    } catch (err) {
      failed.push({ id: k.id, name: k.name, error: err.message });
    }
  }
  return { total: members.length, updated, failed };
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
  const palette = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4"];
  return palette[Math.floor(Math.random() * palette.length)];
}

function normalizePrefix(prefix) {
  return String(prefix || "").trim();
}

function normalizeStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = String(item || "").trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

export function normalizePolicy(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const aliases = {};
  if (p.aliases && typeof p.aliases === "object") {
    for (const [k, v] of Object.entries(p.aliases)) {
      const ak = String(k || "").trim();
      const av = String(v || "").trim();
      if (ak && av) aliases[ak] = av;
    }
  }
  let limit = null;
  if (p.limit && typeof p.limit === "object" && p.limit.period) {
    const cost = Number(p.limit.cost) || 0;
    const tokens = Number(p.limit.tokens) || 0;
    if (cost > 0 || tokens > 0) {
      limit = {
        period: String(p.limit.period),
        ...(cost > 0 ? { cost } : {}),
        ...(tokens > 0 ? { tokens } : {}),
        ...(Number(p.limit.hours) > 0 ? { hours: Number(p.limit.hours) } : {}),
        ...(Number(p.limit.days) > 0 ? { days: Number(p.limit.days) } : {}),
        ...(p.limit.cacheReads ? { cacheReads: true } : {}),
      };
    }
  }
  return {
    models: normalizeStringArray(p.models),
    aliases,
    accounts: normalizeStringArray(p.accounts),
    limit,
    maxConcurrency: Math.max(0, parseInt(p.maxConcurrency, 10) || 0),
    maxSessions: Math.max(0, parseInt(p.maxSessions, 10) || 0),
    serviceTier: String(p.serviceTier || "").trim(),
  };
}
