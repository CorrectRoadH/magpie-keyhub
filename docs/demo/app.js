(() => {
  "use strict";

  const I18N = {
    en: {
      navTree: "Key Tree",
      navSettings: "Settings",
      refresh: "Refresh",
      addRoot: "+ Root",
      newGroup: "+ Group",
      newKey: "+ New Key",
      connected: "Connected",
      disconnected: "Disconnected",
      mockMode: "Mock",
      demoMode: "Demo",
      noRootTitle: "Create a dedicated `keyhub` root key in Magpie",
      noRootDesc: "Keep Magpie clean with a single upstream Gateway Key (`keyhub`). Every group and virtual key (`kh_...`) you create lives in the tree below it with hierarchical budgets and zero extra hops outside loopback.",
      quickCreateRoot: "Create `keyhub` Root Key",
      bindExistingRoot: "Bind Existing Magpie Key",
      searchKeys: "Filter groups, keys, owners, models…",
      expandAll: "Expand All",
      collapseAll: "Collapse All",
      edit: "Edit",
      delete: "Delete",
      addSubGroup: "+ Subgroup",
      addKey: "+ Key",
      connectSnippet: "Connect",
      rotate: "Rotate",
      enable: "Enable",
      disable: "Disable",
      pause: "Pause",
      resume: "Resume",
      saveSettings: "Save & Test",
      cancel: "Cancel",
      save: "Save",
      create: "Create",
      copy: "Copy",
      copied: "Copied to clipboard",
      close: "Close",
      confirmDeleteGroup: "Delete this group? (Child groups & keys will be moved up one level, not deleted.)",
      confirmDeleteKey: "Permanently revoke & delete this virtual key?",
      confirmRotateKey: "Rotate this virtual key? The old secret stops working immediately.",
      secretNotice: "Save this virtual key now — KeyHub stores only its SHA-256 hash and cannot show it again.",
    },
    zh: {
      navTree: "Key 树",
      navSettings: "设置",
      refresh: "刷新",
      addRoot: "+ 根 Key",
      newGroup: "+ 分组",
      newKey: "+ 新建 Key",
      connected: "已连接",
      disconnected: "未连接",
      mockMode: "Mock",
      demoMode: "Demo",
      noRootTitle: "在 Magpie 里建一把专属 `keyhub` 根 Key",
      noRootDesc: "让 Magpie 本身只保留一把干净的上游总 Key（`keyhub`），你的所有项目分组和虚拟 Key（`kh_...`）全挂在这棵树下，支持任意层级共享总预算、永不过期或按 TTL 过期，并通过回环零拷贝流式透传到 Magpie。",
      quickCreateRoot: "一键创建 `keyhub` 根 Key",
      bindExistingRoot: "绑定已有 Magpie Key",
      searchKeys: "搜索分组、Key、归属人、用途、模型…",
      expandAll: "全部展开",
      collapseAll: "全部折叠",
      edit: "编辑",
      delete: "删除",
      addSubGroup: "+ 子组",
      addKey: "+ Key",
      connectSnippet: "接入",
      rotate: "轮换",
      enable: "启用",
      disable: "停用",
      pause: "暂停",
      resume: "恢复",
      saveSettings: "保存并测试",
      cancel: "取消",
      save: "保存",
      create: "创建",
      copy: "复制",
      copied: "已复制到剪贴板",
      close: "关闭",
      confirmDeleteGroup: "删除这个分组？（下级子组和虚拟 Key 会自动上移一级，不会被删除）",
      confirmDeleteKey: "确定永久删除这把虚拟 Key？",
      confirmRotateKey: "确定轮换密钥？旧密钥会立即失效。",
      secretNotice: "请立刻保存此明文密钥 —— KeyHub 仅保存 SHA-256 哈希，之后无法再查。",
    },
  };

  const safeGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  const params = new URLSearchParams(location.search);
  const state = {
    lang: params.get("lang")?.startsWith("en") ? "en" : (params.get("lang")?.startsWith("zh") ? "zh" : (safeGet("keyhub_lang") || "zh")),
    theme: params.get("theme") || safeGet("keyhub_theme") || "dark",
    tab: params.get("tab") === "settings" ? "settings" : "tree",
    window: "month",
    data: null,
    collapsed: new Set(),
    search: "",
    staticDemo: Boolean(window.__KEYHUB_STATIC_DEMO__),
  };

  const t = (k) => (I18N[state.lang] && I18N[state.lang][k]) || I18N.en[k] || k;
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmtUsd = (n) => `$${Number(n || 0).toFixed(Number(n || 0) >= 10 ? 2 : 3)}`;
  const fmtNum = (n) => Number(n || 0).toLocaleString();
  const fmtRemaining = (iso) => {
    if (!iso) return "";
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 0) return state.lang === "zh" ? "已过期" : "Expired";
    const h = Math.floor(ms / 3600000);
    if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}h ${m}m`;
  };

  function toast(msg, kind = "ok") {
    const stack = document.getElementById("toast-stack");
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast(t("copied"));
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(t("copied"));
    }
  }

  async function api(method, relPath, body) {
    if (state.staticDemo && window.__KEYHUB_DEMO_API__) {
      return window.__KEYHUB_DEMO_API__(method, relPath, body);
    }
    const headers = { "x-keyhub-token": window.__KEYHUB_TOKEN__ || "" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`api${relPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  }

  function openModal(title, bodyHtml, buttons = []) {
    document.getElementById("modal-title").textContent = title;
    const bodyEl = document.getElementById("modal-body");
    bodyEl.innerHTML = bodyHtml;
    const footEl = document.getElementById("modal-foot");
    footEl.innerHTML = "";
    for (const b of buttons) {
      const btn = document.createElement("button");
      btn.className = `btn ${b.cls || ""}`;
      btn.textContent = b.label;
      btn.onclick = () => b.onClick(bodyEl);
      footEl.appendChild(btn);
    }
    document.getElementById("modal-backdrop").hidden = false;
  }

  function closeModal() {
    document.getElementById("modal-backdrop").hidden = true;
  }

  function renderLoadingSkeleton(root) {
    root.innerHTML = `
      <div class="summary-strip">
        <span class="skeleton" style="width:120px;height:14px"></span>
        <span class="skeleton" style="width:90px;height:14px"></span>
        <span class="skeleton" style="width:90px;height:14px"></span>
      </div>
      <div class="list" aria-busy="true">
        ${Array.from({ length: 4 }, () => `<div class="row"><span class="skeleton sk-bar"></span></div>`).join("")}
      </div>
    `;
  }

  async function loadAll() {
    const root = document.getElementById("content");
    if (!state.data && root) renderLoadingSkeleton(root);
    try {
      state.data = await api("GET", "/state");
      renderChrome();
      renderTab();
    } catch (err) {
      toast(err.message, "err");
    }
  }

  function applyThemeAndLang() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.documentElement.lang = state.lang;
    document.getElementById("btn-lang").textContent = state.lang === "zh" ? "EN" : "中文";
    document.getElementById("btn-theme").textContent = state.theme === "dark" ? "☀" : "☾";
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
  }

  function renderChrome() {
    applyThemeAndLang();
    const d = state.data;
    if (!d) return;

    document.getElementById("badge-keys").textContent = d.keys.length;

    const pill = document.getElementById("conn-pill");
    const label = document.getElementById("conn-label");
    pill.classList.remove("ok", "err");
    const modeTag = document.getElementById("mode-tag");

    if (state.staticDemo) {
      pill.classList.add("ok");
      label.textContent = t("demoMode");
      modeTag.hidden = false;
      modeTag.textContent = "DEMO";
    } else if (d.mock) {
      pill.classList.add("ok");
      label.textContent = t("mockMode");
      modeTag.hidden = false;
      modeTag.textContent = "MOCK";
    } else if (d.connected) {
      pill.classList.add("ok");
      label.textContent = t("connected");
      modeTag.hidden = true;
    } else {
      pill.classList.add("err");
      label.textContent = t("disconnected");
      modeTag.hidden = true;
    }

    const banner = document.getElementById("banner");
    if (!d.connected && !d.mock && !state.staticDemo) {
      banner.hidden = false;
      banner.className = "banner error";
      banner.innerHTML = `<span>${esc(d.connectError || "Not connected to Magpie Management API.")}</span>
        <button class="btn sm" id="banner-go-settings">${esc(t("navSettings"))}</button>`;
      document.getElementById("banner-go-settings").onclick = () => switchTab("settings");
    } else if (state.staticDemo) {
      banner.hidden = false;
      banner.className = "banner";
      banner.innerHTML = `<span>${state.lang === "zh" ? "GitHub Pages 交互 Demo：展示 Magpie 单一 `keyhub` 根 Key + 树形虚拟 Key（数据仅存浏览器内存）。" : "Interactive GitHub Pages Demo — single `keyhub` Magpie root + virtual key tree."}</span>
        <a class="btn sm primary" href="../" style="text-decoration:none">${state.lang === "zh" ? "安装文档" : "Install Docs"}</a>`;
    } else {
      banner.hidden = true;
    }

    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === state.tab);
    });
  }

  function switchTab(tab) {
    state.tab = tab;
    renderChrome();
    renderTab();
  }

  function renderTab() {
    const root = document.getElementById("content");
    if (!state.data) return renderLoadingSkeleton(root);
    if (state.tab === "settings") return renderSettings(root);
    return renderTree(root);
  }

  function spendOf(obj) {
    const s = obj?.spend?.[state.window];
    return s || { calls: 0, tokens: 0, cost: 0 };
  }

  function renderBudgetCell(budget, spendObj) {
    const cur = spendObj?.[budget?.period || state.window] || { calls: 0, tokens: 0, cost: 0 };
    if (budget && (budget.cost || budget.tokens)) {
      const cap = budget.cost || budget.tokens;
      const used = budget.cost ? cur.cost : cur.tokens;
      const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
      const cls = pct >= 95 ? "full" : pct >= 75 ? "warn" : "";
      return `<div class="budget-cell">
        <div class="mono" style="font-size:11.5px;text-align:right">${budget.cost ? `$${Number(used).toFixed(2)} / $${cap}` : `${fmtNum(used)} / ${fmtNum(cap)}`} <span class="dim">/${esc(budget.period)}</span></div>
        <div class="budget-track"><div class="budget-fill ${cls}" style="width:${pct}%"></div></div>
      </div>`;
    }
    if (cur.tokens > 0 || cur.calls > 0) {
      return `<div class="mono" style="font-size:11.5px;text-align:right">${cur.cost > 0 ? fmtUsd(cur.cost) : `${fmtNum(cur.tokens)} tok`} <span class="dim">(${cur.calls})</span></div>`;
    }
    return `<span class="dim" style="font-size:11.5px">—</span>`;
  }

  // ---- MAIN VIEW: VIRTUAL KEY TREE ----
  function renderTree(root) {
    const { roots, groups, keys, spendSummary } = state.data;

    // First-run onboarding: create/bind the single upstream `keyhub` root key
    if (roots.length === 0) {
      root.innerHTML = `
        <div class="list">
          <div class="row" style="padding:20px 18px;flex-direction:column;align-items:flex-start;gap:12px">
            <div>
              <div class="name" style="font-size:15px">${esc(t("noRootTitle"))}</div>
              <div class="sub" style="white-space:normal;margin-top:5px;max-width:680px">${esc(t("noRootDesc"))}</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn primary" id="onboard-create-root">${esc(t("quickCreateRoot"))}</button>
              <button class="btn" id="onboard-bind-root">${esc(t("bindExistingRoot"))}</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById("onboard-create-root").onclick = async () => {
        try {
          await api("POST", "/roots", { name: "keyhub", description: "Dedicated Magpie upstream key for KeyHub", isDefault: true });
          toast("Created `keyhub` root key in Magpie!");
          await loadAll();
        } catch (e) {
          toast(e.message, "err");
        }
      };
      document.getElementById("onboard-bind-root").onclick = () => openRootModal(null);
      return;
    }

    const q = state.search.trim().toLowerCase();
    const keyMatches = (k) => {
      if (!q) return true;
      const hay = `${k.name} ${k.masked} ${k.owner} ${k.purpose} ${(k.policy?.models || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    };
    const groupMatches = (g) => {
      if (!q) return true;
      return `${g.name} ${g.slug} ${g.description} ${g.owner} ${g.purpose} ${(g.policy?.models || []).join(" ")}`.toLowerCase().includes(q);
    };

    const groupsByParent = new Map(); // key: `${rootId}:${parentGroupId}`
    for (const g of groups) {
      const k = `${g.rootId}:${g.parentGroupId || ""}`;
      if (!groupsByParent.has(k)) groupsByParent.set(k, []);
      groupsByParent.get(k).push(g);
    }

    const keysByGroup = new Map(); // key: `${rootId}:${groupId}`
    for (const k of keys) {
      const mapKey = `${k.rootId}:${k.groupId || ""}`;
      if (!keysByGroup.has(mapKey)) keysByGroup.set(mapKey, []);
      keysByGroup.get(mapKey).push(k);
    }

    const hasVisibleInSubtree = (rootId, groupId) => {
      const subGroups = groupsByParent.get(`${rootId}:${groupId}`) || [];
      const directKeys = keysByGroup.get(`${rootId}:${groupId}`) || [];
      if (directKeys.some(keyMatches)) return true;
      return subGroups.some((sg) => groupMatches(sg) || hasVisibleInSubtree(rootId, sg.id));
    };

    const renderKeyRow = (k, depth) => {
      const padLeft = 20 + depth * 20;
      const expired = k.expiresAt && Date.now() >= Date.parse(k.expiresAt);
      const inlineTags = [
        k.purpose || "",
        k.owner || "",
        k.expiresAt && !expired ? `TTL ${fmtRemaining(k.expiresAt)}` : "",
      ].filter(Boolean);
      const statusHtml = k.off
        ? `<span class="row-meta err">· Off</span>`
        : expired
          ? `<span class="row-meta err">· Expired</span>`
          : "";
      const scope = [
        k.masked,
        ...(k.policy?.models || []).slice(0, 3),
        (k.policy?.models || []).length > 3 ? `+${k.policy.models.length - 3}` : "",
      ].filter(Boolean).join(" · ");

      return `<div class="sub-row" style="padding-left:${padLeft}px">
        <div class="who">
          <div class="name-line">
            <span class="name">${esc(k.name)}</span>
            ${inlineTags.length ? `<span class="row-meta">${esc(inlineTags.join(" · "))}</span>` : ""}
            ${statusHtml}
          </div>
          <div class="sub">${esc(scope)}</div>
        </div>
        <div style="min-width:110px;text-align:right">${renderBudgetCell(k.policy?.budget, k.spend)}</div>
        <div class="actions">
          <button class="btn ghost" data-kact="connect" data-id="${esc(k.id)}">${esc(t("connectSnippet"))}</button>
          <button class="btn ghost" data-kact="edit" data-id="${esc(k.id)}">${esc(t("edit"))}</button>
          <button class="btn ghost" data-kact="toggle" data-id="${esc(k.id)}">${esc(k.off ? t("enable") : t("disable"))}</button>
          <button class="btn ghost" data-kact="rotate" data-id="${esc(k.id)}">${esc(t("rotate"))}</button>
          <button class="btn ghost danger" data-kact="delete" data-id="${esc(k.id)}">${esc(t("delete"))}</button>
        </div>
      </div>`;
    };

    const renderGroupNodes = (rootId, parentGroupId, depth) => {
      const subGroups = (groupsByParent.get(`${rootId}:${parentGroupId}`) || []).filter(
        (g) => !q || groupMatches(g) || hasVisibleInSubtree(rootId, g.id),
      );
      const directKeys = (keysByGroup.get(`${rootId}:${parentGroupId}`) || []).filter(keyMatches);
      const out = [];

      subGroups.forEach((g) => {
        const isOpen = !state.collapsed.has(g.id);
        const padLeft = 14 + depth * 20;
        const pol = g.policy || {};
        const inlineMeta = [g.slug, g.purpose, g.owner].filter((v, i, arr) => v && arr.indexOf(v) === i);
        const subParts = [
          g.description,
          ...(pol.models || []).slice(0, 3),
        ].filter(Boolean).join(" · ");

        out.push(`<div class="row clickable ${isOpen ? "open" : ""}" style="padding-left:${padLeft}px" data-toggle-node="${esc(g.id)}">
          <span class="chev">›</span>
          <div class="who">
            <div class="name-line">
              <span class="name">${esc(g.name)}</span>
              ${inlineMeta.length ? `<span class="row-meta mono">${esc(inlineMeta.join(" · "))}</span>` : ""}
              ${g.off ? `<span class="row-meta err">· Paused</span>` : ""}
            </div>
            ${subParts ? `<div class="sub">${esc(subParts)}</div>` : ""}
          </div>
          <div style="min-width:110px;text-align:right">${renderBudgetCell(pol.budget, g.spend)}</div>
          <div class="actions" data-stop-prop="1">
            <button class="btn ghost" data-gact="add-key" data-id="${esc(g.id)}">${esc(t("addKey"))}</button>
            <button class="btn ghost" data-gact="add-sub" data-id="${esc(g.id)}">${esc(t("addSubGroup"))}</button>
            <button class="btn ghost" data-gact="toggle" data-id="${esc(g.id)}">${esc(g.off ? t("resume") : t("pause"))}</button>
            <button class="btn ghost" data-gact="edit" data-id="${esc(g.id)}">${esc(t("edit"))}</button>
            <button class="btn ghost danger" data-gact="delete" data-id="${esc(g.id)}">${esc(t("delete"))}</button>
          </div>
        </div>`);

        if (isOpen) {
          out.push(...renderGroupNodes(rootId, g.id, depth + 1));
        }
      });

      directKeys.forEach((k) => {
        out.push(renderKeyRow(k, depth));
      });

      return out;
    };

    const singleRoot = roots.length === 1 ? roots[0] : null;
    let listHtml = "";
    if (singleRoot) {
      const topNodes = renderGroupNodes(singleRoot.id, "", 0);
      listHtml = topNodes.length
        ? topNodes.join("")
        : `<div class="empty">${state.lang === "zh" ? "暂无分组或虚拟 Key，点击右上角 + 分组 或 + 新建 Key 开始。" : "No groups or virtual keys yet. Click + Group or + New Key to begin."}</div>`;
    } else {
      const rootBlocks = roots.map((r) => {
        const isOpen = !state.collapsed.has(r.id);
        const rootKeyCount = keys.filter((k) => k.rootId === r.id).length;
        const rootGroupCount = groups.filter((g) => g.rootId === r.id).length;
        const children = isOpen ? renderGroupNodes(r.id, "", 1) : [];

        const healthMeta = r.magpieMissing
          ? `<span class="row-meta err">· Missing in Magpie</span>`
          : r.magpieOff
            ? `<span class="row-meta err">· Magpie Key Off</span>`
            : !r.hasSecret
              ? `<span class="row-meta err">· No Secret</span>`
              : "";

        return `<div class="row clickable ${isOpen ? "open" : ""}" data-toggle-node="${esc(r.id)}">
          <span class="chev">›</span>
          <div class="who">
            <div class="name-line">
              <span class="name">${esc(r.name)}</span>
              <span class="row-meta mono">magpie/${esc(r.magpieKeyName)}</span>
              ${healthMeta}
            </div>
            <div class="sub">${esc(r.magpieKeyMasked || r.magpieKeyId)} · ${rootGroupCount} groups · ${rootKeyCount} virtual keys${r.description ? ` · ${esc(r.description)}` : ""}</div>
          </div>
          <div style="min-width:115px;text-align:right">${renderBudgetCell(r.budget, r.spend)}</div>
          <div class="actions" data-stop-prop="1">
            <button class="btn ghost" data-ract="add-group" data-id="${esc(r.id)}">${esc(t("newGroup"))}</button>
            <button class="btn ghost" data-ract="add-key" data-id="${esc(r.id)}">${esc(t("addKey"))}</button>
            <button class="btn ghost" data-ract="edit" data-id="${esc(r.id)}">${esc(t("edit"))}</button>
          </div>
        </div>${children.join("")}`;
      });
      listHtml = rootBlocks.join("");
    }

    const tot = spendOf({ spend: spendSummary });
    const activeKeys = keys.filter((k) => !k.off).length;
    const singleRootHealth = singleRoot
      ? singleRoot.magpieMissing
        ? ` <span class="row-meta err">· Missing</span>`
        : singleRoot.magpieOff
          ? ` <span class="row-meta err">· Off</span>`
          : !singleRoot.hasSecret
            ? ` <span class="row-meta err">· No Secret</span>`
            : ""
      : "";
    const rootSummaryPrefix = singleRoot
      ? `<button class="btn ghost mono" style="padding:1px 5px;font-size:12px" data-ract="edit" data-id="${esc(singleRoot.id)}" title="Upstream Magpie Root Key">magpie/${esc(singleRoot.magpieKeyName)}</button>${singleRootHealth} · `
      : `Roots <b>${roots.length}</b> · `;

    root.innerHTML = `
      <div class="summary-line">
        <span>${rootSummaryPrefix}Groups <b>${groups.length}</b> · Keys <b>${activeKeys}/${keys.length}</b> · ${esc(state.window)} <b>${tot.cost > 0 ? fmtUsd(tot.cost) : `${fmtNum(tot.tokens)} tok`}</b> (${fmtNum(tot.calls)} calls)</span>
        <div class="toolbar-group">
          <input id="key-search" class="input sm" style="width:220px" placeholder="${esc(t("searchKeys"))}" value="${esc(state.search)}">
          <button class="btn ghost" id="btn-expand-all">${esc(t("expandAll"))}</button>
          <button class="btn ghost" id="btn-collapse-all">${esc(t("collapseAll"))}</button>
        </div>
      </div>

      <div class="list">${listHtml}</div>
    `;

    document.getElementById("key-search").oninput = (e) => {
      state.search = e.target.value;
      renderTree(root);
    };
    document.getElementById("btn-expand-all").onclick = () => {
      state.collapsed.clear();
      renderTree(root);
    };
    document.getElementById("btn-collapse-all").onclick = () => {
      for (const g of groups) state.collapsed.add(g.id);
      renderTree(root);
    };

    root.querySelectorAll("[data-toggle-node]").forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest("[data-stop-prop]")) return;
        const id = row.dataset.toggleNode;
        if (state.collapsed.has(id)) state.collapsed.delete(id);
        else state.collapsed.add(id);
        renderTree(root);
      };
    });

    root.querySelectorAll("[data-ract]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const r = roots.find((x) => x.id === btn.dataset.id);
        if (btn.dataset.ract === "add-group") return openGroupModal(null, { rootId: r.id });
        if (btn.dataset.ract === "add-key") return openKeyModal(null, { rootId: r.id });
        if (btn.dataset.ract === "edit") return openRootModal(r);
      };
    });

    root.querySelectorAll("[data-gact]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const g = groups.find((x) => x.id === btn.dataset.id);
        if (!g) return;
        const act = btn.dataset.gact;
        if (act === "add-key") return openKeyModal(null, { rootId: g.rootId, groupId: g.id });
        if (act === "add-sub") return openGroupModal(null, { rootId: g.rootId, parentGroupId: g.id });
        if (act === "edit") return openGroupModal(g);
        if (act === "toggle") {
          try {
            await api("PUT", `/groups/${encodeURIComponent(g.id)}`, { off: !g.off });
            toast(g.off ? "Group resumed" : "Group paused");
            await loadAll();
          } catch (err) { toast(err.message, "err"); }
          return;
        }
        if (act === "delete") {
          if (!confirm(t("confirmDeleteGroup"))) return;
          try {
            await api("DELETE", `/groups/${encodeURIComponent(g.id)}`);
            toast("Group removed");
            await loadAll();
          } catch (err) { toast(err.message, "err"); }
        }
      };
    });

    root.querySelectorAll("[data-kact]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const k = keys.find((x) => x.id === btn.dataset.id);
        if (!k) return;
        const act = btn.dataset.kact;
        if (act === "connect") return openConnectModal(k);
        if (act === "edit") return openKeyModal(k);
        if (act === "toggle") {
          try {
            await api("PUT", `/keys/${encodeURIComponent(k.id)}`, { off: !k.off });
            toast(k.off ? "Key enabled" : "Key disabled");
            await loadAll();
          } catch (err) { toast(err.message, "err"); }
          return;
        }
        if (act === "rotate") {
          if (!confirm(t("confirmRotateKey"))) return;
          try {
            const res = await api("POST", `/keys/${encodeURIComponent(k.id)}/rotate`, {});
            await loadAll();
            showSecretModal(k.name, res.secret);
          } catch (err) { toast(err.message, "err"); }
          return;
        }
        if (act === "delete") {
          if (!confirm(t("confirmDeleteKey"))) return;
          try {
            await api("DELETE", `/keys/${encodeURIComponent(k.id)}`);
            toast("Key deleted");
            await loadAll();
          } catch (err) { toast(err.message, "err"); }
        }
      };
    });
  }

  // ---- TAB: SETTINGS ----
  function renderSettings(root) {
    const s = state.data.settings || {};
    const cliQuick = `# Create dedicated Magpie 'keyhub' root key
npx magpie-keyhub root init --name keyhub

# Create a group & issue a virtual key into .env
npx magpie-keyhub groups create Reader --slug reader --cost-week 100
npx magpie-keyhub keys create reader-k3s --group reader --purpose prod --write-env ~/Code/reader/.env`;

    root.innerHTML = `
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h2>KeyHub &amp; Magpie Connection</h2></div>
          <div class="form">
            <div class="field">
              <label>Upstream Magpie URL (loopback)</label>
              <input class="input" id="set-gw" value="${esc(s.gatewayUrl || "")}" placeholder="http://127.0.0.1:3425">
            </div>
            <div class="field">
              <label>KeyHub Proxy Public URL (for Copy Connect snippets)</label>
              <input class="input" id="set-pub" value="${esc(s.publicUrl || "")}" placeholder="http://127.0.0.1:3517">
              <div class="hint">Clients send <code>kh_...</code> virtual keys to this endpoint's <code>/v1</code>; KeyHub swaps to the Root Magpie key and streams to Magpie loopback.</div>
            </div>
            <div class="field">
              <label>Magpie Admin Key ${
                s.adminKeySource === "magpie-caller-keys"
                  ? `<span class="chip green">Auto-reused from Magpie (${esc(s.adminKeyName || s.adminKeyMasked)})</span>`
                  : s.hasAdminKey
                    ? `<span class="chip green">Configured (${esc(s.adminKeyMasked)})</span>`
                    : `<span class="chip amber">Not set</span>`
              }</label>
              <input class="input" id="set-key" type="password" placeholder="Optional override (leave blank to reuse Magpie's key)">
            </div>
            <div><button class="btn primary" id="btn-save-settings">${esc(t("saveSettings"))}</button></div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Upstream Magpie Root Keys</h2><button class="btn ghost" id="btn-settings-add-root">${esc(t("addRoot"))}</button></div>
          <div class="list">
            ${(state.data.roots || []).map((r) => `<div class="row">
              <div class="who">
                <div class="name-line"><span class="name">${esc(r.name)}</span><span class="row-meta mono">magpie/${esc(r.magpieKeyName)}</span></div>
                <div class="sub">${esc(r.magpieKeyMasked || r.magpieKeyId)}${r.description ? ` · ${esc(r.description)}` : ""}</div>
              </div>
              <div class="actions"><button class="btn ghost" data-set-edit-root="${esc(r.id)}">${esc(t("edit"))}</button></div>
            </div>`).join("") || `<div class="empty">No root keys configured.</div>`}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>CLI (magpie-keyhub)</h2><button class="btn xs" id="btn-copy-cli">${esc(t("copy"))}</button></div>
          <div class="panel-sub">LAN / K3s proxy mode: ${state.data.listenLan ? `<span class="chip green">Enabled (0.0.0.0)</span>` : `<span class="chip">Loopback only (127.0.0.1)</span>`}</div>
          <pre class="code-box">${esc(cliQuick)}</pre>
        </section>
      </div>
    `;

    document.getElementById("btn-settings-add-root").onclick = () => openRootModal(null);
    root.querySelectorAll("[data-set-edit-root]").forEach((b) => {
      b.onclick = () => {
        const r = (state.data.roots || []).find((x) => x.id === b.dataset.setEditRoot);
        if (r) openRootModal(r);
      };
    });
    document.getElementById("btn-copy-cli").onclick = () => copyText(cliQuick);
    document.getElementById("btn-save-settings").onclick = async () => {
      try {
        const res = await api("PUT", "/settings", {
          gatewayUrl: document.getElementById("set-gw").value.trim(),
          publicUrl: document.getElementById("set-pub").value.trim(),
          adminKey: document.getElementById("set-key").value.trim() || "__KEEP__",
        });
        toast(res.ping?.ok ? "Saved & connected!" : `Saved (${res.ping?.error || "offline"})`, res.ping?.ok ? "ok" : "err");
        await loadAll();
      } catch (e) { toast(e.message, "err"); }
    };
  }

  // ---- MODALS ----
  function openRootModal(existing) {
    const isEdit = Boolean(existing);
    const mKeys = state.data?.magpieKeys || [];
    openModal(
      isEdit ? `Edit Root: ${existing.name}` : t("addRoot"),
      `<div class="form">
        <div class="field"><label>Root Display Name</label><input class="input" id="r-name" value="${esc(existing?.name || "keyhub")}" placeholder="keyhub"></div>
        ${
          !isEdit
            ? `<div class="field">
                <label>Upstream Magpie Gateway Key</label>
                <select class="select" id="r-mk">
                  <option value="">✨ Create a new dedicated key in Magpie (Recommended)</option>
                  ${mKeys.map((k) => `<option value="${esc(k.id)}">${esc(k.name)} (${esc(k.masked || k.id)})</option>`).join("")}
                </select>
              </div>`
            : ""
        }
        <div class="field"><label>Description</label><input class="input" id="r-desc" value="${esc(existing?.description || "")}" placeholder="Primary Magpie upstream key"></div>
        <div class="form-row">
          <div class="field">
            <label>Root Ceiling Period</label>
            <select class="select" id="r-period">
              <option value="">Unlimited</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${existing?.budget?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Root Ceiling (USD)</label><input class="input" id="r-cost" type="number" step="0.01" value="${esc(existing?.budget?.cost || "")}"></div>
        </div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: isEdit ? t("save") : t("create"),
          cls: "primary",
          onClick: async () => {
            const payload = {
              name: document.getElementById("r-name").value.trim(),
              description: document.getElementById("r-desc").value.trim(),
              budget: buildBudget(document.getElementById("r-period").value, document.getElementById("r-cost").value),
            };
            if (!isEdit) payload.magpieKeyId = document.getElementById("r-mk").value;
            try {
              if (isEdit) await api("PUT", `/roots/${encodeURIComponent(existing.id)}`, payload);
              else await api("POST", "/roots", payload);
              closeModal();
              toast(isEdit ? "Root updated" : "Root ready");
              await loadAll();
            } catch (e) { toast(e.message, "err"); }
          },
        },
      ],
    );
  }

  function openGroupModal(existing, defaults = {}) {
    const isEdit = Boolean(existing);
    const roots = state.data?.roots || [];
    const groups = (state.data?.groups || []).filter((g) => !existing || g.id !== existing.id);
    const pol = existing?.policy || {};
    const aliasText = Object.entries(pol.aliases || {}).map(([k, v]) => `${k}=${v}`).join("\n");

    openModal(
      isEdit ? `Edit Group: ${existing.name}` : t("newGroup"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>Name</label><input class="input" id="g-name" value="${esc(existing?.name || "")}" placeholder="Reader"></div>
          <div class="field"><label>Slug</label><input class="input" id="g-slug" value="${esc(existing?.slug || "")}" placeholder="reader"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Root</label>
            <select class="select" id="g-root">
              ${roots.map((r) => `<option value="${esc(r.id)}" ${(existing?.rootId || defaults.rootId) === r.id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Parent Group (optional, for nesting)</label>
            <select class="select" id="g-parent">
              <option value="">Top-level under Root</option>
              ${groups.map((g) => `<option value="${esc(g.id)}" ${(existing?.parentGroupId || defaults.parentGroupId) === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>Owner (person/team, optional)</label><input class="input" id="g-owner" value="${esc(existing?.owner || "")}" placeholder="team-reader"></div>
          <div class="field"><label>Purpose (prod/dev/eval/ci, optional)</label><input class="input" id="g-purpose" value="${esc(existing?.purpose || "")}" placeholder="prod"></div>
        </div>
        <div class="field"><label>Description</label><input class="input" id="g-desc" value="${esc(existing?.description || "")}"></div>
        <div class="field"><label>Allowed Models (comma-separated, blank = inherit all)</label><input class="input mono" id="g-models" value="${esc((pol.models || []).join(", "))}" placeholder="codex/gpt-6.3-astra, group/deepseek-v4-1-flash"></div>
        <div class="field"><label>Model Aliases (alias=provider/model per line)</label><textarea class="textarea" id="g-aliases">${esc(aliasText)}</textarea></div>
        <div class="form-row">
          <div class="field">
            <label>Shared Group Budget Period</label>
            <select class="select" id="g-period">
              <option value="">Unlimited</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${pol.budget?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Shared Group Budget (USD)</label><input class="input" id="g-cost" type="number" step="0.01" value="${esc(pol.budget?.cost || "")}" placeholder="100"></div>
        </div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: isEdit ? t("save") : t("create"),
          cls: "primary",
          onClick: async () => {
            const payload = {
              name: document.getElementById("g-name").value.trim(),
              slug: document.getElementById("g-slug").value.trim() || undefined,
              rootId: document.getElementById("g-root").value,
              parentGroupId: document.getElementById("g-parent").value,
              owner: document.getElementById("g-owner").value.trim(),
              purpose: document.getElementById("g-purpose").value.trim(),
              description: document.getElementById("g-desc").value.trim(),
              policy: {
                models: splitCsv(document.getElementById("g-models").value),
                aliases: parseAliases(document.getElementById("g-aliases").value),
                budget: buildBudget(document.getElementById("g-period").value, document.getElementById("g-cost").value),
              },
            };
            try {
              if (isEdit) await api("PUT", `/groups/${encodeURIComponent(existing.id)}`, payload);
              else await api("POST", "/groups", payload);
              closeModal();
              toast(isEdit ? "Group updated" : "Group created");
              await loadAll();
            } catch (e) { toast(e.message, "err"); }
          },
        },
      ],
    );
  }

  function openKeyModal(existing, defaults = {}) {
    const isEdit = Boolean(existing);
    const roots = state.data?.roots || [];
    const groups = state.data?.groups || [];
    const pol = existing?.policy || {};

    openModal(
      isEdit ? `Edit Key: ${existing.name}` : t("newKey"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>Key / Service Name</label><input class="input" id="k-name" value="${esc(existing?.name || "")}" placeholder="reader-k3s"></div>
          <div class="field">
            <label>Group</label>
            <select class="select" id="k-group">
              <option value="">Directly under Root</option>
              ${groups.map((g) => `<option value="${esc(g.id)}" ${(existing?.groupId || defaults.groupId) === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>Owner (optional)</label><input class="input" id="k-owner" value="${esc(existing?.owner || "")}" placeholder="alice"></div>
          <div class="field"><label>Purpose (prod/dev/eval/ci/personal)</label><input class="input" id="k-purpose" value="${esc(existing?.purpose || "")}" placeholder="prod"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Key Budget Period</label>
            <select class="select" id="k-period">
              <option value="">No key cap (uses group cap)</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${pol.budget?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Key Budget (USD)</label><input class="input" id="k-cost" type="number" step="0.01" value="${esc(pol.budget?.cost || "")}" placeholder="30"></div>
        </div>
        <div class="field"><label>Narrow Models (optional, blank = inherit group)</label><input class="input mono" id="k-models" value="${esc((pol.models || []).join(", "))}"></div>
        ${
          !isEdit
            ? `<div class="form-row">
                <div class="field"><label>Expiration TTL (blank = permanent)</label><input class="input mono" id="k-ttl" placeholder="e.g. 24h, 7d, 30d"></div>
                <div class="field"><label>Import Custom Secret (optional, leave blank to generate kh_…)</label><input class="input" id="k-secret" type="password" placeholder="Leave blank for fresh kh_ key"></div>
              </div>`
            : ""
        }
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: isEdit ? t("save") : t("create"),
          cls: "primary",
          onClick: async () => {
            const groupId = document.getElementById("k-group").value;
            const grp = groups.find((g) => g.id === groupId);
            const rootId = grp?.rootId || defaults.rootId || roots[0]?.id || "";
            const payload = {
              name: document.getElementById("k-name").value.trim(),
              rootId,
              groupId,
              owner: document.getElementById("k-owner").value.trim(),
              purpose: document.getElementById("k-purpose").value.trim(),
              policy: {
                models: splitCsv(document.getElementById("k-models").value),
                budget: buildBudget(document.getElementById("k-period").value, document.getElementById("k-cost").value),
              },
            };
            if (!isEdit) {
              const ttl = document.getElementById("k-ttl").value.trim();
              const secret = document.getElementById("k-secret").value.trim();
              if (ttl) payload.ttl = ttl;
              if (secret) payload.secret = secret;
            }
            try {
              if (isEdit) {
                await api("PUT", `/keys/${encodeURIComponent(existing.id)}`, payload);
                closeModal();
                toast("Key updated");
                await loadAll();
              } else {
                const res = await api("POST", "/keys", payload);
                closeModal();
                await loadAll();
                showSecretModal(res.key.name, res.secret);
              }
            } catch (e) { toast(e.message, "err"); }
          },
        },
      ],
    );
  }

  function openConnectModal(k, plainSecret = "") {
    const base = (state.data?.settings?.publicUrl || "http://127.0.0.1:3517").replace(/\/+$/, "");
    const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
    const secretVal = plainSecret || "<YOUR_KEYHUB_KEY>";
    const envSnippet = `OPENAI_BASE_URL=${v1}\nOPENAI_API_KEY=${secretVal}\nANTHROPIC_BASE_URL=${base}\nANTHROPIC_AUTH_TOKEN=${secretVal}`;
    const curlSnippet = `curl ${v1}/chat/completions \\\n  -H "Authorization: Bearer ${secretVal}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"gpt-6.3-astra","messages":[{"role":"user","content":"Hello"}]}'`;

    openModal(
      `Connect: ${k.name}`,
      `<div class="form">
        <div class="field">
          <label>.env</label>
          <pre class="code-box">${esc(envSnippet)}</pre>
          <div><button class="btn xs" id="cp-env">${esc(t("copy"))} .env</button></div>
        </div>
        <div class="field">
          <label>cURL</label>
          <pre class="code-box">${esc(curlSnippet)}</pre>
          <div><button class="btn xs" id="cp-curl">${esc(t("copy"))} cURL</button></div>
        </div>
      </div>`,
      [{ label: t("close"), cls: "primary", onClick: closeModal }],
    );
    document.getElementById("cp-env").onclick = () => copyText(envSnippet);
    document.getElementById("cp-curl").onclick = () => copyText(curlSnippet);
  }

  function showSecretModal(name, secret) {
    openModal(
      `Key Ready: ${name}`,
      `<div class="secret-alert">
        <strong>${esc(t("secretNotice"))}</strong>
        <pre class="code-box">${esc(secret || "(not returned)")}</pre>
      </div>`,
      [
        { label: t("copy"), cls: "primary", onClick: () => copyText(secret) },
        { label: t("close"), onClick: closeModal },
      ],
    );
  }

  function splitCsv(s) { return String(s || "").split(/[,\n]+/).map((x) => x.trim()).filter(Boolean); }
  function parseAliases(s) {
    const out = {};
    for (const line of String(s || "").split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) { const k = line.slice(0, idx).trim(); const v = line.slice(idx + 1).trim(); if (k && v) out[k] = v; }
    }
    return out;
  }
  function buildBudget(period, costRaw) {
    const cost = Number(costRaw) || 0;
    return period && cost > 0 ? { period, cost } : null;
  }

  document.querySelectorAll(".nav-item").forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });
  document.getElementById("btn-refresh").onclick = loadAll;
  const btnNewRoot = document.getElementById("btn-new-root");
  if (btnNewRoot) btnNewRoot.onclick = () => openRootModal(null);
  document.getElementById("btn-new-group").onclick = () => openGroupModal(null);
  document.getElementById("btn-quick-create").onclick = () => openKeyModal(null);
  document.getElementById("days-select").onchange = (e) => { state.window = e.target.value; renderTab(); };
  document.getElementById("btn-lang").onclick = () => { state.lang = state.lang === "zh" ? "en" : "zh"; safeSet("keyhub_lang", state.lang); renderChrome(); renderTab(); };
  document.getElementById("btn-theme").onclick = () => { state.theme = state.theme === "dark" ? "light" : "dark"; safeSet("keyhub_theme", state.theme); renderChrome(); };
  document.getElementById("modal-close").onclick = closeModal;
  document.getElementById("modal-backdrop").onclick = (e) => { if (e.target.id === "modal-backdrop") closeModal(); };

  applyThemeAndLang();
  loadAll();
})();
