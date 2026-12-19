(() => {
  "use strict";

  const I18N = {
    en: {
      navTree: "Keys",
      navSettings: "Settings ›",
      back: "‹ Back",
      refresh: "Refresh",
      addRoot: "+ Upstream Key",
      newGroup: "+ Group",
      newKey: "+ New Key",
      connected: "Connected",
      disconnected: "Disconnected",
      mockMode: "Mock",
      demoMode: "Demo",
      noRootTitle: "Configure an upstream Magpie Key",
      noRootDesc: "Link an existing Magpie Gateway Key or create a dedicated one so KeyHub can forward requests for your project groups and virtual keys.",
      quickCreateRoot: "Configure Upstream Key",
      bindExistingRoot: "Bind Existing Magpie Key",
      searchKeys: "Filter groups or keys…",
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
      navTree: "Keys",
      navSettings: "设置 ›",
      back: "‹ 返回",
      refresh: "刷新",
      addRoot: "+ 上游 Key",
      newGroup: "+ 分组",
      newKey: "+ 新建 Key",
      connected: "已连接",
      disconnected: "未连接",
      mockMode: "Mock",
      demoMode: "Demo",
      noRootTitle: "配置一个上游 Magpie Key",
      noRootDesc: "新建或绑定任意已有 Magpie Gateway Key 作为转发通道，随后即可按项目分组管理所有虚拟 Key。",
      quickCreateRoot: "配置上游 Key",
      bindExistingRoot: "绑定已有 Magpie Key",
      searchKeys: "搜索分组或 Key…",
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
  const sysLang = String(navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  const paramLang = params.get("lang");
  const paramTheme = params.get("theme");
  const state = {
    lang: paramLang ? (paramLang.toLowerCase().startsWith("zh") ? "zh" : "en") : sysLang,
    theme: paramTheme === "light" || paramTheme === "dark" ? paramTheme : "",
    window: "month",
    data: null,
    collapsed: new Set(),
    search: "",
    staticDemo: Boolean(window.__KEYHUB_STATIC_DEMO__),
  };

  // Monochrome 14px outline icons matching Magpie's native sidebar stroke style
  const ICON_FOLDER = `<svg class="node-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.6h4.8A1.5 1.5 0 0 1 14 6.1v5.4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7z"/></svg>`;
  const ICON_FOLDER_OPEN = `<svg class="node-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 11.5v-7A1.5 1.5 0 0 1 3.5 3h2.6l1.3 1.5h4.6a1.5 1.5 0 0 1 1.5 1.5v.8"/><path d="M2 11.5 3.3 7.2A1.2 1.2 0 0 1 4.45 6.3h9.1a.9.9 0 0 1 .87 1.15l-1.15 4.2a1.3 1.3 0 0 1-1.25.95H3.1A1.1 1.1 0 0 1 2 11.5z"/></svg>`;
  const ICON_KEY = `<svg class="node-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.2" cy="8" r="2.7"/><path d="M7.9 8H14m-2.5 0v2.1M13.5 8v1.6"/></svg>`;

  const t = (k) => (I18N[state.lang] && I18N[state.lang][k]) || I18N.en[k] || k;
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmtUsd = (n) => {
    const v = Number(n || 0);
    if (v <= 0) return "$0.00";
    if (v < 0.001) return "<$0.001";
    if (v < 0.1) return `$${v.toFixed(3)}`;
    return `$${v.toFixed(2)}`;
  };
  const fmtNum = (n) => Number(n || 0).toLocaleString();
  const fmtTok = (n) => {
    const v = Number(n || 0);
    if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
    if (v >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
    return v.toLocaleString();
  };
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

  function openModal(title, bodyHtml, buttons = [], { wide = false } = {}) {
    const modalEl = document.getElementById("modal");
    modalEl.classList.toggle("modal-lg", Boolean(wide));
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
    if (state.theme) document.documentElement.setAttribute("data-theme", state.theme);
    else document.documentElement.removeAttribute("data-theme");
    document.documentElement.lang = state.lang;
    const btnSettings = document.getElementById("btn-settings");
    if (btnSettings) btnSettings.textContent = t("navSettings");
    const searchInput = document.getElementById("key-search");
    if (searchInput) searchInput.placeholder = t("searchKeys");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
  }

  function renderChrome() {
    applyThemeAndLang();
    const d = state.data;
    const toggleAllEl = document.getElementById("btn-toggle-all");
    const summaryEl = document.getElementById("head-summary");
    if (!d) return;

    const modeTag = document.getElementById("mode-tag");
    if (state.staticDemo) {
      modeTag.hidden = false;
      modeTag.textContent = "DEMO";
    } else if (d.mock) {
      modeTag.hidden = false;
      modeTag.textContent = "MOCK";
    } else {
      modeTag.hidden = true;
    }

    if (summaryEl) {
      const tot = spendOf({ spend: d.spendSummary });
      const activeKeys = d.keys.filter((k) => !k.off).length;
      const parts = [
        `${d.groups.length} ${state.lang === "zh" ? "分组" : "groups"}`,
        `${activeKeys}/${d.keys.length} Keys`,
      ];
      if (tot.cost > 0) parts.push(fmtUsd(tot.cost));
      if (tot.tokens > 0 || tot.calls > 0) {
        parts.push(`${fmtTok(tot.tokens)} tok (${fmtNum(tot.calls)})`);
      }
      summaryEl.textContent = parts.join(" · ");
    }

    if (toggleAllEl) {
      const anyExpanded = d.groups.some((g) => !state.collapsed.has(g.id));
      toggleAllEl.textContent = anyExpanded ? t("collapseAll") : t("expandAll");
    }

    const banner = document.getElementById("banner");
    if (!d.connected && !d.mock && !state.staticDemo) {
      banner.hidden = false;
      banner.className = "banner error";
      banner.innerHTML = `<span>${esc(d.connectError || "Magpie Admin API unavailable.")}</span>
        <button class="btn sm" id="banner-go-settings">${esc(t("navSettings"))}</button>`;
      document.getElementById("banner-go-settings").onclick = () => openSettingsModal();
    } else if (state.staticDemo) {
      banner.hidden = false;
      banner.className = "banner";
      banner.innerHTML = `<span>${state.lang === "zh" ? "GitHub Pages 交互 Demo（数据仅存浏览器内存）" : "Interactive GitHub Pages Demo (in-memory only)"}</span>
        <a class="btn sm primary" href="../" style="text-decoration:none">${state.lang === "zh" ? "安装文档" : "Install Docs"}</a>`;
    } else {
      banner.hidden = true;
    }
  }

  function renderTab() {
    const root = document.getElementById("content");
    if (!state.data) return renderLoadingSkeleton(root);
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
        <div class="spend-usd">${budget.cost ? `${fmtUsd(used)} / $${cap}` : `${fmtTok(used)} / ${fmtTok(cap)}`} <span class="dim">/${esc(budget.period)}</span></div>
        <div class="budget-track"><div class="budget-fill ${cls}" style="width:${pct}%"></div></div>
        ${cur.calls > 0 ? `<div class="spend-sub">${fmtTok(cur.tokens)} tok · ${fmtNum(cur.calls)}</div>` : ""}
      </div>`;
    }
    if (cur.cost > 0) {
      return `<div class="spend-usd">${fmtUsd(cur.cost)}</div>
        <div class="spend-sub">${fmtTok(cur.tokens)} tok · ${fmtNum(cur.calls)}</div>`;
    }
    if (cur.tokens > 0 || cur.calls > 0) {
      return `<div class="spend-usd">${fmtTok(cur.tokens)} tok</div>
        <div class="spend-sub">${fmtNum(cur.calls)} ${state.lang === "zh" ? "次" : "calls"}</div>`;
    }
    return `<span class="dim" style="font-size:11.5px">—</span>`;
  }

  // ---- MAIN VIEW: VIRTUAL KEY TREE ----
  function renderTree(root) {
    const { roots, groups, keys } = state.data;

    const q = state.search.trim().toLowerCase();
    const rootById = new Map(roots.map((r) => [r.id, r]));
    const keyMatches = (k) => {
      if (!q) return true;
      const hay = `${k.name} ${k.masked} ${k.owner} ${(k.policy?.models || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    };
    const groupMatches = (g) => {
      if (!q) return true;
      return `${g.name} ${g.slug} ${g.description} ${g.owner} ${(g.policy?.models || []).join(" ")}`.toLowerCase().includes(q);
    };

    const groupsByParent = new Map(); // key: parentGroupId ("" for top-level projects)
    for (const g of groups) {
      const k = g.parentGroupId || "";
      if (!groupsByParent.has(k)) groupsByParent.set(k, []);
      groupsByParent.get(k).push(g);
    }

    const keysByGroup = new Map(); // key: groupId ("" for ungrouped keys)
    for (const k of keys) {
      const mapKey = k.groupId || "";
      if (!keysByGroup.has(mapKey)) keysByGroup.set(mapKey, []);
      keysByGroup.get(mapKey).push(k);
    }

    const hasVisibleInSubtree = (groupId) => {
      const subGroups = groupsByParent.get(groupId) || [];
      const directKeys = keysByGroup.get(groupId) || [];
      if (directKeys.some(keyMatches)) return true;
      return subGroups.some((sg) => groupMatches(sg) || hasVisibleInSubtree(sg.id));
    };

    const renderGuides = (depth) => {
      if (depth <= 0) return "";
      return `<span class="tree-indent" aria-hidden="true">${'<span class="tree-guide"></span>'.repeat(depth)}</span>`;
    };

    const countSubtree = (groupId) => {
      const subs = groupsByParent.get(groupId) || [];
      let totalKeys = (keysByGroup.get(groupId) || []).length;
      for (const sg of subs) {
        totalKeys += countSubtree(sg.id).totalKeys;
      }
      return { directSubGroups: subs.length, totalKeys };
    };

    const renderKeyRow = (k, depth, parentGroup) => {
      const expired = k.expiresAt && Date.now() >= Date.parse(k.expiresAt);
      const keyUp = rootById.get(k.rootId);
      const grpUp = parentGroup ? rootById.get(parentGroup.rootId) : null;
      const showVia = keyUp && ((grpUp && keyUp.id !== grpUp.id) || (!parentGroup && roots.length > 1));
      const inlineTags = [
        showVia ? `via ${keyUp.magpieKeyName || keyUp.name}` : "",
        k.owner || "",
        k.expiresAt && !expired ? `TTL ${fmtRemaining(k.expiresAt)}` : "",
      ].filter(Boolean);
      const statusHtml = k.off
        ? `<span class="row-meta err">· Off</span>`
        : expired
          ? `<span class="row-meta err">· Expired</span>`
          : "";
      const models = k.policy?.models || [];
      const modelScope = [
        ...models.slice(0, 3),
        models.length > 3 ? `+${models.length - 3}` : "",
      ].filter(Boolean).join(" · ");

      return `<div class="sub-row key-row">
        ${renderGuides(depth)}
        ${ICON_KEY}
        <div class="who">
          <div class="name-line">
            <span class="name">${esc(k.name)}</span>
            <span class="key-chip">${esc(k.masked)}</span>
            ${inlineTags.length ? `<span class="row-meta">${esc(inlineTags.join(" · "))}</span>` : ""}
            ${statusHtml}
          </div>
          ${modelScope ? `<div class="sub">${esc(modelScope)}</div>` : ""}
        </div>
        <div class="spend-col">${renderBudgetCell(k.policy?.budget, k.spend)}</div>
        <div class="actions">
          <button class="btn ghost" data-kact="connect" data-id="${esc(k.id)}">${esc(t("connectSnippet"))}</button>
          <button class="btn ghost" data-kact="edit" data-id="${esc(k.id)}">${esc(t("edit"))}</button>
          <button class="btn ghost" data-kact="toggle" data-id="${esc(k.id)}">${esc(k.off ? t("enable") : t("disable"))}</button>
          <button class="btn ghost" data-kact="rotate" data-id="${esc(k.id)}">${esc(t("rotate"))}</button>
          <button class="btn ghost danger" data-kact="delete" data-id="${esc(k.id)}">${esc(t("delete"))}</button>
        </div>
      </div>`;
    };

    const renderGroupNodes = (parentGroupId, depth, parentGroup = null) => {
      const subGroups = (groupsByParent.get(parentGroupId) || []).filter(
        (g) => !q || groupMatches(g) || hasVisibleInSubtree(g.id),
      );
      const directKeys = (keysByGroup.get(parentGroupId) || []).filter(keyMatches);
      const out = [];

      subGroups.forEach((g) => {
        const isOpen = !state.collapsed.has(g.id);
        const pol = g.policy || {};
        const upstream = rootById.get(g.rootId);
        const viaTag = depth === 0 && roots.length > 1 && upstream ? `via ${upstream.name}` : "";
        const counts = countSubtree(g.id);
        const countLabel = counts.directSubGroups > 0
          ? (state.lang === "zh" ? `${counts.directSubGroups} 子组 · ${counts.totalKeys} Keys` : `${counts.directSubGroups} sub · ${counts.totalKeys} keys`)
          : counts.totalKeys > 0
            ? `${counts.totalKeys} ${counts.totalKeys === 1 ? "Key" : "Keys"}`
            : (state.lang === "zh" ? "空分组" : "empty");
        const extraMeta = [
          g.owner || "",
          viaTag,
        ].filter(Boolean);
        const subParts = [
          g.description,
          ...(pol.models || []).slice(0, 3),
        ].filter(Boolean).join(" · ");

        out.push(`<div class="row group-row clickable ${isOpen ? "open" : ""}" data-toggle-node="${esc(g.id)}" title="${esc(g.slug)}">
          ${renderGuides(depth)}
          <span class="chev">›</span>
          ${isOpen ? ICON_FOLDER_OPEN : ICON_FOLDER}
          <div class="who">
            <div class="name-line">
              <span class="name">${esc(g.name)}</span>
              <span class="group-count">${esc(countLabel)}</span>
              ${extraMeta.length ? `<span class="row-meta">${esc(extraMeta.join(" · "))}</span>` : ""}
              ${g.off ? `<span class="row-meta err">· Paused</span>` : ""}
            </div>
            ${subParts ? `<div class="sub">${esc(subParts)}</div>` : ""}
          </div>
          <div class="spend-col">${renderBudgetCell(pol.budget, g.spend)}</div>
          <div class="actions" data-stop-prop="1">
            <button class="btn ghost" data-gact="add-key" data-id="${esc(g.id)}">${esc(t("addKey"))}</button>
            <button class="btn ghost" data-gact="add-sub" data-id="${esc(g.id)}">${esc(t("addSubGroup"))}</button>
            <button class="btn ghost" data-gact="toggle" data-id="${esc(g.id)}">${esc(g.off ? t("resume") : t("pause"))}</button>
            <button class="btn ghost" data-gact="edit" data-id="${esc(g.id)}">${esc(t("edit"))}</button>
            <button class="btn ghost danger" data-gact="delete" data-id="${esc(g.id)}">${esc(t("delete"))}</button>
          </div>
        </div>`);

        if (isOpen) {
          out.push(...renderGroupNodes(g.id, depth + 1, g));
        }
      });

      directKeys.forEach((k) => {
        out.push(renderKeyRow(k, depth, parentGroup));
      });

      return out;
    };

    const topNodes = renderGroupNodes("", 0);
    const listHtml = topNodes.length
      ? topNodes.join("")
      : `<div class="empty">${state.lang === "zh" ? "暂无分组或虚拟 Key，点击右上角 + 分组 或 + 新建 Key 开始。" : "No groups or virtual keys yet. Click + Group or + New Key to begin."}</div>`;

    const unhealthyRoot = roots.find((r) => r.magpieMissing || r.magpieOff || !r.hasSecret);
    const warnHtml = unhealthyRoot
      ? `<div class="banner error"><span>Upstream "${esc(unhealthyRoot.name)}" ${unhealthyRoot.magpieMissing ? "is missing in Magpie" : unhealthyRoot.magpieOff ? "is paused in Magpie" : "secret is unavailable"}.</span></div>`
      : "";

    root.innerHTML = `${warnHtml}<div class="list">${listHtml}</div>`;
    renderChrome();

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

  // ---- SETTINGS MODAL (matches official Magpie popover Settings) ----
  function openSettingsModal() {
    const d = state.data || {};
    const s = d.settings || {};
    const zh = state.lang === "zh";
    const needConnHelp = !d.connected && !d.mock && !state.staticDemo;
    const cliQuick = `# Create a group & issue a virtual key into .env
npx magpie-keyhub groups create Reader --slug reader --cost-week 100
npx magpie-keyhub keys create reader-k3s --group reader --write-env ~/Code/reader/.env`;

    openModal(
      zh ? "设置" : "Settings",
      `<div class="form">
        <div class="settings-sec">
          <div class="field">
            <label>${zh ? "KeyHub 对外代理地址（用于复制接入代码）" : "Public Proxy URL (for Connect snippets)"}</label>
            <input class="input" id="set-pub" value="${esc(s.publicUrl || "")}" placeholder="http://127.0.0.1:3517">
            <div class="hint">${zh ? "客户端将请求发到此地址的 /v1，KeyHub 校验虚拟 Key 后零拷贝转发到本机 Magpie。" : "Clients call /v1 on this URL with kh_... keys; KeyHub forwards to local Magpie."}</div>
          </div>
        </div>

        <div class="settings-sec">
          <details class="cli-details" ${needConnHelp ? "open" : ""}>
            <summary>${zh ? "高级：远程 Magpie 连接（本机插件无需填写）" : "Advanced: Remote Magpie Connection (not needed locally)"}</summary>
            <div class="form" style="margin-top:8px">
              <div class="field">
                <label>${zh ? "上游 Magpie 地址" : "Upstream Magpie URL"}</label>
                <input class="input" id="set-gw" value="${esc(s.gatewayUrl || "")}" placeholder="http://127.0.0.1:3425">
              </div>
              <div class="field">
                <label>${zh ? "Magpie 管理 Key（仅远程或自动新建上游 Key 时需要）" : "Magpie Admin Key (only for remote or auto-creating Magpie keys)"}</label>
                <input class="input" id="set-key" type="password" placeholder="${zh ? "留空则免密走本机直连" : "Leave blank for local zero-config"}">
              </div>
            </div>
          </details>
        </div>

        <div class="settings-sec">
          <details class="cli-details">
            <summary>${zh ? "CLI 快捷命令 (magpie-keyhub)" : "CLI Quickstart (magpie-keyhub)"}</summary>
            <pre class="code-box">${esc(cliQuick)}</pre>
            <div style="margin-top:6px"><button class="btn xs" id="btn-copy-cli">${esc(t("copy"))}</button></div>
          </details>
        </div>
      </div>`,
      [
        { label: t("close"), onClick: closeModal },
        {
          label: t("save"),
          cls: "primary",
          onClick: async () => {
            try {
              const res = await api("PUT", "/settings", {
                gatewayUrl: document.getElementById("set-gw").value.trim(),
                publicUrl: document.getElementById("set-pub").value.trim(),
                adminKey: document.getElementById("set-key").value.trim() || "__KEEP__",
              });
              closeModal();
              toast(res.ping?.ok ? (zh ? "已保存" : "Saved") : `Saved (${res.ping?.error || "offline"})`, res.ping?.ok ? "ok" : "err");
              await loadAll();
            } catch (e) { toast(e.message, "err"); }
          },
        },
      ],
      { wide: true },
    );

    const bodyEl = document.getElementById("modal-body");
    bodyEl.querySelector("#btn-copy-cli").onclick = () => copyText(cliQuick);
  }

  // ---- MODALS ----
  function resolveUpstreamChoices() {
    const roots = state.data?.roots || [];
    const mKeys = state.data?.magpieKeys || [];
    const byMagpieId = new Map();
    for (const k of mKeys) {
      byMagpieId.set(k.id, { id: k.id, name: k.name, masked: k.masked || k.id });
    }
    for (const r of roots) {
      if (r.magpieKeyId && !byMagpieId.has(r.magpieKeyId)) {
        byMagpieId.set(r.magpieKeyId, { id: r.magpieKeyId, name: r.magpieKeyName || r.name, masked: r.magpieKeyMasked || r.magpieKeyId });
      }
    }
    const defaultRoot = roots.find((r) => r.isDefault) || roots[0];
    const defaultMagpieKeyId = defaultRoot?.magpieKeyId || mKeys[0]?.id || "__NEW__";
    return { items: [...byMagpieId.values()], defaultMagpieKeyId, rootById: new Map(roots.map((r) => [r.id, r])) };
  }

  function renderUpstreamSelectOptions({ items, selectedId, inheritLabel, zh }) {
    const opts = [];
    if (inheritLabel) {
      opts.push(`<option value="" ${!selectedId ? "selected" : ""}>${esc(inheritLabel)}</option>`);
    }
    for (const k of items) {
      opts.push(`<option value="${esc(k.id)}" ${selectedId === k.id ? "selected" : ""}>${esc(k.name)} (${esc(k.masked)})</option>`);
    }
    opts.push(`<option value="__NEW__" ${selectedId === "__NEW__" ? "selected" : ""}>${zh ? "+ 在 Magpie 新建上游 Key…" : "+ Create new Magpie key…"}</option>`);
    return opts.join("");
  }

  function bindUpstreamNewToggle(selectEl, newWrapEl) {
    const sync = () => { newWrapEl.hidden = selectEl.value !== "__NEW__"; };
    selectEl.addEventListener("change", sync);
    sync();
  }

  function openGroupModal(existing, defaults = {}) {
    const isEdit = Boolean(existing);
    const zh = state.lang === "zh";
    const groups = (state.data?.groups || []).filter((g) => !existing || g.id !== existing.id);
    const pol = existing?.policy || {};
    const aliasText = Object.entries(pol.aliases || {}).map(([k, v]) => `${k}=${v}`).join("\n");
    const { items: upItems, defaultMagpieKeyId, rootById } = resolveUpstreamChoices();
    const initParentId = existing?.parentGroupId || defaults.parentGroupId || "";
    const curRoot = rootById.get(existing?.rootId || defaults.rootId);
    const initUpId = initParentId && !existing ? "" : (curRoot?.magpieKeyId || defaultMagpieKeyId);
    const periodOpts = [
      ["", zh ? "无限制" : "Unlimited"],
      ["day", zh ? "按天 (day)" : "day"],
      ["week", zh ? "按周 (week)" : "week"],
      ["month", zh ? "按月 (month)" : "month"],
      ["total", zh ? "总计 (total)" : "total"],
    ];

    openModal(
      isEdit ? (zh ? `编辑分组：${existing.name}` : `Edit Group: ${existing.name}`) : t("newGroup"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>${zh ? "分组名称" : "Group Name"}</label><input class="input" id="g-name" value="${esc(existing?.name || "")}" placeholder="Reader"></div>
          <div class="field">
            <label>${zh ? "父分组（可选）" : "Parent Group (optional)"}</label>
            <select class="select" id="g-parent">
              <option value="">${zh ? "顶级分组" : "Top-level Group"}</option>
              ${groups.map((g) => `<option value="${esc(g.id)}" ${initParentId === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>${zh ? "上游 Magpie Key" : "Upstream Magpie Key"}</label>
            <select class="select" id="g-upstream">
              ${renderUpstreamSelectOptions({
                items: upItems,
                selectedId: initUpId,
                inheritLabel: initParentId ? (zh ? "继承父分组上游 Key" : "Inherit parent group") : "",
                zh,
              })}
            </select>
          </div>
          <div class="field"><label>${zh ? "归属人（可选）" : "Owner (optional)"}</label><input class="input" id="g-owner" value="${esc(existing?.owner || "")}" placeholder="${zh ? "团队或个人" : "team / person"}"></div>
        </div>
        <div class="field" id="g-new-up-wrap" hidden>
          <label>${zh ? "新建上游 Magpie Key 名称" : "New Magpie Upstream Key Name"}</label>
          <input class="input" id="g-new-up-name" value="keyhub" placeholder="keyhub">
        </div>
        <div class="field"><label>${zh ? "备注（可选）" : "Description (optional)"}</label><input class="input" id="g-desc" value="${esc(existing?.description || "")}"></div>
        <div class="field"><label>${zh ? "允许模型（留空继承全部）" : "Allowed Models (blank = inherit all)"}</label><div id="g-models-picker"></div></div>
        <div class="field"><label>${zh ? "模型别名（每行 alias=provider/model，可选）" : "Model Aliases (alias=provider/model per line)"}</label><textarea class="textarea" id="g-aliases">${esc(aliasText)}</textarea></div>
        <div class="form-row">
          <div class="field">
            <label>${zh ? "组共享预算周期" : "Shared Group Budget Period"}</label>
            <select class="select" id="g-period">
              ${periodOpts.map(([val, lbl]) => `<option value="${val}" ${(pol.budget?.period || "") === val ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>${zh ? "组共享预算上限 (USD)" : "Shared Group Budget (USD)"}</label><input class="input" id="g-cost" type="number" step="0.01" value="${esc(pol.budget?.cost || "")}" placeholder="100"></div>
        </div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: isEdit ? t("save") : t("create"),
          cls: "primary",
          onClick: async () => {
            const upVal = document.getElementById("g-upstream").value;
            const payload = {
              name: document.getElementById("g-name").value.trim(),
              parentGroupId: document.getElementById("g-parent").value,
              owner: document.getElementById("g-owner").value.trim(),
              description: document.getElementById("g-desc").value.trim(),
              policy: {
                models: getGroupModels(),
                aliases: parseAliases(document.getElementById("g-aliases").value),
                budget: buildBudget(document.getElementById("g-period").value, document.getElementById("g-cost").value),
              },
            };
            if (upVal) {
              payload.upstreamMagpieKeyId = upVal;
              if (upVal === "__NEW__") payload.newUpstreamName = document.getElementById("g-new-up-name").value.trim() || "keyhub";
            }
            try {
              if (isEdit) await api("PUT", `/groups/${encodeURIComponent(existing.id)}`, payload);
              else await api("POST", "/groups", payload);
              closeModal();
              toast(isEdit ? (zh ? "分组已更新" : "Group updated") : (zh ? "分组已创建" : "Group created"));
              await loadAll();
            } catch (e) { toast(e.message, "err"); }
          },
        },
      ],
    );
    bindUpstreamNewToggle(document.getElementById("g-upstream"), document.getElementById("g-new-up-wrap"));
    const getGroupModels = mountModelPicker(document.getElementById("g-models-picker"), pol.models || []);
  }

  function openKeyModal(existing, defaults = {}) {
    const isEdit = Boolean(existing);
    const zh = state.lang === "zh";
    const groups = state.data?.groups || [];
    const pol = existing?.policy || {};
    const { items: upItems, defaultMagpieKeyId, rootById } = resolveUpstreamChoices();
    const initGroupId = existing?.groupId || defaults.groupId || "";
    const initGroup = groups.find((g) => g.id === initGroupId);
    const grpRoot = initGroup ? rootById.get(initGroup.rootId) : null;
    const curRoot = rootById.get(existing?.rootId || defaults.rootId);
    const inheritGroupUp = Boolean(initGroup) && (!existing || !existing.rootId || existing.rootId === initGroup.rootId);
    const initUpId = inheritGroupUp ? "" : (curRoot?.magpieKeyId || defaultMagpieKeyId);
    const periodOpts = [
      ["", zh ? "不单独设上限（跟随分组）" : "No key cap (uses group cap)"],
      ["day", zh ? "按天 (day)" : "day"],
      ["week", zh ? "按周 (week)" : "week"],
      ["month", zh ? "按月 (month)" : "month"],
      ["total", zh ? "总计 (total)" : "total"],
    ];

    openModal(
      isEdit ? (zh ? `编辑 Key：${existing.name}` : `Edit Key: ${existing.name}`) : t("newKey"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>${zh ? "Key 名称" : "Key Name"}</label><input class="input" id="k-name" value="${esc(existing?.name || "")}" placeholder="reader-k3s"></div>
          <div class="field">
            <label>${zh ? "所属分组" : "Group"}</label>
            <select class="select" id="k-group">
              <option value="">${zh ? "无分组（顶级）" : "No group (top-level)"}</option>
              ${groups.map((g) => `<option value="${esc(g.id)}" ${initGroupId === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>${zh ? "上游 Magpie Key" : "Upstream Magpie Key"}</label>
            <select class="select" id="k-upstream">
              ${renderUpstreamSelectOptions({
                items: upItems,
                selectedId: initUpId,
                inheritLabel: initGroup
                  ? (zh ? `继承分组 (${grpRoot?.magpieKeyName || grpRoot?.name || "默认"})` : `Inherit group (${grpRoot?.magpieKeyName || grpRoot?.name || "default"})`)
                  : "",
                zh,
              })}
            </select>
          </div>
          <div class="field"><label>${zh ? "归属人（可选）" : "Owner (optional)"}</label><input class="input" id="k-owner" value="${esc(existing?.owner || "")}" placeholder="${zh ? "团队或个人" : "team / person"}"></div>
        </div>
        <div class="field" id="k-new-up-wrap" hidden>
          <label>${zh ? "新建上游 Magpie Key 名称" : "New Magpie Upstream Key Name"}</label>
          <input class="input" id="k-new-up-name" value="keyhub" placeholder="keyhub">
        </div>
        <div class="form-row">
          <div class="field">
            <label>${zh ? "预算周期" : "Budget Period"}</label>
            <select class="select" id="k-period">
              ${periodOpts.map(([val, lbl]) => `<option value="${val}" ${(pol.budget?.period || "") === val ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>${zh ? "预算上限 (USD)" : "Budget (USD)"}</label><input class="input" id="k-cost" type="number" step="0.01" value="${esc(pol.budget?.cost || "")}" placeholder="30"></div>
        </div>
        <div class="field"><label>${zh ? "限定模型（可选，留空继承分组）" : "Allowed Models (optional, blank = inherit group)"}</label><div id="k-models-picker"></div></div>
        ${
          !isEdit
            ? `<div class="field"><label>${zh ? "有效期 TTL（留空永久）" : "Expiration TTL (blank = permanent)"}</label><input class="input mono" id="k-ttl" placeholder="${zh ? "例如 24h、7d、30d" : "e.g. 24h, 7d, 30d"}"></div>`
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
            const upVal = document.getElementById("k-upstream").value;
            const payload = {
              name: document.getElementById("k-name").value.trim(),
              groupId,
              owner: document.getElementById("k-owner").value.trim(),
              policy: {
                models: getKeyModels(),
                budget: buildBudget(document.getElementById("k-period").value, document.getElementById("k-cost").value),
              },
            };
            if (upVal) {
              payload.upstreamMagpieKeyId = upVal;
              if (upVal === "__NEW__") payload.newUpstreamName = document.getElementById("k-new-up-name").value.trim() || "keyhub";
            } else {
              payload.rootId = "";
            }
            if (!isEdit) {
              const ttl = document.getElementById("k-ttl").value.trim();
              if (ttl) payload.ttl = ttl;
            }
            try {
              if (isEdit) {
                await api("PUT", `/keys/${encodeURIComponent(existing.id)}`, payload);
                closeModal();
                toast(zh ? "Key 已更新" : "Key updated");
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

    const kGroupEl = document.getElementById("k-group");
    const kUpEl = document.getElementById("k-upstream");
    const kNewWrapEl = document.getElementById("k-new-up-wrap");
    kGroupEl.addEventListener("change", () => {
      const g = groups.find((x) => x.id === kGroupEl.value);
      const r = g ? rootById.get(g.rootId) : null;
      const prevVal = kUpEl.value;
      kUpEl.innerHTML = renderUpstreamSelectOptions({
        items: upItems,
        selectedId: g ? "" : (prevVal || defaultMagpieKeyId),
        inheritLabel: g
          ? (zh ? `继承分组 (${r?.magpieKeyName || r?.name || "默认"})` : `Inherit group (${r?.magpieKeyName || r?.name || "default"})`)
          : "",
        zh,
      });
      kNewWrapEl.hidden = kUpEl.value !== "__NEW__";
    });
    bindUpstreamNewToggle(kUpEl, kNewWrapEl);
    const getKeyModels = mountModelPicker(document.getElementById("k-models-picker"), pol.models || []);
  }

  function mountModelPicker(container, initial = []) {
    const selected = [...new Set((initial || []).map((s) => String(s).trim()).filter(Boolean))];
    const catalog = state.data?.models || [];
    const zh = state.lang === "zh";

    container.className = "model-picker";
    container.innerHTML = `
      <div class="pick-tags"></div>
      <input class="input mono" placeholder="${zh ? "搜索 Magpie 模型或路由组（回车添加）…" : "Search Magpie models or group/* (Enter to add)…"}">
      <div class="pick-drop" hidden></div>
    `;
    const tagsEl = container.querySelector(".pick-tags");
    const inputEl = container.querySelector("input");
    const dropEl = container.querySelector(".pick-drop");

    const addModel = (val) => {
      for (const item of splitCsv(val)) {
        if (item && !selected.includes(item)) selected.push(item);
      }
      inputEl.value = "";
      renderTags();
      renderDrop();
    };

    const renderTags = () => {
      tagsEl.innerHTML = selected
        .map((m, idx) => `<span class="pick-tag">${esc(m)}<button type="button" data-rm="${idx}" aria-label="Remove">×</button></span>`)
        .join("");
      tagsEl.querySelectorAll("[data-rm]").forEach((b) => {
        b.onclick = () => {
          selected.splice(Number(b.dataset.rm), 1);
          renderTags();
          renderDrop();
        };
      });
    };

    const renderDrop = () => {
      const q = inputEl.value.trim().toLowerCase();
      const avail = catalog.filter((m) => !selected.includes(m) && (!q || m.toLowerCase().includes(q))).slice(0, 40);
      if (!avail.length && !q) {
        dropEl.hidden = true;
        return;
      }
      const rows = avail.map((m) => {
        const kind = m.startsWith("group/") ? (zh ? "路由组" : "route group") : m.endsWith("/*") ? (zh ? "通配" : "wildcard") : "";
        return `<button type="button" class="pick-opt" data-pick="${esc(m)}"><span>${esc(m)}</span>${kind ? `<span class="pick-kind">${esc(kind)}</span>` : ""}</button>`;
      });
      if (q && !selected.includes(inputEl.value.trim()) && !avail.some((m) => m.toLowerCase() === q)) {
        rows.unshift(`<button type="button" class="pick-opt" data-pick="${esc(inputEl.value.trim())}"><span>+ ${esc(inputEl.value.trim())}</span><span class="pick-kind">${zh ? "自定义" : "custom"}</span></button>`);
      }
      dropEl.innerHTML = rows.join("");
      dropEl.hidden = rows.length === 0;
      dropEl.querySelectorAll("[data-pick]").forEach((b) => {
        b.onmousedown = (e) => {
          e.preventDefault();
          addModel(b.dataset.pick);
        };
      });
    };

    inputEl.onfocus = renderDrop;
    inputEl.oninput = renderDrop;
    inputEl.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (inputEl.value.trim()) addModel(inputEl.value);
      } else if (e.key === "Escape") {
        dropEl.hidden = true;
      }
    };
    inputEl.onblur = () => { setTimeout(() => { dropEl.hidden = true; }, 120); };

    renderTags();
    return () => {
      if (inputEl.value.trim()) addModel(inputEl.value);
      return [...selected];
    };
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

  document.getElementById("btn-settings").onclick = () => openSettingsModal();
  document.getElementById("key-search").oninput = (e) => { state.search = e.target.value; renderTab(); };
  document.getElementById("btn-toggle-all").onclick = () => {
    const groups = state.data?.groups || [];
    const anyExpanded = groups.some((g) => !state.collapsed.has(g.id));
    if (anyExpanded) { for (const g of groups) state.collapsed.add(g.id); }
    else { state.collapsed.clear(); }
    renderTab();
  };
  document.getElementById("btn-new-group").onclick = () => openGroupModal(null);
  document.getElementById("btn-quick-create").onclick = () => openKeyModal(null);
  document.getElementById("days-select").onchange = (e) => { state.window = e.target.value; renderChrome(); renderTab(); };
  document.getElementById("modal-close").onclick = closeModal;
  document.getElementById("modal-backdrop").onclick = (e) => { if (e.target.id === "modal-backdrop") closeModal(); };

  applyThemeAndLang();
  loadAll();
})();
