# Datumleaf add-in API 1.0

Open **Manage > Add-ins** to load a local JavaScript module. An add-in can register commands that inspect or edit the open schema-5 project. The offline editor exposes the API as `globalThis.PartModeAddins`.

Only load code you trust. The browser runs the module's top-level code at import, before you review permissions. Permissions control access through the CAD API. They do not sandbox JavaScript.

## Module contract

The manager accepts a local `.mjs` or `.js` file of up to 2 MiB. The module must export `manifest` and `activate`.

```js
export const manifest = {
  schema: 'partmode.addin/v1',
  apiVersion: '1.0',
  id: 'com.example.height-tools',
  name: 'Height Tools',
  version: '1.0.0',
  publisher: 'Example CAD',
  description: 'Edits one named parameter.',
  permissions: ['document.read', 'document.write', 'commands.register'],
};

export async function activate(api) {
  const remove = api.commands.register({
    id: 'set-height',
    title: 'Set height',
  }, async ({ parameterId, value }) => api.document.transact({
    label: 'Set height from add-in',
    expectedRevision: api.document.revision(),
    operations: [{
      kind: 'parameter.update',
      input: { parameterId, value },
    }],
  }));

  return () => remove();
}
```

Loading registers the manifest. The manager grants permissions and calls `activate` only when you enable the add-in. Disabling or unregistering the add-in runs its optional cleanup function and removes its commands and document-change listeners.

## Permissions

| Permission | Capability |
| --- | --- |
| `document.read` | Clone the current document, inspect the typed project tree, and subscribe to `document.changed`. |
| `document.write` | Submit 1 to 100 typed atomic CAD operations against an explicit expected revision. |
| `commands.register` | Register namespaced commands such as `com.example.height-tools/set-height`. |

The host rejects unknown or undeclared permissions and clones document data before passing it between the editor and the add-in. A stale `expectedRevision` cancels the entire transaction.

## Methods

- `api.document.revision()` returns the current command revision.
- `api.document.snapshot()` returns a cloned schema-5 document and requires `document.read`.
- `api.document.inspect(query)` runs the typed read-only inspection vocabulary and requires `document.read`.
- `api.document.transact(transaction)` applies an atomic typed transaction and requires `document.write`.
- `api.commands.register(definition, handler)` registers a command under the add-in ID and returns a removal function.
- `api.events.on('document.changed', listener)` subscribes to committed document changes and returns an unsubscribe function.

The public `PartModeAddins` object exposes `register`, `list`, `commands`, and `run`. Use **Manage > Add-ins** to grant permissions, enable, disable, or remove an add-in.
