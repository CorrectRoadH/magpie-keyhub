import fs from "node:fs";
import { fileURLToPath } from "node:url";

const page = new URL("../page/", import.meta.url);
const demo = new URL("../docs/demo/", import.meta.url);
const bridge = '<script src="_magpie/bridge.js"></script>';
const html = fs.readFileSync(new URL("index.html", page), "utf8");
if (!html.includes(bridge)) throw new Error("Cannot find the Magpie bridge in the page");

const sample = {
  version: 1, period: "30d", hasUsage: true, asOf: "2026-01-01T00:00:00Z",
  groups: [
    { id: "g1", name: "Reader", slug: "reader", parentGroupId: "", models: ["group/fast"], budget: { cost: 80, period: "week" } },
    { id: "g2", name: "Production", slug: "reader-prod", parentGroupId: "g1", models: ["group/fast"], budget: { cost: 80, period: "week" } },
    { id: "g3", name: "Evaluation", slug: "eval", parentGroupId: "", models: ["openai/*"], maxConcurrency: 3 },
  ],
  keys: [
    { id: "example-1", name: "reader-worker", groupId: "g2", usage: { calls: 3140, tokens: 384000, cost: 16.24 } },
    { id: "example-2", name: "reader-dev", groupId: "g1", usage: { calls: 73, tokens: 21400, cost: 0.48 } },
    { id: "example-3", name: "baseline", groupId: "g3", usage: { calls: 460, tokens: 187000, cost: 9.73 } },
    { id: "example-4", name: "sandbox", groupId: "", off: true, usage: { calls: 0, tokens: 0, cost: 0 } },
  ],
};
fs.mkdirSync(demo, { recursive: true });
for (const file of ["app.css", "commands.js", "app.js"]) {
  fs.copyFileSync(new URL(file, page), new URL(file, demo));
}
fs.writeFileSync(new URL("index.html", demo),
  html.replace(bridge, "<script>window.keyhubExample = " + JSON.stringify(sample) + ";</script>"));
console.log("Built the static demo in", fileURLToPath(demo));
