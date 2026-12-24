# KeyHub page and service contract

KeyHub adds and manages native Magpie Gateway Keys from a page in Magpie. The
sandboxed page of a plugin has no network and no key administration API, so the
plugin runs a small local service, declared as `magpie.page.service`. Inference
never passes through it. Clients keep calling Magpie with their native keys, and
keep working when KeyHub is stopped or removed.

```text
Magpie window -> page/ (boot, redirects its frame) -> KeyHub service on 127.0.0.1
                                                        |- keyhub/tree.json (groups)
CLI ------------------ lib/operations.mjs --------------|- Magpie admin API (keys, usage)
```

## Ownership

- Magpie owns keys, secrets, limits and usage. KeyHub reads `caller-keys.json` to
  find an Admin Gateway Key and never writes it.
- `keyhub/tree.json` (v3) owns groups, assignments and templates. A template
  applies when a key is created. Editing it leaves existing keys unchanged.
- `lib/operations.mjs` holds every operation. The CLI and the service call the
  same functions. Only ordinary keys can be changed: admin, read-only, browser,
  memory and library keys are neither listed nor accepted.

## Service lifecycle

- `index.mjs` is the host entry. Importing it has no side effects. Magpie calls
  `server()`, which listens on 127.0.0.1 at the `port` option, 3517 by default.
- On a reload Magpie may keep the previous host for up to ten minutes while it
  finishes its calls. The port is then busy. The new instance retries in the
  background and never fails or delays the plugin host. Until it takes over, the
  previous instance answers with the same data.
- Magpie Web proxies the service under the page's token. No port is exposed to
  other computers.

## Trust boundary

- Whoever can open the page can manage ordinary Gateway Keys. Magpie's own sign-in
  protects Magpie Web. On a desktop, local processes can reach the service, as they
  can reach Magpie's gateway.
- Every API request needs the token of this run, which is only in the service's
  HTML. That document has no CORS header, so another site's frame cannot read it.
  The `Host` header must be the loopback address, against DNS rebinding.
- The Admin Gateway Key stays in the service. A new or rotated secret is in one
  response only. It is never stored by KeyHub, listed or logged.

## API

Paths are relative to the service root. Bodies and answers are JSON, and errors
are `{ "error": "..." }`.

| Request | Result |
| --- | --- |
| `GET api/state` | groups with own and effective templates, keys with settings and limit use, `canManage`, `publicUrl` |
| `GET api/usage?period=today\|7d\|30d\|all` | calls, tokens and cost by key ID |
| `GET api/models` | model IDs a key can be held to |
| `POST api/<action>` | `key-create`, `key-update`, `key-enable`, `key-rotate`, `key-remove`, `group-create`, `group-update`, `group-enable`, `group-remove` |

Updates carry only changed fields. An empty list, `null` budget or `0` clears a
setting. A key with a limit the form cannot express (several limits, a custom
cycle, or one scoped to models or an account) shows it read-only, and the service
refuses to overwrite it.

Without an Admin Gateway Key the page lists local keys, lets groups be edited and
explains how to enable management.

## History

0.4 was a static page showing a snapshot published by `sync`, with a command
builder. The data went stale and nothing could be changed from the page. 0.5
replaces both. The tree format is unchanged and needs no migration. A leftover
`keyhubSnapshot` plugin option is ignored.
