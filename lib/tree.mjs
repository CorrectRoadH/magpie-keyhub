import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyhubDataDir, readJsonFile, writeJsonAtomic } from "./config.mjs";

/**
 * Pure hierarchical grouping & template metadata store for native Magpie Gateway Keys.
 * Stored in <configDir>/keyhub/tree.json (0600).
 *
 * KeyHub v0.3 never stores API secrets, never proxies inference traffic, and never
 * touches Magpie's core files — every key is a real native Magpie Gateway Key.
 *
 * Data model:
 *   {
 *     version: 3,
 *     groups: [{ id, parentGroupId, name, slug, description, owner, defaults, createdAt, updatedAt }],
 *     keyAssignments: { [magpieKeyId]: { groupId, owner, note, updatedAt } }
 *   }
 */

export function slugify(input) {
  return String(input || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function normalizeDefaults(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const models = Array.isArray(p.models)
    ? [...new Set(p.models.map((s) => String(s || "").trim()).filter(Boolean))]
    : [];
  const accounts = Array.isArray(p.accounts)
    ? [...new Set(p.accounts.map((s) => String(s || "").trim()).filter(Boolean))]
    : [];
  const aliases = {};
  if (p.aliases && typeof p.aliases === "object") {
    for (const [k, v] of Object.entries(p.aliases)) {
      const kk = String(k || "").trim();
      const vv = String(v || "").trim();
      if (kk && vv) aliases[kk] = vv;
    }
  }
  const budget = normalizeBudget(p.budget);
  const maxConcurrency = Number(p.maxConcurrency) > 0 ? Math.floor(Number(p.maxConcurrency)) : 0;
  const maxSessions = Number(p.maxSessions) > 0 ? Math.floor(Number(p.maxSessions)) : 0;
  return { models, aliases, accounts, budget, maxConcurrency, maxSessions };
}

export function normalizeBudget(raw) {
  if (!raw || typeof raw !== "object") return null;
  const period = ["day", "week", "month"].includes(raw.period) ? raw.period : "";
  const cost = Number(raw.cost) > 0 ? Number(raw.cost) : 0;
  const tokens = Number(raw.tokens) > 0 ? Math.floor(Number(raw.tokens)) : 0;
  if (!period || (!cost && !tokens)) return null;
  return { period, cost, tokens };
}

const LOCK_WAIT_MS = 3_000;
const LOCK_STALE_MS = 10_000;

function emptyTree() {
  return { version: 3, groups: [], keyAssignments: {} };
}

export class TreeStore {
  constructor(configDir) {
    this.filePath = path.join(keyhubDataDir(configDir), "tree.json");
  }

  // The page's service and the CLI are separate processes. Each change reads,
  // edits and saves the whole tree, so only one may run at a time.
  #locked(change) {
    const lock = this.filePath + ".lock";
    fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lock, "wx", 0o600));
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      // A change takes milliseconds. An old lock is from a process that died.
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
      else if (Date.now() > deadline) throw new Error("The group tree is being changed by another process. Try again.");
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    try {
      return change();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }

  load() {
    const raw = readJsonFile(this.filePath, null);
    if (!raw || typeof raw !== "object") return emptyTree();

    const groups = Array.isArray(raw.groups)
      ? raw.groups.map((g) => ({
          id: String(g.id || "grp_" + crypto.randomBytes(5).toString("hex")),
          parentGroupId: String(g.parentGroupId || "").trim(),
          name: String(g.name || "").trim(),
          slug: String(g.slug || slugify(g.name || g.id)),
          description: String(g.description || "").trim(),
          owner: String(g.owner || "").trim(),
          defaults: normalizeDefaults(g.defaults || g.policy),
          createdAt: g.createdAt || new Date().toISOString(),
          updatedAt: g.updatedAt || g.createdAt || new Date().toISOString(),
        }))
      : [];

    const keyAssignments = {};
    if (raw.keyAssignments && typeof raw.keyAssignments === "object") {
      for (const [kid, a] of Object.entries(raw.keyAssignments)) {
        if (!kid || !a || typeof a !== "object") continue;
        keyAssignments[kid] = {
          groupId: String(a.groupId || "").trim(),
          owner: String(a.owner || "").trim(),
          note: String(a.note || "").trim(),
          updatedAt: a.updatedAt || new Date().toISOString(),
        };
      }
    }

    return { version: 3, groups, keyAssignments };
  }

  save(data) {
    writeJsonAtomic(
      this.filePath,
      {
        version: 3,
        groups: data.groups || [],
        keyAssignments: data.keyAssignments || {},
      },
      0o600,
    );
  }

  // ---- Groups ----

  listGroups() {
    return this.load().groups;
  }

  getGroup(idOrSlug) {
    const q = String(idOrSlug || "").trim().toLowerCase();
    return this.load().groups.find((g) => g.id === idOrSlug || g.slug.toLowerCase() === q) || null;
  }

  createGroup(input) {
    return this.#locked(() => {
      const data = this.load();
      const name = String(input?.name || "").trim();
      if (!name) throw new Error("Group name is required");

      let baseSlug = slugify(input?.slug || name);
      if (!baseSlug) baseSlug = "grp-" + crypto.randomBytes(3).toString("hex");
      let slug = baseSlug;
      let n = 2;
      while (data.groups.some((g) => g.slug === slug)) {
        if (input?.slug) throw new Error(`Group with slug "${slug}" already exists`);
        slug = `${baseSlug}-${n++}`;
      }

      let parentGroupId = String(input?.parentGroupId || "").trim();
      if (parentGroupId) {
        const parent = data.groups.find((g) => g.id === parentGroupId || g.slug === parentGroupId);
        if (!parent) throw new Error(`Parent group "${parentGroupId}" not found`);
        parentGroupId = parent.id;
      }

      const now = new Date().toISOString();
      const group = {
        id: "grp_" + crypto.randomBytes(5).toString("hex"),
        parentGroupId,
        name,
        slug,
        description: String(input?.description || "").trim(),
        owner: String(input?.owner || "").trim(),
        defaults: normalizeDefaults(input?.defaults || input?.policy),
        createdAt: now,
        updatedAt: now,
      };
      data.groups.push(group);
      this.save(data);
      return group;
    });
  }

  updateGroup(idOrSlug, patch) {
    return this.#locked(() => {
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

      let nextParent = patch.parentGroupId !== undefined ? String(patch.parentGroupId || "").trim() : prev.parentGroupId;
      if (nextParent === prev.id) throw new Error("Group cannot be its own parent");
      if (nextParent) {
        const p = data.groups.find((g) => g.id === nextParent || g.slug === nextParent);
        if (!p) throw new Error(`Parent group "${nextParent}" not found`);
        nextParent = p.id;
        let cursor = nextParent;
        const seen = new Set([prev.id]);
        while (cursor) {
          if (seen.has(cursor)) throw new Error("Circular group hierarchy detected");
          seen.add(cursor);
          const pg = data.groups.find((g) => g.id === cursor);
          cursor = pg?.parentGroupId || "";
        }
      }

      const next = {
        ...prev,
        parentGroupId: nextParent,
        name: patch.name !== undefined ? String(patch.name).trim() || prev.name : prev.name,
        slug: nextSlug,
        description: patch.description !== undefined ? String(patch.description).trim() : prev.description,
        owner: patch.owner !== undefined ? String(patch.owner).trim() : prev.owner,
        defaults:
          patch.defaults !== undefined || patch.policy !== undefined
            ? normalizeDefaults(patch.defaults ?? patch.policy)
            : normalizeDefaults({ ...prev.defaults, ...patch.defaultOverrides }),
        updatedAt: new Date().toISOString(),
      };
      data.groups[idx] = next;
      this.save(data);
      return next;
    });
  }

  removeGroup(idOrSlug) {
    return this.#locked(() => {
      const data = this.load();
      const q = String(idOrSlug || "").trim().toLowerCase();
      const idx = data.groups.findIndex((g) => g.id === idOrSlug || g.slug.toLowerCase() === q);
      if (idx < 0) throw new Error(`Group "${idOrSlug}" not found`);
      const target = data.groups[idx];

      // Re-parent direct child groups and key assignments upward (never delete Magpie keys)
      for (const g of data.groups) {
        if (g.parentGroupId === target.id) g.parentGroupId = target.parentGroupId;
      }
      for (const a of Object.values(data.keyAssignments)) {
        if (a.groupId === target.id) a.groupId = target.parentGroupId;
      }
      data.groups.splice(idx, 1);
      this.save(data);
      return target;
    });
  }

  // ---- Key Assignments (mapping native Magpie key IDs into groups) ----

  assignKey(magpieKeyId, patch = {}) {
    return this.#locked(() => {
      const id = String(magpieKeyId || "").trim();
      if (!id) throw new Error("Magpie key id is required");
      const data = this.load();
      const prev = data.keyAssignments[id] || { groupId: "", owner: "", note: "" };

      let groupId = patch.groupId !== undefined ? String(patch.groupId || "").trim() : prev.groupId;
      if (groupId) {
        const grp = data.groups.find((g) => g.id === groupId || g.slug === groupId);
        if (!grp) throw new Error(`Group "${groupId}" not found`);
        groupId = grp.id;
      }

      const next = {
        groupId,
        owner: patch.owner !== undefined ? String(patch.owner).trim() : prev.owner,
        note: patch.note !== undefined ? String(patch.note).trim() : prev.note,
        updatedAt: new Date().toISOString(),
      };
      if (!next.groupId && !next.owner && !next.note) {
        delete data.keyAssignments[id];
      } else {
        data.keyAssignments[id] = next;
      }
      this.save(data);
      return next;
    });
  }

  unassignKey(magpieKeyId) {
    return this.#locked(() => {
      const id = String(magpieKeyId || "").trim();
      const data = this.load();
      if (id in data.keyAssignments) {
        delete data.keyAssignments[id];
        this.save(data);
      }
    });
  }

  // Assignments outlive keys deleted in Magpie. Newer ones than the key list
  // may belong to a key created since, so they stay.
  pruneAssignments(existing, listedAt) {
    return this.#locked(() => {
      const data = this.load();
      const gone = orphanedKeyIds(data, existing).filter((id) => Date.parse(data.keyAssignments[id].updatedAt) < listedAt);
      for (const id of gone) delete data.keyAssignments[id];
      if (gone.length) this.save(data);
      return gone.length;
    });
  }
}

export function orphanedKeyIds(data, existing) {
  return Object.keys(data.keyAssignments).filter((id) => !existing.has(id));
}

/**
 * Resolve inherited group defaults walking from root project down to target group.
 * Child group settings override parent group settings when non-empty.
 */
export function resolveGroupDefaults(groupId, data) {
  if (!groupId) return normalizeDefaults({});
  const groupMap = new Map((data.groups || []).map((g) => [g.id, g]));
  const chain = [];
  const seen = new Set();
  let cursor = groupId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const g = groupMap.get(cursor);
    if (!g) break;
    chain.unshift(g); // top-level first
    cursor = g.parentGroupId;
  }

  let models = [];
  let accounts = [];
  const aliases = {};
  let budget = null;
  let maxConcurrency = 0;
  let maxSessions = 0;

  for (const g of chain) {
    const d = g.defaults || {};
    if (d.models?.length) models = [...d.models];
    if (d.accounts?.length) accounts = [...d.accounts];
    if (d.aliases) Object.assign(aliases, d.aliases);
    if (d.budget) budget = d.budget;
    if (d.maxConcurrency > 0) maxConcurrency = d.maxConcurrency;
    if (d.maxSessions > 0) maxSessions = d.maxSessions;
  }
  return { models, aliases, accounts, budget, maxConcurrency, maxSessions };
}

/**
 * Collect a group ID and all of its descendant group IDs.
 */
export function collectSubtreeGroupIds(groupId, groups) {
  const out = new Set([groupId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of groups || []) {
      if (g.parentGroupId && out.has(g.parentGroupId) && !out.has(g.id)) {
        out.add(g.id);
        changed = true;
      }
    }
  }
  return out;
}
