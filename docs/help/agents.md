# Agent workflow

These steps require the optional web service. The offline file
`Datumleaf.html` does not connect to the hosted MCP endpoint or pair with a
local agent.

Choose how the agent can access a project before you create a key.

- For a browser project, keep the project open in a signed-in tab. A person
  must approve each connection in that tab. The project and recovery copies
  stay in the browser.
- For a server project, create an edit key with **Allow headless server
  sessions**. The server stores committed documents under your account. The
  agent can reopen them without a browser or per-session approval. You cannot
  add this grant to an existing key.

## Set up hosted MCP

1. Sign in to [Agent access](/account).
2. Create a revocable key with the smallest set of permissions you need.
   Leave **Allow headless server sessions** off for browser projects.
3. Store the key in the agent's secret environment as `PARTMODE_AGENT_KEY`.
   Keep the value out of prompts, URLs, command arguments, and project files.
4. Configure the endpoint with the following command.

```sh
codex mcp add partmode --url https://partmode.com/mcp --bearer-token-env-var PARTMODE_AGENT_KEY
```

Start a new agent session and read `partmode://help/agent-workflow`.
For a compatible integration on the same device, use **Pair local agent**
in the web editor's **Help** dialog.

## Connect to a browser project

1. Open the project in the web editor under the account that owns the key.
2. Call `partmode_list_studios` to identify the tab. This call returns no
   project contents.
3. Call `partmode_connect` for that tab. Request only the required permissions
   and set a commit limit.
4. Wait for the user to approve the visible connection request.

The user can pause or disconnect the session, reject a preview, or revoke
the key. Commands and results pass through the relay over HTTPS. The relay
uses bounded process memory, has no offline queue, and does not provide
end-to-end encryption.

## Open a server project

1. Use an edit key with the headless grant.
2. Call `partmode_headless_open` with a stable `projectId`. Set permissions,
   session duration, and a commit limit. You can also specify a name and units.
3. Use the returned session ID for subsequent calls.

A headless preview runs in the kernel without a visible tab or human approval.
The server stores the project ID, name, revision, full document JSON,
canonical document hash, and timestamps. Another key with the headless grant
on the same account can reopen the project by ID.

A session ends after at most one hour or when the service restarts. Signing
out closes active browser and headless sessions. Revoking a key closes its
headless sessions and prevents further authentication with that key.
The documents survive these actions and remain until account deletion.
Deleting the account removes its server projects and leaves browser copies
on the device.

## Inspect, preview, and commit

1. Read `cad_capabilities` for supported operations, schemas, limits, and
   formats. Use the running service's response if it differs from this guide.
2. Use `cad_inspect` and `cad_query` to check the current revision and geometry.
3. Submit typed operations with `cad_preview`. Review diagnostics and, for
   browser sessions, the visible preview.
4. After any required approval, call `cad_commit` with the returned preview ID
   and matching revision. If the revision changes, inspect and preview again.
5. Check the resulting revision, document hash, and geometry. Use `cad_history`
   for supported history actions.
6. After any exports, call `partmode_disconnect`. Use
   `partmode_session_status` to check a connection.

For mass properties, use `cad_query` with `kind: "geometry.health"`.
To find dependencies, query `entity.dependencies` with an entity
`{ kind, id }`. Choose `direction: "upstream"` for inputs, `"downstream"`
for uses, or `"both"`. Set `transitive: true` to follow multiple levels.
Use `maxDepth`, `relation`, `pageSize`, and `cursor` to limit results.

## Export a project or artifact

- In a browser session, call `cad_artifact` with an advertised format such as
  `drawing-svg`. The `project` format includes the editable document, embedded
  resources, and a `partmode.project-bundle/v1` dependency manifest.
- In a headless session, use `partmode_headless_export_step` for STEP.
  The server rejects `cad_artifact`, `cad_ui`, and `cad_events` in this mode.

## Record an assembly in the web editor

1. Before connecting the agent, choose {{ux-path:templates.exploded-turbofan.existing-editor}}.
2. Connect to the tab. Use `cad_ui` to set presentation and narration to
   `recording`, activate **Service exploded layout**, and fit the model.
3. Use `cad_events` to wait for each rebuild and rendering step to finish.

The **Agent flight recorder** shows redacted tool requests, previews,
commits, kernel results, and rendering events. It omits raw arguments,
project JSON, keys, connection tokens, and private reasoning.

## Troubleshoot a session

- If no studio appears, sign in to the same account and keep the editor tab
  open. If the request is pending, check the connection dialog.
- For `HEADLESS_NOT_GRANTED`, use a browser session or create a new edit key
  with the grant. Existing keys keep their original permission limits.
- For `VISIBLE_STUDIO_REQUIRED`, connect to a browser tab.
- For `HEADLESS_RATE_LIMITED` or `HEADLESS_CAPACITY_EXCEEDED`, wait for the
  reported retry interval or for active work to finish.
- For `HEADLESS_PROJECT_QUOTA_EXCEEDED`, reopen an existing project ID. Each
  account can store 32 headless projects. There is no individual delete tool.
- If a session expires, connect again or reopen the server project.
