# magpie-keyhub

**AxonHub-style Project (Key Group), API Key, Native Issuer & Usage Console — built as a zero-dependency Magpie Page Plugin + CLI.**

[Live Interactive Demo (GitHub Pages)](https://correctroadh.github.io/magpie-keyhub/) · [Interactive Demo Fullscreen](https://correctroadh.github.io/magpie-keyhub/demo/) · [Magpie](https://usemagpie.ai)

---

## Why `magpie-keyhub`?

[Magpie](https://github.com/yetone/magpie) excels at aggregating multi-provider AI subscriptions and API upstream pools with sticky-session KV Cache preservation, but its built-in key UI is minimal and lacks:

- **Project / Key Group management** (reusable policy templates, batch policy sync, group-wide pause/resume)
- **Visual UI for Magpie's hidden Native Issuer** (`issuer-key` + `POST /v1/magpie/keys` for shared parent budgets and 1m–30d short-lived child keys)
- **Project-attributed spend & KV Cache request traces**
- **A dedicated Key/Project CLI** alongside the Web UI

Putting a second LLM proxy (like LiteLLM) in front of Magpie adds an extra network hop and risks breaking sticky-session KV Cache hit rates. **`magpie-keyhub` is a pure control plane**: inference traffic continues directly to Magpie `/v1/*` with zero extra hop.

## Features

- **Projects (Key Groups)**: Define policy templates (`@account-group`, allowed models & routing groups, model aliases, default budgets, concurrency/session limits). Auto-match keys by prefix (e.g. `prod/*`), sync policy updates to every member key in one click, or pause/resume an entire group.
- **Full API Key & Native Issuer UI**: Create, edit, rotate, toggle, and revoke Magpie Gateway Keys; turn any key into a **Native Issuer parent** and issue 1m–30d child keys whose spending counts against both the child cap and the parent budget; copy ready-to-use `.env` / `cURL` snippets.
- **Usage & Request Traces**: Read-only parsing of Magpie's `usage.jsonl` with per-project, per-key, per-model, and daily spend breakdowns, KV Cache hit rates, TTFT, and filterable request logs.
- **Magpie Pools & Routes**: Manage Magpie native Account Groups (`@group`) and view Routing Groups (`group/*`).
- **Built-in CLI (`magpie-keyhub`)**: Shipped in the same npm package — manage Projects, Keys, Native Issuer child keys, and `--write-env` directly from terminal or CI.
- **Zero Dependencies**: Pure Node.js >= 20 / Bun standard library (`node:http`, `node:https`, `node:fs`), instant startup, bilingual EN/ZH, Dark/Light theme synced with Magpie.

## Install in Magpie

```sh
# From npm (after publishing)
magpie plugin add magpie-keyhub

# Or directly from GitHub
magpie plugin add github:CorrectRoadH/magpie-keyhub
```

Works in both **Magpie Desktop** and **`magpie web`** (including K3s deployments — Magpie automatically reverse-proxies the plugin's loopback service under its own origin & auth via `window.magpie.service`).

On first launch, open **Settings** inside KeyHub (or configure plugin options) and enter your Magpie Admin Gateway Key.

## Local Preview (Mock Mode)

Try it locally without a running Magpie instance:

```sh
npx magpie-keyhub serve --mock
# Open http://127.0.0.1:3517/
```

## CLI Usage

```sh
# 1. Save gateway & admin key (0600 inside <magpie-config-dir>/keyhub/settings.json)
magpie-keyhub login --gateway https://magpie.example.com --admin-key <ADMIN_KEY> --public-url https://ai.example.com

# 2. Verify connection
magpie-keyhub status

# 3. Create a Project (Key Group) template
magpie-keyhub projects create "Production Services" \
  --slug prod \
  --prefix prod/ \
  --accounts @prod-pool \
  --models group/chat-main,codex/gpt-5.4 \
  --cost-week 50

# 4. Issue a key inheriting the Project policy and write .env
magpie-keyhub keys create reader-api --project prod --write-env ~/Code/reader/.env

# 5. Sync updated Project policy to all static keys in the group
magpie-keyhub projects sync prod

# 6. Enable Native Issuer and issue a 7-day child key sharing the parent's budget
magpie-keyhub keys create eval-master --project eval --cost-week 120 --issuer
magpie-keyhub keys issue <parent-id> --name bench-run-1 --ttl 168h --cost 20 --write-env .env

# 7. Inspect usage by Project
magpie-keyhub usage --days 7
```

## Architecture Note

Magpie isolates community Page Plugins inside an iframe with `connect-src 'none'`, and Magpie's `/v1/magpie/admin/*` API rejects browser requests carrying `Origin` / `Sec-Fetch-*` headers. Following Magpie's standard community page-service pattern (`@magpie-community/page-usage-board`, `@magpie-community/page-account-map`), `magpie-keyhub` bundles a thin zero-dependency loopback helper (`server.mjs`) launched automatically by Magpie's Bun plugin host:

- Calls `/v1/magpie/admin/*` and `/v1/magpie/keys` via `node:http` / `node:https`
- Persists lightweight Project metadata in `<magpie-config-dir>/keyhub/projects.json`
- Reads `<magpie-config-dir>/usage.jsonl` read-only for dashboards
- Never touches `/v1/*` inference traffic

## Development & Testing

```sh
npm test              # Run unit + integration + CLI tests
npm run start:mock    # Launch local UI with mock data
npm run build:pages   # Sync static UI to docs/demo/ for GitHub Pages
```

## License

MIT
