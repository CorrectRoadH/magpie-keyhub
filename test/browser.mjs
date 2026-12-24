// The page in a real browser, framed and proxied as Magpie Web does it.
// Needs Google Chrome. Run with: npm run test:browser
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { chromium } from "playwright-core";

import { createContext } from "../lib/operations.mjs";
import { startService } from "../lib/service.mjs";
import { TreeStore } from "../lib/tree.mjs";
import { fakeMagpie, fixture } from "./support.mjs";

const host = `<!doctype html><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style>
<iframe sandbox="allow-scripts" src="/service/"></iframe><script>
addEventListener("message", ({ data, source }) => {
  if (data?.magpie !== 1 || !data.id) return;
  if (data.method === "text.copy") window.copied = data.params.text;
  source.postMessage({ magpie: 1, id: data.id, result: data.method === "hello" ? { dark: false, lang: "en", tokens: {} } : {} }, "*");
});</script>`;

async function open(t, viewport = { width: 1200, height: 900 }) {
  const dir = fixture(t), fake = await fakeMagpie(t);
  const service = startService({ port: 0, context: () => createContext({ "config-dir": dir, gateway: fake.url, "admin-key": "sk-magpie-admin-test", "public-url": "https://magpie.example.com" }) });
  await service.ready;
  t.after(service.close);
  const { port } = service.server.address();
  const web = http.createServer((req, res) => {
    if (!req.url.startsWith("/service/")) return res.writeHead(200, { "Content-Type": "text/html" }).end(host);
    const proxied = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url.slice("/service".length),
      headers: { ...req.headers, host: "127.0.0.1:" + port } }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
    proxied.on("error", () => res.destroy());
    req.pipe(proxied);
  });
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(async () => { await browser.close(); web.closeAllConnections(); web.close(); });
  const page = await browser.newPage({ viewport, locale: "en-US" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("favicon")) errors.push(message.text()); });
  const store = new TreeStore(dir);
  return { fake, page, errors, store, visit: async () => { await page.goto("http://127.0.0.1:" + web.address().port); 
    // Chrome can drop clicks into a sandboxed frame that has only just appeared.
    await page.waitForTimeout(700);
    return page.frameLocator("iframe");
  } };
}

const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

test("add a key with its limits, copy the secret and edit it", async (t) => {
  const { fake, page, errors, store, visit } = await open(t);
  const group = store.createGroup({ name: "Reader", slug: "reader", defaults: { models: ["group/fast"], budget: { cost: 80, period: "week" } } });
  const app = await visit();
  const panel = app.locator("#panel"), button = (name) => panel.getByRole("button", { name, exact: true });
  await app.locator("#new-key").click();
  await panel.getByLabel("Name", { exact: true }).fill("worker");
  await panel.locator("label", { hasText: /^Group/ }).locator("select").selectOption(group.id);
  assert.equal(await panel.getByLabel("Budget (USD)").inputValue(), "80");
  await button("+ Add limit").click();
  await panel.getByLabel("Limit period").nth(1).selectOption("days");
  await panel.getByLabel("Number of days or hours").nth(1).fill("3");
  await panel.getByLabel("Tokens", { exact: true }).nth(1).fill("5000");
  await panel.getByText("Accounts: Any").click();
  await panel.getByLabel(/Team account/).selectOption({ label: "Keep out" });
  await shot(page, "add");
  await button("Add key").click();
  await button("Copy secret").click();
  await app.getByText("Copied", { exact: true }).waitFor();
  const key = fake.keys.at(-1);
  assert.equal(await page.evaluate("copied"), "sk-magpie-" + key.id);
  assert.deepEqual([key.name, key.models, key.accounts, key.limit, key.moreLimits],
    ["worker", ["group/fast"], ["openai/!team"], { period: "week", cost: 80 }, [{ period: "days", days: 3, tokens: 5000 }]]);
  await button("I have saved it").click();

  await app.locator("#rows").getByRole("button", { name: /worker/ }).click();
  await panel.getByLabel("Budget (USD)").first().fill("90");
  await button("Save").click();
  await app.getByText("Saved", { exact: true }).waitFor();
  assert.deepEqual([key.limit, key.moreLimits.length, key.accounts], [{ period: "week", cost: 90 }, 1, ["openai/!team"]]);

  await app.locator("#rows").getByRole("button", { name: /existing-prod/ }).click();
  await panel.getByText("openai/large").waitFor();
  assert.equal(await panel.locator(".plot i").count(), 2);
  await shot(page, "usage");
  assert.deepEqual(errors, []);
});

test("select keys to turn off, and apply a template after its preview", async (t) => {
  const { fake, page, errors, store, visit } = await open(t);
  const group = store.createGroup({ name: "Reader", defaults: { maxConcurrency: 3 } });
  store.assignKey("k_existing", { groupId: group.id });
  const key = fake.keys.find(({ id }) => id === "k_existing");
  key.usedAll = [{ cost: 9, costLimit: 10, tokens: 0 }];
  const app = await visit();
  await app.getByRole("button", { name: "Near limit 1" }).click();
  await app.getByLabel("Select existing-prod").check();
  await shot(page, "batch");
  await app.locator("#batch").getByRole("button", { name: "Turn off" }).click();
  await app.locator("#confirm").getByRole("button", { name: "Cancel" }).click();
  assert.ok(!key.off);
  await app.locator("#batch").getByRole("button", { name: "Turn off" }).click();
  await app.locator("#confirm").getByRole("button", { name: "Turn off" }).click();
  await app.getByText("Turned off 1 key").waitFor();
  assert.equal(key.off, true);

  await app.locator("#rows").getByRole("button", { name: "Reader", exact: true }).last().click();
  await app.getByRole("button", { name: /Apply template to existing/ }).click();
  await app.getByText("Concurrent requests: No limit → 3").waitFor();
  assert.equal(key.maxConcurrency, undefined);
  await shot(page, "template");
  await app.getByRole("button", { name: "Apply to 1 key" }).click();
  await app.getByText("Applied to 1 key").waitFor();
  assert.equal(key.maxConcurrency, 3);
  assert.deepEqual(errors, []);
});

test("a phone shows limits without sideways scrolling", async (t) => {
  const { fake, page, visit } = await open(t, { width: 390, height: 800 });
  fake.keys.at(-1).usedAll = [{ cost: 9, costLimit: 10, tokens: 0 }];
  const app = await visit();
  await app.getByText("$9.00 / $10.00").waitFor();
  await shot(page, "phone");
  assert.equal(await app.locator("html").evaluate((root) => root.scrollWidth <= root.clientWidth), true);
  await app.locator(".key .pick").click();
  await app.locator(".plot").waitFor();
  assert.ok(await app.locator("#panel").evaluate((node) => node.scrollWidth <= node.clientWidth));
  await app.getByRole("button", { name: "Close", exact: true }).click();
  assert.ok(await app.locator(".key .pick").isVisible());
});

test("hover keeps tree geometry stable and folding preserves selection and totals", async (t) => {
  const { page, store, visit } = await open(t, { width: 1100, height: 720 });
  const root = store.createGroup({ name: "Reader" });
  const group = store.createGroup({ name: "Production", parentGroupId: root.id });
  store.assignKey("k_existing", { groupId: group.id });
  const app = await visit();
  await app.locator(".calls").getByText("14", { exact: true }).waitFor();
  const key = app.getByLabel("Select existing-prod");
  const metrics = (locator) => locator.evaluate((node) => {
    const size = (item) => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { x, y, width, height, font: getComputedStyle(item).fontSize };
    };
    return [size(node), ...[...node.querySelectorAll(".label, svg")].map(size)];
  });
  for (const selector of [".folder .disclosure", ".folder .pick", ".key .pick"]) {
    const target = app.locator(selector).first();
    await page.mouse.move(0, 0);
    const before = await metrics(target);
    await target.hover();
    assert.deepEqual(await metrics(target), before, selector);
    await page.mouse.move(0, 0);
    assert.deepEqual(await metrics(target), before, selector);
  }
  await key.check();
  await app.getByRole("button", { name: "Collapse all" }).click();
  assert.equal(await app.locator(".key").count(), 0);
  await app.locator("#search").fill("existing");
  assert.ok(await key.isChecked());
  assert.ok(await app.locator("#fold").isDisabled());
  await app.locator("#search").fill("missing");
  assert.equal(await app.locator(".calls strong").textContent(), "14");
  await app.locator("#search").fill("");
  assert.equal(await app.locator(".key").count(), 0);
  await app.getByRole("button", { name: "Expand all" }).click();
  assert.ok(await key.isChecked());
  await app.locator(".key .pick").click();
  await app.locator(".plot").waitFor();
  const save = await app.getByRole("button", { name: "Save", exact: true }).boundingBox();
  assert.ok(save.y + save.height <= page.viewportSize().height);
  await shot(page, "tree-editor");
});
