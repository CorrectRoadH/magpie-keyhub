# magpie-keyhub Agent Guide

`magpie-keyhub` is a zero-dependency **Magpie Page Plugin + CLI** that provides an AxonHub-style control plane (Projects / Key Groups, API Keys, Native Issuer short-lived child keys, Account/Routing Groups, and `usage.jsonl` spend/KV-Cache traces) on top of [Magpie](https://github.com/yetone/magpie).

## Core Invariants

1. **Pure Control Plane (Zero Extra Proxy Hop)**:
   - Never intercept or proxy `/v1/*` inference traffic. All LLM traffic goes directly to Magpie so sticky-session KV Cache hit rates and streaming extensions remain untouched.
   - All mutations to Magpie keys, account groups, and routing groups must go through Magpie's official Management API (`/v1/magpie/admin/*`) and Native Issuer API (`/v1/magpie/keys`) — never mutate `gateway-keys.json` directly.
2. **Zero Runtime Dependencies**:
   - Keep `package.json` free of runtime `dependencies`. Use Node.js >= 20 / Bun built-ins only (`node:http`, `node:https`, `node:fs`, `node:path`, `node:crypto`, `node:os`, `node:url`).
3. **Magpie Page Plugin Contract**:
   - `index.mjs` **must have zero side effects on import** (Magpie/community static checks import the entry module without intending to bind ports). Only start the loopback helper inside `plugin.server(input, options)`.
   - `server.mjs` must send `Content-Security-Policy` with `frame-ancestors * wails:` so Magpie Desktop (macOS/Linux `wails://localhost`) and `magpie web` reverse proxy (`window.magpie.service`) both load the page cleanly.
   - All frontend API calls in `static/app.js` must use **relative paths** (`api/...`, not `/api/...`) so they work both on `http://127.0.0.1:3517/` and behind Magpie Web's `/_magpie/plugin/<token>/_magpie/service/` path prefix.
   - All requests from `lib/magpie-client.mjs` to `/v1/magpie/admin/*` must use `node:http` / `node:https` (never `fetch`/undici with browser `Origin` or `Sec-Fetch-*` headers, which Magpie rejects with `403 admin_browser_refused`).
4. **Secrets & Persistence Hygiene**:
   - Store KeyHub state inside `<magpie-config-dir>/keyhub/`:
     - `projects.json` (0600, no secrets)
     - `settings.json` (0600, `gatewayUrl`, `publicUrl`, `adminKey`)
     - `issuer-secrets.json` (0600, optional server-side parent Issuer secrets; never returned in GET responses)
   - CLI `--write-env` writes secrets directly to target `.env` files and prints only masked secrets to stdout unless `--print-secret` is explicitly passed.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `index.mjs` | Magpie OpenCode v1 plugin entry (`server(input, options)` lifecycle) |
| `server.mjs` | Thin loopback HTTP helper + static UI server (`window.__KEYHUB_TOKEN__` auth) |
| `lib/config.mjs` | Magpie config dir detection (`cwd` / `MAGPIE_CONFIG_DIR` / XDG), settings & secret stores |
| `lib/magpie-client.mjs` | Zero-dep `node:http`/`node:https` client for `/v1/magpie/admin/*` and `/v1/magpie/keys` |
| `lib/projects.mjs` | Project (Key Group) store, prefix/explicit/issuer membership resolver, policy sync |
| `lib/usage.mjs` | Read-only `usage.jsonl` parser (mtime-cached) & Project/Key/Model/Day aggregator |
| `lib/mock-data.mjs` | In-memory mock Magpie backend for `--mock` mode |
| `page/` | Magpie sandboxed iframe bootstrap (`index.html`, `boot.js`, `icon.svg`) |
| `static/` | Single-page console UI (`index.html`, `app.css`, `app.js`, bilingual EN/ZH, Dark/Light) |
| `cli/index.mjs` | `magpie-keyhub` CLI (`bin` entry in `package.json`; keep path as `cli/index.mjs` without `./`) |
| `docs/` | GitHub Pages site (`index.html` landing page + `docs/demo/` browser-only interactive demo) |
| `scripts/build-pages.mjs` | Syncs `static/app.css`, `static/app.js`, and `static/index.html` into `docs/demo/` |
| `test/keyhub.test.mjs` | Unit, fake-Magpie integration, CSP/auth, Issuer, and CLI E2E tests |

## Development & Verification

Before committing any change:

```sh
npm test                  # Runs node --test test/*.test.mjs
npm run build:pages       # Required whenever static/* changes so GitHub Pages demo stays in sync
npm publish --dry-run     # Ensure tarball is clean with zero npm 11 warnings (bin path, files list)
```

Local preview without a Magpie instance:

```sh
npm run start:mock        # Serves http://127.0.0.1:3517/ with mock projects, keys, Issuer & usage
```

## Release & Deployment

- **GitHub Pages** (`.github/workflows/pages.yml`): Auto-deploys `docs/` on push to `main` to `https://correctroadh.github.io/magpie-keyhub/`.
- **npm OIDC Trusted Publishing** (`.github/workflows/publish.yml`):
  - Configured on npmjs.com for `CorrectRoadH/magpie-keyhub`, workflow `publish.yml`, environment **`github-keyhub-release`**.
  - Uses Node 24 (`npm >= 11.5.1`), `permissions: id-token: write`, and **must NOT** set `registry-url` or `NODE_AUTH_TOKEN` (both break OIDC handshake).
  - Standard release command (no `NPM_TOKEN` needed):
    ```sh
    npm version patch && git push --follow-tags
    ```
  - Always ensure `npm test` and `npm run build:pages` pass and working tree is clean before tagging.
