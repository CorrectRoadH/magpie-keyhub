(() => {
  "use strict";

  const I18N = {
    en: {
      brandSub: "Project & Key Control Plane",
      navOverview: "Overview",
      navProjects: "Projects",
      navKeys: "API Keys",
      navRequests: "Requests",
      navGroups: "Pools & Routes",
      navSettings: "Settings",
      refresh: "Refresh",
      newKey: "+ New Key",
      newProject: "+ New Project",
      connected: "Connected",
      disconnected: "Disconnected",
      mockMode: "Mock Mode",
      demoMode: "Interactive Demo",
      totalSpend: "Total Spend",
      totalRequests: "Total Requests",
      cacheHitRate: "KV Cache Hit Rate",
      activeKeys: "Active Keys",
      dailySpend: "Daily Spend",
      spendByProject: "Spend by Project",
      topModels: "Top Models",
      recentErrors: "Errors",
      noData: "No data yet",
      projectsTitle: "Projects (Key Groups)",
      projectsSub: "Group Magpie Gateway Keys with shared policy templates, account pools, and optional native Issuer parent keys.",
      syncPolicy: "Sync Policy",
      enableAll: "Enable All",
      pauseAll: "Pause All",
      edit: "Edit",
      delete: "Delete",
      createKey: "+ Key",
      createIssuer: "+ Issuer Parent",
      issueChild: "Issue Child",
      saveSecret: "Save Secret",
      keysTitle: "API Keys & Native Issuer",
      allTypes: "All",
      staticKeys: "Static",
      issuerParents: "Issuer Parents",
      childKeys: "Issued Children",
      allProjects: "All Projects",
      searchKeys: "Search keys…",
      connectSnippet: "Connect",
      rotate: "Rotate",
      resetBudget: "Reset",
      enable: "Enable",
      disable: "Disable",
      revoke: "Revoke",
      requestsTitle: "Requests & Usage Traces",
      searchRequests: "Filter by model, key, agent…",
      poolsTitle: "Magpie Account Groups & Routing Groups",
      newAccountGroup: "+ Account Group",
      settingsTitle: "Gateway Connection & CLI",
      saveSettings: "Save & Test Connection",
      cancel: "Cancel",
      save: "Save",
      create: "Create",
      copy: "Copy",
      copied: "Copied to clipboard",
      close: "Close",
      confirmDeleteProject: "Remove this project definition? (Underlying Magpie keys are NOT deleted.)",
      confirmDeleteKey: "Permanently delete this Magpie Gateway Key?",
      confirmRotateKey: "Rotate this key? The old secret stops working immediately.",
      secretNotice: "Save this key secret now — Magpie only returns it once.",
    },
    zh: {
      brandSub: "项目与 Key 组控制台",
      navOverview: "总览",
      navProjects: "项目 / Key 组",
      navKeys: "API Key 管理",
      navRequests: "请求与用量明细",
      navGroups: "账号池与路由组",
      navSettings: "连接与设置",
      refresh: "刷新",
      newKey: "+ 新建 Key",
      newProject: "+ 新建项目组",
      connected: "已连接 Magpie",
      disconnected: "未连接",
      mockMode: "Mock 模式",
      demoMode: "在线交互 Demo",
      totalSpend: "周期总花费",
      totalRequests: "总请求数",
      cacheHitRate: "KV Cache 命中率",
      activeKeys: "启用中 Key",
      dailySpend: "每日花费趋势",
      spendByProject: "按项目组花费分布",
      topModels: "热门模型消耗",
      recentErrors: "异常数",
      noData: "暂无记录",
      projectsTitle: "项目 / Key 组",
      projectsSub: "按项目模板统一管理 Magpie Gateway Key、共享账号池/模型路由策略，并支持绑定原生 Issuer 父 Key 签发短期子 Key。",
      syncPolicy: "同步组策略",
      enableAll: "全组启用",
      pauseAll: "全组暂停",
      edit: "编辑",
      delete: "删除",
      createKey: "+ 建 Key",
      createIssuer: "+ 建 Issuer 父 Key",
      issueChild: "签发子 Key",
      saveSecret: "存父密钥",
      keysTitle: "API Key 与原生 Issuer 管理",
      allTypes: "全部",
      staticKeys: "静态 Key",
      issuerParents: "Issuer 父 Key",
      childKeys: "短期子 Key",
      allProjects: "全部项目",
      searchKeys: "搜索 Key 名称 / 模型…",
      connectSnippet: "接入代码",
      rotate: "轮换",
      resetBudget: "重置额度",
      enable: "启用",
      disable: "停用",
      revoke: "吊销",
      requestsTitle: "请求与用量追踪（只读解析 usage.jsonl）",
      searchRequests: "按模型、Key、Agent 过滤…",
      poolsTitle: "Magpie 原生账号组与路由组",
      newAccountGroup: "+ 新建账号组",
      settingsTitle: "Magpie 连接与 CLI 配置",
      saveSettings: "保存并测试连接",
      cancel: "取消",
      save: "保存",
      create: "创建",
      copy: "复制",
      copied: "已复制到剪贴板",
      close: "关闭",
      confirmDeleteProject: "删除该项目分组定义？（不会删除 Magpie 中已存在的底层 Key）",
      confirmDeleteKey: "确定永久删除这把 Magpie Gateway Key？",
      confirmRotateKey: "确定轮换密钥？旧密钥会立即失效。",
      secretNotice: "请立刻保存此明文密钥 —— Magpie 仅在创建或轮换时返回一次。",
    },
  };

  const safeGetStorage = (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const safeSetStorage = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // sandboxed opaque origin has no localStorage
    }
  };

  const params = new URLSearchParams(location.search);
  const state = {
    lang: params.get("lang")?.startsWith("en") ? "en" : (params.get("lang")?.startsWith("zh") ? "zh" : (safeGetStorage("keyhub_lang") || "zh")),
    theme: params.get("theme") || safeGetStorage("keyhub_theme") || "dark",
    tab: params.get("tab") || "overview",
    days: 7,
    data: null,
    usage: null,
    usageLoading: false,
    expandedProjects: new Set(),
    keyFilterType: "all",
    keyFilterProject: "",
    keySearch: "",
    reqFilterProject: "",
    reqSearch: "",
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
  const fmtPct = (r) => `${(Number(r || 0) * 100).toFixed(1)}%`;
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
    setTimeout(() => el.remove(), 3400);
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

  // ---- API Client (Live server OR Static Demo adapter) ----
  async function api(method, relPath, body) {
    if (state.staticDemo && window.__KEYHUB_DEMO_API__) {
      return window.__KEYHUB_DEMO_API__(method, relPath, body);
    }
    const headers = {
      "x-keyhub-token": window.__KEYHUB_TOKEN__ || "",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`api${relPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || `HTTP ${res.status}`);
    }
    return json;
  }

  // ---- Modal Helpers ----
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

  // ---- Official Magpie skeleton placeholders ----
  function renderLoadingSkeleton(root) {
    root.innerHTML = `
      <div class="kpi-grid">
        ${Array.from({ length: 4 }, () => `<div class="kpi loading-kpi"><span class="skeleton sk-label"></span><span class="skeleton sk-number"></span><span class="skeleton sk-sub"></span></div>`).join("")}
      </div>
      <div class="grid-2">
        <section class="panel skeleton-card"><span class="skeleton sk-title"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span></section>
        <section class="panel skeleton-card"><span class="skeleton sk-title"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span></section>
      </div>
      <section class="panel skeleton-card"><span class="skeleton sk-title"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span></section>
    `;
  }

  // ---- Data Loading (2-phase: fast /api/state ~90ms, async /api/usage in background) ----
  async function loadAll({ fresh = false } = {}) {
    const root = document.getElementById("content");
    if (!state.data && root) renderLoadingSkeleton(root);
    try {
      state.data = await api("GET", "/state");
      renderChrome();
      renderTab();
      loadUsageAsync({ fresh });
    } catch (err) {
      toast(err.message, "err");
    }
  }

  async function loadUsageAsync({ fresh = false } = {}) {
    state.usageLoading = true;
    try {
      const qs = `/usage?days=${state.days}${fresh ? "&fresh=1" : ""}`;
      state.usage = await api("GET", qs);
    } catch {
      // keep existing usage if background refresh fails
    } finally {
      state.usageLoading = false;
      if (state.data) renderTab();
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

    document.getElementById("badge-projects").textContent = d.projects.length;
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
      banner.innerHTML = `<span>${state.lang === "zh" ? "当前为 GitHub Pages 纯前端交互 Demo（数据存于当前浏览器内存，可自由点击体验建项目、发 Key、签发 Issuer 子 Key）。" : "Interactive GitHub Pages Demo — all actions run live in browser memory. Try creating projects, syncing policies, or issuing Issuer child keys."}</span>
        <a class="btn sm primary" href="../" style="text-decoration:none">${state.lang === "zh" ? "返回安装文档" : "Install Docs"}</a>`;
    } else {
      banner.hidden = true;
    }

    const titles = {
      overview: t("navOverview"),
      projects: t("projectsTitle"),
      keys: t("keysTitle"),
      requests: t("requestsTitle"),
      groups: t("poolsTitle"),
      settings: t("settingsTitle"),
    };
    document.getElementById("page-title").textContent = titles[state.tab] || "KeyHub";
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
    if (!state.data) {
      return renderLoadingSkeleton(root);
    }
    if (state.tab === "overview") return renderOverview(root);
    if (state.tab === "projects") return renderProjects(root);
    if (state.tab === "keys") return renderKeys(root);
    if (state.tab === "requests") return renderRequests(root);
    if (state.tab === "groups") return renderGroups(root);
    if (state.tab === "settings") return renderSettings(root);
  }

  // ---- TAB: OVERVIEW ----
  function renderOverview(root) {
    const { keys, projects, spendSummary } = state.data;
    const usage = state.usage || state.data.usage;
    const tot = usage?.totals || {};
    const activeKeys = keys.filter((k) => !k.off).length;
    const issuerCount = keys.filter((k) => k.issues).length;
    const childCount = keys.filter((k) => k.issuer).length;

    const spendBucket = state.days === 1 ? spendSummary?.today : state.days === 0 ? spendSummary?.total : spendSummary?.month;
    const displayCost = (spendBucket?.cost || 0) > 0 ? spendBucket.cost : (tot.cost || 0);
    const displayCalls = (spendBucket?.calls || 0) > 0 ? spendBucket.calls : (tot.calls || 0);
    const displayTokens = (spendBucket?.tokens || 0) > 0 ? spendBucket.tokens : (tot.totalTokens || 0);
    const spendWindowLabel = state.days === 1 ? "Today" : state.days === 0 ? "All-time" : "This month";

    const usageSkel = `<div class="skeleton-card"><span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span></div>`;

    // Spend by project from authoritative Magpie key spend first, falling back to usage.jsonl
    const projSpendList = projects
      .map((p) => {
        const b = state.days === 1 ? p.stats?.spend?.today : state.days === 0 ? p.stats?.spend?.total : p.stats?.spend?.month;
        const uProj = (usage?.byProject || []).find((x) => x.id === p.id);
        return {
          id: p.id,
          name: p.name,
          color: p.color,
          cost: (b?.cost || 0) > 0 ? b.cost : (uProj?.cost || 0),
          calls: (b?.calls || 0) > 0 ? b.calls : (uProj?.calls || 0),
          cacheHitRate: uProj?.cacheHitRate,
        };
      })
      .filter((x) => x.cost > 0 || x.calls > 0);
    const unassignedKeys = keys.filter((k) => !k.projectId);
    if (unassignedKeys.length) {
      let uCost = 0, uCalls = 0;
      for (const k of unassignedKeys) {
        const b = state.days === 1 ? k.spend?.today : state.days === 0 ? k.spend?.total : k.spend?.month;
        uCost += b?.cost || 0;
        uCalls += b?.calls || 0;
      }
      const uRec = (usage?.byProject || []).find((x) => x.id === "__unassigned__");
      if (uCost > 0 || uCalls > 0 || uRec) {
        projSpendList.push({
          id: "__unassigned__",
          name: "Unassigned",
          color: "#64748b",
          cost: uCost > 0 ? uCost : (uRec?.cost || 0),
          calls: uCalls > 0 ? uCalls : (uRec?.calls || 0),
          cacheHitRate: uRec?.cacheHitRate,
        });
      }
    }
    projSpendList.sort((a, b) => b.cost - a.cost || b.calls - a.calls);
    const maxProjCost = Math.max(0.001, ...projSpendList.map((p) => p.cost));
    const projHtml = projSpendList.length
      ? projSpendList
          .map(
            (p) => `<div class="dist-row">
              <div class="dist-top">
                <span><span class="proj-dot" style="display:inline-block;background:${esc(p.color)};margin-right:6px"></span><strong>${esc(p.name)}</strong> <span class="dim">(${fmtNum(p.calls)} calls${p.cacheHitRate !== undefined ? ` · ${fmtPct(p.cacheHitRate)} cache` : ""})</span></span>
                <span class="mono">${fmtUsd(p.cost)}</span>
              </div>
              <div class="dist-track"><div class="dist-bar" style="width:${Math.max(4, Math.round((p.cost / maxProjCost) * 100))}%;background:${esc(p.color)}"></div></div>
            </div>`,
          )
          .join("")
      : `<div class="empty">${esc(t("noData"))}</div>`;

    const days = usage?.byDay || [];
    const maxDayVal = Math.max(0.001, ...days.map((d) => (d.cost > 0 ? d.cost : d.calls)));
    const dayBars = !usage && state.usageLoading
      ? usageSkel
      : days.length
        ? days
            .map((d) => {
              const v = d.cost > 0 ? d.cost : d.calls;
              return `<div class="bar-col" title="${esc(d.day)}: ${d.cost > 0 ? fmtUsd(d.cost) : `${fmtNum(d.calls)} calls`}">
                <div class="bar-val">${d.cost > 0 ? fmtUsd(d.cost) : fmtNum(d.calls)}</div>
                <div class="bar-fill" style="height:${Math.max(6, Math.round((v / maxDayVal) * 100))}%"></div>
                <div class="bar-lbl">${esc(d.day.slice(5))}</div>
              </div>`;
            })
            .join("")
        : `<div class="empty" style="width:100%">${esc(t("noData"))}</div>`;

    const modelRows = (usage?.byModel || []).slice(0, 8);
    const modelTable = !usage && state.usageLoading
      ? `<div style="padding:14px">${usageSkel}</div>`
      : modelRows.length
        ? `<table>
            <thead><tr><th>Model</th><th>Provider</th><th>Calls</th><th>Tokens</th><th>Cache Hit</th><th>Avg TTFT</th></tr></thead>
            <tbody>
              ${modelRows
                .map(
                  (m) => `<tr>
                    <td class="mono">${esc(m.model)}</td>
                    <td class="muted">${esc(m.provider || "-")}</td>
                    <td class="mono">${fmtNum(m.calls)}</td>
                    <td class="mono muted">${fmtNum(m.totalTokens)}</td>
                    <td><span class="chip ${m.cacheHitRate >= 0.6 ? "green" : "amber"}">${fmtPct(m.cacheHitRate)}</span></td>
                    <td class="mono muted">${m.avgTtftMs ? `${m.avgTtftMs}ms` : "-"}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>`
        : `<div class="empty">${esc(t("noData"))}</div>`;

    const cacheKpi = !usage && state.usageLoading
      ? `<span class="skeleton sk-number" style="margin:4px 0"></span><span class="skeleton sk-sub"></span>`
      : `<div class="kpi-val" style="color:var(--green)">${fmtPct(tot.cacheHitRate)}</div>
         <div class="kpi-sub">${fmtNum(tot.cacheRead)} cached prompt tokens</div>`;

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">${esc(t("totalSpend"))} (${spendWindowLabel})</div>
          <div class="kpi-val">${fmtUsd(displayCost)}</div>
          <div class="kpi-sub">${fmtNum(displayTokens)} tokens</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">${esc(t("totalRequests"))}</div>
          <div class="kpi-val">${fmtNum(displayCalls)}</div>
          <div class="kpi-sub">${usage ? `${esc(t("recentErrors"))}: ${fmtNum(tot.errors)} · avg ${tot.avgMs || 0}ms` : spendWindowLabel}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">${esc(t("cacheHitRate"))}</div>
          ${cacheKpi}
        </div>
        <div class="kpi">
          <div class="kpi-label">${esc(t("activeKeys"))}</div>
          <div class="kpi-val">${activeKeys} <span class="dim" style="font-size:15px">/ ${keys.length}</span></div>
          <div class="kpi-sub">${projects.length} projects · ${issuerCount} issuer · ${childCount} child</div>
        </div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h2>${esc(t("dailySpend"))}</h2><span class="panel-sub">${state.days ? `${state.days}d` : "All"}</span></div>
          <div class="bar-chart">${dayBars}</div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${esc(t("spendByProject"))}</h2><span class="panel-sub">${spendWindowLabel}</span></div>
          <div class="dist-list">${projHtml}</div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head"><h2>${esc(t("topModels"))}</h2><span class="panel-sub">Recent ${state.days ? `${state.days}d` : "All"} tail</span></div>
        <div class="table-wrap">${modelTable}</div>
      </section>
    `;
  }

  // ---- TAB: PROJECTS (Magpie-native expandable .list / .row) ----
  function renderProjects(root) {
    const { projects, keys } = state.data;
    const usage = state.usage || state.data.usage;
    const spendByProj = new Map((usage?.byProject || []).map((p) => [p.id, p]));
    const keyById = new Map(keys.map((k) => [k.id, k]));

    const rowsHtml = projects.length
      ? projects
          .map((p) => {
            const u = spendByProj.get(p.id);
            const spB = state.days === 1 ? p.stats?.spend?.today : state.days === 0 ? p.stats?.spend?.total : p.stats?.spend?.month;
            const projCost = (spB?.cost || 0) > 0 ? spB.cost : (u?.cost || 0);
            const pol = p.policy || {};
            const budgetStr = pol.limit
              ? `${pol.limit.cost ? `$${pol.limit.cost}` : `${fmtNum(pol.limit.tokens)} tok`}/${pol.limit.period}`
              : "";
            const isOpen = state.expandedProjects.has(p.id);
            const members = keys.filter((k) => k.projectId === p.id);

            const memberRows = members.length
              ? members
                  .map((k) => {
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
                    const mCost = k.spend?.month?.cost || 0;
                    const capHtml = k.limit?.cost
                      ? `<span class="mono" style="font-size:11.5px">$${Number(k.used?.cost ?? k.limit.usedCost ?? 0).toFixed(2)} / $${k.limit.cost} <span class="dim">/${esc(k.limit.period)}</span></span>`
                      : mCost > 0
                        ? `<span class="mono" style="font-size:11.5px">${fmtUsd(mCost)} <span class="dim">/mo</span></span>`
                        : `<span class="dim" style="font-size:11.5px">No cap</span>`;
                    return `<div class="sub-row">
                      <div class="who">
                        <div class="name-line">
                          <span class="name">${esc(k.name)}</span>
                          ${roleChip}
                          ${statusChip}
                        </div>
                        <div class="sub">${esc(k.masked || k.id)}${(k.models || []).length ? ` · ${esc(k.models.join(", "))}` : ""}</div>
                      </div>
                      <div style="min-width:110px;text-align:right">${capHtml}</div>
                      <div class="actions">
                        <button class="btn xs" data-kact="connect" data-id="${esc(k.id)}">${esc(t("connectSnippet"))}</button>
                        ${k.issues ? `<button class="btn purple xs" data-act="issue-child" data-id="${esc(k.id)}">${esc(t("issueChild"))}</button>` : ""}
                        ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="edit" data-id="${esc(k.id)}">${esc(t("edit"))}</button>` : ""}
                        ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="toggle" data-id="${esc(k.id)}">${esc(k.off ? t("enable") : t("disable"))}</button>` : ""}
                      </div>
                    </div>`;
                  })
                  .join("")
              : `<div class="sub-row"><span class="dim">${esc(t("noData"))}</span></div>`;

            const bodyHtml = isOpen
              ? `<div class="group-body">
                  <div class="group-bar">
                    <div class="group-bar-left">
                      <span>Policy:</span>
                      ${(pol.accounts || []).map((a) => `<span class="chip green">${esc(a)}</span>`).join("")}
                      ${(pol.models || []).map((m) => `<span class="chip">${esc(m)}</span>`).join("")}
                      ${budgetStr ? `<span class="chip amber">${esc(budgetStr)}</span>` : ""}
                      ${p.issuerKey ? `<span class="chip purple">Issuer: ${esc(p.issuerKey.name)} (${p.issuerKey.childCount} child)</span>` : ""}
                      ${!(pol.accounts?.length || pol.models?.length || budgetStr || p.issuerKey) ? `<span class="dim">Default (no restrictions)</span>` : ""}
                    </div>
                    <div class="group-bar-right">
                      <button class="btn xs" data-act="proj-sync" data-id="${esc(p.id)}">${esc(t("syncPolicy"))}</button>
                      <button class="btn xs" data-act="proj-pause" data-id="${esc(p.id)}">${esc(t("pauseAll"))}</button>
                      <button class="btn xs" data-act="proj-enable" data-id="${esc(p.id)}">${esc(t("enableAll"))}</button>
                      <button class="btn danger xs" data-act="proj-del" data-id="${esc(p.id)}">${esc(t("delete"))}</button>
                    </div>
                  </div>
                  ${memberRows}
                </div>`
              : "";

            return `<div class="row clickable ${isOpen ? "open" : ""}" data-toggle-proj="${esc(p.id)}">
              <span class="chev">▸</span>
              <span class="proj-dot" style="background:${esc(p.color)}"></span>
              <div class="who">
                <div class="name-line">
                  <span class="name">${esc(p.name)}</span>
                  ${p.keyPrefix ? `<span class="chip blue">${esc(p.keyPrefix)}*</span>` : ""}
                  ${p.issuerKey ? `<span class="chip purple">Issuer</span>` : ""}
                  ${budgetStr ? `<span class="chip amber">${esc(budgetStr)}</span>` : ""}
                </div>
                <div class="sub">${esc(p.description || p.slug)}</div>
              </div>
              <div class="metrics">
                <div class="metric-item"><div class="m-lbl">Keys</div><div class="m-val">${p.stats.activeKeys}/${p.stats.totalKeys}</div></div>
                <div class="metric-item"><div class="m-lbl">${state.days === 1 ? "Today" : state.days === 0 ? "Total" : "Month"}</div><div class="m-val">${fmtUsd(projCost)}</div></div>
              </div>
              <div class="actions" data-stop-prop="1">
                <button class="btn primary xs" data-act="proj-add-key" data-id="${esc(p.id)}">${esc(t("createKey"))}</button>
                ${
                  p.issuerKey
                    ? `<button class="btn purple xs" data-act="issue-child" data-id="${esc(p.issuerKey.id)}">${esc(t("issueChild"))}</button>`
                    : `<button class="btn purple xs" data-act="proj-create-issuer" data-id="${esc(p.id)}">${esc(t("createIssuer"))}</button>`
                }
                <button class="btn xs" data-act="edit-proj" data-id="${esc(p.id)}">${esc(t("edit"))}</button>
              </div>
            </div>${bodyHtml}`;
          })
          .join("")
      : `<div class="empty">${esc(t("noData"))}</div>`;

    root.innerHTML = `
      <div class="toolbar">
        <div class="panel-sub">${esc(t("projectsSub"))}</div>
        <button class="btn primary sm" id="btn-new-project">${esc(t("newProject"))}</button>
      </div>
      <div class="list">${rowsHtml}</div>
    `;

    document.getElementById("btn-new-project").onclick = () => openProjectModal(null);

    root.querySelectorAll("[data-toggle-proj]").forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest("[data-stop-prop]")) return;
        const pid = row.dataset.toggleProj;
        if (state.expandedProjects.has(pid)) state.expandedProjects.delete(pid);
        else state.expandedProjects.add(pid);
        renderProjects(root);
      };
    });

    root.querySelectorAll("[data-kact]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const k = keyById.get(btn.dataset.id);
        if (!k) return;
        const act = btn.dataset.kact;
        if (act === "connect") return openConnectModal(k);
        if (act === "edit") return openEditKeyModal(k);
        if (act === "toggle") {
          try {
            await api("PUT", `/keys/${encodeURIComponent(k.id)}`, { enabled: Boolean(k.off) });
            toast(k.off ? "Key enabled" : "Key disabled");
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
            toast("Project deleted");
            await loadAll();
          } catch (err) {
            toast(err.message, "err");
          }
        }
      };
    });
  }

  // ---- TAB: API KEYS & ISSUER ----
  function renderKeys(root) {
    const { keys, projects } = state.data;
    const keyById = new Map(keys.map((k) => [k.id, k]));

    const filtered = keys.filter((k) => {
      if (state.keyFilterType === "static" && (k.issues || k.issuer)) return false;
      if (state.keyFilterType === "issuer" && !k.issues) return false;
      if (state.keyFilterType === "child" && !k.issuer) return false;
      if (state.keyFilterProject === "__unassigned__" && k.projectId) return false;
      if (state.keyFilterProject && state.keyFilterProject !== "__unassigned__" && k.projectId !== state.keyFilterProject) return false;
      if (state.keySearch) {
        const q = state.keySearch.toLowerCase();
        const hay = `${k.name} ${k.id} ${(k.models || []).join(" ")} ${(k.accounts || []).join(" ")} ${k.projectName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const rows = filtered.length
      ? filtered
          .map((k) => {
            const roleChip = k.issues
              ? `<span class="chip purple">Issuer</span>`
              : k.issuer
                ? `<span class="chip blue">Child · ${esc(fmtRemaining(k.expires))}</span>`
                : k.admin
                  ? `<span class="chip amber">Admin</span>`
                  : `<span class="chip">Static</span>`;
            const statusChip = k.off
              ? `<span class="chip red">Off</span>`
              : `<span class="chip green">Active</span>`;
            const projChip = k.projectName
              ? `<span class="chip" style="border-color:${esc(k.projectColor)}"><span class="proj-dot" style="background:${esc(k.projectColor)};width:7px;height:7px"></span>${esc(k.projectName)}</span>`
              : `<span class="dim">-</span>`;
            const parentName = k.issuer ? keyById.get(k.issuer)?.name || k.issuer : "";

            let budgetHtml = `<span class="dim">Unlimited</span>`;
            const monthCost = k.spend?.month?.cost || 0;
            if (k.limit && (k.limit.cost || k.limit.tokens)) {
              const cap = k.limit.cost || k.limit.tokens;
              const used = k.limit.cost
                ? (k.used?.cost ?? k.limit.usedCost ?? 0)
                : (k.used?.tokens ?? k.limit.usedTokens ?? 0);
              const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
              const cls = pct >= 95 ? "full" : pct >= 75 ? "warn" : "";
              budgetHtml = `<div class="budget-cell">
                <div class="mono" style="font-size:11.5px">${k.limit.cost ? `$${Number(used).toFixed(2)} / $${cap}` : `${fmtNum(used)} / ${fmtNum(cap)}`} <span class="dim">/${esc(k.limit.period)}</span></div>
                <div class="budget-track"><div class="budget-fill ${cls}" style="width:${pct}%"></div></div>
              </div>`;
            } else if (monthCost > 0) {
              budgetHtml = `<div class="mono" style="font-size:11.5px">${fmtUsd(monthCost)} <span class="dim">/mo</span></div>`;
            }

            const policyChips = [
              ...(k.accounts || []).map((a) => `<span class="chip green">${esc(a)}</span>`),
              ...(k.models || []).slice(0, 2).map((m) => `<span class="chip">${esc(m)}</span>`),
              (k.models || []).length > 2 ? `<span class="chip">+${k.models.length - 2}</span>` : "",
            ].join(" ");

            return `<tr>
              <td>
                <div style="font-weight:600">${esc(k.name)}</div>
                <div class="mono dim" style="font-size:11px">${esc(k.masked || k.id)}${parentName ? ` ← ${esc(parentName)}` : ""}</div>
              </td>
              <td>${projChip}</td>
              <td>${roleChip} ${statusChip}</td>
              <td>${budgetHtml}</td>
              <td><div style="display:flex;flex-wrap:wrap;gap:4px">${policyChips || `<span class="dim">All models</span>`}</div></td>
              <td>
                <div class="row-actions">
                  <button class="btn xs" data-kact="connect" data-id="${esc(k.id)}">${esc(t("connectSnippet"))}</button>
                  ${k.issues ? `<button class="btn purple xs" data-kact="issue" data-id="${esc(k.id)}">${esc(t("issueChild"))}</button>` : ""}
                  ${k.issues && !k.hasStoredIssuerSecret ? `<button class="btn xs" data-kact="save-secret" data-id="${esc(k.id)}">${esc(t("saveSecret"))}</button>` : ""}
                  ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="edit" data-id="${esc(k.id)}">${esc(t("edit"))}</button>` : ""}
                  ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="toggle" data-id="${esc(k.id)}">${esc(k.off ? t("enable") : t("disable"))}</button>` : ""}
                  ${!k.issuer && !k.admin ? `<button class="btn xs" data-kact="rotate" data-id="${esc(k.id)}">${esc(t("rotate"))}</button>` : ""}
                  ${!k.admin ? `<button class="btn danger xs" data-kact="delete" data-id="${esc(k.id)}">${esc(k.issuer ? t("revoke") : t("delete"))}</button>` : ""}
                </div>
              </td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="6"><div class="empty">${esc(t("noData"))}</div></td></tr>`;

    root.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-group">
          <div class="seg" id="key-type-seg">
            <button data-v="all" class="${state.keyFilterType === "all" ? "active" : ""}">${esc(t("allTypes"))}</button>
            <button data-v="static" class="${state.keyFilterType === "static" ? "active" : ""}">${esc(t("staticKeys"))}</button>
            <button data-v="issuer" class="${state.keyFilterType === "issuer" ? "active" : ""}">${esc(t("issuerParents"))}</button>
            <button data-v="child" class="${state.keyFilterType === "child" ? "active" : ""}">${esc(t("childKeys"))}</button>
          </div>
          <select id="key-proj-filter" class="select sm">
            <option value="">${esc(t("allProjects"))}</option>
            ${projects.map((p) => `<option value="${esc(p.id)}" ${state.keyFilterProject === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            <option value="__unassigned__" ${state.keyFilterProject === "__unassigned__" ? "selected" : ""}>Unassigned</option>
          </select>
          <input id="key-search" class="input sm" style="width:200px" placeholder="${esc(t("searchKeys"))}" value="${esc(state.keySearch)}">
        </div>
        <button class="btn primary sm" id="keys-add-btn">${esc(t("newKey"))}</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Key</th><th>Project</th><th>Role &amp; Status</th><th>Budget</th><th>Scope</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;

    document.getElementById("keys-add-btn").onclick = () => openCreateKeyModal(state.keyFilterProject && state.keyFilterProject !== "__unassigned__" ? state.keyFilterProject : "");
    document.querySelectorAll("#key-type-seg button").forEach((b) => {
      b.onclick = () => {
        state.keyFilterType = b.dataset.v;
        renderKeys(root);
      };
    });
    document.getElementById("key-proj-filter").onchange = (e) => {
      state.keyFilterProject = e.target.value;
      renderKeys(root);
    };
    document.getElementById("key-search").oninput = (e) => {
      state.keySearch = e.target.value;
      renderKeys(root);
    };

    root.querySelectorAll("[data-kact]").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const act = btn.dataset.kact;
        const k = keyById.get(id);
        if (!k) return;
        if (act === "connect") return openConnectModal(k);
        if (act === "issue") return openIssueChildModal(id);
        if (act === "save-secret") return openSaveIssuerSecretModal(k);
        if (act === "edit") return openEditKeyModal(k);
        if (act === "toggle") {
          try {
            await api("PUT", `/keys/${encodeURIComponent(id)}`, { enabled: Boolean(k.off) });
            toast(k.off ? "Key enabled" : "Key disabled");
            await loadAll();
          } catch (e) {
            toast(e.message, "err");
          }
          return;
        }
        if (act === "rotate") {
          if (!confirm(t("confirmRotateKey"))) return;
          try {
            const res = await api("POST", `/keys/${encodeURIComponent(id)}/rotate`, {});
            await loadAll();
            showSecretModal(k.name, res.secret);
          } catch (e) {
            toast(e.message, "err");
          }
          return;
        }
        if (act === "delete") {
          if (!confirm(t("confirmDeleteKey"))) return;
          try {
            await api("DELETE", `/keys/${encodeURIComponent(id)}`);
            toast("Key removed");
            await loadAll();
          } catch (e) {
            toast(e.message, "err");
          }
        }
      };
    });
  }

  // ---- TAB: REQUESTS & TRACES ----
  function renderRequests(root) {
    const { projects } = state.data;
    const usage = state.usage || state.data.usage;
    if (!usage && state.usageLoading) {
      root.innerHTML = `<section class="panel skeleton-card"><span class="skeleton sk-title"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span></section>`;
      return;
    }
    const recent = (usage?.recent || []).filter((r) => {
      if (state.reqFilterProject && r.projectId !== state.reqFilterProject) return false;
      if (state.reqSearch) {
        const q = state.reqSearch.toLowerCase();
        const hay = `${r.model} ${r.requested} ${r.callerKeyName} ${r.agent} ${r.provider} ${r.errType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const rows = recent.length
      ? recent
          .map((r) => {
            const totalPrompt = r.input + r.cacheRead + r.cacheWrite;
            const hit = totalPrompt > 0 ? r.cacheRead / totalPrompt : 0;
            const stCls = r.status >= 400 || r.errType ? "red" : "green";
            return `<tr>
              <td class="mono muted" style="white-space:nowrap">${esc(fmtTime(r.time))}</td>
              <td><span class="chip" style="border-color:${esc(r.projectColor)}">${esc(r.projectName)}</span></td>
              <td>
                <div class="mono" style="font-size:12px">${esc(r.callerKeyName)}</div>
                <div class="dim" style="font-size:11px">${esc(r.agent || "-")}${r.callerIssuerId ? " · child" : ""}</div>
              </td>
              <td>
                <div class="mono">${esc(r.model || r.requested)}</div>
                <div class="dim" style="font-size:11px">${esc(r.provider || "-")}${r.requested && r.requested !== r.model ? ` ← ${esc(r.requested)}` : ""}</div>
              </td>
              <td class="mono" style="font-size:11.5px">
                ${fmtNum(r.input)} / ${fmtNum(r.output)}
                ${r.cacheRead > 0 ? `<div><span class="chip green">cache ${fmtNum(r.cacheRead)} (${fmtPct(hit)})</span></div>` : ""}
              </td>
              <td class="mono">${fmtUsd(r.cost)}</td>
              <td class="mono muted">${r.ms}ms${r.ttftMs ? `<div class="dim" style="font-size:11px">TTFT ${r.ttftMs}ms</div>` : ""}</td>
              <td><span class="chip ${stCls}">${r.status}${r.errType ? ` ${esc(r.errType)}` : ""}</span></td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="8"><div class="empty">${esc(t("noData"))}</div></td></tr>`;

    root.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-group">
          <select id="req-proj-filter" class="select sm">
            <option value="">${esc(t("allProjects"))}</option>
            ${projects.map((p) => `<option value="${esc(p.id)}" ${state.reqFilterProject === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            <option value="__unassigned__" ${state.reqFilterProject === "__unassigned__" ? "selected" : ""}>Unassigned</option>
          </select>
          <input id="req-search" class="input sm" style="width:240px" placeholder="${esc(t("searchRequests"))}" value="${esc(state.reqSearch)}">
        </div>
        <span class="panel-sub">${recent.length} rows</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Project</th><th>Key / Agent</th><th>Model / Provider</th><th>In / Out / Cache</th><th>Spend</th><th>Latency</th><th>Status</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;

    document.getElementById("req-proj-filter").onchange = (e) => {
      state.reqFilterProject = e.target.value;
      renderRequests(root);
    };
    document.getElementById("req-search").oninput = (e) => {
      state.reqSearch = e.target.value;
      renderRequests(root);
    };
  }

  // ---- TAB: POOLS & ROUTING GROUPS ----
  function renderGroups(root) {
    const { accountGroups, routingGroups, accountNames } = state.data;

    const agRows = accountGroups.length
      ? accountGroups
          .map(
            (g) => `<tr>
              <td><strong>${esc(g.name)}</strong><div class="mono dim" style="font-size:11px">@${esc(g.id)}</div></td>
              <td><div style="display:flex;flex-wrap:wrap;gap:4px">${(g.accounts || []).map((a) => `<span class="chip green">${esc(accountNames[a] || a)}</span>`).join("")}</div></td>
              <td>
                <div class="row-actions">
                  <button class="btn xs" data-ag="edit" data-id="${esc(g.id)}">${esc(t("edit"))}</button>
                  <button class="btn danger xs" data-ag="del" data-id="${esc(g.id)}">${esc(t("delete"))}</button>
                </div>
              </td>
            </tr>`,
          )
          .join("")
      : `<tr><td colspan="3"><div class="empty">${esc(t("noData"))}</div></td></tr>`;

    const rgRows = routingGroups.length
      ? routingGroups
          .map(
            (g) => `<tr>
              <td><strong>${esc(g.name || g.id)}</strong><div class="mono dim" style="font-size:11px">group/${esc(g.id || g.name)}</div></td>
              <td><span class="chip blue">${esc(g.routing || "smart")}</span></td>
              <td><div style="display:flex;flex-wrap:wrap;gap:4px">${(g.members || []).map((m) => `<span class="chip">${esc(typeof m === "string" ? m : m.model || JSON.stringify(m))}</span>`).join("")}</div></td>
            </tr>`,
          )
          .join("")
      : `<tr><td colspan="3"><div class="empty">${esc(t("noData"))}</div></td></tr>`;

    root.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <div><h2>Account Groups (@group)</h2><div class="panel-sub">Referenced dynamically by keys &amp; projects as <code>@id</code>.</div></div>
          <button class="btn primary sm" id="btn-new-ag">${esc(t("newAccountGroup"))}</button>
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>Group</th><th>Accounts</th><th>Actions</th></tr></thead><tbody>${agRows}</tbody></table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div><h2>Routing Groups (group/*)</h2><div class="panel-sub">Managed in Magpie Routing; attach to any project's allowed models.</div></div>
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>Routing Group</th><th>Strategy</th><th>Members</th></tr></thead><tbody>${rgRows}</tbody></table>
        </div>
      </section>
    `;

    document.getElementById("btn-new-ag").onclick = () => openAccountGroupModal(null);
    root.querySelectorAll("[data-ag]").forEach((btn) => {
      btn.onclick = async () => {
        const g = accountGroups.find((x) => x.id === btn.dataset.id);
        if (btn.dataset.ag === "edit") return openAccountGroupModal(g);
        if (btn.dataset.ag === "del") {
          try {
            await api("DELETE", `/account-groups/${encodeURIComponent(btn.dataset.id)}`);
            toast("Account group removed");
            await loadAll();
          } catch (e) {
            toast(e.message, "err");
          }
        }
      };
    });
  }

  // ---- TAB: SETTINGS ----
  function renderSettings(root) {
    const s = state.data.settings || {};
    const cliQuick = `npx magpie-keyhub login --gateway ${s.publicUrl || s.gatewayUrl || "https://magpie.example.com"} --admin-key <ADMIN_KEY>
magpie-keyhub projects list
magpie-keyhub keys create reader-eval --project eval --cost-week 30 --write-env .env`;

    root.innerHTML = `
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h2>Magpie Management API</h2></div>
          <div class="form">
            <div class="field">
              <label>Magpie Gateway Base URL (internal / loopback)</label>
              <input class="input" id="set-gw" value="${esc(s.gatewayUrl || "")}" placeholder="http://127.0.0.1:3425">
            </div>
            <div class="field">
              <label>Public / Client Base URL (used for Copy Connect snippets)</label>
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
              <input class="input" id="set-key" type="password" placeholder="${s.hasAdminKey ? "Optional override (leave blank to keep using Magpie's key)" : "mgp_..."}">
              <div class="hint">${
                s.adminKeySource === "magpie-caller-keys"
                  ? `Automatically reusing Magpie's own Admin Key from <code>${esc(state.data.configDir)}/caller-keys.json</code> — no duplicate key needed.`
                  : `Stored in <code>${esc(state.data.configDir)}/keyhub/settings.json</code> (mode 0600). Leave blank to auto-reuse Magpie's own Admin Key.`
              }</div>
            </div>
            <div>
              <button class="btn primary" id="btn-save-settings">${esc(t("saveSettings"))}</button>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Built-in CLI (magpie-keyhub)</h2><button class="btn xs" id="btn-copy-cli">${esc(t("copy"))}</button></div>
          <div class="panel-sub">Manage Projects, Key Groups, and Native Issuer child keys from terminal or CI without touching the browser.</div>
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
        else toast(`Saved, but ping failed: ${res.ping?.error || "error"}`, "err");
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
    const aliasText = Object.entries(pol.aliases || {})
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const issuers = (state.data?.keys || []).filter((k) => k.issues);

    openModal(
      isEdit ? `Edit Project: ${proj.name}` : t("newProject"),
      `<div class="form">
        <div class="form-row">
          <div class="field"><label>Name</label><input class="input" id="m-name" value="${esc(proj?.name || "")}" placeholder="Production Services"></div>
          <div class="field"><label>Slug</label><input class="input" id="m-slug" value="${esc(proj?.slug || "")}" placeholder="prod"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Key Name Prefix (auto-matches keys)</label><input class="input" id="m-prefix" value="${esc(proj?.keyPrefix ?? "")}" placeholder="prod/"></div>
          <div class="field"><label>Color</label><input class="input" id="m-color" type="color" value="${esc(proj?.color || "#3b82f6")}" style="height:36px;padding:3px"></div>
        </div>
        <div class="field"><label>Description</label><input class="input" id="m-desc" value="${esc(proj?.description || "")}" placeholder="Shared policy for production microservices"></div>
        <div class="field">
          <label>Allowed Account Groups / Accounts (comma-separated, e.g. @prod-pool)</label>
          <input class="input mono" id="m-accounts" value="${esc((pol.accounts || []).join(", "))}" placeholder="@prod-pool">
          <div class="hint">Available: ${(state.data?.accountGroups || []).map((g) => `@${g.id}`).join(", ") || "none"}</div>
        </div>
        <div class="field">
          <label>Allowed Models / Routing Groups (comma-separated, blank = all)</label>
          <input class="input mono" id="m-models" value="${esc((pol.models || []).join(", "))}" placeholder="group/chat-main, codex/gpt-5.4">
        </div>
        <div class="field">
          <label>Model Aliases (one per line: alias=provider/model)</label>
          <textarea class="textarea" id="m-aliases" placeholder="gpt-main=codex/gpt-5.4">${esc(aliasText)}</textarea>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Default Budget Period</label>
            <select class="select" id="m-period">
              <option value="">None</option>
              ${["day", "week", "month", "total"].map((p) => `<option value="${p}" ${pol.limit?.period === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Default Budget (USD)</label><input class="input" id="m-cost" type="number" step="0.01" value="${esc(pol.limit?.cost || "")}" placeholder="30"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Max Concurrency (0 = unlimited)</label><input class="input" id="m-conc" type="number" value="${esc(pol.maxConcurrency || 0)}"></div>
          <div class="field">
            <label>Linked Native Issuer Parent Key (optional)</label>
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
              toast(isEdit ? "Project updated" : "Project created");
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
            <label>Project (inherits policy template)</label>
            <select class="select" id="k-proj">
              <option value="">None (Standalone)</option>
              ${projects.map((p) => `<option value="${esc(p.id)}" ${defaultProjectId === p.id ? "selected" : ""}>${esc(p.name)} (${esc(p.keyPrefix || p.slug)})</option>`).join("")}
            </select>
          </div>
          <div class="field"><label>Key / Service Name</label><input class="input" id="k-name" placeholder="reader-api"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>Override Budget Period (optional)</label>
            <select class="select" id="k-period">
              <option value="__inherit__">Inherit from Project</option>
              <option value="">No Limit</option>
              <option value="day">day</option>
              <option value="week">week</option>
              <option value="month">month</option>
              <option value="total">total</option>
            </select>
          </div>
          <div class="field"><label>Override Budget (USD)</label><input class="input" id="k-cost" type="number" step="0.01" placeholder="30"></div>
        </div>
        <label class="check-row"><input type="checkbox" id="k-issues"> Enable as <strong>Native Issuer Parent Key</strong> (can issue 1m–30d child keys under its shared budget)</label>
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
            <label>Project</label>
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
      `Issue Short-Lived Child Key (under ${parent?.name || parentKeyId})`,
      `<div class="form">
        <div class="panel-sub">Child keys inherit parent limits &amp; permissions dynamically. Spending counts against both the child cap and the parent Issuer budget. Max TTL: 30d (720h).</div>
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
          <div class="field"><label>Child Lifetime Cap (USD, optional)</label><input class="input" id="ic-cost" type="number" step="0.01" placeholder="10"></div>
          <div class="field"><label>Narrow Models (optional, subset of parent)</label><input class="input mono" id="ic-models" placeholder="codex/gpt-5.4"></div>
        </div>
        ${
          hasSaved
            ? `<div class="chip green">Parent Issuer secret stored server-side</div>`
            : `<div class="field"><label>Parent Issuer Secret (not stored yet)</label><input class="input" id="ic-secret" type="password" placeholder="mgp_..."></div>`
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
      `Save Issuer Parent Secret: ${k.name}`,
      `<div class="form">
        <div class="panel-sub">Stored locally in <code>keyhub/issuer-secrets.json</code> (0600) so KeyHub can issue child keys on your behalf via <code>POST /v1/magpie/keys</code>.</div>
        <div class="field"><label>Parent Key Secret</label><input class="input" id="ss-val" type="password" placeholder="mgp_..."></div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("save"),
          cls: "primary",
          onClick: async () => {
            const secret = document.getElementById("ss-val").value.trim();
            try {
              await api("POST", `/keys/${encodeURIComponent(k.id)}/issuer-secret`, { secret });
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

  function openAccountGroupModal(g) {
    const isEdit = Boolean(g);
    const knownAccounts = Object.keys(state.data?.accountNames || {});
    openModal(
      isEdit ? `Edit Account Group: ${g.name}` : t("newAccountGroup"),
      `<div class="form">
        <div class="field"><label>Group Name</label><input class="input" id="ag-name" value="${esc(g?.name || "")}" placeholder="Production Pool"></div>
        <div class="field">
          <label>Accounts (comma-separated &lt;provider&gt;/&lt;account&gt;)</label>
          <textarea class="textarea" id="ag-accts" placeholder="codex/acct-pro-1, vertex/sa-main">${esc((g?.accounts || []).join(", "))}</textarea>
          ${knownAccounts.length ? `<div class="hint">Known: ${esc(knownAccounts.join(", "))}</div>` : ""}
        </div>
      </div>`,
      [
        { label: t("cancel"), onClick: closeModal },
        {
          label: t("save"),
          cls: "primary",
          onClick: async () => {
            try {
              await api("POST", "/account-groups", {
                id: g?.id || "",
                name: document.getElementById("ag-name").value.trim(),
                accounts: splitCsv(document.getElementById("ag-accts").value),
              });
              closeModal();
              toast("Account group saved");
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
        ${isIssuer ? `<div class="muted">Issuer secret saved server-side so you can issue child keys directly from KeyHub.</div>` : ""}
        <pre class="code-box">${esc(secret || "(not returned)")}</pre>
      </div>`,
      [
        { label: t("copy"), cls: "primary", onClick: () => copyText(secret) },
        { label: t("close"), onClick: closeModal },
      ],
    );
  }

  function splitCsv(s) {
    return String(s || "")
      .split(/[,\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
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

  // ---- Wire global events ----
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  document.getElementById("btn-refresh").onclick = () => loadAll({ fresh: true });
  document.getElementById("btn-quick-create").onclick = () => openCreateKeyModal("");
  document.getElementById("days-select").onchange = (e) => {
    state.days = Number(e.target.value);
    renderTab();
    loadUsageAsync({ fresh: false });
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
