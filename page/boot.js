// Magpie Page Plugin bootstrapper — immediate redirect with Magpie-native skeleton fallback.
(async () => {
  const DEFAULT_PORT = 3517;
  const errEl = document.getElementById("err");
  const showErr = (text) => {
    if (!errEl) return;
    errEl.textContent = text;
    errEl.hidden = false;
  };

  try {
    const theme = await window.magpie?.ready;
    const opts = (await window.magpie?.options?.get?.()) || {};
    const n = Number(opts.port ?? DEFAULT_PORT);
    const port = Number.isInteger(n) && n > 0 && n < 65536 ? n : DEFAULT_PORT;

    let service = window.magpie?.service;
    if (!service) {
      const host = String(location.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
      const local = !host || host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host);
      if (!local) {
        showErr("Remote Magpie plugin service proxy is unavailable. Please upgrade Magpie or forward port " + port + ".");
        return;
      }
      service = `http://127.0.0.1:${port}/`;
    }

    const url = new URL(service, location.href);
    // Opaque Magpie web frames need the concrete proxy origin in CSP.
    url.searchParams.set("uiOrigin", url.origin);
    if (theme) {
      url.searchParams.set("theme", theme.dark ? "dark" : "light");
      if (theme.lang) {
        url.searchParams.set("lang", String(theme.lang).toLowerCase().startsWith("zh") ? "zh" : "en");
      }
    }
    location.replace(url.href);
  } catch (err) {
    showErr(`Could not open KeyHub: ${String(err?.message || err)}`);
  }
})();
