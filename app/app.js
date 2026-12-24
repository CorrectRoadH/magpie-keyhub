(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let zh = navigator.language.startsWith("zh");
  const L = (cn, en) => (zh ? cn : en);

  // ---- Magpie's window: theme, visibility and clipboard ----
  // The bridge script belongs to the boot page, so speak its messages here.
  const waiting = new Map();
  let calls = 0;
  const embedded = window.parent !== window;
  function ask(method, params) {
    return new Promise((resolve, reject) => {
      const id = "keyhub-" + ++calls;
      waiting.set(id, { resolve, reject });
      setTimeout(() => { if (waiting.delete(id)) reject(new Error("Magpie did not answer")); }, 4000);
      window.parent.postMessage({ magpie: 1, id, method, params }, "*");
    });
  }
  function applyTheme(theme) {
    if (!theme) return;
    const root = document.documentElement;
    root.style.colorScheme = theme.dark ? "dark" : "light";
    for (const [name, value] of Object.entries(theme.tokens || {})) root.style.setProperty("--magpie-" + name, value);
    const next = (theme.lang || navigator.language).startsWith("zh");
    if (next === zh) return;
    zh = next;
    drawChrome();
    drawTree();
    // Never redraw over something typed or a secret that is shown once.
    if (panel && !panel.secret && !panel.dirty) openPanel(panel.spec);
  }
  addEventListener("message", (event) => {
    if (!embedded || event.source !== window.parent || event.data?.magpie !== 1) return;
    const { event: name, data, id, error, result } = event.data;
    if (name === "theme") applyTheme(data);
    if (name === "visibility") { visible = data?.visible !== false; if (visible) refresh(); }
    const call = waiting.get(id);
    if (!call) return;
    waiting.delete(id);
    if (error) call.reject(new Error(error)); else call.resolve(result);
  });

  async function copy(text, node) {
    try {
      if (embedded && !window.keyhubDemo) await ask("text.copy", { text });
      else await navigator.clipboard.writeText(text);
      toast(L("已复制", "Copied"));
      return true;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      toast(L("请按复制快捷键复制选中的内容", "Press your copy shortcut to copy the selection"));
      return false;
    }
  }

  // ---- Data ----
  let state = null, usage = null, usageError = "", panel = null, visible = true;
  let sort = { field: null, direction: 0 };
  let period = "30d", usageTurn = 0, stateTurn = 0;
  let filter = "all", batchBusy = false, batchError = "", choices = { accounts: [], windows: [] };
  const closed = new Set(), selected = new Set();

  async function api(name, body) {
    if (window.keyhubDemo) return window.keyhubDemo(name, body);
    const response = await fetch("api/" + name, {
      method: body ? "POST" : "GET",
      headers: { "X-KeyHub-Token": window.keyhubToken, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
    // A restarted service has a new token, which its document carries.
    if (response.status === 401 && !panel?.dirty && !panel?.secret) location.reload();
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || "HTTP " + response.status);
    return data;
  }

  async function loadState() {
    const turn = ++stateTurn;
    let next, failure = "";
    try { next = await api("state"); } catch (error) { failure = error.message; }
    if (turn !== stateTurn) return;
    if (next) state = next;
    for (const id of selected) if (!state?.keys.some((key) => key.id === id)) selected.delete(id);
    drawNotice(failure);
    drawTree();
  }
  async function loadUsage() {
    const turn = ++usageTurn;
    let next = null, failure = "";
    try { next = (await api("usage?period=" + period)).keys; } catch (error) { failure = error.message; }
    if (turn !== usageTurn) return;
    // Old numbers under a new period would be wrong, so drop them.
    // The detail of a key is slow to read, so only reload it when what it can show changed.
    const shown = () => JSON.stringify([Boolean(usage), Boolean(usage?.[panel?.spec.id]?.calls), usageError]);
    const had = shown();
    usage = next;
    usageError = failure;
    drawTree();
    if (had !== shown()) panel?.loadUsage?.();
  }
  const refresh = () => Promise.all([loadState(), loadUsage()]);

  // ---- Small helpers ----
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) continue;
      if (name.includes("-") || name === "role") node.setAttribute(name, value);
      else node[name] = value;
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== ""));
    return node;
  }
  // A single stroke style keeps icons aligned across host fonts and languages.
  const paths = {
    key: "M14 13a6 6 0 1 0-3-3L3 18v3h4v-3h3v-2z M17 7h.01",
    folder: "M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    addFolder: "M21 11V9a2 2 0 0 0-2-2h-7L9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7 M18 14v8m-4-4h8",
    plus: "M12 5v14M5 12h14",
    search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0 M15 15l6 6",
    calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M7 3v4m10-4v4M3 10h18",
    down: "M6 9l6 6 6-6",
    fold: "M7 3l5 5 5-5M7 21l5-5 5 5M4 12h16",
    expand: "M7 8l5-5 5 5M7 16l5 5 5-5M4 12h16",
    close: "M6 6l12 12M6 18 18 6",
    calls: "M2 12h5l3-8 4 16 3-8h5",
    tokens: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
    cost: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 8.5h-5a1.75 1.75 0 0 0 0 3.5h4a1.75 1.75 0 0 1 0 3.5H9M12 6.5v11",
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }
  const button = (text, onclick, className = "") => el("button", { type: "button", onclick, className }, text);
  const number = (n) => n.toLocaleString(zh ? "zh-CN" : "en-US");
  const usd = (n) => n > 0 && n < 0.001 ? "<$0.001" : "$" + n.toLocaleString("en-US", {
    minimumFractionDigits: n > 0 && n < 0.1 ? 3 : 2, maximumFractionDigits: n > 0 && n < 0.1 ? 3 : 2,
  });
  const keyCount = (n) => n + (n === 1 ? " key" : " keys");
  const compact = (n) => Intl.NumberFormat(zh ? "zh-CN" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let toastTimer;
  function toast(text) {
    $("toast").textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 2500);
  }
  // The sandbox has no window.confirm.
  function confirmAction(title, text, action) {
    return new Promise((resolve) => {
      const dialog = $("confirm");
      const done = (answer) => { dialog.onclose = null; dialog.close(); resolve(answer); };
      const cancel = button(L("取消", "Cancel"), () => done(false));
      dialog.replaceChildren(el("h2", {}, title), el("p", {}, text),
        el("div", { className: "actions" }, cancel, button(action, () => done(true), "danger solid")));
      dialog.onclose = () => resolve(false);
      dialog.showModal();
      cancel.focus();
    });
  }

  // ---- Header, notice and tree ----
  function drawChrome() {
    document.documentElement.lang = zh ? "zh" : "en";
    document.querySelector("h1").textContent = L("Key 中心", "KeyHub");
    if (window.keyhubDemo) document.querySelector("h1").append(" ", el("small", {}, "Demo"));
    $("new-key").replaceChildren(icon("plus"), L("添加 Key", "Add key"));
    $("new-group").replaceChildren(icon("addFolder"), L("新建分组", "New group"));
    $("period").replaceChildren(...[["today", L("今天", "Today")], ["7d", L("近 7 天", "Last 7 days")],
      ["30d", L("近 30 天", "Last 30 days")], ["all", L("全部时间", "All time")]].map(([value, text]) => new Option(text, value)));
    $("overview-label").textContent = L("用量概览", "Usage overview");
    $("period").value = period;
    $("period").setAttribute("aria-label", L("用量周期", "Usage period"));
    $("search").placeholder = L("搜索分组、Key 或模型", "Search groups, keys or models");
    $("search").setAttribute("aria-label", $("search").placeholder);
    $("filters").setAttribute("aria-label", L("筛选", "Filter"));
    $("batch").setAttribute("aria-label", L("批量操作", "Batch actions"));
    $("confirm").setAttribute("aria-label", L("请确认", "Confirm"));
  }

  function drawNotice(failure) {
    const notice = $("notice");
    notice.hidden = !failure && (!state || state.canManage);
    $("new-key").disabled = !state?.canManage;
    $("new-group").disabled = !state;
    if (notice.hidden) return;
    const retry = button(L("重试", "Retry"), refresh);
    if (failure) return notice.replaceChildren(el("p", {}, L("无法读取 KeyHub：", "Cannot read KeyHub: ") + failure), retry);
    if (state.problem) return notice.replaceChildren(el("p", {}, L("无法连接 Magpie 管理接口，暂时不能修改 Key：", "Magpie's admin API is unavailable, so keys cannot be changed: ") + state.problem), retry);
    const command = el("code", {}, "magpie gateway-key add keyhub-admin\nmagpie gateway-key admin <id> local");
    notice.replaceChildren(
      el("p", {}, L("还差一步才能添加和管理 Key：KeyHub 需要一把有管理权限的 Key。在 Magpie 主机执行下面两行，把 <id> 换成新 Key 的 ID，然后重试。",
        "One step left before you can add and manage keys: KeyHub needs a key with admin access. Run these on the Magpie host, using the new key's ID, then retry.")),
      command, el("div", { className: "actions" }, button(L("复制命令", "Copy commands"), () => copy(command.textContent, command)), retry));
  }

  function buildTree() {
    const folders = new Map(state.groups.map((group) => [group.id, { ...group, children: [], keys: [], calls: 0, cost: 0 }]));
    const loose = { id: "", name: L("未分组", "Ungrouped"), slug: "", children: [], keys: [], calls: 0, cost: 0 };
    const roots = [];
    for (const group of folders.values()) (folders.get(group.parentGroupId)?.children || roots).push(group);
    for (const key of state.keys) {
      const spent = usage?.[key.id] || { calls: 0, tokens: 0, cost: 0 };
      const row = { ...key, ...spent };
      let group = folders.get(key.groupId) || loose;
      group.keys.push(row);
      for (; group; group = folders.get(group.parentGroupId)) {
        group.calls += spent.calls;
        group.cost += spent.cost;
      }
    }
    if (loose.keys.length) roots.push(loose);
    return roots;
  }

  // How much of a limit is used, 1 being all of it.
  const share = (use) => Math.max(use.costLimit ? use.cost / use.costLimit : 0, use.tokenLimit ? use.tokens / use.tokenLimit : 0,
    use.usedPct ? use.accountUsed / use.usedPct : 0);
  const isOver = (key) => key.used.some((use) => use.spent || share(use) >= 1);
  const isNear = (key) => !isOver(key) && key.used.some((use) => share(use) >= .8);
  const neverUsed = (key) => key.totalCalls === 0;
  const isIdle = (key) => neverUsed(key) || Boolean(usage) && !usage[key.id]?.calls;

  const filters = () => [
    ["all", L("全部", "All"), () => true],
    ["over", L("已超限", "Over limit"), isOver],
    ["near", L("快用完", "Near limit"), isNear],
    ["idle", L("闲置", "Idle"), isIdle],
    ["never", L("从未使用", "Never used"), neverUsed],
    ["off", L("已停用", "Off"), (key) => key.off],
    ["loose", L("未分组", "Ungrouped"), (key) => !key.groupId],
  ];

  function drawFilters() {
    $("filters").replaceChildren(...filters().flatMap(([name, text, test]) => {
      const count = state.keys.filter(test).length;
      if (!count && name !== "all" && name !== filter) return [];
      const node = button([text, " ", el("span", {}, count)], () => {
        filter = name;
        drawTree();
        $("filters").querySelector("[aria-pressed=true]")?.focus();
      }, "filter " + name);
      node.setAttribute("aria-pressed", String(filter === name));
      return [node];
    }));
  }

  function limitCell(key) {
    if (!state.canManage) return el("span", { className: "limit none" }, "–");
    // The limit closest to running out matters most.
    const use = [...key.used].sort((a, b) => share(b) - share(a))[0];
    if (!use) return el("span", { className: "limit muted none" }, L("不限", "No limit"));
    const cost = use.costLimit ? use.cost / use.costLimit : -1, tokens = use.tokenLimit ? use.tokens / use.tokenLimit : -1;
    const text = share(use) > Math.max(cost, tokens) || Math.max(cost, tokens) < 0 ? Math.round(use.accountUsed) + "% / " + use.usedPct + "%"
      : cost >= tokens ? usd(use.cost) + " / " + usd(use.costLimit) : compact(use.tokens) + " / " + compact(use.tokenLimit);
    const bar = el("i", { className: "bar" + (use.spent || share(use) >= 1 ? " full" : share(use) >= .8 ? " near" : "") });
    bar.style.setProperty("--share", Math.min(use.spent ? 1 : share(use), 1) * 100 + "%");
    const node = el("span", { className: "limit" }, text, bar);
    if (use.reset && !use.reset.startsWith("0001")) node.title = L("重置时间：", "Resets ") + new Date(use.reset).toLocaleString(zh ? "zh-CN" : "en-US");
    return node;
  }

  // ---- Selection and batch actions ----
  function drawBatch() {
    const bar = $("batch");
    bar.hidden = !selected.size && !batchError;
    if (bar.hidden) return;
    const move = groupSelect("", L("未分组", "Ungrouped"));
    move.prepend(new Option(L("移动到…", "Move to…"), "-"));
    move.value = "-";
    move.setAttribute("aria-label", L("移动到分组", "Move to group"));
    move.onchange = () => move.value !== "-" && batch("keys-move", { groupId: move.value }, (count) => L("已移动 " + count + " 把 Key", "Moved " + keyCount(count)));
    const names = state.keys.filter(({ id }) => selected.has(id)).map(({ name }) => name);
    const list = names.slice(0, 8).join(L("、", ", ")) + (names.length > 8 ? L(" 等 " + names.length + " 把", " and " + (names.length - 8) + " more") : "");
    const controls = [
      move,
      button(L("启用", "Turn on"), () => batch("keys-enable", { enabled: true }, (count) => L("已启用 " + count + " 把 Key", "Turned on " + keyCount(count)))),
      button(L("停用", "Turn off"), async () => {
        if (await confirmAction(L("停用这 " + names.length + " 把 Key？", "Turn off " + keyCount(names.length) + "?"),
          list + L("。使用它们的程序会立即无法访问，可随时重新启用。", ". Programs using them lose access until you turn them on again."), L("停用", "Turn off"))) {
          batch("keys-enable", { enabled: false }, (count) => L("已停用 " + count + " 把 Key", "Turned off " + keyCount(count)));
        }
      }),
      button(L("删除", "Delete"), async () => {
        if (await confirmAction(L("删除这 " + names.length + " 把 Key？", "Delete " + keyCount(names.length) + "?"),
          list + L("。使用它们的程序会立即无法访问，且无法恢复。", ". Programs using them lose access at once. This cannot be undone."), L("删除", "Delete"))) {
          batch("keys-remove", {}, (count) => L("已删除 " + count + " 把 Key", "Deleted " + keyCount(count)));
        }
      }, "danger"),
    ];
    for (const node of controls) node.disabled = batchBusy || !state.canManage || !selected.size;
    bar.replaceChildren(el("strong", {}, batchBusy ? L("正在处理…", "Working…") : L("已选 " + selected.size + " 把", selected.size + " selected")), ...controls,
      button(L("取消选择", "Clear"), () => { selected.clear(); batchError = ""; drawTree(); }, "quiet"),
      batchError ? el("p", { className: "error", role: "alert" }, batchError) : "");
  }

  async function batch(action, params, message) {
    // The open form may show one of these keys.
    if (batchBusy || !await mayLeave()) return drawBatch();
    if (panel) closePanel();
    batchBusy = true;
    batchError = "";
    drawBatch();
    try {
      const { done, failed } = await api(action, { ids: [...selected], ...params });
      // Failed keys stay selected, ready for another try.
      for (const id of done) selected.delete(id);
      batchError = failed.map(({ name, error }) => name + ": " + error).join("\n");
      if (done.length) toast(message(done.length));
    } catch (error) {
      batchError = error.message;
    }
    batchBusy = false;
    await refresh();
  }

  function drawOrphans() {
    const box = $("orphans"), count = state.orphans;
    box.hidden = !count;
    if (!count) return;
    box.replaceChildren(el("p", {}, L("有 " + count + " 条分组记录属于已在 Magpie 中删除的 Key。", count + " group records belong to keys deleted in Magpie.")),
      button(L("清理", "Clean up"), async (event) => {
        event.target.disabled = true;
        try {
          const { count: cleaned } = await api("assignments-prune", {});
          toast(L("已清理 " + cleaned + " 条记录", "Removed " + cleaned + " records"));
        } catch (error) { toast(error.message); }
        loadState();
      }));
  }

  function checkbox(ids, label) {
    const count = ids.filter((id) => selected.has(id)).length;
    const box = el("input", { type: "checkbox", className: "check", checked: Boolean(ids.length) && count === ids.length, indeterminate: count > 0 && count < ids.length });
    box.disabled = !ids.length || batchBusy || !state.canManage;
    box.setAttribute("aria-label", L("选择 ", "Select ") + label);
    box.onchange = () => {
      for (const id of ids) if (box.checked) selected.add(id); else selected.delete(id);
      drawTree();
    };
    return box;
  }

  function drawTree() {
    const columns = [["name", L("分组 / Key", "Group / Key")], ["", L("限额", "Limit")], ["calls", L("调用", "Calls")], ["cost", L("费用", "Spend")]];
    const legend = columns.map(([field, text]) => {
      if (!field) return el("span", {}, text);
      const arrow = sort.field === field ? (sort.direction > 0 ? " ↑" : " ↓") : "";
      const node = button(text + arrow, () => {
        if (sort.field !== field) sort = { field, direction: -1 };
        else sort = sort.direction < 0 ? { field, direction: 1 } : { field: null, direction: 0 };
        drawTree();
        $("legend").querySelector(`[data-sort="${field}"]`).focus();
      }, "sort");
      node.dataset.sort = field;
      return node;
    });
    if (!state) {
      $("legend").replaceChildren(el("span"), ...legend);
      $("empty").hidden = false;
      $("empty").textContent = L("正在读取…", "Loading…");
      return;
    }
    const total = state.keys.reduce((sum, { id }) => {
      const spent = usage?.[id];
      return spent ? { calls: sum.calls + spent.calls, cost: sum.cost + spent.cost, tokens: sum.tokens + spent.tokens } : sum;
    }, { calls: 0, cost: 0, tokens: 0 });
    $("inventory").textContent = [
      L(state.keys.length + " 把 Key", state.keys.length + (state.keys.length === 1 ? " key" : " keys")),
      L(state.groups.length + " 个分组", state.groups.length + (state.groups.length === 1 ? " group" : " groups")),
    ].join(" · ");
    const metric = (name, label, value) => el("div", { className: "metric " + name },
      el("span", {}, icon(name), label), el("strong", {}, value));
    if (usage) {
      $("summary").replaceChildren(metric("calls", L("调用次数", "Calls"), number(total.calls)),
        metric("tokens", "Tokens", compact(total.tokens)), metric("cost", L("总费用", "Spend"), usd(total.cost)));
    } else {
      $("summary").replaceChildren(el("p", {}, usageError ? L("用量读取失败：", "Usage unavailable: ") + usageError : L("正在读取用量…", "Loading usage…")));
    }

    drawFilters();
    drawBatch();
    drawOrphans();
    const query = $("search").value.trim().toLowerCase();
    const narrowed = Boolean(query) || filter !== "all";
    const passes = filters().find(([name]) => name === filter)[2];
    const matches = (...values) => values.some((value) => value.toLowerCase().includes(query));
    const ordered = (items) => sort.field ? [...items].sort((a, b) =>
      (sort.field === "name" ? a.name.localeCompare(b.name, zh ? "zh-CN" : "en-US") : a[sort.field] - b[sort.field]) * sort.direction) : items;
    const active = document.activeElement;
    const focused = active?.closest?.("[data-row]")?.dataset.row;
    const focusTarget = active?.matches(".check") ? ".check" : active?.matches(".disclosure") ? ".disclosure" : ".pick";
    const inside = (group) => [...group.children.flatMap(inside), ...group.keys.filter((key) => key.shown).map(({ id }) => id)];

    const row = (item, depth, folder) => {
      const open = narrowed || !closed.has(item.id);
      const node = el("div", { className: "row " + (folder ? "folder" : "key") });
      node.dataset.row = (folder ? "g:" : "k:") + item.id;
      node.style.setProperty("--level", Math.min(depth, 8));
      node.classList.toggle("active", Boolean(item.id) && panel?.spec.id === item.id);
      node.classList.toggle("root", depth === 0);
      const name = el("div", { className: "identity" });
      if (folder) {
        const toggle = button(icon("down"), () => {
          if (open) closed.add(item.id); else closed.delete(item.id);
          drawTree();
        }, "disclosure");
        toggle.setAttribute("aria-label", item.name);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.disabled = narrowed || !(item.children.length || item.keys.length);
        name.append(toggle);
      }
      const pick = button("", () => item.id && show({ kind: folder ? "group" : "key", id: item.id }), "pick");
      pick.title = item.id ? item.name + " · " + (folder ? item.slug : item.id) : item.name;
      pick.append(icon(folder ? "folder" : "key"), el("span", { className: "label" }, item.name));
      if (!folder && item.off) pick.append(el("small", {}, L("已停用", "Off")));
      else if (!folder && neverUsed(item)) pick.append(el("small", {}, L("从未使用", "Never used")));
      else if (!folder && isIdle(item)) pick.append(el("small", { title: L("所选周期内没有调用", "No calls in this period") }, L("闲置", "Idle")));
      const ids = folder ? inside(item) : [item.id];
      if (folder) pick.append(el("span", { className: "count", "aria-hidden": "true" }, ids.length));
      name.append(pick);
      node.append(checkbox(ids, item.name), name, folder ? el("span") : limitCell(item),
        el("span", {}, usage ? number(item.calls) : "–"), el("span", {}, usage ? usd(item.cost) : "–"));
      return node;
    };
    const branch = (group, depth, all) => {
      const match = all || matches(group.name, group.slug);
      const children = ordered(group.children).flatMap((child) => branch(child, depth + 1, match));
      for (const key of group.keys) key.shown = passes(key) && (match || matches(key.name, key.id, ...key.models));
      const keys = ordered(group.keys).filter((key) => key.shown);
      if (!children.length && !keys.length && (filter !== "all" || !match)) return [];
      const self = row(group, depth, true);
      if (!narrowed && closed.has(group.id)) return [self];
      return [self, ...children, ...keys.map((key) => row(key, depth + 1, false))];
    };
    const roots = buildTree();
    drawFold(roots, narrowed);
    $("rows").replaceChildren(...ordered(roots).flatMap((group) => branch(group, 0, false)));
    const all = checkbox(roots.flatMap(inside), L("当前列出的全部 Key", "all listed keys"));
    all.id = "check-all";
    const allFocused = active?.id === "check-all";
    $("legend").replaceChildren(all, ...legend);
    if (allFocused) all.focus();
    if (focused) [...$("rows").children].find((node) => node.dataset.row === focused)?.querySelector(focusTarget)?.focus({ preventScroll: true });
    $("empty").hidden = $("rows").children.length > 0;
    $("empty").textContent = narrowed ? L("没有匹配的分组或 Key", "No matching groups or keys")
      : L("还没有 Key。点右上角「添加 Key」创建第一把。", "No keys yet. Use Add key to create the first one.");
  }

  function drawFold(roots, narrowed) {
    const branches = roots.filter((item) => item.children.length || item.keys.length);
    const expand = branches.length > 0 && branches.every((item) => closed.has(item.id));
    $("fold").replaceChildren(icon(expand ? "expand" : "fold"), expand ? L("全部展开", "Expand all") : L("全部折叠", "Collapse all"));
    $("fold").disabled = narrowed || !branches.length;
    $("fold").onclick = () => {
      if (expand) closed.clear();
      else for (const item of branches) closed.add(item.id);
      drawTree();
    };
  }

  // ---- Form fields ----
  function field(label, control, hint) {
    return el("label", { className: "field" }, el("span", {}, label), control, hint ? el("p", {}, hint) : null);
  }

  function groupSelect(value, none, excluded) {
    const options = [new Option(none, "")];
    const walk = (parent, path) => {
      for (const group of state.groups.filter((item) => item.parentGroupId === parent && item.id !== excluded)) {
        options.push(new Option([...path, group.name].join(" / "), group.id));
        walk(group.id, [...path, group.name]);
      }
    };
    walk("", []);
    const select = el("select", {}, options);
    select.value = value;
    return select;
  }

  // Typed text counts even when Enter was not pressed.
  function modelsField(initial, empty) {
    let models = [...initial];
    const input = el("input", { autocomplete: "off" });
    input.setAttribute("list", "models");
    input.setAttribute("aria-label", L("允许的模型", "Allowed models"));
    const chips = el("div", { className: "chips" });
    const add = () => {
      models = [...new Set([...models, ...splitList(input.value)])];
      input.value = "";
      draw();
    };
    const draw = () => {
      input.placeholder = models.length ? L("继续添加", "Add another") : empty;
      chips.replaceChildren(...models.map((model) => {
        const remove = button("×", () => { models = models.filter((item) => item !== model); draw(); touch(); input.focus(); });
        remove.setAttribute("aria-label", L("移除 ", "Remove ") + model);
        return el("span", { className: "chip" }, model, remove);
      }));
    };
    input.onchange = add;
    input.onkeydown = (event) => { if (event.key === "Enter" && input.value) { event.preventDefault(); event.stopPropagation(); add(); touch(); } };
    draw();
    const node = el("div", { className: "field" }, el("span", {}, L("允许的模型", "Allowed models")), chips, input);
    return { node, value: () => [...new Set([...models, ...splitList(input.value)])] };
  }

  const limitName = ({ period: name, days, hours, account, accountWindow }) => ({
    day: L("每天", "Per day"), week: L("每周", "Per week"), month: L("每月", "Per month"), total: L("总量", "In total"),
    days: L("每 " + (days || "N") + " 天", "Every " + (days || "N") + " days"), hours: L("每 " + (hours || "N") + " 小时", "Every " + (hours || "N") + " hours"),
    account: account ? account + " " + accountWindow : L("跟随账号窗口", "With an account's window"),
  })[name];
  const limitText = (limit) => limitName(limit) + " " + [limit.cost && usd(limit.cost), limit.tokens && compact(limit.tokens) + " tokens",
    limit.usedPct && limit.usedPct + "%", limit.models?.length && "(" + limit.models.join(", ") + ")"].filter(Boolean).join(" · ");
  // Same field order as the service, so unchanged limits compare equal.
  const limitFields = ["period", "days", "hours", "monthly", "cost", "tokens", "cacheReads", "models", "account", "accountWindow", "usedPct"];
  const plainLimit = (limit) => Object.fromEntries(limitFields.filter((name) => Array.isArray(limit[name]) ? limit[name].length : limit[name]).map((name) => [name, limit[name]]));
  const splitList = (text) => [...new Set(text.split(/[\s,，]+/).filter(Boolean))];

  function amount(input) {
    if (!input.validity.valid) { input.focus(); throw new Error(L("请输入有效的数字", "Enter a valid number")); }
    return Number(input.value || 0);
  }

  function limitsField(initial) {
    const rows = [], list = el("div", { className: "limits" });
    const add = button(L("+ 添加限额", "+ Add limit"), () => { append({ period: "month" }); touch(); rows.at(-1).cost.focus(); }, "quiet");
    const update = () => {
      add.hidden = rows.length >= 5;
      none.hidden = rows.length > 0;
    };
    const none = el("p", {}, L("不限额", "No limit"));
    const append = (limit, from) => {
      const kind = el("select", {}, ["day", "week", "month", "days", "hours", "total", "account"].map((value) => new Option(limitName({ period: value }), value)));
      kind.value = limit.period;
      kind.setAttribute("aria-label", L("限额周期", "Limit period"));
      const every = el("input", { type: "number", min: 1, step: 1, value: limit.days || limit.hours || "", placeholder: "N" });
      every.setAttribute("aria-label", L("间隔数量", "Number of days or hours"));
      const windows = choices.windows.map((item) => ({ value: item.account + "\n" + item.window, text: item.name + " · " + item.window }));
      const current = limit.account && limit.account + "\n" + limit.accountWindow;
      if (current && !windows.some(({ value }) => value === current)) windows.push({ value: current, text: limit.account + " · " + limit.accountWindow });
      const follow = el("select", {}, windows.map(({ value, text }) => new Option(text, value)));
      if (current) follow.value = current;
      follow.setAttribute("aria-label", L("账号窗口", "Account window"));
      const cost = el("input", { type: "number", min: 0, step: "any", value: limit.cost || "", placeholder: L("不限", "None") });
      const tokens = el("input", { type: "number", min: 0, step: 1, value: limit.tokens || "", placeholder: L("不限", "None") });
      const stop = el("input", { type: "number", min: 1, max: 100, step: 1, value: limit.usedPct || "", placeholder: L("不限", "None") });
      const scope = el("input", { value: (limit.models || []).join(", "), placeholder: L("全部模型", "All models"), autocomplete: "off" });
      const cache = el("input", { type: "checkbox", checked: Boolean(limit.cacheReads) });
      const stopField = field(L("账号用到 % 时停用", "Stop at account use %"), stop);
      const more = el("details", { open: Boolean(limit.models?.length || limit.cacheReads) }, el("summary", {}, L("更多条件", "More")),
        field(L("只计这些模型", "Count only these models"), scope), el("label", { className: "inline" }, cache, L("Token 计入缓存读取", "Count cache reads as tokens")));
      const remove = button("×", () => { rows.splice(rows.indexOf(entry), 1); node.remove(); update(); touch(); }, "dismiss");
      remove.setAttribute("aria-label", L("移除限额", "Remove limit"));
      const node = el("div", { className: "limit-row" }, el("div", { className: "limit-head" }, kind, every, follow, remove),
        el("div", { className: "grid" }, field(L("费用（美元）", "Budget (USD)"), cost), field("Tokens", tokens)), stopField,
        limit.monthly ? el("p", {}, L("保留在 Magpie 设置的每月重置时间。", "Keeps the monthly reset set in Magpie.")) : null, more);
      kind.onchange = () => {
        every.hidden = !["days", "hours"].includes(kind.value);
        follow.hidden = stopField.hidden = kind.value !== "account";
      };
      kind.onchange();
      const entry = {
        cost,
        read() {
          const next = { period: kind.value, cost: amount(cost), tokens: amount(tokens), cacheReads: cache.checked, models: splitList(scope.value) };
          if (!every.hidden) {
            next[kind.value] = amount(every);
            if (!next[kind.value]) { every.focus(); throw new Error(L("请填写间隔数量", "Enter the number of days or hours")); }
          }
          if (kind.value === "month" && limit.monthly) next.monthly = limit.monthly;
          if (kind.value === "account") {
            if (!follow.value) throw new Error(L("没有可跟随的账号窗口", "There is no account window to follow"));
            [next.account, next.accountWindow] = follow.value.split("\n");
            next.usedPct = amount(stop);
          }
          if (!next.cost && !next.tokens && !next.usedPct) { cost.focus(); throw new Error(L("请填写限额的费用或 Token，或移除这条限额", "Enter an amount for the limit, or remove it")); }
          return { ...plainLimit(next), ...(from !== undefined && { from }) };
        },
      };
      rows.push(entry);
      list.append(node);
      update();
    };
    initial.forEach((limit, index) => append(limit, limit.from));
    update();
    return { node: el("div", { className: "field" }, el("span", {}, L("限额", "Limits")), none, list, add), value: () => rows.map((entry) => entry.read()) };
  }

  // An entry names an allowed account, or one kept out with "!" before its last part.
  const excluded = (id) => id.startsWith("@") ? "!" + id : id.replace(/[^/]*$/, "!$&");
  const isExcluded = (id) => id.startsWith("!@") || /(^|\/)![^/]*$/.test(id);
  const included = (id) => id.startsWith("!@") ? id.slice(1) : id.replace(/!([^/]*)$/, "$1");

  function accountsField(initial) {
    const known = [...choices.accounts];
    for (const id of initial.map(included)) if (!known.some((item) => item.id === id)) known.push({ id, name: id, provider: "" });
    if (!known.length) return { node: "", value: () => initial };
    const selects = known.map(({ id }) => {
      const select = el("select", {}, new Option(L("默认", "Default"), ""), new Option(L("允许", "Allow"), id), new Option(L("排除", "Keep out"), excluded(id)));
      select.value = initial.find((entry) => included(entry) === id) || "";
      return select;
    });
    const value = () => {
      const now = selects.map((select) => select.value).filter(Boolean);
      return [...initial.filter((id) => now.includes(id)), ...now.filter((id) => !initial.includes(id))];
    };
    const title = el("summary");
    const describe = () => {
      const now = value(), out = now.filter(isExcluded).length;
      title.textContent = L("可用账号：", "Accounts: ") + (!now.length ? L("不限", "Any") : [now.length - out && L("仅允许 " + (now.length - out) + " 个", "only " + (now.length - out)), out && L("排除 " + out + " 个", out + " kept out")].filter(Boolean).join(L("，", ", ")));
    };
    describe();
    const node = el("details", { className: "accounts" }, title,
      el("p", {}, L("设了「允许」后，只能使用这些账号。", "Once any account is allowed, only allowed ones are used.")),
      known.map(({ name, provider }, index) => el("label", { className: "account" }, el("span", {}, name, provider ? el("small", {}, provider) : null), selects[index])));
    node.onchange = describe;
    return { node, value };
  }

  // A key has up to five limits. A template has one simple budget.
  function policyFields(policy, { inherited, template } = {}) {
    const models = modelsField(policy.models, inherited?.models.length ? L("继承：", "Inherited: ") + inherited.models.join(", ")
      : L("不限，输入以指定", "Any model. Type to restrict"));
    const text = (aliases) => Object.entries(aliases).map(([name, model]) => name + " = " + model).join("\n");
    const aliases = el("textarea", { rows: 2, value: text(policy.aliases), spellcheck: false,
      placeholder: text(inherited?.aliases || {}) || "fast = group/fast" });
    const count = (value, hint) => el("input", { type: "number", min: 0, step: 1, value: value || "", placeholder: hint ? String(hint) : L("不限", "No limit") });
    const limits = template ? null : limitsField(policy.limits);
    const accounts = accountsField(policy.accounts);
    const budget = policy.budget || {}, from = inherited?.budget || {};
    const cost = el("input", { type: "number", min: 0, step: "any", value: budget.cost || "", placeholder: from.cost ? String(from.cost) : L("不限", "No limit") });
    const tokens = count(budget.tokens, from.tokens);
    const cycle = el("select", {}, ["day", "week", "month"].map((value) => new Option(limitName({ period: value }), value)));
    cycle.value = budget.period || from.period || "month";
    const concurrency = count(policy.maxConcurrency, inherited?.maxConcurrency);
    const sessions = count(policy.maxSessions, inherited?.maxSessions);
    const node = el("div", { className: "policy" },
      models.node,
      limits ? limits.node : el("div", { className: "grid three" }, field(L("费用上限（美元）", "Budget (USD)"), cost), field(L("Token 上限", "Token limit"), tokens), field(L("周期", "Period"), cycle)),
      el("div", { className: "grid" }, field(L("并发请求", "Concurrent requests"), concurrency), field(L("并发会话", "Concurrent sessions"), sessions)),
      field(L("模型别名（每行一个）", "Model aliases (one per line)"), aliases), accounts.node);
    return {
      node,
      read() {
        const map = {};
        for (const line of aliases.value.split("\n").map((item) => item.trim()).filter(Boolean)) {
          const at = line.indexOf("=");
          const name = line.slice(0, at).trim(), model = line.slice(at + 1).trim();
          if (at < 1 || !name || !model) { aliases.focus(); throw new Error(L("别名格式：fast = group/fast", "Write aliases as fast = group/fast")); }
          map[name] = model;
        }
        const out = { models: models.value(), aliases: map, accounts: accounts.value(), maxConcurrency: amount(concurrency), maxSessions: amount(sessions) };
        if (limits) return { ...out, limits: limits.value() };
        const limit = { cost: amount(cost), tokens: amount(tokens), period: cycle.value };
        return { ...out, budget: limit.cost || limit.tokens ? limit : null };
      },
    };
  }
  function changed(before, after) {
    const shape = {
      limits: (limits) => limits.map(plainLimit),
      budget: (budget) => budget && { cost: budget.cost || 0, tokens: budget.tokens || 0, period: budget.period },
    };
    return Object.fromEntries(Object.entries(after).filter(([name, value]) => {
      const plain = shape[name] || ((item) => item);
      return !same(plain(value), plain(before[name]));
    }));
  }

  // ---- Side panel ----
  const touch = () => { if (panel) panel.dirty = true; };

  async function mayLeave() {
    if (panel?.busy) return false;
    if (panel?.secret && !panel.copied) {
      return confirmAction(L("还没有复制密钥", "The secret has not been copied"),
        L("离开后无法再次查看，只能重新轮换。", "It cannot be shown again. You would have to rotate the key."), L("仍然离开", "Leave"));
    }
    return !panel?.dirty || confirmAction(L("放弃未保存的修改？", "Discard unsaved changes?"),
      L("刚才的修改不会保存。", "Your changes will be lost."), L("放弃", "Discard"));
  }
  async function show(spec) {
    if (await mayLeave()) openPanel(spec);
  }
  async function close() {
    if (!await mayLeave()) return;
    closePanel();
  }
  function closePanel() {
    panel = null;
    $("panel").hidden = true;
    $("main").classList.remove("with-panel");
    drawTree();
  }

  // Runs one request at a time, and keeps the form when it fails.
  async function run(work) {
    const current = panel;
    if (!current || current.busy) return;
    current.busy = true;
    current.error.textContent = "";
    const controls = [...$("panel").querySelectorAll("button, input, select, textarea")].filter((node) => !node.disabled);
    for (const node of controls) node.disabled = true;
    try {
      await work();
    } catch (error) {
      current.error.textContent = error.message;
      // Magpie applies settings one by one, so some may have been saved.
      loadState();
    } finally {
      current.busy = false;
      for (const node of controls) node.disabled = false;
    }
  }

  function openPanel(spec) {
    const item = spec.id && (spec.kind === "key" ? state.keys : state.groups).find(({ id }) => id === spec.id);
    if (spec.id && !item) return closePanel();
    panel = { spec, dirty: false, busy: false, error: el("p", { className: "error", role: "alert" }) };
    $("panel").hidden = false;
    $("main").classList.add("with-panel");
    if (spec.kind === "key") drawKey(item, spec); else drawGroup(item, spec);
    drawTree();
  }

  function fillPanel(title, subtitle, submit, ...content) {
    const dismiss = button(icon("close"), close, "dismiss");
    dismiss.setAttribute("aria-label", L("关闭", "Close"));
    const body = el("div", { className: "form" }, content);
    body.oninput = touch;
    body.onkeydown = (event) => { if (submit && event.key === "Enter" && event.target.matches("input") && !event.isComposing) submit(); };
    $("panel").setAttribute("aria-label", title);
    const heading = el("div", { className: "heading" },
      el("span", { className: "emblem" }, icon(panel.spec.kind === "group" ? "folder" : "key")),
      el("div", {}, el("h2", {}, title), subtitle ? el("p", {}, subtitle) : null));
    $("panel").replaceChildren(el("div", { className: "panel-head" }, heading, dismiss), body);
    $("panel").scrollTop = 0;
  }

  const blank = { models: [], aliases: {}, accounts: [], budget: null, limits: [], maxConcurrency: 0, maxSessions: 0 };

  // ---- Usage of one key ----
  const day = (time) => zh ? Number(time.slice(5, 7)) + "月" + Number(time.slice(8, 10)) + "日"
    : new Date(time.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  function usageDetail(key) {
    const box = el("div", { className: "usage" });
    let turn = 0;
    const load = async () => {
      const mine = ++turn;
      if (neverUsed(key)) return box.replaceChildren(el("p", {}, L("从未使用。", "Never used.")));
      if (!usage) return box.replaceChildren(el("p", {}, usageError ? L("用量读取失败：", "Usage unavailable: ") + usageError : L("正在读取用量…", "Loading usage…")));
      if (!usage[key.id]?.calls) return box.replaceChildren(el("p", {}, L("所选周期内没有调用，可切换到「全部时间」查看。", "No calls in this period. Switch to All time to look further back.")));
      box.replaceChildren(el("p", {}, L("正在统计趋势和模型，历史较多时需要几秒…", "Reading the trend and models. A long history takes a few seconds…")));
      try {
        const detail = await api("key-usage?period=" + period + "&id=" + encodeURIComponent(key.id));
        if (mine === turn) drawUsage(box, detail);
      } catch (error) {
        if (mine === turn) box.replaceChildren(el("p", { className: "error" }, L("用量读取失败：", "Usage unavailable: ") + error.message), button(L("重试", "Retry"), load));
      }
    };
    return { box, load };
  }

  function drawUsage(box, { last, series, models, bucket }) {
    // Free or unpriced models still show their activity.
    const priced = series.some(({ cost }) => cost > 0);
    const value = (item) => priced ? item.cost : item.calls;
    const name = (item) => bucket === "hour" ? item.time.slice(11, 16) : bucket === "day" ? day(item.time) : item.label;
    const describe = (item) => name(item) + " · " + usd(item.cost) + " · " + number(item.calls) + L(" 次调用", item.calls === 1 ? " call" : " calls");
    const top = Math.max(...series.map(value), 0);
    const title = priced ? L("费用趋势", "Spend over time") : L("调用趋势", "Calls over time");
    const peak = series.find((item) => value(item) === top);
    const summary = peak ? L("最高 ", "Peak ") + describe(peak) : "";
    const readout = el("p", { className: "readout" }, summary);
    const plot = el("div", { className: "plot", tabIndex: 0, role: "img", "aria-label": title + ". " + summary });
    const point = (index) => {
      [...plot.children].forEach((node, at) => node.classList.toggle("on", at === index));
      readout.textContent = series[index] ? describe(series[index]) : summary;
    };
    plot.append(...series.map((item, index) => {
      const slot = el("span", {}, value(item) > 0 ? el("i") : null);
      slot.style.setProperty("--height", (top ? value(item) / top * 100 : 0) + "%");
      slot.onpointerenter = () => point(index);
      return slot;
    }));
    let at = -1;
    plot.onpointerleave = () => point(-1);
    plot.onblur = () => { at = -1; point(-1); };
    plot.onkeydown = (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      at = at < 0 ? series.indexOf(peak) : Math.min(Math.max(at + step, 0), series.length - 1);
      point(at);
    };
    const shown = models.slice(0, 5), rest = models.slice(5);
    if (rest.length) shown.push({ model: L("其他 " + rest.length + " 个模型", rest.length + " other models"),
      ...rest.reduce((sum, item) => ({ calls: sum.calls + item.calls, cost: sum.cost + item.cost }), { calls: 0, cost: 0 }) });
    const cells = (tag, ...values) => el("tr", {}, values.map((text) => el(tag, {}, text)));
    box.replaceChildren(
      last ? el("p", {}, L("最近调用：", "Last call: ") + new Date(last).toLocaleString(zh ? "zh-CN" : "en-US", { dateStyle: "medium", timeStyle: "short" })) : "",
      series.length ? el("figure", {}, el("figcaption", {}, title), readout, plot, el("div", { className: "ends" }, el("span", {}, name(series[0])), el("span", {}, name(series.at(-1))))) : "",
      models.length ? el("table", {}, el("thead", {}, cells("th", L("模型", "Model"), L("调用", "Calls"), L("费用", "Spend"))),
        el("tbody", {}, shown.map((item) => cells("td", item.model, number(item.calls), usd(item.cost))))) : "",
      series.length ? el("details", {}, el("summary", {}, L("查看趋势数据", "Trend as a table")),
        el("table", {}, el("thead", {}, cells("th", L("时间", "Time"), L("调用", "Calls"), L("费用", "Spend"))),
          el("tbody", {}, series.filter(({ calls }) => calls).map((item) => cells("td", name(item), number(item.calls), usd(item.cost)))))) : "");
  }

  function drawKey(key, spec) {
    const name = el("input", { value: key?.name || "", maxLength: 120, autocomplete: "off", placeholder: "reader-worker" });
    const group = groupSelect(key?.groupId ?? spec.groupId ?? "", L("未分组", "Ungrouped"));
    const template = () => {
      const policy = state.groups.find(({ id }) => id === group.value)?.effective || blank;
      return { ...policy, limits: policy.budget ? [plainLimit(policy.budget)] : [] };
    };
    let base = key ? { ...key, limits: key.limits.map((limit, from) => ({ ...limit, from })) } : template();
    let policy = policyFields(base);
    const note = el("p");
    const describe = () => {
      if (key) return;
      note.textContent = !group.value ? "" : same(base, template()) && !Object.keys(changed(blank, { ...base, budget: null })).length ? L("这个分组没有模板。", "This group has no template.")
        : L("已填入分组模板，可以为这把 Key 单独修改。", "Filled from the group template. Change it for this key if needed.");
    };
    group.onchange = () => {
      if (key) return;
      // Follow the template until the settings were edited by hand.
      let untouched = false;
      try { untouched = same(changed(base, policy.read()), {}); } catch { /* keep what was typed */ }
      const previous = base;
      base = template();
      if (untouched || same(previous, base)) {
        const next = policyFields(base);
        policy.node.replaceWith(next.node);
        policy = next;
      }
      describe();
    };
    describe();

    if (!state.canManage) {
      return fillPanel(key.name, key.id, null, el("p", {}, L("获得管理权限后才能修改 Key。可以先整理分组。", "Keys can be changed once admin access is set up. You can still organize groups.")),
        field(L("分组", "Group"), Object.assign(group, { disabled: true })));
    }
    const submit = () => run(async () => {
      const text = name.value.trim();
      if (!text) { name.focus(); throw new Error(L("请填写名称", "Enter a name")); }
      const changes = changed(base, policy.read());
      if (!key) {
        const made = await api("key-create", { name: text, groupId: group.value, policy: changes });
        closed.delete(group.value);
        showSecret(made, L("Key 已添加", "Key added"));
        return refresh();
      }
      if (text !== key.name) changes.name = text;
      if (group.value !== key.groupId) changes.groupId = group.value;
      if (changes.limits) changes.baseLimits = key.limits;
      if (Object.keys(changes).length) await api("key-update", { id: key.id, ...changes });
      await loadState();
      openPanel(spec);
      toast(L("已保存", "Saved"));
    });
    const fields = [el("div", { className: "grid" }, field(L("名称", "Name"), name), field(L("分组", "Group"), group)), note, policy.node,
      panel.error, el("div", { className: "actions end" }, button(L("取消", "Cancel"), close), button(key ? L("保存", "Save") : L("添加 Key", "Add key"), submit, "primary"))];
    if (!key) {
      fillPanel(L("添加 Key", "Add key"), "", submit, fields);
      return name.focus();
    }
    const detail = usageDetail(key);
    panel.loadUsage = detail.load;
    detail.load();
    fillPanel(key.name, key.id, submit, detail.box, fields, el("div", { className: "manage" },
      button(key.off ? L("启用", "Turn on") : L("停用", "Turn off"), async () => {
        if (await mayLeave()) run(async () => {
          await api("key-enable", { id: key.id, enabled: key.off });
          await loadState();
          openPanel(spec);
        });
      }),
      button(L("轮换密钥", "Rotate secret"), async () => {
        if (!await mayLeave() || !await confirmAction(L("轮换「" + key.name + "」的密钥？", "Rotate the secret of " + key.name + "?"),
          (key.shared ? L("这是 Magpie 的共享 Key，其他设备上的 Agent 也在使用。", "This is Magpie's sharing key, also used by agents on other devices. ") : "") +
          L("旧密钥会立即失效，正在使用它的程序需要更新。", "The old secret stops working at once. Update every program that uses it."), L("轮换", "Rotate"))) return;
        run(async () => {
          const { secret } = await api("key-rotate", { id: key.id });
          showSecret({ id: key.id, name: key.name, secret }, L("密钥已轮换", "Secret rotated"));
        });
      }),
      button(L("删除", "Delete"), async () => {
        if (!await confirmAction(L("删除「" + key.name + "」？", "Delete " + key.name + "?"),
          L("使用它的程序会立即无法访问，且无法恢复。", "Programs using it lose access at once. This cannot be undone."), L("删除", "Delete"))) return;
        run(async () => {
          await api("key-remove", { id: key.id });
          closePanel();
          toast(L("已删除", "Deleted"));
          await refresh();
        });
      }, "danger")));
  }

  function showSecret({ id, name, secret }, title) {
    panel = { spec: { kind: "key", id }, dirty: false, busy: false, secret: true, copied: false, error: el("p") };
    const base = state.publicUrl.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1";
    const value = el("code", {}, secret);
    const env = el("code", {}, "OPENAI_BASE_URL=" + base + "\nOPENAI_API_KEY=" + secret);
    const take = async (node) => { const current = panel; if (await copy(node.textContent, node)) current.copied = true; };
    fillPanel(title, name, null,
      el("p", { className: "notice" }, L("密钥只显示这一次，请现在保存。", "The secret is shown only once. Save it now.")),
      el("div", { className: "field" }, el("span", {}, L("密钥", "Secret")), value, button(L("复制密钥", "Copy secret"), () => take(value), "primary")),
      el("div", { className: "field" }, el("span", {}, ".env"), env, button(L("复制 .env 内容", "Copy .env lines"), () => take(env))),
      el("div", { className: "actions end" }, button(L("我已保存", "I have saved it"), () => { panel.copied = true; close(); })));
    drawTree();
  }

  function drawGroup(group, spec) {
    const name = el("input", { value: group?.name || "", maxLength: 120, autocomplete: "off", placeholder: "Production" });
    const slug = el("input", { maxLength: 48, autocomplete: "off", placeholder: L("留空自动生成", "Generated when empty") });
    const parent = groupSelect(group?.parentGroupId ?? spec.parentGroupId ?? "", L("无（顶层）", "None (top level)"), group?.id);
    const above = () => state.groups.find(({ id }) => id === parent.value)?.effective;
    const base = group?.defaults || blank;
    let policy = policyFields(base, { inherited: above(), template: true });
    parent.onchange = () => {
      let draft;
      try { draft = policy.read(); } catch { return; }
      const next = policyFields(draft, { inherited: above(), template: true });
      policy.node.replaceWith(next.node);
      policy = next;
    };
    const submit = () => run(async () => {
      const text = name.value.trim();
      if (!text) { name.focus(); throw new Error(L("请填写名称", "Enter a name")); }
      const body = { name: text, parentGroupId: parent.value, defaults: changed(base, policy.read()) };
      let id = group?.id;
      if (group) await api("group-update", { id, ...body });
      else ({ id } = await api("group-create", { ...body, slug: slug.value.trim() || undefined }));
      closed.delete(parent.value);
      await loadState();
      openPanel({ kind: "group", id });
      toast(L("已保存", "Saved"));
    });
    const templateTitle = el("div", { className: "template-title" }, el("h3", {}, L("新 Key 模板", "Template for new keys")));
    const fields = [el("div", { className: "grid" }, field(L("名称", "Name"), name), field(L("上级分组", "Parent group"), parent)),
      group ? null : field(L("标识（选填，供命令行使用）", "Slug (optional, for the CLI)"), slug),
      el("div", { className: "template" }, templateTitle,
        el("p", {}, L("创建 Key 时自动填入。已有 Key 保持不变。", "Prefills new keys. Existing keys stay unchanged."))),
      policy.node, panel.error,
      el("div", { className: "actions end" }, button(L("取消", "Cancel"), close), button(group ? L("保存", "Save") : L("新建分组", "Create group"), submit, "primary"))];
    if (!group) {
      fillPanel(L("新建分组", "New group"), "", submit, fields);
      return name.focus();
    }
    const inside = new Set([group.id]);
    for (let size = 0; size !== inside.size;) {
      size = inside.size;
      for (const item of state.groups) if (inside.has(item.parentGroupId)) inside.add(item.id);
    }
    const keys = state.keys.filter((key) => inside.has(key.groupId));
    const add = button([icon("plus"), L("在此添加 Key", "Add key here")], () => show({ kind: "key", groupId: group.id }));
    add.disabled = !state.canManage;
    const enable = async (enabled) => {
      if (await mayLeave()) run(async () => {
        await api("group-enable", { id: group.id, enabled });
        await loadState();
        openPanel(spec);
      });
    };
    const off = button(L("停用全部 Key", "Turn off all keys"), async () => {
      if (await confirmAction(L("停用「" + group.name + "」中的 " + keys.length + " 把 Key？", "Turn off " + keyCount(keys.length) + " in " + group.name + "?"),
        L("包括子分组。使用这些 Key 的程序会立即无法访问，可随时重新启用。", "Subgroups are included. Programs using these keys lose access until you turn them on again."), L("停用", "Turn off"))) enable(false);
    });
    off.disabled = !state.canManage || !keys.some((key) => !key.off);
    const on = button(L("启用全部 Key", "Turn on all keys"), () => enable(true));
    on.disabled = !state.canManage || !keys.some((key) => key.off);
    const apply = button(L("应用模板到已有 Key…", "Apply template to existing keys…"), async () => {
      if (await mayLeave()) previewTemplate(group);
    });
    apply.disabled = !state.canManage || !keys.length;
    templateTitle.append(apply);
    fillPanel(group.name, group.slug + " · " + L(keys.length + " 把 Key", keyCount(keys.length)), submit,
      el("div", { className: "actions shortcuts" }, add, button([icon("addFolder"), L("新建子分组", "New subgroup")], () => show({ kind: "group", parentGroupId: group.id }))),
      fields, el("div", { className: "manage" }, off, on, button(L("删除分组", "Delete group"), async () => {
        if (!await confirmAction(L("删除分组「" + group.name + "」？", "Delete group " + group.name + "?"),
          L("其中的 Key 和子分组会移到上一级，Key 仍然有效。", "Its keys and subgroups move up one level. The keys keep working."), L("删除", "Delete"))) return;
        run(async () => {
          await api("group-remove", { id: group.id });
          closePanel();
          await loadState();
        });
      }, "danger")));
  }

  // Shows every change first. The service writes only what is shown here.
  function previewTemplate(group) {
    openPanel({ kind: "group", id: group.id });
    run(async () => {
      const { total, keys } = await api("template-preview", { id: group.id });
      panel = { spec: { kind: "group", id: group.id }, dirty: false, busy: true, error: el("p", { className: "error", role: "alert" }) };
      const fields = {
        models: [L("模型", "Models"), (list) => list.join(", ") || L("不限", "Any")],
        accounts: [L("账号", "Accounts"), (list) => list.join(", ") || L("不限", "Any")],
        aliases: [L("别名", "Aliases"), (map) => Object.entries(map).map(([name, model]) => name + " = " + model).join(", ") || L("无", "None")],
        limits: [L("限额", "Limits"), (list) => list.map(limitText).join("; ") || L("不限", "No limit")],
        maxConcurrency: [L("并发请求", "Concurrent requests"), (value) => value || L("不限", "No limit")],
        maxSessions: [L("并发会话", "Concurrent sessions"), (value) => value || L("不限", "No limit")],
      };
      const boxes = keys.map(({ id }) => el("input", { type: "checkbox", checked: true, value: id }));
      const back = () => openPanel({ kind: "group", id: group.id });
      const submit = button("", () => run(async () => {
        const picked = keys.filter((_, index) => boxes[index].checked);
        const { done, failed } = await api("template-apply", { id: group.id, keys: picked });
        await loadState();
        if (failed.length) throw new Error([done.length && L("已应用 " + done.length + " 把", done.length + " applied"), ...failed.map(({ name, error }) => name + ": " + error)].filter(Boolean).join("\n"));
        back();
        toast(L("已应用到 " + done.length + " 把 Key", "Applied to " + keyCount(done.length)));
      }), "primary");
      const count = () => {
        const picked = boxes.filter((box) => box.checked).length;
        submit.textContent = L("应用到 " + picked + " 把 Key", "Apply to " + picked + (picked === 1 ? " key" : " keys"));
        submit.disabled = !picked;
      };
      count();
      fillPanel(L("应用模板", "Apply template"), group.name, null,
        el("p", {}, keys.length ? L("共 " + total + " 把 Key，其中 " + keys.length + " 把会改变。模板中留空的项不变，子分组按各自的模板。",
          keys.length + " of " + total + " keys would change. Settings the template leaves empty stay, and subgroups follow their own template.")
          : L("这里的 " + total + " 把 Key 都已符合模板。", "All " + total + " keys already match the template.")),
        keys.map(({ name, before, after }, index) => el("label", { className: "change" }, boxes[index], el("div", {}, el("strong", {}, name),
          Object.keys(after).map((field) => el("p", {}, fields[field][0] + L("：", ": "), el("del", {}, String(fields[field][1](before[field]))), " → ", el("ins", {}, String(fields[field][1](after[field])))))))),
        panel.error, el("div", { className: "actions end" }, button(L("返回", "Back"), back), keys.length ? submit : null));
      panel.busy = false;
      $("panel").querySelector(".form").oninput = count;
    });
  }

  // ---- Start ----
  $("brand").append(icon("key"));
  $("search").before(icon("search"));
  $("period").before(icon("calendar"));
  $("new-key").onclick = () => {
    const { kind, id } = panel?.spec || {};
    show({ kind: "key", groupId: kind === "group" ? id : state.keys.find((key) => key.id === id)?.groupId || "" });
  };
  $("new-group").onclick = () => show({ kind: "group" });
  $("search").oninput = drawTree;
  $("period").onchange = () => { period = $("period").value; usage = null; usageError = ""; drawTree(); panel?.loadUsage?.(); loadUsage(); };
  addEventListener("keydown", (event) => {
    if (event.key === "Escape" && panel && !$("confirm").open && !event.isComposing) { event.preventDefault(); close(); }
  });
  drawChrome();
  drawNotice("");
  drawTree();
  refresh();
  api("models").then(({ models, accounts, windows }) => {
    choices = { accounts, windows };
    const providers = [...new Set(models.filter((model) => !model.group).map(({ id }) => id.split("/")[0] + "/*"))];
    $("models").replaceChildren(...models.filter((model) => model.group).map(({ id, name }) => new Option(name, id)),
      ...providers.map((id) => new Option(id, id)), ...models.filter((model) => !model.group).map(({ id, name }) => new Option(name, id)));
  }, () => { /* models can still be typed */ });
  setInterval(() => { if (visible && !document.hidden && !panel?.busy) refresh(); }, 60_000);
  if (embedded && !window.keyhubDemo) ask("hello").then(applyTheme, () => { /* opened outside Magpie */ });
})();
