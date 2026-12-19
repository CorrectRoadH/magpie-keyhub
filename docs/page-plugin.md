# KeyHub as a Magpie page

The plugin must load even when all local service ports are occupied. Installing,
opening or reloading its page must never start a process, reserve a port, read
the filesystem or contact a gateway on behalf of the page.

## Ownership and compatibility

- Magpie serves `page/index.html`, the local stylesheet, classic script and the
  built-in `_magpie/bridge.js`. The package has a CLI bin but no main, exports,
  hooks, service or requested reads. Magpie v0.1.6651 identifies this as
  [page only](https://github.com/yetone/magpie/blob/v0.1.6651/internal/plugin/page.go#L138).
  Its [sandbox](https://github.com/yetone/magpie/blob/v0.1.6651/internal/gui/pluginpage.go#L251)
  prevents direct network calls. The built-in bridge has no key administration API.
- The CLI alone reads the existing v3 tree, settings and local Magpie credentials.
  Group IDs, inheritance and key assignments retain their meaning. No migration,
  background refresh, changes to client URLs or new credential stores.
  Magpie remains responsible for the keys and inference.
- Remove the service, redirect page, server-only client code, mock service and
  duplicate demo backend. The old `serve` command and HTTP routes go away.
  The page previews POSIX shell commands for creating keys and managing groups.
  Only a user running a reviewed command changes keys or grouping. Command
  arguments are quoted, never executed or populated with a credential.

## Showing the tree without a daemon

The CLI can explicitly publish a read-only snapshot through Magpie's own
`magpie plugin options magpie-keyhub` interface. Only the plugin's own empty
options or a previous KeyHub snapshot may be replaced. Preserve unrecognized
options by refusing the update. The page only reads options and displays a
timestamp. Reloading the view reads the last snapshot and never implies a live
query. Without a snapshot, the command builder still works.

The versioned snapshot contains an export time, usage period, group IDs,
names, hierarchy and template summaries, ordinary key IDs, names, membership,
enabled state and optional aggregate usage. Allowlist fields. Omit secrets,
credential fragments, administrative keys, notes, account details, connection
settings and raw API responses. Names and usage are visible to people with
access to the plugin page. Failed usage reads must be distinguishable from
zero spend. Only the CLI's tree and Magpie are authoritative. Never use a
snapshot to restore data, execute operations or overwrite the tree.

## Acceptance

Check the npm tarball and launch the actual page in an isolated Magpie Web
profile. Verify the page-only disclosure, clipboard and theme bridge, command
execution against a test gateway, usage, legacy tree compatibility, no new
listener, and no secret in the snapshot, demo or page. Updating the plugin
must leave existing tree bytes and real gateway keys untouched.

## Decision

Use the page-only manifest and an explicit CLI sync. A sync is a one-time
publication of display data to the current Magpie profile. It starts no
resident process and is never triggered by opening the plugin or by a timer.
Keep the existing tree format. Removing the old server is a minor-version
change while the package is pre-1.0.
