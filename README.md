# magpie-keyhub

**Zero-proxy hierarchical Project & Key Tree UI + CLI for [Magpie](https://usemagpie.ai).**

[Live Interactive Demo (GitHub Pages)](https://correctroadh.github.io/magpie-keyhub/) · [Fullscreen Demo](https://correctroadh.github.io/magpie-keyhub/demo/) · [npm](https://www.npmjs.com/package/magpie-keyhub) · [Magpie](https://usemagpie.ai)

---

## Why `magpie-keyhub`?

Magpie's built-in **Gateway Keys** page is a flat list. When you run multiple projects (`Reader`, `NiceEval`, `Voices`, …) and environments (`prod`, `dev`, `eval`), managing dozens of flat keys gets messy fast.

**`magpie-keyhub` v0.3 is a pure, zero-invasion management layer on top of Magpie's native Gateway Keys:**

- **Zero Proxy, Zero Extra Port**: KeyHub never intercepts or forwards inference traffic. Clients keep calling Magpie's native `/v1` directly with real Magpie Gateway Keys (`sk-magpie-...`). Uninstalling `magpie-keyhub` breaks nothing.
- **100% Native Magpie Billing & Enforcement**: `$` spend, tokens, and call counts are read directly from Magpie's `/v1/magpie/usage` (`today` / `7d` / `30d` / `all`) and rolled up across your project tree. Model allowlists, aliases, budgets, rotation, and enable/disable all execute natively inside Magpie.
- **Project Tree & Group Templates**: Organize keys into arbitrarily nested **`Project → Sub-group → Magpie Key`** folders, define default models / aliases / USD limits per group, auto-inherit them when creating new keys, and batch pause/resume or sync defaults across a group in one click.
- **Magpie-Native Look & Feel**: Pure monochrome style with Folder/Key icons, vertical tree guides, searchable Magpie model & `group/*` routing-group picker, native Settings modal, and automatic theme & language sync with Magpie.
- **Zero Dependencies**: Pure Node.js >= 20 / Bun standard library. Local metadata (`<magpieConfigDir>/keyhub/tree.json`) stores only group structure & key-to-group assignments — never API secrets.

---

## Install in Magpie

```sh
magpie plugin add magpie-keyhub
```

That's it — nothing else to install or expose. Works in both **Magpie Desktop** and **`magpie web`** (including headless Linux / server deployments), automatically reusing Magpie's local credentials from `caller-keys.json`.

---

## Local Preview (Mock Mode)

Try KeyHub locally without a running Magpie instance:

```sh
npx magpie-keyhub serve --mock
# Open http://127.0.0.1:3517/
```

---

## CLI Usage

```sh
# 1. Check status
npx magpie-keyhub status

# 2. Create nested project groups with default models & budget templates
npx magpie-keyhub groups create "Reader" --slug reader --models codex/gpt-6.3-astra --budget 100 --period week
npx magpie-keyhub groups create "prod"   --slug reader-prod --parent reader

# 3. Create a real native Magpie Gateway Key inside a group & write .env (never prints secret to stdout)
npx magpie-keyhub keys create reader-k3s --group reader-prod --write-env ~/Code/reader/.env

# 4. Organize existing Magpie keys, rotate, or batch pause/resume a group
npx magpie-keyhub keys move <magpie-key-id> --group reader-prod
npx magpie-keyhub keys rotate <magpie-key-id>
npx magpie-keyhub groups off reader-prod
npx magpie-keyhub groups on reader-prod
```

---

## Local Data

KeyHub stores only lightweight grouping metadata inside `<magpieConfigDir>/keyhub/` (`0600` permissions) and never modifies Magpie's own config files:

- `tree.json` — nested project groups, group creation templates, and `magpieKeyId → groupId` assignments (zero secrets)
- `settings.json` — optional Magpie public URL override (for **Connect** snippets) and remote connection overrides

---

## Development & Testing

```sh
npm test              # Run unit, TreeStore, native Magpie API & CLI tests
npm run start:mock    # Launch local UI with seeded mock Magpie keys & usage
npm run build:pages   # Sync static UI to docs/demo/ for GitHub Pages
```

## License

MIT
