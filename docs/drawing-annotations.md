# Drawing annotations and reusable blocks

Datumleaf stores annotations in the `partmode.drawing-annotations/v1` extension. Open **Output > PDF / Print** to add, update, or delete notes, manual balloons, revision clouds, reusable block definitions, and block instances on the active sheet.

See [Manufacturing drawing symbols](./drawing-symbols.md) for hole callouts, center marks, centerlines, welds, and surface finishes.

## Authored annotation kinds

- A note stores bounded printable text, a sheet position in millimetres, and a 5 through 24 point text size. Multi-line notes are preserved.
- A manual balloon stores its anchor in the coordinate frame of one exact sheet view, plus a label position in sheet millimetres. Changing sheet layout moves the anchor with its exact view while retaining the authored label position.
- A revision cloud stores a revision label and a bounded sheet rectangle. The vector PDF writer emits a deterministic scalloped boundary and centered revision label.
- A reusable block stores a stable identity, unique name, printable text, width, and height. Each block instance stores its sheet position and scale. A project supports 50 definitions and 500 total authored annotations.

Automatic assembly balloons require current `occt-hlr-exact` occurrence data. Manual balloons use the anchor and label you place.

## Typed operations

- `drawing.annotation.create`
- `drawing.annotation.update`
- `drawing.annotation.delete`
- `drawing.block.create`
- `drawing.block.update`
- `drawing.block.delete`

These operations are atomic. A referenced block cannot be deleted. Deleting a sheet removes its annotations. Saving and reopening preserves IDs and coordinates.

## PDF output

The annotations layer controls notes, manual and automatic balloons, revision clouds, reusable blocks, and title text. Hiding the layer or disabling printing suppresses all of them.

`npm run smoke:drawing-annotations` checks PDF output, view anchors, edits, layer visibility, persistence, controls, invalid references, and out-of-bounds placement.
