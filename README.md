# magpie-keyhub

**Hierarchical Virtual Key Tree (`kh_...`) for [Magpie](https://usemagpie.ai) — built as a zero-dependency Magpie Page Plugin + CLI.**

[Live Interactive Demo (GitHub Pages)](https://correctroadh.github.io/magpie-keyhub/) · [Fullscreen Demo](https://correctroadh.github.io/magpie-keyhub/demo/) · [npm](https://www.npmjs.com/package/magpie-keyhub) · [Magpie](https://usemagpie.ai)

---

## Why `magpie-keyhub`?

Magpie already excels at multi-provider accounts, routing groups (`group/*`), fallback pools, redaction, and usage analytics. The missing piece for multi-project or team setups is **structured API key management**:

- Creating 15–30 flat Magpie Gateway Keys clutters Magpie's UI and offers no project/environment hierarchy.
- Magpie's built-in Native Issuer is limited to a single parent-child level and a 30-day maximum TTL.
- Putting a heavyweight gateway (such as LiteLLM) in front of Magpie duplicates providers, databases, and UI.

**`magpie-keyhub` adds only what Magpie doesn't have**, while reusing Magpie's own model catalog, routing groups, pricing, theme, and language:

```text
Client / Service / Eval (Bearer kh_... | x-api-key | x-goog-api-key | ?key=)
   │
   ▼  KeyHub Proxy (/v1/*, /v1beta/*, /kh/v1/*, /kh/v1beta/*)
      • Validates Virtual Key Tree (Project → Sub-group → Key)
      • Enforces hierarchical USD/token budgets, model allowlists, aliases, TTL & concurrency
      • Swaps auth header to the key/group's chosen upstream Magpie Gateway Key (e.g. "keyhub")
      • Zero-copy streams SSE/JSON without mutating messages (preserves sticky-session KV Cache)
      • Prices usage from Magpie's own models.json catalog & appends to immutable ledger.jsonl
   ▼
Magpie (127.0.0.1:3425)  ← handles providers, group/* routing, pools, redaction & upstream logs
```

---

## Key Capabilities & Design

### 1. Arbitrary-Depth Key Tree (No Clutter in Magpie)
- Organize keys as **`Project → Sub-group (prod / dev / eval / …) → Virtual Key (kh_...)`** to any nesting depth.
- Pick any existing Magpie Gateway Key directly when creating a **Key** or **Group** (or create a dedicated upstream key in Magpie on the spot). Keys inside a group inherit the group's upstream key by default, or can override it individually.
- Visual clarity in pure Magpie monochrome style: collapsible **Folder** rows with child counts vs recessed **Key** rows with vertical tree guides and monospace `kh_...` chips.

### 2. Zero-Auth Local Integration with Magpie
When installed as a local Magpie plugin (Desktop, `magpie web`, or K3s sidecar/container), **no Magpie Admin Key is required** for normal operation:
- **Upstream Keys**: Discovered directly from Magpie's local `<configDir>/caller-keys.json` (read-only server-side; raw secrets are never sent to the browser).
- **Models & Routing Groups (`group/*`)**: Fetched from Magpie's loopback `GET /v1/models` with zero auth, powering the searchable multi-select model picker in Group/Key modals.
- **Exact Pricing (`$`)**: Directly reads Magpie's own `<cache>/magpie/models.json` catalog (automatically hot-reloaded whenever `magpie sync` runs, including tiered long-context pricing such as `> 272k`). No hardcoded price tables. When Magpie runs remotely without local disk access, falls back to calibrating rates from `/v1/magpie/usage`.
- **Admin API (optional)**: Only used when running remotely or when clicking **"+ Create new Magpie key…"** inside a modal (auto-reuses an existing local admin key in `caller-keys.json` if present).

### 3. Hierarchical Policies, Budgets & Immutable Ledger
- **Policy Inheritance**: Model allowlists intersect down the tree (`group ∩ sub-group ∩ key`), aliases override cleanly, concurrency takes the strictest cap, and pausing any group immediately pauses all descendants.
- **Hierarchical Budgets**: Every request checks USD/token caps across `key → parent groups → upstream root` and returns standard OpenAI-compatible `429 budget_exceeded` when exceeded.
- **Accurate Token & Cost Accounting**: Correctly normalizes OpenAI/Gemini `cached_tokens` (subtracted from `prompt_tokens` to avoid double-counting) vs Anthropic separate `cache_read_input_tokens`, matching Magpie's `usage.jsonl`.
- **Immutable Attribution (`ledger.jsonl`)**: Every call stamps `{ keyId, groupIds, rootId, owner }` at request time — moving a key to a different group later never rewrites historical spend.

### 4. Zero-Copy Streaming Proxy & Reverse-Proxy Ready
- Supports **OpenAI** (`/v1/chat/completions`, `/v1/responses`, `/v1/embeddings`, `/v1/models`, …), **Anthropic** (`/v1/messages`, `x-api-key`), and **Gemini** (`/v1beta/*`, `x-goog-api-key` or `?key=`).
- Natively strips an optional `/kh` prefix (`/kh/v1/*`, `/kh/v1beta/*`), so Traefik, Nginx, or Cloudflare Tunnel can mount KeyHub alongside Magpie on the same domain without extra rewrite rules.
- Never modifies `messages` or session headers (only re-serializes JSON when a model alias rewrite is triggered), keeping Magpie's sticky-session KV Cache intact.

### 5. Security Boundaries
- **Loopback-Only Control Plane**: Even when LAN / K3s proxy mode (`KEYHUB_LISTEN_LAN=1` or `--lan`) binds port `3517` on `0.0.0.0` for inference traffic, `/api/*` and the UI remain strictly restricted to `127.0.0.1` / `::1` (Magpie Web proxies the plugin UI from loopback behind Magpie's own auth).
- **Hashed Key Storage**: Virtual keys (`kh_...`) are stored strictly as SHA-256 hashes in `tree.json`; plaintext secrets are displayed once at creation/rotation.
- **No Duplicated Magpie Chrome**: Theme (`dark`/`light`) and language (`zh`/`en`) follow Magpie automatically via `page/boot.js`; Settings opens as a Magpie-style modal rather than a separate tab bar.

---

## Install in Magpie

```sh
magpie plugin add magpie-keyhub
```

Works in both **Magpie Desktop** and **`magpie web`** (including Linux/K3s containers). Magpie loads the plugin under its sidebar and automatically reverse-proxies the UI via `window.magpie.service`.

---

## Deploying in Docker / K3s / Behind a Reverse Proxy

**Where does the plugin run in Docker/K3s?**
KeyHub runs **inside the existing Magpie container** as a child process managed by `magpie` (installed under `<configDir>/plugins/node_modules/magpie-keyhub`). You do **not** need a second container.

- **UI only / local laptop**: No extra config needed — Magpie Web reverse-proxies KeyHub's UI over `127.0.0.1:3517` automatically.
- **External clients calling `/v1/*` into a Docker/K3s container**: Because KeyHub binds `127.0.0.1:3517` by default, clients outside the container need port `3517` exposed plus `KEYHUB_LISTEN_LAN=1` (control plane `/api/*` stays strictly `127.0.0.1`-only):

```yaml
# docker-compose.yml (added to your existing magpie service — no second container)
services:
  magpie:
    ports:
      - "3425:3425"   # Magpie gateway
      - "3517:3517"   # KeyHub inference proxy (/v1/*, /kh/v1/*)
    environment:
      KEYHUB_LISTEN_LAN: "1"
      KEYHUB_PUBLIC_URL: "https://magpie.example.com/kh"  # optional, for Connect snippets
```

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `KEYHUB_LISTEN_LAN` | `0` | Set to `1` to bind `0.0.0.0:3517` for `/v1/*`, `/v1beta/*`, `/kh/v1/*` inference traffic (`/api/*` stays `127.0.0.1`-only). |
| `KEYHUB_PUBLIC_URL` | `http://127.0.0.1:3517` | Base URL shown in the UI's **Connect** snippet modal (e.g. `https://magpie.example.com/kh`). |
| `PORT` | `3517` | HTTP listening port. |
| `MAGPIE_MODELS_CATALOG` | auto-detected | Optional explicit path to Magpie's `models.json` catalog (`$XDG_CACHE_HOME/magpie/models.json` is auto-detected). |

Typical three-tier routing setup:
- **In-cluster (K3s)**: `http://magpie.magpie.svc.cluster.local:3517/v1`
- **LAN / Tailscale HTTPS (Traefik)**: route `/kh/v1` & `/kh/v1beta` → `magpie:3517` → clients use `https://magpie.example.com/kh/v1`
- **Cloud sandboxes (Cloudflare Tunnel + CF Access)**: route `/kh/v1/*` → `http://magpie.magpie.svc.cluster.local:3517` (no StripPrefix needed; KeyHub strips `/kh` natively)

---

## Local Data Files

KeyHub stores all state inside `<magpieConfigDir>/keyhub/` (`0600` permissions) and never modifies Magpie's own config files:

- `tree.json` — upstream key references, nested groups, and SHA-256 hashed virtual keys
- `ledger.jsonl` — append-only immutable usage & USD spend log
- `settings.json` — `publicUrl` and optional remote connection overrides
- `pricing-cache.json` — cached `/v1/magpie/usage` fallback rates (only used if local `models.json` is unavailable)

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
# 1. Check status & local Magpie discovery
npx magpie-keyhub status

# 2. Initialize a dedicated upstream key in Magpie (optional — or pick any existing key in UI)
npx magpie-keyhub root init --name keyhub

# 3. Create nested project groups with shared budgets & model allowlists
npx magpie-keyhub groups create "Reader" --slug reader --models codex/gpt-6.3-astra --budget 100 --period week
npx magpie-keyhub groups create "prod" --slug reader-prod --parent reader
npx magpie-keyhub groups create "eval" --slug reader-eval --parent reader --budget 20 --period week

# 4. Issue a virtual key (kh_...) and write directly to .env (never prints plaintext secret to stdout)
npx magpie-keyhub keys create reader-k3s --group reader-prod --write-env ~/Code/reader/.env
npx magpie-keyhub keys create bench-1 --group reader-eval --ttl 24h --write-env .env

# 5. Rotate, pause, or resume keys & groups
npx magpie-keyhub keys rotate <key-id>
npx magpie-keyhub groups off reader-eval
npx magpie-keyhub groups on reader-eval

# 6. Run standalone proxy + UI (--lan exposes /v1/* only; /api/* stays 127.0.0.1-only)
npx magpie-keyhub serve --port 3517 --lan
```

---

## Development & Testing

```sh
npm test              # Run unit, Tree/Ledger, Magpie catalog pricing, zero-auth local, proxy & CLI tests
npm run start:mock    # Launch local UI with seeded mock tree
npm run build:pages   # Sync static UI to docs/demo/ for GitHub Pages
```

## License

MIT
