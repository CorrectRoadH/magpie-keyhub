(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const bridge = window.magpie;
  const demo = Boolean(window.keyhubExample);
  let zh = navigator.language.startsWith("zh");
  let data = null;
  let mode = "key";
  let sort = { field: null, direction: 0 };
  let feedbackTimer;
  const closed = new Set();
  const drafts = { key: {}, group: {}, move: {} };
  const fieldIds = ["name", "slug", "group", "models", "aliases", "budget", "cycle", "env"];
  const words = {
    reload: ["重读快照", "Reload snapshot"], sync: ["如何同步", "How to sync"],
    publish: ["更新分组和用量", "Update groups and usage"],
    syncHelp: ["在运行 Magpie 的电脑上执行下面的命令，再点「重读快照」。分组名、Key 名称和用量将对能打开此页面的人可见。", "Run this on the Magpie host, then reload the snapshot. People who can open this page can see group names, key names and usage."],
    today: ["今天", "Today"], week: ["近 7 天", "Last 7 days"], month: ["近 30 天", "Last 30 days"], all: ["全部时间", "All time"],
    tree: ["Key 树", "Key tree"], project: ["项目 / Key", "Project / Key"],
    calls: ["调用", "Calls"], spend: ["费用", "Spend"], prepare: ["生成命令", "Prepare a command"],
    newKey: ["创建 Key", "Create key"], newGroup: ["新建分组", "New group"], move: ["移动 Key", "Move key"],
    slug: ["分组标识（选填）", "Group slug (optional)"], policy: ["模型和预算", "Models and budget"],
    models: ["允许的模型", "Allowed models"], aliases: ["模型别名", "Model aliases"],
    budget: ["预算（美元）", "Budget (USD)"], cycle: ["周期", "Period"],
    daily: ["每天", "Daily"], weekly: ["每周", "Weekly"], monthly: ["每月", "Monthly"],
    env: ["写入环境文件（选填）", "Write to an env file (optional)"],
    copy: ["复制命令", "Copy command"], copied: ["已复制，尚未执行", "Copied. Nothing has run."],
    copyFailed: ["请选中命令手动复制", "Select the command and copy it manually."],
    invalid: ["请检查输入内容", "Check the input."],
    invalidBudget: ["请输入大于零的预算", "Enter a positive budget."],
    invalidSlug: ["标识可用小写字母、数字、中文、下划线和连字符", "Use lowercase letters, numbers, Chinese characters, underscores or hyphens."],
    invalidAliases: ["别名格式为 fast=group/fast，多组用逗号分隔", "Use comma-separated pairs such as fast=group/fast."],
    keyId: ["请输入有效的 Key ID", "Enter a valid key ID."],
    noData: ["尚未同步。可以先生成命令，或查看上方的同步方法。", "No snapshot yet. Prepare a command now or follow the sync instructions above."],
    unavailable: ["无法读取快照。请检查插件版本或重新同步。", "Cannot read the snapshot. Check the plugin version or sync again."],
    noResults: ["没有匹配的分组或 Key", "No matching groups or keys."],
    noKeys: ["还没有分组或 Key。", "No groups or keys yet."],
    ungrouped: ["未分组", "Ungrouped"], off: ["已停用", "Off"],
    template: ["继承", "Inherits"], preview: ["填写名称后将在这里显示命令", "Enter a name to preview the command."],
    movePreview: ["请填写 Key ID 和目标分组", "Enter a key ID and destination group."],
  };
  const t = (key) => (words[key] || words.invalid)[zh ? 0 : 1];
  const periodLabel = (period) => t(({ today: "today", "7d": "week", "30d": "month", all: "all" })[period]);
  const element = (tag, text, cls = "") => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };
  const usd = (n) => n > 0 && n < 0.001 ? "<$0.001" : "$" + n.toFixed(n > 0 && n < 0.1 ? 3 : 2);
  const number = (n) => n.toLocaleString(zh ? "zh-CN" : "en-US");
  const sortValue = (item, field) => {
    if (field === "name") return item.name.toLocaleLowerCase();
    const usage = item.usage || item;
    return usage[field] || 0;
  };
  const compareItems = (a, b) => {
    if (!sort.field || !sort.direction) return 0;
    const left = sortValue(a, sort.field);
    const right = sortValue(b, sort.field);
    const result = typeof left === "string" ? left.localeCompare(right, zh ? "zh-CN" : "en-US") : left - right;
    return result * sort.direction || a.name.localeCompare(b.name, zh ? "zh-CN" : "en-US");
  };
  const fields = () => Object.fromEntries(fieldIds.map((id) => [id, $(id).value.trim()]));

  async function copy(id) {
    const node = $(id);
    if (!node.textContent) return;
    try {
      if (bridge?.copy) await bridge.copy(node.textContent);
      else await navigator.clipboard.writeText(node.textContent);
      $("feedback").textContent = t("copied");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      $("feedback").textContent = t("copyFailed");
    }
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { $("feedback").textContent = ""; }, 2200);
  }

  function template(group) {
    if (!group) return "";
    const values = [...group.models];
    if (group.aliases) values.push(zh ? group.aliases + " 个别名" : group.aliases + " aliases");
    if (group.budget) {
      const { cost, tokens, period } = group.budget;
      const unit = t(({ day: "daily", week: "weekly", month: "monthly" })[period]);
      values.push([unit, cost && usd(cost), tokens && number(tokens) + " tokens"].filter(Boolean).join(" "));
    }
    if (group.maxConcurrency) values.push((zh ? "并发 " : "Concurrency ") + group.maxConcurrency);
    if (group.maxSessions) values.push((zh ? "会话 " : "Sessions ") + group.maxSessions);
    return values.length ? t("template") + " · " + values.join(" · ") : "";
  }

  function preview() {
    const input = fields();
    const selected = data?.groups.find((g) => g.slug === input.group || g.id === input.group);
    $("defaults").textContent = mode === "move" ? "" : template(selected);
    $("defaults").hidden = !$("defaults").textContent;
    for (const row of $("rows").querySelectorAll("[data-group]")) {
      row.classList.toggle("active", row.dataset.group === selected?.id);
    }
    let command = "";
    let error = "";
    try {
      command = keyhubCommand(mode, input);
    } catch (e) {
      error = t(e.message);
    }
    $("copy").disabled = !command;
    $("command").textContent = command || error || t(mode === "move" ? "movePreview" : "preview");
    $("command").className = command ? "" : error ? "error" : "placeholder";
    let hint = zh ? "检查命令后，在 Magpie 主机的终端执行。" : "Review and run in a POSIX shell on the Magpie host.";
    if (mode === "key") {
      if (input.env) hint += zh ? " 将更新文件中的 OpenAI 地址和密钥。" : " The file’s OpenAI URL and key will be updated.";
      else hint += zh ? " 不填文件时，密钥会显示在终端。" : " Without a file, the secret appears in your terminal.";
    }
    $("hint").textContent = hint;
  }

  function changeMode(next) {
    if (next !== mode) {
      drafts[mode] = fields();
      mode = next;
      for (const id of fieldIds) $(id).value = drafts[mode][id] ?? (id === "cycle" ? "month" : "");
    }
    for (const btn of $("modes").children) btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
    $("name-label").textContent = mode === "move" ? "Key ID" : mode === "key" ? (zh ? "Key 名称" : "Key name") : (zh ? "分组名称" : "Group name");
    $("name").placeholder = mode === "move" ? (zh ? "从树中选择或输入 ID" : "Select a key or enter its ID") : mode === "key" ? "reader-worker" : "Production";
    $("group-label").textContent = mode === "group" ? (zh ? "上级分组" : "Parent group") : (zh ? "目标分组" : "Destination group");
    $("group").placeholder = mode === "move" ? (zh ? "分组标识，none 表示移出" : "Slug or none to ungroup") : (zh ? "选择或输入分组标识（选填）" : "Select or type a slug (optional)");
    $("group").required = mode === "move";
    $("env-field").hidden = mode !== "key";
    $("slug-field").hidden = mode !== "group";
    $("policy").hidden = mode === "move";
    $("budget").disabled = mode === "move";
    preview();
  }

  function drawTree() {
    $("rows").replaceChildren();
    $("legend").hidden = !data;
    $("search").disabled = !data;
    $("refresh").hidden = demo;
    $("empty").hidden = false;
    $("stamp").textContent = "";
    if (!data) {
      $("summary").textContent = zh ? "为 Magpie 原生 Key 准备创建和分组命令" : "Prepare commands for native Magpie Gateway Keys";
      $("empty").textContent = t("noData");
      return;
    }
    const { groups, keys, hasUsage } = data;
    const total = keys.reduce((sum, k) => sum + (k.usage?.cost || 0), 0);
    const tokens = keys.reduce((sum, k) => sum + (k.usage?.tokens || 0), 0);
    $("summary").textContent = [
      zh ? groups.length + " 个分组" : groups.length + " groups",
      zh ? keys.length + " 把 Key" : keys.length + " keys",
      hasUsage ? periodLabel(data.period) + " " + usd(total) + " · " + number(tokens) + " tokens" : zh ? "用量不可用" : "Usage unavailable",
    ].join(" · ");
    $("stamp").textContent = demo ? (zh ? "示例数据" : "Sample data") :
      (zh ? "快照时间 " : "Snapshot from ") + new Date(data.asOf).toLocaleString(zh ? "zh-CN" : "en-US");
    const query = $("search").value.trim().toLowerCase();
    const matches = (...values) => values.some((v) => String(v).toLowerCase().includes(query));
    const folders = new Map(groups.map((g) => [g.id, { ...g, children: [], keys: [], calls: 0, cost: 0 }]));
    const roots = [];
    const loose = { name: t("ungrouped"), id: "", slug: "", children: [], keys: [], calls: 0, cost: 0 };
    for (const g of folders.values()) (folders.get(g.parentGroupId)?.children || roots).push(g);
    for (const key of keys) {
      const parent = folders.get(key.groupId) || loose;
      parent.keys.push(key);
      let group = parent;
      while (group) {
        group.calls += key.usage?.calls || 0;
        group.cost += key.usage?.cost || 0;
        group = folders.get(group.parentGroupId);
      }
    }
    if (loose.keys.length) roots.push(loose);

    const ordered = (items) => sort.field ? [...items].sort(compareItems) : items;

    const addRow = (item, depth, folder) => {
      const row = element("div", "", "row " + (folder ? "folder" : "key"));
      row.style.setProperty("--level", Math.min(depth, 8));
      const name = element("div", "", "identity");
      const open = Boolean(query) || !closed.has(item.id);
      if (folder) {
        const toggle = element("button", open ? "⌄" : "›", "disclosure");
        toggle.setAttribute("aria-label", item.name);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.disabled = Boolean(query) || !(item.children.length || item.keys.length);
        toggle.onclick = () => {
          if (open) closed.add(item.id); else closed.delete(item.id);
          drawTree();
          preview();
        };
        name.append(toggle);
        if (item.id) row.dataset.group = item.id;
      }
      const pick = element("button", "", "pick");
      pick.append(element("span", "", folder ? "folder-icon" : "key-icon"), element("span", item.name, "label"));
      pick.title = item.name + (folder ? " · " + item.slug : " · " + item.id);
      if (!folder && item.off) pick.append(element("small", t("off")));
      pick.onclick = () => {
        if (folder) {
          $("group").value = item.slug || (mode === "move" ? "none" : "");
          $("name").focus();
        } else {
          changeMode("move");
          $("name").value = item.id;
          $("group").value = "";
          $("group").focus();
        }
        preview();
      };
      name.append(pick);
      const usage = folder ? item : item.usage;
      row.append(name, element("span", hasUsage ? number(usage.calls) : "–"),
        element("span", hasUsage ? usd(usage.cost) : "–"));
      return row;
    };

    function branch(g, depth, showAll) {
      const match = showAll || matches(g.name, g.slug);
      const children = ordered(g.children).flatMap((child) => branch(child, depth + 1, match));
      const items = ordered(g.keys).filter((key) => match || matches(key.name, key.id));
      if (!match && !children.length && !items.length) return [];
      const row = addRow(g, depth, true);
      if (!query && closed.has(g.id)) return [row];
      return [row, ...children, ...items.map((key) => addRow(key, depth + 1, false))];
    }
    $("rows").append(...ordered(roots).flatMap((root) => branch(root, 0, false)));
    $("empty").hidden = $("rows").children.length > 0;
    $("empty").textContent = t(query ? "noResults" : "noKeys");
  }

  function validated(raw) {
    if (raw === undefined) return null;
    if (raw?.version !== 1 || !Array.isArray(raw.groups) || !Array.isArray(raw.keys) ||
        !Number.isFinite(Date.parse(raw.asOf)) || !["today", "7d", "30d", "all"].includes(raw.period)) {
      throw new Error("snapshot");
    }
    const parents = new Map();
    for (const group of raw.groups) {
      if (!group.id || parents.has(group.id) || typeof group.name !== "string" ||
          typeof group.slug !== "string" || !Array.isArray(group.models)) throw new Error("group");
      parents.set(group.id, group.parentGroupId);
    }
    for (const id of parents.keys()) {
      const seen = new Set();
      for (let at = id; at; at = parents.get(at)) {
        if (seen.has(at) || !parents.has(at)) throw new Error("hierarchy");
        seen.add(at);
      }
    }
    for (const key of raw.keys) {
      if (!key.id || typeof key.name !== "string" || raw.hasUsage &&
          (!Number.isFinite(key.usage?.calls) || !Number.isFinite(key.usage?.tokens) || !Number.isFinite(key.usage?.cost))) throw new Error("key");
    }
    return raw;
  }

  function updateSync() {
    $("sync-command").textContent = "npx magpie-keyhub sync --period " + $("period").value;
  }

  function showSync(open) {
    $("sync-info").hidden = !open;
    $("sync").setAttribute("aria-expanded", String(open));
  }

  function translate(theme) {
    zh = (theme?.lang || navigator.language).startsWith("zh");
    document.documentElement.lang = zh ? "zh" : "en";
    for (const el of document.querySelectorAll("[data-text]")) el.textContent = t(el.dataset.text);
    $("period").setAttribute("aria-label", zh ? "用量周期" : "Usage period");
    $("modes").setAttribute("aria-label", zh ? "操作" : "Action");
    $("search").placeholder = zh ? "搜索分组或 Key" : "Search groups or keys";
    $("search").setAttribute("aria-label", $("search").placeholder);
    drawTree();
    changeMode(mode);
  }

  function updateSortButtons() {
    for (const button of document.querySelectorAll(".sort-button")) {
      const active = sort.field === button.dataset.sort && sort.direction;
      button.dataset.direction = active === 1 ? "asc" : active === -1 ? "desc" : "";
      button.setAttribute("aria-sort", active === 1 ? "ascending" : active === -1 ? "descending" : "none");
    }
  }

  function changeSort(field) {
    if (sort.field !== field) sort = { field, direction: -1 };
    else if (sort.direction === -1) sort.direction = 1;
    else sort = { field: null, direction: 0 };
    updateSortButtons();
    drawTree();
  }

  async function reload() {
    $("refresh").disabled = true;
    $("notice").hidden = true;
    try {
      const options = demo ? { keyhubSnapshot: window.keyhubExample } : await bridge?.options?.get?.();
      data = validated(options?.keyhubSnapshot);
      if (data) $("period").value = data.period;
      $("groups").replaceChildren(...(data?.groups || []).map((g) => new Option(g.name, g.slug)));
      updateSync();
      showSync(!data);
      drawTree();
      preview();
    } catch {
      $("notice").textContent = t("unavailable");
      $("notice").hidden = false;
      showSync(true);
    } finally {
      $("refresh").disabled = false;
    }
  }

  $("demo").hidden = !demo;
  $("search").oninput = () => { drawTree(); preview(); };
  $("sync").onclick = () => showSync($("sync-info").hidden);
  $("refresh").onclick = reload;
  $("period").onchange = updateSync;
  $("copy-sync").onclick = () => copy("sync-command");
  for (const button of document.querySelectorAll(".sort-button")) button.onclick = () => changeSort(button.dataset.sort);
  $("builder").oninput = preview;
  // Magpie allows scripts in the frame, but not form submission.
  $("copy").onclick = () => copy("command");
  for (const btn of $("modes").children) btn.onclick = () => changeMode(btn.dataset.mode);
  updateSync();
  updateSortButtons();
  translate(bridge?.theme);
  bridge?.onTheme?.(translate);
  bridge?.onVisibility?.((visible) => { if (visible) reload(); });
  Promise.resolve(bridge?.ready).then(translate, () => translate()).then(reload);
})();
