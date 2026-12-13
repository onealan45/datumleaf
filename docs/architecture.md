# Datumleaf architecture

The [single-file editor](user-guide.md) runs in a browser. It loads its
interface, geometry kernel, and license notices from `Datumleaf.html`.
The editable project lives in a separate `.mcad` file. No account or server
is required.

## Offline build

`npm run build:offline` produces `dist/Datumleaf.html` and
`dist/offline-build.json`. The manifest records the input files, build
transformations, and SHA-256 hashes.

- `scripts/build-offline.mjs` bundles the scripts and styles from `src/page.html`.
  It embeds the worker and OpenCascade WebAssembly module, then sets
  `connect-src 'none'` in the page's content security policy.
- `src/static/offline-assets.js` compiles the embedded module and passes it to
  workers created from the embedded source.
- `src/static/formcad-ui.js` sets the offline controls and Traditional Chinese
  labels. `src/static/studio.js` coordinates editing, recovery, and export.

## Project and geometry

```mermaid
flowchart LR
  U["Editor"] --> D["Schema-5 project"]
  A["Add-in command"] --> C["Typed transaction"]
  C --> D
  D --> F["Saved .mcad file"]
  D --> R["Effective document"]
  R --> K["Kernel worker"]
  K --> B["OpenCascade B-rep"]
  B --> E["Inspection and export"]
  B --> M["Display mesh"]
```

`src/static/studio-project-v5.js` defines the project. The runtime in
`src/static/studio-v5-runtime-document.js` prepares the effective document for
the active configuration. A saved project retains its editable definitions,
imported resources, and extensions. Browser recovery depends on local storage
and can disappear when you clear browser data.

`src/static/studio-kernel.worker.js` runs rebuilds, validation, inspection,
import, and export off the UI thread. It uses replicad and OpenCascade.
`src/static/studio-brep-evidence.js` records exact geometry results.
The viewport can still show a preview or the last successful rebuild after an
edit fails. Check the applied revision and exact result before relying on an
inspection or export.

The [add-in API](addin-api.md) submits typed operations against an expected
revision. [Project versions and review](pdm-workflow.md) use the same
transaction checks and store records inside the project.

## Optional service

The repository also builds a web service. `Datumleaf.html` does not start
the service or connect to its hosted agent relay.

- `src/server.ts` handles HTTP requests, accounts, and the MCP endpoint.
- `src/mcp.ts` routes commands to `src/relay-hub.ts` for a browser session or
  `src/headless-sessions.ts` for a server session.
- `src/headless/agent-host.ts` uses the same kernel worker and
  `src/static/studio-agent-service.js` as the browser. The command service
  validates operations, prepares previews, and rejects stale commits.

Browser sessions require approval in the signed-in tab. A server session
requires an edit key with a headless grant. The server stores committed
headless projects under the account. See the [agent workflow](help/agents.md)
for permissions, retention, and exports.

## Checks

`npm run build` and `npm run build:offline` both clear `.build` and `dist`.
Use `npm run build:offline` for the single-file editor. Run the relevant
checks after building.

| Area | Commands |
| --- | --- |
| Single-file editor | `npm run test:offline` |
| Documents and geometry | `npm run test:cad`, `npm run smoke:brep-evidence`, `npm run smoke:topology-hash` |
| Assembly and exchange | `npm run smoke:assembly-runtime`, `npm run smoke:step-determinism` |
| Add-ins and project versions | `npm run smoke:addin-api`, `npm run smoke:pdm` |
| Service, relay, and headless sessions | `npm run smoke:http`, `npm run smoke:mcp`, `npm run smoke:cloud`, `npm run smoke:headless-mcp` |
