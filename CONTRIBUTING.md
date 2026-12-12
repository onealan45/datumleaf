# Contributing to Datumleaf

For changes to the project format, architecture, or user workflows, open an issue describing the expected behavior. Keep saved projects compatible. Use public or synthetic models in examples and tests.

## Check a change

1. Install Node.js 22.13 or later and run `npm ci`.
2. Add a regression test that reproduces the problem or demonstrates the new behavior.
3. Run `npm run ci:gate` and the affected `smoke:*` scripts. This gate rebuilds the application and clears `dist/`.
4. Run `node scripts/build-offline.mjs` to package the standalone HTML. For offline changes, run `npm run test:offline` on that file.
5. In the pull request, list the commands you ran, results, and any checks still pending. Include the browser, OS, and HTML SHA-256 for offline tests.

For geometry changes, check the saved document and the exact shape returned by the worker. A viewport screenshot can show a rendering issue but cannot establish dimensions or volume. See the [acceptance tests](docs/FORMCAD-ACCEPTANCE.md) for examples and dependencies.

## Review the diff

- Keep comments that explain ownership, units, topology, safety boundaries, or a design constraint. Remove descriptions that repeat the code.
- Keep credentials, private deployment data, customer files, and restricted standards material out of the repository.
- Analytics and tracking require an explicit product decision and user consent.

By submitting a contribution, you agree that it may be distributed under this
repository's license.
