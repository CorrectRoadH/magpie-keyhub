// Magpie serves this sandboxed page, which has no network. It sends its frame
// to KeyHub's service: through Magpie Web's proxy, or on this computer.
(async () => {
  const status = document.getElementById("status");
  let zh = navigator.language.startsWith("zh");
  try {
    const { lang } = await window.magpie.ready;
    zh = (lang || "").startsWith("zh");
    status.textContent = zh ? "正在打开 Key 中心…" : "Opening KeyHub…";
    const port = Number((await window.magpie.options.get())?.port) || 3517;
    location.replace(window.magpie.service || `http://127.0.0.1:${port}/`);
  } catch (error) {
    status.textContent = (zh ? "无法打开 Key 中心：" : "Could not open KeyHub: ") + (error?.message || error);
  }
})();
