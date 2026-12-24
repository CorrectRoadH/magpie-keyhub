# magpie-keyhub Agent Guide

KeyHub is a Magpie page with a local service, and a CLI, for adding and managing native Gateway Keys. Read [the page and service contract](docs/page-plugin.md) before changing the runtime, the API or the trust boundary.

## Runtime and data

- `page/` is the boot page in Magpie's sandbox. It only redirects its frame to the service. `app/` is the interface, which the service writes into one HTML document. Keep it in classic scripts, with Magpie CSS tokens and aligned Chinese and English labels. Build DOM nodes with text, never HTML strings.
- `index.mjs` is the host entry declared by `main` and `magpie.page.service`. Importing it must do nothing. The service listens on 127.0.0.1 only, and a busy port must never fail or delay Magpie's plugin host. Magpie runs the host on Bun, so run the tests on Bun as well as Node.js.
- `lib/operations.mjs` holds every operation, shared by the service and the CLI. Use built-ins of Node.js 20+ and no runtime dependencies. `lib/tree.mjs` owns group hierarchy, assignments and inherited defaults.
- Never proxy inference. Keep `caller-keys.json` read-only. Return a new secret once, and keep secrets and the Admin Gateway Key out of the tree, state, page and logs. Never print credentials when `--write-env` is used.
- Only ordinary keys may be changed. Edit limits by position against the list that was shown, and write a template to existing keys only as previewed.
- Use isolated profiles and test keys for end-to-end checks. Never run destructive tests against a user's profile.

## Verification

`npm run test:browser` drives the page in Google Chrome, framed and proxied like Magpie Web. It needs `npm install`. The published package has no dependencies.

Run before committing, then inspect the tarball contents and npm warnings.

```sh
npm test
bun test ./test/page.test.mjs
npm run test:browser
npm run build:pages
npm publish --dry-run
```

The GitHub Pages demo in `docs/demo/` is the actual app with the in-memory backend in `scripts/demo-backend.js`. Edit the sources in `app/` and `scripts/`. For a real browser check, install the packed tarball in an isolated Magpie Web instance and verify adding, editing, rotating and deleting a key, the clipboard, and a plugin reload.

## Release and deployment

- Pushing main runs CI and deploys `docs/` through `.github/workflows/pages.yml` to https://correctroadh.github.io/magpie-keyhub/.
- Tags matching `v*` run `.github/workflows/publish.yml` with npm OIDC Trusted Publishing for `CorrectRoadH/magpie-keyhub`, environment `github-keyhub-release`. Keep `id-token: write` and npm 11.5.1 or later. Omit `registry-url` and `NODE_AUTH_TOKEN` so the OIDC exchange works.
- Verify tests and the Pages build and confirm the working tree is clean before tagging. A minor release uses `npm version minor && git push --follow-tags`. Check the workflow runs and the published npm package.
