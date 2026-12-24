import fs from "node:fs";
import { fileURLToPath } from "node:url";

// The demo is the real app with an in-memory backend.
const app = new URL("../app/", import.meta.url);
const demo = new URL("../docs/demo/", import.meta.url);
const script = '<script src="app.js"></script>';
const html = fs.readFileSync(new URL("index.html", app), "utf8");
if (!html.includes(script)) throw new Error("Cannot find the app script in the page");

fs.rmSync(demo, { recursive: true, force: true });
fs.mkdirSync(demo, { recursive: true });
for (const file of ["app.css", "app.js"]) fs.copyFileSync(new URL(file, app), new URL(file, demo));
fs.copyFileSync(new URL("demo-backend.js", import.meta.url), new URL("demo-backend.js", demo));
fs.writeFileSync(new URL("index.html", demo), html.replace(script, '<script src="demo-backend.js"></script>\n  ' + script));
console.log("Built the static demo in", fileURLToPath(demo));
