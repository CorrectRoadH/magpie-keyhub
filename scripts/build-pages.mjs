#!/usr/bin/env node
// Build GitHub Pages static site into docs/ (landing page + live interactive demo in docs/demo/).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATIC_DIR = path.join(ROOT, "static");
const DEMO_DIR = path.join(ROOT, "docs", "demo");

fs.mkdirSync(DEMO_DIR, { recursive: true });

// Copy static CSS and JS directly into docs/demo/
fs.copyFileSync(path.join(STATIC_DIR, "app.css"), path.join(DEMO_DIR, "app.css"));
fs.copyFileSync(path.join(STATIC_DIR, "app.js"), path.join(DEMO_DIR, "app.js"));

// Generate docs/demo/index.html with static demo adapter loaded before app.js
let html = fs.readFileSync(path.join(STATIC_DIR, "index.html"), "utf8");
html = html.replace(
  '<script src="app.js"></script>',
  '<script>window.__KEYHUB_STATIC_DEMO__ = true;</script>\n  <script src="demo-adapter.js"></script>\n  <script src="app.js"></script>',
);
fs.writeFileSync(path.join(DEMO_DIR, "index.html"), html, "utf8");

console.log("[build-pages] synced static UI to docs/demo/");
