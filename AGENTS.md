# magpie-keyhub Agent Guide

`magpie-keyhub` (v0.2+) is a zero-dependency **Magpie Page Plugin + CLI** that manages an arbitrary-depth **Virtual Key Tree (`kh_...`)** backed by a single dedicated **Upstream Magpie Root Key (`keyhub`)** and a **zero-copy loopback streaming proxy** (`/v1/*`, `/v1beta/*`).

## Core Invariants

1. **Clean Magpie Upstream + Zero-Copy Loopback Proxy**:
   - Magpie stays spotless with a single dedicated Gateway Key (default `keyhub`, or any user-selected Magpie Gateway Key as Root).
   - Clients call KeyHub's `/v1/*` and `/v1beta/*` endpoints with virtual keys (`kh_...`) via `Authorization: Bearer`, `x-api-key`, `x-goog-api-key`, or `?key=`.
   - `lib/proxy.mjs` authenticates the virtual key via SHA-256 hash, validates ancestor status/TTL/model allowlists/hierarchical budgets/concurrency, swaps the credential to the Root Magpie key, and zero-copy streams SSE/JSON to loopback Magpie without modifying messages or session headers (preserving sticky-session KV Cache).
   - Never duplicate tabs Magpie already provides natively (Overview, flat API Keys, Requests, Pools & Routes). Keep the UI strictly focused on **2 tabs**: `Key Tree` (`Key 树`) and `Settings` (`设置`), using Magpie-native CSS tokens, `.list`/`.row` hierarchy, and `.skeleton` shimmer.
2. **Zero Runtime Dependencies**:
   - Keep `package.json` free of runtime `dependencies`. Use Node.js >= 20 / Bun built-ins only (`node:http`, `node:https`, `node:fs`, `node:path`, `node:crypto`, `node:os`, `node:url`).
3. **Magpie Page Plugin & Security Contract**:
   - `index.mjs` **must have zero side effects on import**. Only start the server inside `plugin.server(input, options)`.
   - Control plane (`/api/*`) and static UI MUST remain **loopback-only** (`127.0.0.1` / `::1`) even when `listenLan: true` (`0.0.0.0`) is enabled for `/v1/*` inference traffic.
   - `server.mjs` must handle CORS `OPTIONS` preflight (`204`, `Access-Control-Allow-Origin: null`) before token auth for `magpie web`'s `sandbox allow-scripts` iframe, and send `Content-Security-Policy` with `frame-ancestors * wails:` for Magpie Desktop.
   - All frontend API calls in `static/app.js` must use **relative paths** (`api/...`) and guard `localStorage` with `try/catch` (sandboxed `Origin: null` throws on `localStorage`).
   - All requests from `lib/magpie-client.mjs` to `/v1/magpie/admin/*` must use `node:http` / `node:https` (never browser `Origin` or `Sec-Fetch-*` headers).
4. **Secrets & Persistence Hygiene**:
   - Read `<configDir>/caller-keys.json` read-only server-side to automatically reuse Magpie's Admin Key and Root Key secrets without duplicating credentials.
   - Store KeyHub state inside `<configDir>/keyhub/`:
     - `tree.json` (0600 — virtual keys store SHA-256 `keyHash` only, never plaintext `kh_...` secrets)
     - `ledger.jsonl` (0600 — append-only immutable billing ledger stamping `{ keyId, groupIds, rootId, owner, purpose }` at call time)
     - `settings.json` (0600 — `gatewayUrl`, `publicUrl`, optional `adminKey`)
   - CLI `--write-env` writes secrets directly to target `.env` files and prints only masked secrets to stdout unless `--print-secret` is explicitly passed.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `index.mjs` | Magpie OpenCode v1 plugin entry (`server(input, options)` lifecycle, passes `listenLan`) |
| `server.mjs` | Control-plane API (`/api/*`, loopback-only), static UI server, and `/v1/*` proxy router |
| `lib/config.mjs` | Magpie config dir detection, `SettingsStore`, read-only `caller-keys.json` discovery |
| `lib/magpie-client.mjs` | Zero-dep `node:http`/`node:https` client for `/v1/magpie/admin/*` |
| `lib/tree.mjs` | `TreeStore` (Roots, arbitrary-depth Groups, Virtual Keys), cycle guard, `resolveKeyChain` |
| `lib/ledger.mjs` | `LedgerStore` (`ledger.jsonl`), immutable attribution, hierarchical `checkBudgets` |
| `lib/proxy.mjs` | Zero-copy loopback streaming proxy for OpenAI/Anthropic/Gemini + SSE/JSON usage metering |
| `page/` | Magpie sandboxed iframe bootstrap (`index.html`, `boot.js`, `icon.svg`) |
| `static/` | 2-tab Magpie-native console UI (`index.html`, `app.css`, `app.js`, EN/ZH, Dark/Light) |
| `cli/index.mjs` | `magpie-keyhub` CLI (`bin` entry in `package.json`; keep path as `cli/index.mjs` without `./`) |
| `docs/` | GitHub Pages site (`index.html` landing page + `docs/demo/` browser-only interactive demo) |
| `scripts/build-pages.mjs` | Syncs `static/app.css`, `static/app.js`, and `static/index.html` into `docs/demo/` |
| `test/keyhub.test.mjs` | Unit, Tree/Ledger, fake-Magpie streaming proxy, CORS/CSP, budget & CLI E2E tests |

## Development & Verification

Before committing any change:

```sh
npm test                  # Runs node --test test/*.test.mjs
npm run build:pages       # Required whenever static/* changes so GitHub Pages demo stays in sync
npm publish --dry-run     # Ensure tarball is clean with zero npm 11 warnings (bin path, files list)
```

Local preview without a Magpie instance:

```sh
npm run start:mock        # Serves http://127.0.0.1:3517/ with seeded mock tree & ledger
```

## Release & Deployment

- **GitHub Pages** (`.github/workflows/pages.yml`): Auto-deploys `docs/` on push to `main` to `https://correctroadh.github.io/magpie-keyhub/`.
- **npm OIDC Trusted Publishing** (`.github/workflows/publish.yml`):
  - Configured on npmjs.com for `CorrectRoadH/magpie-keyhub`, workflow `publish.yml`, environment **`github-keyhub-release`**.
  - Uses Node 24 (`npm >= 11.5.1`), `permissions: id-token: write`, and **must NOT** set `registry-url` or `NODE_AUTH_TOKEN` (both break OIDC handshake).
  - Standard release command (no `NPM_TOKEN` needed):
    ```sh
    npm version minor && git push --follow-tags
    ```
  - Always ensure `npm test` and `npm run build:pages` pass and working tree is clean before tagging.
