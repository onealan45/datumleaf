# Topology-associative placed dimensions

Datumleaf stores placed dimensions as `associative-dimension` records in the `partmode.drawing-annotations/v1` graph. Open **Output > PDF / Print > Associative placed dimensions**. Choose projected, horizontal, or vertical distance, select a drawing view, and position the label.

Select two persistently named faces, edges, or vertices. Each reference stores the body ID, topology kind, and kernel name. Display hashes cannot identify a subshape.

## Exact resolution

The `drawing-v5` worker publishes `partmode.drawing-topology-evidence/v1` evidence for each visible exact part body. The evidence includes current one-to-one persistent names, exact representative points, separate topology-signature snapshots, and named and total topology counts. Face references measure from the exact face center, edge references from the exact curve midpoint, and vertex references from the exact OCCT point.

Assembly dimensions identify a particular placed body using its complete occurrence ID followed by `:` and its body ID. Two instances of the same part therefore remain distinct. The worker transforms the referenced body's exact shape and persistent names using OCCT transform history, then publishes its actual world-space points and placement matrix. Only bodies explicitly referenced by drawing annotations require this additional topology evidence. Moving an instance updates the measured points while preserving both references.

PDF generation requires current `occt-hlr-exact` evidence whose document hash matches the project. Both stored names must resolve exactly once on their owning current bodies. Their current three-dimensional points are projected through the selected exact view frame, then the chosen projected distance is evaluated. The controlled dimensions layer renders extension lines, a dimension line, arrowheads, and the resolved millimetre value. The page manifest retains the references, current 3D points, exact frame, resolved value, and document hash.

Missing or suppressed bodies, duplicate references, missing or ambiguous names, absent exact topology evidence, a collapsed projection, and stale drawing revisions stop output. There is no proximity, display-hash, geometry-signature, or traversal-order fallback.

## Dimensional tolerances

The controls and typed operations accept the following tolerances in millimetres. Paper scale does not change them.

| Kind | Persisted data | Example at a 150 mm nominal size |
| --- | --- | --- |
| None | `null` or `{ "kind": "none" }` | `150 mm` |
| Symmetric | `{ "kind": "symmetric", "plusMinusMm": 0.2 }` | `150 ±0.2 mm` |
| Limits | `{ "kind": "limits", "lowerDeviationMm": -0.1, "upperDeviationMm": 0.3 }` | `150.3 / 149.9 mm`, upper then lower |
| Unilateral, positive | `{ "kind": "unilateral", "direction": "plus", "amountMm": 0.4 }` | `150 +0.4/0 mm` |
| Unilateral, negative | `{ "kind": "unilateral", "direction": "minus", "amountMm": 0.4 }` | `150 0/-0.4 mm` |

Limits are stored as deviations from the current exact nominal size. A model edit recomputes both actual limits instead of leaving stale absolute limits. The resolved page manifest retains the nominal size, lower and upper limits, tolerance form, units, and original persistent references. Non-numeric values, non-finite values, negative symmetric or unilateral amounts, and reversed limits are rejected. The system stores up to nine decimal places in millimetres, including values such as `0.0005 mm`. These controls do not certify a GD&T standard or determine a manufacturing process capability.

## Limits

Linear dimensions connect two projected face, edge, or vertex points in ordinary part and assembly views. Unsupported types include radius, diameter, angle, ordinate, arc length, chain, baseline, and dual units. Derived views and automatic layout are unsupported.

## Verification

- `npm run smoke:drawing-associative-dimensions` checks creation, editing, deletion, and reopening. Raising a plate from 20 to 30 mm and adding an M6 hole must preserve both vertex names and update the projected dimension.
- `node scripts/formcad-drawing-t12-core.mjs` checks two occurrences of one plate, a 100 to 150 mm width change, 30-degree rotation, BOM changes, tolerances, paper sizes, persistence, and stale references.
- `node scripts/formcad-drawing-t12.mjs --channel chrome` tests the offline controls and reopens the saved project in a fresh browser context. PyMuPDF checks the downloaded text and the 50 and 75 mm vectors at 1:2. Set `FORMCAD_PDF_PYTHON` to the interpreter with PyMuPDF installed.
