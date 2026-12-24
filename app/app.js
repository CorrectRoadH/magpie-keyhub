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
  const closed = new Set();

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
    drawNotice(failure);
    drawTree();
  }
  async function loadUsage() {
    const turn = ++usageTurn;
    let next = null, failure = "";
    try { next = (await api("usage?period=" + period)).keys; } catch (error) { failure = error.message; }
    if (turn !== usageTurn) return;
    // Old numbers under a new period would be wrong, so drop them.
    usage = next;
    usageError = failure;
    drawTree();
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
  const button = (text, onclick, className = "") => el("button", { type: "button", onclick, className }, text);
  const number = (n) => n.toLocaleString(zh ? "zh-CN" : "en-US");
  const usd = (n) => n > 0 && n < 0.001 ? "<$0.001" : "$" + n.toLocaleString("en-US", {
    minimumFractionDigits: n > 0 && n < 0.1 ? 3 : 2, maximumFractionDigits: n > 0 && n < 0.1 ? 3 : 2,
  });
  const compact = (n) => Intl.NumberFormat(zh ? "zh-CN" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const unit = (name) => ({ day: L("天", "day"), week: L("周", "week"), month: L("月", "month") })[name];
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
    $("new-key").textContent = L("添加 Key", "Add key");
    $("new-group").textContent = L("新建分组", "New group");
    $("period").replaceChildren(...[["today", L("今天", "Today")], ["7d", L("近 7 天", "Last 7 days")],
      ["30d", L("近 30 天", "Last 30 days")], ["all", L("全部时间", "All time")]].map(([value, text]) => new Option(text, value)));
    $("period").value = period;
    $("period").setAttribute("aria-label", L("用量周期", "Usage period"));
    $("search").placeholder = L("搜索分组、Key 或模型", "Search groups, keys or models");
    $("search").setAttribute("aria-label", $("search").placeholder);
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

  function limitCell(key) {
    if (!state.canManage) return el("span", { className: "limit" }, "–");
    // The limit closest to running out matters most.
    const share = (use) => Math.max(use.costLimit ? use.cost / use.costLimit : 0, use.tokenLimit ? use.tokens / use.tokenLimit : 0);
    const use = [...key.used].sort((a, b) => share(b) - share(a))[0];
    if (!use) return el("span", { className: "limit muted" }, key.customLimits ? L("自定义", "Custom") : L("不限", "No limit"));
    const byCost = use.costLimit && (!use.tokenLimit || use.cost / use.costLimit >= use.tokens / use.tokenLimit);
    const text = byCost ? usd(use.cost) + " / " + usd(use.costLimit)
      : use.tokenLimit ? compact(use.tokens) + " / " + compact(use.tokenLimit) : L("自定义", "Custom");
    const bar = el("i", { className: "bar" + (use.spent || share(use) >= 1 ? " full" : share(use) >= .8 ? " near" : "") });
    bar.style.setProperty("--share", Math.min(share(use), 1) * 100 + "%");
    return el("span", { className: "limit" }, text, bar);
  }

  function drawTree() {
    const columns = [["name", L("分组 / Key", "Group / Key")], ["", L("限额", "Limit")], ["calls", L("调用", "Calls")], ["cost", L("费用", "Spend")]];
    $("legend").replaceChildren(...columns.map(([field, text]) => {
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
    }));
    if (!state) {
      $("empty").hidden = false;
      $("empty").textContent = L("正在读取…", "Loading…");
      return;
    }
    const total = Object.values(state.keys).reduce((sum, { id }) => {
      const spent = usage?.[id];
      return spent ? { cost: sum.cost + spent.cost, tokens: sum.tokens + spent.tokens } : sum;
    }, { cost: 0, tokens: 0 });
    $("summary").textContent = [
      L(state.keys.length + " 把 Key", state.keys.length + (state.keys.length === 1 ? " key" : " keys")),
      L(state.groups.length + " 个分组", state.groups.length + (state.groups.length === 1 ? " group" : " groups")),
      usage ? usd(total.cost) + " · " + compact(total.tokens) + " tokens"
        : usageError ? L("用量读取失败：", "Usage unavailable: ") + usageError : L("正在读取用量…", "Loading usage…"),
    ].join(" · ");

    const query = $("search").value.trim().toLowerCase();
    const matches = (...values) => values.some((value) => value.toLowerCase().includes(query));
    const ordered = (items) => sort.field ? [...items].sort((a, b) =>
      (sort.field === "name" ? a.name.localeCompare(b.name, zh ? "zh-CN" : "en-US") : a[sort.field] - b[sort.field]) * sort.direction) : items;
    const focused = document.activeElement?.closest?.("[data-row]")?.dataset.row;

    const row = (item, depth, folder) => {
      const open = Boolean(query) || !closed.has(item.id);
      const node = el("div", { className: "row " + (folder ? "folder" : "key") });
      node.dataset.row = (folder ? "g:" : "k:") + item.id;
      node.style.setProperty("--level", Math.min(depth, 8));
      node.classList.toggle("active", Boolean(item.id) && panel?.spec.id === item.id);
      const name = el("div", { className: "identity" });
      if (folder) {
        const toggle = button(open ? "⌄" : "›", () => {
          if (open) closed.add(item.id); else closed.delete(item.id);
          drawTree();
        }, "disclosure");
        toggle.setAttribute("aria-label", item.name);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.disabled = Boolean(query) || !(item.children.length || item.keys.length);
        name.append(toggle);
      }
      const pick = button("", () => item.id && show({ kind: folder ? "group" : "key", id: item.id }), "pick");
      pick.title = item.id ? item.name + " · " + (folder ? item.slug : item.id) : item.name;
      pick.append(el("span", { className: folder ? "folder-icon" : "key-icon" }), el("span", { className: "label" }, item.name));
      if (!folder && item.off) pick.append(el("small", {}, L("已停用", "Off")));
      else if (!folder && usage && !item.calls) pick.append(el("small", { title: L("所选周期内没有调用", "No calls in this period") }, L("闲置", "Idle")));
      name.append(pick);
      node.append(name, folder ? el("span") : limitCell(item),
        el("span", {}, usage ? number(item.calls) : "–"), el("span", {}, usage ? usd(item.cost) : "–"));
      return node;
    };
    const branch = (group, depth, all) => {
      const match = all || matches(group.name, group.slug);
      const children = ordered(group.children).flatMap((child) => branch(child, depth + 1, match));
      const keys = ordered(group.keys).filter((key) => match || matches(key.name, key.id, ...key.models));
      if (!match && !children.length && !keys.length) return [];
      const self = row(group, depth, true);
      if (!query && closed.has(group.id)) return [self];
      return [self, ...children, ...keys.map((key) => row(key, depth + 1, false))];
    };
    $("rows").replaceChildren(...ordered(buildTree()).flatMap((group) => branch(group, 0, false)));
    if (focused) [...$("rows").children].find((node) => node.dataset.row === focused)?.querySelector(".pick").focus({ preventScroll: true });
    $("empty").hidden = $("rows").children.length > 0;
    $("empty").textContent = query ? L("没有匹配的分组或 Key", "No matching groups or keys")
      : L("还没有 Key。点右上角「添加 Key」创建第一把。", "No keys yet. Use Add key to create the first one.");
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
    const split = (text) => text.split(/[\s,，]+/).filter(Boolean);
    const add = () => {
      models = [...new Set([...models, ...split(input.value)])];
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
    return { node, value: () => [...new Set([...models, ...split(input.value)])] };
  }

  function policyFields(policy, { inherited, customLimits } = {}) {
    const models = modelsField(policy.models, inherited?.models.length ? L("继承：", "Inherited: ") + inherited.models.join(", ")
      : L("不限，输入以指定", "Any model. Type to restrict"));
    const text = (aliases) => Object.entries(aliases).map(([name, model]) => name + " = " + model).join("\n");
    const aliases = el("textarea", { rows: 2, value: text(policy.aliases), spellcheck: false,
      placeholder: text(inherited?.aliases || {}) || "fast = group/fast" });
    const count = (value, hint) => el("input", { type: "number", min: 0, step: 1, value: value || "", placeholder: hint ? String(hint) : L("不限", "No limit") });
    const budget = policy.budget || {}, from = inherited?.budget || {};
    const cost = el("input", { type: "number", min: 0, step: "any", value: budget.cost || "", placeholder: from.cost ? String(from.cost) : L("不限", "No limit") });
    const tokens = count(budget.tokens, from.tokens);
    const cycle = el("select", {}, ["day", "week", "month"].map((value) => new Option(L("每", "Per ") + unit(value), value)));
    cycle.value = budget.period || from.period || "month";
    const concurrency = count(policy.maxConcurrency, inherited?.maxConcurrency);
    const sessions = count(policy.maxSessions, inherited?.maxSessions);
    for (const input of [cost, tokens, cycle]) input.disabled = Boolean(customLimits);
    const node = el("div", { className: "policy" },
      models.node,
      el("div", { className: "grid three" }, field(L("费用上限（美元）", "Budget (USD)"), cost), field(L("Token 上限", "Token limit"), tokens), field(L("周期", "Period"), cycle)),
      customLimits ? el("p", {}, L("这把 Key 有自定义限额，请在 Magpie 的网关页修改，这里不会覆盖。", "This key has custom limits. Change them on Magpie's Gateway page. They are kept as they are.")) : null,
      el("div", { className: "grid" }, field(L("并发请求", "Concurrent requests"), concurrency), field(L("并发会话", "Concurrent sessions"), sessions)),
      field(L("模型别名（每行一个）", "Model aliases (one per line)"), aliases));
    const integer = (input) => {
      if (!input.validity.valid) { input.focus(); throw new Error(L("请输入有效的数字", "Enter a valid number")); }
      return Number(input.value || 0);
    };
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
        const limit = { cost: integer(cost), tokens: integer(tokens), period: cycle.value };
        return {
          models: models.value(), aliases: map, budget: limit.cost || limit.tokens ? limit : null,
          maxConcurrency: integer(concurrency), maxSessions: integer(sessions),
        };
      },
    };
  }
  function changed(before, after) {
    const shape = ({ models, aliases, budget, maxConcurrency, maxSessions }) => ({
      models, aliases, maxConcurrency, maxSessions, budget: budget && { cost: budget.cost || 0, tokens: budget.tokens || 0, period: budget.period },
    });
    const old = shape(before);
    return Object.fromEntries(Object.entries(shape(after)).filter(([name, value]) => !same(value, old[name])));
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
    $("panel").scrollTop = 0;
  }

  function fillPanel(title, subtitle, submit, ...content) {
    const dismiss = button("×", close, "dismiss");
    dismiss.setAttribute("aria-label", L("关闭", "Close"));
    const body = el("div", { className: "form" }, content);
    body.oninput = touch;
    body.onkeydown = (event) => { if (submit && event.key === "Enter" && event.target.matches("input") && !event.isComposing) submit(); };
    $("panel").setAttribute("aria-label", title);
    $("panel").replaceChildren(el("div", { className: "panel-head" }, el("div", {}, el("h2", {}, title), subtitle ? el("p", {}, subtitle) : null), dismiss), body);
  }

  const blank = { models: [], aliases: {}, budget: null, maxConcurrency: 0, maxSessions: 0, accounts: 0 };

  function drawKey(key, spec) {
    const name = el("input", { value: key?.name || "", maxLength: 120, autocomplete: "off", placeholder: "reader-worker" });
    const group = groupSelect(key?.groupId ?? spec.groupId ?? "", L("未分组", "Ungrouped"));
    const template = () => state.groups.find(({ id }) => id === group.value)?.effective || blank;
    let base = key || template();
    let policy = policyFields(base, key);
    const note = el("p");
    const describe = () => {
      if (key) return;
      note.textContent = !group.value ? "" : same(changed(blank, base), {}) && !base.accounts ? L("这个分组没有模板。", "This group has no template.")
        : L("已填入分组模板，可以为这把 Key 单独修改。", "Filled from the group template. Change it for this key if needed.")
          + (base.accounts ? L("还会套用模板中的账号限制。", " Its account restriction applies too.") : "");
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
      if (Object.keys(changes).length) await api("key-update", { id: key.id, ...changes });
      await loadState();
      openPanel(spec);
      toast(L("已保存", "Saved"));
    });
    const fields = [field(L("名称", "Name"), name), field(L("分组", "Group"), group), note, policy.node,
      key?.accounts ? el("p", {}, L("只能使用 " + key.accounts + " 个指定账号，可在 Magpie 网关页修改。", "Held to " + key.accounts + " accounts. Change that on Magpie's Gateway page.")) : null,
      panel.error, el("div", { className: "actions end" }, button(L("取消", "Cancel"), close), button(key ? L("保存", "Save") : L("添加 Key", "Add key"), submit, "primary"))];
    if (!key) {
      fillPanel(L("添加 Key", "Add key"), "", submit, fields);
      return name.focus();
    }
    fillPanel(key.name, key.id, submit, fields, el("div", { className: "manage" },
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
    let policy = policyFields(base, { inherited: above() });
    parent.onchange = () => {
      let draft;
      try { draft = policy.read(); } catch { return; }
      const next = policyFields(draft, { inherited: above() });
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
    const fields = [field(L("名称", "Name"), name), group ? null : field(L("标识（选填，供命令行使用）", "Slug (optional, for the CLI)"), slug),
      field(L("上级分组", "Parent group"), parent),
      el("div", {}, el("h3", {}, L("新 Key 模板", "Template for new keys")),
        el("p", {}, L("在此分组添加 Key 时自动填入，不会改动已有的 Key。", "Filled in when a key is added here. Existing keys do not change."))),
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
    const add = button(L("在此添加 Key", "Add key here"), () => show({ kind: "key", groupId: group.id }));
    add.disabled = !state.canManage;
    const enable = async (enabled) => {
      if (await mayLeave()) run(async () => {
        await api("group-enable", { id: group.id, enabled });
        await loadState();
        openPanel(spec);
      });
    };
    const off = button(L("停用全部 Key", "Turn off all keys"), async () => {
      if (await confirmAction(L("停用「" + group.name + "」中的 " + keys.length + " 把 Key？", "Turn off " + keys.length + " keys in " + group.name + "?"),
        L("包括子分组。使用这些 Key 的程序会立即无法访问，可随时重新启用。", "Subgroups are included. Programs using these keys lose access until you turn them on again."), L("停用", "Turn off"))) enable(false);
    });
    off.disabled = !state.canManage || !keys.some((key) => !key.off);
    const on = button(L("启用全部 Key", "Turn on all keys"), () => enable(true));
    on.disabled = !state.canManage || !keys.some((key) => key.off);
    fillPanel(group.name, group.slug + " · " + L(keys.length + " 把 Key", keys.length + " keys"), submit,
      el("div", { className: "actions" }, add, button(L("新建子分组", "New subgroup"), () => show({ kind: "group", parentGroupId: group.id }))),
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

  // ---- Start ----
  $("new-key").onclick = () => {
    const { kind, id } = panel?.spec || {};
    show({ kind: "key", groupId: kind === "group" ? id : state.keys.find((key) => key.id === id)?.groupId || "" });
  };
  $("new-group").onclick = () => show({ kind: "group" });
  $("search").oninput = drawTree;
  $("period").onchange = () => { period = $("period").value; usage = null; usageError = ""; drawTree(); loadUsage(); };
  addEventListener("keydown", (event) => {
    if (event.key === "Escape" && panel && !$("confirm").open && !event.isComposing) { event.preventDefault(); close(); }
  });
  drawChrome();
  drawNotice("");
  drawTree();
  refresh();
  api("models").then(({ models }) => {
    const providers = [...new Set(models.filter((model) => !model.group).map(({ id }) => id.split("/")[0] + "/*"))];
    $("models").replaceChildren(...models.filter((model) => model.group).map(({ id, name }) => new Option(name, id)),
      ...providers.map((id) => new Option(id, id)), ...models.filter((model) => !model.group).map(({ id, name }) => new Option(name, id)));
  }, () => { /* models can still be typed */ });
  setInterval(() => { if (visible && !document.hidden && !panel?.busy) refresh(); }, 60_000);
  if (embedded && !window.keyhubDemo) ask("hello").then(applyTheme, () => { /* opened outside Magpie */ });
})();
