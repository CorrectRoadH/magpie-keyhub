(() => {
  "use strict";

  const I18N = {
    en: {
      navTree: "Key Tree",
      navSettings: "Settings",
      refresh: "Refresh",
      newKey: "+ New Key",
      newProject: "+ Group",
      connected: "Connected",
      disconnected: "Disconnected",
      mockMode: "Mock",
      demoMode: "Demo",
      noData: "No keys yet",
      syncPolicy: "Sync Policy",
      enableAll: "Enable Group",
      pauseAll: "Pause Group",
      edit: "Edit",
      delete: "Delete",
      createKey: "+ Key",
      createIssuer: "+ Issuer",
      issueChild: "Issue Child",
      saveSecret: "Save Secret",
      allTypes: "All",
      staticKeys: "Static",
      issuerParents: "Issuer",
      childKeys: "Child",
      searchKeys: "Filter groups, keys, models…",
      expandAll: "Expand All",
      collapseAll: "Collapse All",
      connectSnippet: "Connect",
      rotate: "Rotate",
      enable: "Enable",
      disable: "Disable",
      revoke: "Revoke",
      saveSettings: "Save & Test Connection",
      cancel: "Cancel",
      save: "Save",
      create: "Create",
      copy: "Copy",
      copied: "Copied to clipboard",
      close: "Close",
      confirmDeleteProject: "Remove this group definition? (Underlying Magpie keys are NOT deleted.)",
      confirmDeleteKey: "Permanently delete this Magpie Gateway Key?",
      confirmRotateKey: "Rotate this key? The old secret stops working immediately.",
      secretNotice: "Save this key secret now — Magpie only returns it once.",
    },
    zh: {
      navTree: "Key 树",
      navSettings: "设置",
      refresh: "刷新",
      newKey: "+ 新建 Key",
      newProject: "+ 项目组",
      connected: "已连接",
      disconnected: "未连接",
      mockMode: "Mock",
      demoMode: "Demo",
      noData: "暂无 Key",
      syncPolicy: "同步组策略",
      enableAll: "全组启用",
      pauseAll: "全组暂停",
      edit: "编辑",
      delete: "删除",
      createKey: "+ Key",
      createIssuer: "+ Issuer",
      issueChild: "签发子 Key",
      saveSecret: "存父密钥",
      allTypes: "全部",
      staticKeys: "静态",
      issuerParents: "Issuer",
      childKeys: "子 Key",
      searchKeys: "搜索项目组、Key 名称、模型…",
      expandAll: "全部展开",
      collapseAll: "全部折叠",
      connectSnippet: "接入",
      rotate: "轮换",
      enable: "启用",
      disable: "停用",
      revoke: "吊销",
      saveSettings: "保存并测试连接",
      cancel: "取消",
      save: "保存",
      create: "创建",
      copy: "复制",
      copied: "已复制到剪贴板",
      close: "关闭",
      confirmDeleteProject: "仅删除该分组定义？（不会删除 Magpie 底层已有的 Key）",
      confirmDeleteKey: "确定永久删除这把 Magpie Gateway Key？正在使用它的服务会立即 401。",
      confirmRotateKey: "确定轮换密钥？旧密钥会立即失效。",
      secretNotice: "请立刻保存此明文密钥 —— Magpie 仅在创建或轮换时返回一次。",
    },
  };

  const safeGetStorage = (k) => {
    try { return localStorage.getItem(k); } catch { return null; }
  };
  const safeSetStorage = (k, v) => {
    try { localStorage.setItem(k, v); } catch { /* sandbox opaque origin */ }
  };

  const params = new URLSearchParams(location.search);
  const state = {
    lang: params.get("lang")?.startsWith("en") ? "en" : (params.get("lang")?.startsWith("zh") ? "zh" : (safeGetStorage("keyhub_lang") || "zh")),
    theme: params.get("theme") || safeGetStorage("keyhub_theme") || "dark",
    tab: params.get("tab") === "settings" ? "settings" : "tree",
    days: 30,
    data: null,
    collapsedGroups: new Set(),
    keyFilterType: "all",
    keySearch: "",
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
  const fmtTime = (iso) => {
    if (!iso) return "-";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const fmtRemaining = (iso) => {
    if (!iso) return "-";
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
        <span class="skeleton" style="width:140px;height:14px"></span>
        <span class="skeleton" style="width:110px;height:14px"></span>
        <span class="skeleton" style="width:100px;height:14px"></span>
      </div>
      <div class="list">
        ${Array.from({ length: 5 }, () => `<div class="row"><span class="skeleton" style="width:100%;height:18px"></span></div>`).join("")}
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
      banner.innerHTML = `<span>${state.lang === "zh" ? "GitHub Pages 交互 Demo（数据仅存于浏览器内存，可自由体验树形 Key 组与原生 Issuer 签发）。" : "Interactive GitHub Pages Demo — runs in browser memory."}</span>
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

  function pickSpendBucket(spendObj) {
    if (!spendObj) return { calls: 0, tokens: 0, cost: 0 };
    if (state.days === 1) return spendObj.today || { calls: 0, tokens: 0, cost: 0 };
    if (state.days === 0) return spendObj.total || { calls: 0, tokens: 0, cost: 0 };
    return spendObj.month || { calls: 0, tokens: 0, cost: 0 };
  }

  // ---- MAIN VIEW: UNIFIED MAGPIE-NATIVE KEY TREE ----
  function renderTree(root) {
    const { projects, keys, spendSummary } = state.data;
    const keyById = new Map(keys.map((k) => [k.id, k]));
    const winLabel = state.days === 1 ? "Today" : state.days === 0 ? "Total" : "Month";
    const totalB = pickSpendBucket(spendSummary);
    const activeKeys = keys.filter((k) => !k.off).length;
    const issuerCount = keys.filter((k) => k.issues).length;
    const childCount = keys.filter((k) => k.issuer).length;

    const q = state.keySearch.trim().toLowerCase();
    const keyMatches = (k) => {
      if (state.keyFilterType === "static" && (k.issues || k.issuer)) return false;
      if (state.keyFilterType === "issuer" && !k.issues) return false;
      if (state.keyFilterType === "child" && !k.issuer) return false;
      if (!q) return true;
      const hay = `${k.name} ${k.id} ${(k.models || []).join(" ")} ${(k.accounts || []).join(" ")} ${k.projectName}`.toLowerCase();
      return hay.includes(q);
    };

    // Build tree groups: each Project + optional Unassigned group
    const treeGroups = projects.map((p) => {
      const allMembers = keys.filter((k) => k.projectId === p.id);
      const projNameMatch = q && `${p.name} ${p.slug} ${p.description} ${p.keyPrefix}`.toLowerCase().includes(q);
      const visibleMembers = projNameMatch ? allMembers : allMembers.filter(keyMatches);
      return {
        id: p.id,
        project: p,
        name: p.name,
        color: p.color,
        prefix: p.keyPrefix,
        description: p.description || p.slug,
        allMembers,
        visibleMembers,
        spend: pickSpendBucket(p.stats?.spend),
      };
    });

    const unassignedAll = keys.filter((k) => !k.projectId);
    const unassignedVisible = unassignedAll.filter(keyMatches);
    if (unassignedVisible.length > 0) {
      let cost = 0, calls = 0, tokens = 0;
      for (const k of unassignedAll) {
        const b = pickSpendBucket(k.spend);
        cost += b.cost; calls += b.calls; tokens += b.tokens;
      }
      treeGroups.push({
        id: "__unassigned__",
        project: null,
        name: state.lang === "zh" ? "未分组" : "Unassigned",
        color: "#7c7c86",
        prefix: "",
        description: state.lang === "zh" ? "尚未归入任何项目组的 Key" : "Keys not yet assigned to a group",
        allMembers: unassignedAll,
        visibleMembers: unassignedVisible,
        spend: { cost, calls, tokens },
      });
    }

    const filteredGroups = treeGroups.filter((g) => {
      if (q || state.keyFilterType !== "all") {
        return g.visibleMembers.length > 0 || (g.project && q && `${g.name} ${g.project.slug}`.toLowerCase().includes(q));
      }
      return true;
    });

    const renderKeyNode = (k, { isChild = false, branch = "├─" } = {}) => {
      const roleChip = k.issues
        ? `<span class="chip purple">Issuer</span>`
        : k.issuer
          ? `<span class="chip blue">Child · ${esc(fmtRemaining(k.expires))}</span>`
          : k.admin
            ? `<span class="chip amber">Admin</span>`
            : k.readOnly
              ? `<span class="chip">Read-only</span>`
              : "";
      const statusChip = k.off ? `<span class="chip red">Off</span>` : `<span class="chip green">On</span>`;

      const kb = pickSpendBucket(k.spend);
      let budgetHtml = `<span class="dim" style="font-size:11.5px">${kb.cost > 0 ? `${fmtUsd(kb.cost)}` : "—"}</span>`;
      if (k.limit && (k.limit.cost || k.limit.tokens)) {
        const cap = k.limit.cost || k.limit.tokens;
        const used = k.limit.cost
          ? (k.used?.cost ?? k.limit.usedCost ?? 0)
          : (k.used?.tokens ?? k.limit.usedTokens ?? 0);
        const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
        const cls = pct >= 95 ? "full" : pct >= 75 ? "warn" : "";
        budgetHtml = `<div class="budget-cell">
          <div class="mono" style="font-size:11.5px;text-align:right">${k.limit.cost ? `$${Number(used).toFixed(2)} / $${cap}` : `${fmtNum(used)} / ${fmtNum(cap)}`} <span class="dim">/${esc(k.limit.period)}</span></div>
          <div class="budget-track"><div class="budget-fill ${cls}" style="width:${pct}%"></div></div>
        </div>`;
      } else if (kb.cost > 0) {
        budgetHtml = `<div class="mono" style="font-size:11.5px;text-align:right">${fmtUsd(kb.cost)} <span class="dim">${winLabel.toLowerCase()}</span></div>`;
      }

      const scopeParts = [
        k.masked || k.id,
        ...(k.accounts || []),
        ...(k.models || []).slice(0, 3),
        (k.models || []).length > 3 ? `+${k.models.length - 3}` : "",
      ].filter(Boolean);

      return `<div class="sub-row ${isChild ? "child-row" : ""}">
        <span class="tree-branch">${branch}</span>
        <div class="who">
          <div class="name-line">
            <span class="name">${esc(k.name)}</span>
            ${roleChip}
            ${statusChip}
          </div>
          <div class="sub">${esc(scopeParts.join(" · "))}</div>
        </div>
        <div style="min-width:125px;text-align:right">${budgetHtml}</div>
        <div class="actions">
          <button class="btn xs" data-kact="connect" data-id="${esc(k.id)}">${esc(t("connectSnippet"))}</button>
          ${k.issues ? `<button class="btn purple xs" data-act="issue-child" data-id="${esc(k.id)}">${esc(t("issueChild"))}</button>` : ""}
          ${k.issues && !k.hasStoredIssuerSecret ? `<button class="btn xs" data-kact="save-secret" data-id="${esc(k.id)}">${esc(t("saveSecret"))}</button>` : ""}
          ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="edit" data-id="${esc(k.id)}">${esc(t("edit"))}</button>` : ""}
          ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="toggle" data-id="${esc(k.id)}">${esc(k.off ? t("enable") : t("disable"))}</button>` : ""}
          ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="rotate" data-id="${esc(k.id)}">${esc(t("rotate"))}</button>` : ""}
          ${!k.admin ? `<button class="btn danger xs" data-kact="delete" data-id="${esc(k.id)}">${esc(k.issuer ? t("revoke") : t("delete"))}</button>` : ""}
        </div>
      </div>`;
    };

    const treeHtml = filteredGroups.length
      ? filteredGroups
          .map((g) => {
            const p = g.project;
            const pol = p?.policy || {};
            const budgetStr = pol.limit
              ? `${pol.limit.cost ? `$${pol.limit.cost}` : `${fmtNum(pol.limit.tokens)} tok`}/${pol.limit.period}`
              : "";
            const isOpen = !state.collapsedGroups.has(g.id);

            // Build 2nd & 3rd levels: top-level keys (non-child, or orphan child) with Issuer children nested right below their parent
            const topKeys = g.visibleMembers.filter((k) => !k.issuer || !g.visibleMembers.some((x) => x.id === k.issuer));
            const childrenByParent = new Map();
            for (const k of g.visibleMembers) {
              if (k.issuer && g.visibleMembers.some((x) => x.id === k.issuer)) {
                if (!childrenByParent.has(k.issuer)) childrenByParent.set(k.issuer, []);
                childrenByParent.get(k.issuer).push(k);
              }
            }

            const keyNodes = [];
            topKeys.forEach((k, idx) => {
              const kids = childrenByParent.get(k.id) || [];
              const isLast = idx === topKeys.length - 1;
              keyNodes.push(renderKeyNode(k, { isChild: false, branch: isLast && !kids.length ? "└─" : "├─" }));
              kids.forEach((ck, ci) => {
                keyNodes.push(renderKeyNode(ck, { isChild: true, branch: ci === kids.length - 1 ? "└─" : "├─" }));
              });
            });

            const policyBar = p
              ? `<div class="group-bar">
                  <div class="group-bar-left">
                    <span>Policy:</span>
                    ${(pol.accounts || []).map((a) => `<span class="chip green">${esc(a)}</span>`).join("")}
                    ${(pol.models || []).map((m) => `<span class="chip">${esc(m)}</span>`).join("")}
                    ${budgetStr ? `<span class="chip amber">${esc(budgetStr)}</span>` : ""}
                    ${!(pol.accounts?.length || pol.models?.length || budgetStr) ? `<span class="dim">No default restrictions</span>` : ""}
                  </div>
                  <div class="group-bar-right">
                    <button class="btn xs" data-act="proj-sync" data-id="${esc(p.id)}">${esc(t("syncPolicy"))}</button>
                    <button class="btn xs" data-act="proj-pause" data-id="${esc(p.id)}">${esc(t("pauseAll"))}</button>
                    <button class="btn xs" data-act="proj-enable" data-id="${esc(p.id)}">${esc(t("enableAll"))}</button>
                    <button class="btn danger xs" data-act="proj-del" data-id="${esc(p.id)}">${esc(t("delete"))}</button>
                  </div>
                </div>`
              : "";

            const bodyHtml = isOpen
              ? `<div class="group-body">
                  ${policyBar}
                  ${keyNodes.length ? keyNodes.join("") : `<div class="sub-row"><span class="dim">${esc(t("noData"))}</span></div>`}
                </div>`
              : "";

            const activeInGroup = g.allMembers.filter((k) => !k.off).length;
            return `<div class="row clickable ${isOpen ? "open" : ""}" data-toggle-proj="${esc(g.id)}">
              <span class="chev">▸</span>
              <span class="proj-dot" style="background:${esc(g.color)}"></span>
              <div class="who">
                <div class="name-line">
                  <span class="name">${esc(g.name)}</span>
                  ${g.prefix ? `<span class="chip blue">${esc(g.prefix)}*</span>` : ""}
                  ${p?.issuerKey ? `<span class="chip purple">Issuer</span>` : ""}
                  ${budgetStr ? `<span class="chip amber">${esc(budgetStr)}</span>` : ""}
                </div>
                <div class="sub">${esc(g.description)}</div>
              </div>
              <div class="metrics">
                <div class="metric-item"><div class="m-lbl">Keys</div><div class="m-val">${activeInGroup}/${g.allMembers.length}</div></div>
                <div class="metric-item"><div class="m-lbl">${winLabel}</div><div class="m-val">${fmtUsd(g.spend.cost)}</div></div>
              </div>
              <div class="actions" data-stop-prop="1">
                ${
                  p
                    ? `<button class="btn primary xs" data-act="proj-add-key" data-id="${esc(p.id)}">${esc(t("createKey"))}</button>
                       ${
                         p.issuerKey
                           ? `<button class="btn purple xs" data-act="issue-child" data-id="${esc(p.issuerKey.id)}">${esc(t("issueChild"))}</button>`
                           : `<button class="btn purple xs" data-act="proj-create-issuer" data-id="${esc(p.id)}">${esc(t("createIssuer"))}</button>`
                       }
                       <button class="btn xs" data-act="edit-proj" data-id="${esc(p.id)}">${esc(t("edit"))}</button>`
                    : ""
                }
              </div>
            </div>${bodyHtml}`;
          })
          .join("")
      : `<div class="empty">${esc(t("noData"))}</div>`;

    root.innerHTML = `
      <div class="summary-strip">
        <span class="s-item">${winLabel} <b>${fmtUsd(totalB.cost)}</b></span>
        <span class="s-item">Calls <b>${fmtNum(totalB.calls)}</b></span>
        <span class="s-item">Keys <b>${activeKeys}/${keys.length}</b></span>
        <span class="s-item">Groups <b>${projects.length}</b></span>
        ${issuerCount ? `<span class="s-item">Issuer <b>${issuerCount}</b> (${childCount} child)</span>` : ""}
      </div>

      <div class="toolbar">
        <div class="toolbar-group">
          <div class="seg" id="key-type-seg">
            <button data-v="all" class="${state.keyFilterType === "all" ? "active" : ""}">${esc(t("allTypes"))}</button>
            <button data-v="static" class="${state.keyFilterType === "static" ? "active" : ""}">${esc(t("staticKeys"))}</button>
            <button data-v="issuer" class="${state.keyFilterType === "issuer" ? "active" : ""}">${esc(t("issuerParents"))}</button>
            <button data-v="child" class="${state.keyFilterType === "child" ? "active" : ""}">${esc(t("childKeys"))}</button>
          </div>
          <input id="key-search" class="input sm" style="width:230px" placeholder="${esc(t("searchKeys"))}" value="${esc(state.keySearch)}">
        </div>
        <div class="toolbar-group">
          <button class="btn xs" id="btn-expand-all">${esc(t("expandAll"))}</button>
          <button class="btn xs" id="btn-collapse-all">${esc(t("collapseAll"))}</button>
        </div>
      </div>

      <div class="list">${treeHtml}</div>
    `;

    document.querySelectorAll("#key-type-seg button").forEach((b) => {
      b.onclick = () => {
        state.keyFilterType = b.dataset.v;
        renderTree(root);
      };
    });
    document.getElementById("key-search").oninput = (e) => {
      state.keySearch = e.target.value;
      renderTree(root);
    };
    document.getElementById("btn-expand-all").onclick = () => {
      state.collapsedGroups.clear();
      renderTree(root);
    };
    document.getElementById("btn-collapse-all").onclick = () => {
      for (const g of filteredGroups) state.collapsedGroups.add(g.id);
      renderTree(root);
    };

    root.querySelectorAll("[data-toggle-proj]").forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest("[data-stop-prop]")) return;
        const id = row.dataset.toggleProj;
        if (state.collapsedGroups.has(id)) state.collapsedGroups.delete(id);
        else state.collapsedGroups.add(id);
        renderTree(root);
      };
    });

    root.querySelectorAll("[data-kact]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const act = btn.dataset.kact;
        const k = keyById.get(id);
        if (!k) return;
        if (act === "connect") return openConnectModal(k);
        if (act === "save-secret") return openSaveIssuerSecretModal(k);
        if (act === "edit") return openEditKeyModal(k);
        if (act === "toggle") {
          try {
            await api("PUT", `/keys/${encodeURIComponent(id)}`, { enabled: Boolean(k.off) });
            toast(k.off ? "Key enabled" : "Key disabled");
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }
        if (act === "rotate") {
          if (!confirm(t("confirmRotateKey"))) return;
          try {
            const res = await api("POST", `/keys/${encodeURIComponent(id)}/rotate`, {});
            await loadAll();
            showSecretModal(k.name, res.secret);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }
        if (act === "delete") {
          if (!confirm(t("confirmDeleteKey"))) return;
          try {
            await api("DELETE", `/keys/${encodeURIComponent(id)}`);
            toast("Key removed");
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
        }
      };
    });

    root.querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const act = btn.dataset.act;
        const proj = projects.find((x) => x.id === id);
        if (act === "edit-proj") return openProjectModal(proj);
        if (act === "proj-add-key") return openCreateKeyModal(id);
        if (act === "issue-child") return openIssueChildModal(id);
        if (act === "proj-create-issuer") {
          try {
            const res = await api("POST", `/projects/${encodeURIComponent(id)}/create-issuer`, {});
            await loadAll();
            showSecretModal(res.key.name, res.secret, { isIssuer: true });
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }
        if (act === "proj-sync") {
          try {
            const res = await api("POST", `/projects/${encodeURIComponent(id)}/sync`, { includeLimit: false });
            toast(`Synced ${res.updated.length}/${res.total} keys`);
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }
        if (act === "proj-pause" || act === "proj-enable") {
          try {
            const enabled = act === "proj-enable";
            const res = await api("POST", `/projects/${encodeURIComponent(id)}/toggle`, { enabled });
            toast(`${enabled ? "Enabled" : "Paused"} ${res.updated.length} keys`);
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }
        if (act === "proj-del") {
          if (!confirm(t("confirmDeleteProject"))) return;
          try {
            await api("DELETE", `/projects/${encodeURIComponent(id)}`);
            toast("Group deleted");
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
        }
      };
    });
  }

  // ---- TAB: SETTINGS ----
  function renderSettings(root) {
    const s = state.data.settings || {};
    const cliQuick = `npx magpie-keyhub login --gateway ${s.publicUrl || s.gatewayUrl || "https://magpie.example.com"} --admin-key <ADMIN_KEY>
npx magpie-keyhub projects list
npx magpie-keyhub keys create reader-eval --project eval --cost-week 30 --write-env .env`;

    root.innerHTML = `
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h2>Magpie Management API</h2></div>
          <div class="form">
            <div class="field">
              <label>Magpie Gateway Base URL (loopback)</label>
              <input class="input" id="set-gw" value="${esc(s.gatewayUrl || "")}" placeholder="http://127.0.0.1:3425">
            </div>
            <div class="field">
              <label>Public / Client Base URL (for Copy Connect)</label>
              <input class="input" id="set-pub" value="${esc(s.publicUrl || "")}" placeholder="https://ai.example.com">
            </div>
            <div class="field">
              <label>Admin Gateway Key ${
                s.adminKeySource === "magpie-caller-keys"
                  ? `<span class="chip green">Auto-reused from Magpie (${esc(s.adminKeyName || s.adminKeyMasked)})</span>`
                  : s.hasAdminKey
                    ? `<span class="chip green">Configured (${esc(s.adminKeyMasked)})</span>`
                    : `<span class="chip amber">Not set</span>`
              }</label>
              <input class="input" id="set-key" type="password" placeholder="${s.hasAdminKey ? "Optional override (leave blank to reuse Magpie's key)" : "mgp_..."}">
              <div class="hint">Auto-discovers Magpie's own Admin Key from <code>${esc(state.data.configDir)}/caller-keys.json</code>.</div>
            </div>
            <div>
              <button class="btn primary" id="btn-save-settings">${esc(t("saveSettings"))}</button>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>CLI (magpie-keyhub)</h2><button class="btn xs" id="btn-copy-cli">${esc(t("copy"))}</button></div>
          <div class="panel-sub">Same npm package provides a standalone CLI for terminal &amp; CI automation.</div>
          <pre class="code-box">${esc(cliQuick)}</pre>
        </section>
      </div>
    `;

    document.getElementById("btn-copy-cli").onclick = () => copyText(cliQuick);
    document.getElementById("btn-save-settings").onclick = async () => {
      const gatewayUrl = document.getElementById("set-gw").value.trim();
      const publicUrl = document.getElementById("set-pub").value.trim();
      const adminKeyRaw = document.getElementById("set-key").value.trim();
      try {
        const res = await api("PUT", "/settings", {
          gatewayUrl,
          publicUrl,
          adminKey: adminKeyRaw || "__KEEP__",
        });
        if (res.ping?.ok) toast("Saved & connected to Magpie!");
        else toast(`Saved, ping failed: ${res.ping?.error || "error"}`, "err");
        await loadAll();
      } catch (e) {
        toast(e.message, "err");
      }
    };
  }

  // ---- MODALS ----
  function openProjectModal(proj) {
    const isEdit = Boolean(proj);
    const pol = proj?.policy || {};
    const aliasText = Object.entries(pol.aliases || {}).map(([k, v]) => `${k}=${v}`).join("\n");
    const issuers = (state.data?.keys || []).filter((k) => k.issues);

    openModal(
      isEdit ? `Edit Group: ${proj.name}` : t("newProject"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>Name</label><input class="input" id="m-name" value="${esc(proj?.name || "")}" placeholder="Production Services"></div>
          <div class="field"><label>Slug</label><input class="input" id="m-slug" value="${esc(proj?.slug || "")}" placeholder="prod"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Key Prefix (auto-matches keys)</label><input class="input" id="m-prefix" value="${esc(proj?.keyPrefix ?? "")}" placeholder="prod/"></div>
          <div class="field"><label>Color</label><input class="input" id="m-color" type="color" value="${esc(proj?.color || "#3b82f6")}" style="height:34px;padding:3px"></div>
        </div>
        <div class="field"><label>Description</label><input class="input" id="m-desc" value="${esc(proj?.description || "")}"></div>
        <div class="field">
          <label>Allowed Account Groups / Accounts (comma-separated, e.g. @prod-pool)</label>
          <input class="input mono" id="m-accounts" value="${esc((pol.accounts || []).join(", "))}">
          <div class="hint">Available: ${(state.data?.accountGroups || []).map((g) => `@${g.id}`).join(", ") || "none"}</div>
        </div>
        <div class="field">
          <label>Allowed Models / Routing Groups (comma-separated, blank = all)</label>
          <input class="input mono" id="m-models" value="${esc((pol.models || []).join(", "))}">
        </div>
        <div class="field">
          <label>Model Aliases (one per line: alias=provider/model)</label>
          <textarea class="textarea" id="m-aliases">${esc(aliasText)}</textarea>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Default Budget Period</label>
            <select class="select" id="m-period">
              <option value="">None</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${pol.limit?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Default Budget (USD)</label><input class="input" id="m-cost" type="number" step="0.01" value="${esc(pol.limit?.cost || "")}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Max Concurrency</label><input class="input" id="m-conc" type="number" value="${esc(pol.maxConcurrency || 0)}"></div>
          <div class="field">
            <label>Linked Native Issuer Parent Key</label>
            <select class="select" id="m-issuer">
              <option value="">None</option>
              ${issuers.map((k) => `<option value="${esc(k.id)}" ${proj?.issuerKeyId === k.id ? "selected" : ""}>${esc(k.name)} (${esc(k.masked || k.id)})</option>`).join("")}
            </select>
          </div>
        </div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: isEdit ? t("save") : t("create"),
          cls: "primary",
          onClick: async () => {
            const payload = {
              name: document.getElementById("m-name").value.trim(),
              slug: document.getElementById("m-slug").value.trim() || undefined,
              keyPrefix: document.getElementById("m-prefix").value.trim(),
              color: document.getElementById("m-color").value,
              description: document.getElementById("m-desc").value.trim(),
              issuerKeyId: document.getElementById("m-issuer").value,
              policy: {
                accounts: splitCsv(document.getElementById("m-accounts").value),
                models: splitCsv(document.getElementById("m-models").value),
                aliases: parseAliases(document.getElementById("m-aliases").value),
                limit: buildLimit(document.getElementById("m-period").value, document.getElementById("m-cost").value),
                maxConcurrency: Number(document.getElementById("m-conc").value) || 0,
              },
            };
            try {
              if (isEdit) await api("PUT", `/projects/${encodeURIComponent(proj.id)}`, payload);
              else await api("POST", "/projects", payload);
              closeModal();
              toast(isEdit ? "Group updated" : "Group created");
              await loadAll();
            } catch (e) {
              toast(e.message, "err");
            }
          },
        },
      ],
    );
  }

  function openCreateKeyModal(defaultProjectId = "") {
    const projects = state.data?.projects || [];
    openModal(
      t("newKey"),
      `<div class="form">
        <div class="form-row">
          <div class="field">
            <label>Group (inherits policy template)</label>
            <select class="select" id="k-proj">
              <option value="">Unassigned</option>
              ${projects.map((p) => `<option value="${esc(p.id)}" ${defaultProjectId === p.id ? "selected" : ""}>${esc(p.name)} (${esc(p.keyPrefix || p.slug)})</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Key / Service Name</label><input class="input" id="k-name" placeholder="reader-api"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Budget Period</label>
            <select class="select" id="k-period">
              <option value="__inherit__">Inherit from Group</option>
              <option value="">Unlimited</option>
              <option value="day">day</option>
              <option value="week">week</option>
              <option value="month">month</option>
              <option value="total">total</option>
            </select>
          </div>
          <div class="field"><label>Budget (USD)</label><input class="input" id="k-cost" type="number" step="0.01" placeholder="30"></div>
        </div>
        <label class="check-row"><input type="checkbox" id="k-issues"> Enable as <strong>Native Issuer Parent</strong> (issues 1m–30d child keys sharing its budget)</label>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("create"),
          cls: "primary",
          onClick: async () => {
            const projectId = document.getElementById("k-proj").value;
            const name = document.getElementById("k-name").value.trim();
            const periodSel = document.getElementById("k-period").value;
            const costVal = document.getElementById("k-cost").value;
            const issues = document.getElementById("k-issues").checked;
            const proj = projects.find((p) => p.id === projectId);
            const body = { name, projectId: projectId || undefined, issues };
            if (periodSel !== "__inherit__") {
              body.policy = { ...(proj?.policy || {}), limit: buildLimit(periodSel, costVal) };
            }
            try {
              const res = await api("POST", "/keys", body);
              closeModal();
              await loadAll();
              showSecretModal(res.key?.name || name, res.secret, { isIssuer: issues });
            } catch (e) {
              toast(e.message, "err");
            }
          },
        },
      ],
    );
  }

  function openEditKeyModal(k) {
    const projects = state.data?.projects || [];
    openModal(
      `Edit Key: ${k.name}`,
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>Name</label><input class="input" id="ek-name" value="${esc(k.name)}"></div>
          <div class="field">
            <label>Group</label>
            <select class="select" id="ek-proj">
              <option value="">Unassigned</option>
              ${projects.map((p) => `<option value="${esc(p.id)}" ${k.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="field"><label>Accounts / Account Groups (comma-separated)</label><input class="input mono" id="ek-accounts" value="${esc((k.accounts || []).join(", "))}"></div>
        <div class="field"><label>Allowed Models (comma-separated)</label><input class="input mono" id="ek-models" value="${esc((k.models || []).join(", "))}"></div>
        <div class="form-row">
          <div class="field">
            <label>Budget Period</label>
            <select class="select" id="ek-period">
              <option value="">Unlimited</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${k.limit?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Budget (USD)</label><input class="input" id="ek-cost" type="number" step="0.01" value="${esc(k.limit?.cost || "")}"></div>
        </div>
        <label class="check-row"><input type="checkbox" id="ek-issues" ${k.issues ? "checked" : ""}> Enable Native Issuer (<code>issuer-key</code>)</label>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("save"),
          cls: "primary",
          onClick: async () => {
            try {
              await api("PUT", `/keys/${encodeURIComponent(k.id)}`, {
                name: document.getElementById("ek-name").value.trim(),
                projectId: document.getElementById("ek-proj").value,
                accounts: splitCsv(document.getElementById("ek-accounts").value),
                models: splitCsv(document.getElementById("ek-models").value),
                limit: buildLimit(document.getElementById("ek-period").value, document.getElementById("ek-cost").value),
                issues: document.getElementById("ek-issues").checked,
              });
              closeModal();
              toast("Key updated");
              await loadAll();
            } catch (e) {
              toast(e.message, "err");
            }
          },
        },
      ],
    );
  }

  function openIssueChildModal(parentKeyId) {
    const parent = (state.data?.keys || []).find((k) => k.id === parentKeyId);
    const hasSaved = Boolean(parent?.hasStoredIssuerSecret || state.data?.mock || state.staticDemo);
    openModal(
      `Issue Child Key (under ${parent?.name || parentKeyId})`,
      `<div class="form">
        <div class="panel-sub">Child keys inherit parent limits &amp; permissions dynamically. Spending counts against both child cap &amp; parent Issuer budget. Max TTL: 30d (720h).</div>
        <div class="form-row">
          <div class="field"><label>Child Key Name</label><input class="input" id="ic-name" placeholder="sandbox-run-1"></div>
          <div class="field">
            <label>TTL (1m – 720h / 30d)</label>
            <select class="select" id="ic-ttl">
              <option value="1h">1 hour</option>
              <option value="6h">6 hours</option>
              <option value="24h" selected>24 hours</option>
              <option value="168h">7 days (168h)</option>
              <option value="720h">30 days (720h max)</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>Child Cap (USD, optional)</label><input class="input" id="ic-cost" type="number" step="0.01" placeholder="10"></div>
          <div class="field"><label>Narrow Models (optional)</label><input class="input mono" id="ic-models" placeholder="codex/gpt-6.3-astra"></div>
        </div>
        ${
          hasSaved
            ? `<div class="chip green">Auto-using Magpie's parent Issuer secret</div>`
            : `<div class="field"><label>Parent Issuer Secret</label><input class="input" id="ic-secret" type="password" placeholder="sk-magpie-key-..."></div>`
        }
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("issueChild"),
          cls: "purple",
          onClick: async () => {
            const name = document.getElementById("ic-name").value.trim();
            const ttl = document.getElementById("ic-ttl").value;
            const cost = Number(document.getElementById("ic-cost").value) || 0;
            const models = splitCsv(document.getElementById("ic-models").value);
            const parentSecret = document.getElementById("ic-secret")?.value?.trim() || "";
            try {
              const res = await api("POST", `/keys/${encodeURIComponent(parentKeyId)}/issue`, {
                name,
                ttl,
                cost,
                models,
                parentSecret,
              });
              closeModal();
              await loadAll();
              showSecretModal(res.issued.name, res.issued.key, { expires: res.issued.expires });
            } catch (e) {
              toast(e.message, "err");
            }
          },
        },
      ],
    );
  }

  function openSaveIssuerSecretModal(k) {
    openModal(
      `Save Issuer Secret: ${k.name}`,
      `<div class="form">
        <div class="field"><label>Parent Key Secret</label><input class="input" id="ss-val" type="password" placeholder="sk-magpie-key-..."></div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("save"),
          cls: "primary",
          onClick: async () => {
            try {
              await api("POST", `/keys/${encodeURIComponent(k.id)}/issuer-secret`, {
                secret: document.getElementById("ss-val").value.trim(),
              });
              closeModal();
              toast("Issuer secret saved");
              await loadAll();
            } catch (e) {
              toast(e.message, "err");
            }
          },
        },
      ],
    );
  }

  function openConnectModal(k, plainSecret = "") {
    const base = (state.data?.settings?.publicUrl || state.data?.settings?.gatewayUrl || "https://magpie.example.com").replace(/\/+$/, "");
    const v1 = base.endsWith("/v1") ? base : `${base}/v1`;
    const secretVal = plainSecret || "<YOUR_MAGPIE_KEY>";
    const sampleModel = Object.keys(k.aliases || {})[0] || (k.models && k.models[0]) || "gpt-5.4";

    const envSnippet = `OPENAI_BASE_URL=${v1}\nOPENAI_API_KEY=${secretVal}\nANTHROPIC_BASE_URL=${base}\nANTHROPIC_AUTH_TOKEN=${secretVal}`;
    const curlSnippet = `curl ${v1}/chat/completions \\\n  -H "Authorization: Bearer ${secretVal}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${sampleModel}","messages":[{"role":"user","content":"Hello"}]}'`;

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

  function showSecretModal(name, secret, { isIssuer = false, expires = "" } = {}) {
    openModal(
      `Key Ready: ${name}`,
      `<div class="secret-alert">
        <strong>${esc(t("secretNotice"))}</strong>
        ${expires ? `<div class="muted">Expires: ${esc(fmtTime(expires))} (${esc(fmtRemaining(expires))})</div>` : ""}
        ${isIssuer ? `<div class="muted">Issuer secret is available server-side to issue child keys directly.</div>` : ""}
        <pre class="code-box">${esc(secret || "(not returned)")}</pre>
      </div>`,
      [
        { label: t("copy"), cls: "primary", onClick: () => copyText(secret) },
        { label: t("close"), onClick: closeModal },
      ],
    );
  }

  function splitCsv(s) {
    return String(s || "").split(/[,\n]+/).map((x) => x.trim()).filter(Boolean);
  }
  function parseAliases(s) {
    const out = {};
    for (const line of String(s || "").split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k && v) out[k] = v;
      }
    }
    return out;
  }
  function buildLimit(period, costRaw) {
    const cost = Number(costRaw) || 0;
    if (!period || cost <= 0) return null;
    return { period, cost };
  }

  document.querySelectorAll(".nav-item").forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  document.getElementById("btn-refresh").onclick = loadAll;
  document.getElementById("btn-new-project").onclick = () => openProjectModal(null);
  document.getElementById("btn-quick-create").onclick = () => openCreateKeyModal("");
  document.getElementById("days-select").onchange = (e) => {
    state.days = Number(e.target.value);
    renderTab();
  };
  document.getElementById("btn-lang").onclick = () => {
    state.lang = state.lang === "zh" ? "en" : "zh";
    safeSetStorage("keyhub_lang", state.lang);
    renderChrome();
    renderTab();
  };
  document.getElementById("btn-theme").onclick = () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    safeSetStorage("keyhub_theme", state.theme);
    renderChrome();
  };
  document.getElementById("modal-close").onclick = closeModal;
  document.getElementById("modal-backdrop").onclick = (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  };

  applyThemeAndLang();
  loadAll();
})();
