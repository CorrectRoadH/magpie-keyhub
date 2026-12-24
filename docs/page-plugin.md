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
  applies when a key is created. Editing it leaves existing keys unchanged until
  it is applied to them. The service and the CLI take turns through
  `tree.json.lock`, held for one change. A lock older than ten seconds is from a
  process that died and is taken over.
- An assignment can outlive its key when the key is deleted in Magpie. The page
  counts these and removes them on request, never by itself.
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
| `GET api/state` | groups with own and effective templates, keys with settings and limit use, `orphans`, `canManage`, `publicUrl` |
| `GET api/usage?period=today\|7d\|30d\|all` | calls, tokens and cost by key ID |
| `GET api/key-usage?id=&period=` | trend, models and last call of one key. Magpie scans its log for this, which can take seconds, so the page asks only for an open key and the service keeps the answer for a minute |
| `GET api/models` | models, accounts and account windows a key can be held to |
| `POST api/<action>` | `key-create`, `key-update`, `key-enable`, `key-rotate`, `key-remove`, `group-create`, `group-update`, `group-enable`, `group-remove`, `assignments-prune` |
| `POST api/keys-move`, `keys-enable`, `keys-remove` | takes `ids`, answers `{ done, failed }`. One failure does not stop the rest |
| `POST api/template-preview`, `template-apply` | what a group's template would change on its keys, then the write |

Updates carry only changed fields. An empty list, `null` budget or `0` clears a
setting.

A key has up to five limits. `key-update` sends the full `limits` list, where
`from` is the position a limit had, plus `baseLimits`, the list that was shown. If
the key's limits differ from it by then, the service answers 409. Limits are
written by position, so an unchanged one keeps what it has counted. A monthly
reset set in Magpie is kept, but not editable here.

`template-apply` takes the previewed changes back and skips a key whose changes are
no longer the same. Settings the template leaves empty stay as they are, aliases are
merged, and the budget replaces plain daily, weekly or monthly limits and keeps the
others. Keys in a subgroup follow that subgroup's effective template.

Without an Admin Gateway Key the page lists local keys, lets groups be edited and
explains how to enable management.

## Page layout

The header shows inventory counts and creation actions. The tree shows calls,
tokens and spend for the selected period across all keys. Search and filters
only narrow the rows. Collapsing groups changes visibility for this page session
and preserves selection. Search and filters expand matching branches temporarily.
Hover changes color only. The editor keeps save and cancel together, separate
from operations on existing keys. On small screens the editor takes the full
viewport. All layout and disclosure state stays in the page.

## History

0.6 adds batches, applying templates, several limits per key, accounts and usage by
key. The tree format is unchanged.

0.4 was a static page showing a snapshot published by `sync`, with a command
builder. The data went stale and nothing could be changed from the page. 0.5
replaces both. The tree format is unchanged and needs no migration. A leftover
`keyhubSnapshot` plugin option is ignored.
