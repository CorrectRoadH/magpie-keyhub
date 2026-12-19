# magpie-keyhub Agent Guide

KeyHub is a static Magpie page and a separately invoked CLI for native Gateway Keys. Read [the page and CLI contract](docs/page-plugin.md) before changing the runtime or snapshot.

## Runtime and data

- Preserve Magpie's page-only classification. Keep `magpie.page.file`, the `magpie-page` keyword and `bin.magpie-keyhub` (`cli/index.mjs` without a leading `./`). Omit `main`, `exports`, host hooks, service declarations and port options.
- The page runs in a sandbox with scripts allowed and network requests blocked. Use Magpie’s bridge for theme changes, reading plugin options and copying text on a click. Use classic scripts, relative assets and Magpie CSS tokens. Keep the Chinese and English labels aligned.
- Only the CLI calls the Magpie gateway. Use Node.js 20+ built-ins and no runtime dependencies. Preserve the native clients' inference path. Keep `caller-keys.json` read-only, keep secrets out of the v3 grouping tree, page data and logs, and never print credentials when `--write-env` is used.
- `lib/tree.mjs` owns group hierarchy, assignments and inherited defaults. `lib/snapshot.mjs` projects display fields and publishes only when explicitly requested. Changes to snapshots must preserve unrelated settings and be verified by reading the saved result.
- Use isolated profiles and test keys for end-to-end checks. Never run destructive CLI tests against a user's profile.

## Verification

Run before committing, then inspect the tarball contents and npm warnings.

```sh
npm test
npm run build:pages
npm publish --dry-run
```

The GitHub Pages demo in `docs/demo/` is generated from the actual plugin assets with a synthetic snapshot. Edit the sources in `page/` and `scripts/build-pages.mjs`. For a real browser check, open the plugin in an isolated Magpie Web instance and verify the sidebar, snapshot display, command preview and clipboard.

## Release and deployment

- Pushing main runs CI and deploys `docs/` through `.github/workflows/pages.yml` to https://correctroadh.github.io/magpie-keyhub/.
- Tags matching `v*` run `.github/workflows/publish.yml` with npm OIDC Trusted Publishing for `CorrectRoadH/magpie-keyhub`, environment `github-keyhub-release`. Keep `id-token: write` and npm 11.5.1 or later. Omit `registry-url` and `NODE_AUTH_TOKEN` so the OIDC exchange works.
- Verify tests and the Pages build and confirm the working tree is clean before tagging. A minor release uses `npm version minor && git push --follow-tags`. Check the workflow runs and the published npm package.
