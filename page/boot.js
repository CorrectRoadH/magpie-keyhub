// Magpie Page Plugin bootstrapper.
// Navigates the sandboxed iframe to window.magpie.service (in magpie web, proxied under Magpie's origin & auth)
// or falls back to http://127.0.0.1:<port>/ in Magpie Desktop.
(async () => {
  const DEFAULT_PORT = 3517;
  const i18n = {
    en: {
      title: "KeyHub",
      bridging: "Connecting to Magpie bridge…",
      ready: "Service ready, opening KeyHub…",
      readyLocal: "Opening local KeyHub service…",
      err: (m) => `Bridge notice: ${m} — falling back to local service…`,
    },
    zh: {
      title: "Key 中心",
      bridging: "正在连接 Magpie 宿主桥接…",
      ready: "服务已就绪，正在打开 KeyHub…",
      readyLocal: "正在打开本地 KeyHub 服务…",
      err: (m) => `桥接提示：${m}，回退打开本地服务…`,
    },
  };

  let lang = String(navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  let port = DEFAULT_PORT;
  let theme = "";
  let service = "";
  let bridgeErr = "";

  const bar = document.getElementById("bar");
  const msg = document.getElementById("msg");
  const setBar = (pct, bad) => {
    if (!bar) return;
    bar.style.width = `${pct}%`;
    bar.parentElement?.classList.toggle("bad", Boolean(bad));
  };
  const say = (text, bad) => {
    if (!msg) return;
    msg.textContent = text;
    msg.classList.toggle("bad", Boolean(bad));
  };

  setBar(20);
  const creep = setInterval(() => {
    const cur = parseFloat(bar?.style.width) || 20;
    setBar(Math.min(55, cur + 3));
  }, 350);

  try {
    const current = await window.magpie?.ready;
    if (current) {
      if (typeof current.lang === "string" && current.lang) {
        lang = current.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
      }
      if (typeof current.dark === "boolean") {
        theme = current.dark ? "dark" : "light";
      }
    }
  } catch (e) {
    bridgeErr = e?.message || "handshake failed";
  }

  try {
    const opts = await window.magpie?.options?.get?.();
    const n = Number(opts?.port);
    if (Number.isInteger(n) && n > 0 && n < 65536) port = n;
  } catch {
    // keep default port
  }

  try {
    const svc = window.magpie?.service;
    if (typeof svc === "string" && /^https?:\/\//.test(svc)) {
      service = svc;
    }
  } catch {
    // desktop falls back to loopback
  }

  clearInterval(creep);
  const t = i18n[lang] || i18n.en;
  document.title = t.title;
  const titleEl = document.querySelector(".box b");
  if (titleEl) titleEl.textContent = t.title;

  if (bridgeErr) {
    setBar(45, true);
    say(t.err(bridgeErr), true);
  } else {
    setBar(85);
    say(service ? t.ready : t.readyLocal);
  }

  let target = service || `http://127.0.0.1:${port}/`;
  try {
    const u = new URL(target, location.href);
    u.searchParams.set("lang", lang);
    if (theme) u.searchParams.set("theme", theme);
    target = u.href;
  } catch {
    target += `${target.includes("?") ? "&" : "?"}lang=${lang}${theme ? `&theme=${theme}` : ""}`;
  }

  const meta = document.getElementById("go");
  if (meta) meta.setAttribute("content", `0;url=${target}`);
  setTimeout(() => {
    try {
      location.replace(target);
    } catch {
      // meta refresh handles fallback
    }
  }, 250);
})();
