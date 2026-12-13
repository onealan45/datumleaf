# Topology-associative placed dimensions

Datumleaf stores user-placed drawing dimensions as persistent `associative-dimension` records in the project-owned `partmode.drawing-annotations/v1` graph. Open **Output > PDF / Print > Associative placed dimensions** to capture exactly two selected model subshapes, choose projected distance, horizontal distance, or vertical distance, select an exact drawing view, and set the dimension label position.

The visible capture action accepts persistently named faces, edges, and vertices. Each stored reference contains the owning body ID, exact topology kind, and the kernel-owned persistent name. It never stores a display hash as semantic identity.

## Exact resolution

The production `drawing-v5` worker publishes bounded `partmode.drawing-topology-evidence/v1` evidence for each visible exact part body. The evidence includes current one-to-one persistent names, exact representative points, separate topology-signature snapshots, and named and total topology counts. Face references measure from the exact face center, edge references from the exact curve midpoint, and vertex references from the exact OCCT point.

Assembly dimensions identify a particular placed body using its complete occurrence ID followed by `:` and its body ID. Two instances of the same part therefore remain distinct. The worker transforms the referenced body's exact shape and persistent names using OCCT transform history, then publishes its actual world-space points and placement matrix. Only bodies explicitly referenced by drawing annotations require this additional topology evidence. Changing an instance's placement changes the measured points; it does not select a nearby subshape or a different instance.

PDF generation requires current `occt-hlr-exact` evidence whose document hash matches the project. Both stored names must resolve exactly once on their owning current bodies. Their current three-dimensional points are projected through the selected exact view frame, then the chosen projected distance is evaluated. The controlled dimensions layer renders extension lines, a dimension line, arrowheads, and the resolved millimetre value. The page manifest retains the references, current 3D points, exact frame, resolved value, and document hash.

Missing or suppressed bodies, duplicate references, missing or ambiguous names, absent exact topology evidence, a collapsed projection, and stale drawing revisions fail closed. There is no proximity, display-hash, geometry-signature, or traversal-order fallback.

## Dimensional tolerances

The visible dimension controls and typed annotation operations accept the following manufacturing tolerances. All values are millimetres and remain independent of the paper scale.

| Kind | Persisted data | Example at a 150 mm nominal size |
| --- | --- | --- |
| None | `null` or `{ "kind": "none" }` | `150 mm` |
| Symmetric | `{ "kind": "symmetric", "plusMinusMm": 0.2 }` | `150 ±0.2 mm` |
| Limits | `{ "kind": "limits", "lowerDeviationMm": -0.1, "upperDeviationMm": 0.3 }` | `150.3 / 149.9 mm`, upper then lower |
| Unilateral, positive | `{ "kind": "unilateral", "direction": "plus", "amountMm": 0.4 }` | `150 +0.4/0 mm` |
| Unilateral, negative | `{ "kind": "unilateral", "direction": "minus", "amountMm": 0.4 }` | `150 0/-0.4 mm` |

Limits are stored as deviations from the current exact nominal size. A model edit recomputes both actual limits instead of leaving stale absolute limits. The resolved page manifest retains the nominal size, lower and upper limits, tolerance form, units, and original persistent references. Non-numeric values, non-finite values, negative symmetric or unilateral amounts, and reversed limits are rejected. Small values such as `0.0005 mm` are retained; the canonical numeric precision is nine decimal places in millimetres. These controls do not certify a GD&T standard or determine a manufacturing process capability.

## Acceptance boundary

`smoke:drawing-associative-dimensions` discovers two exact named corner vertices on a 40 by 30 by 20 mm plate, captures and persists them, and proves typed create/update/delete plus canonical save/reopen. A typed history edit raises the plate from 20 to 30 mm and adds an exact M6 through hole. Exact topology changes from 6 faces, 12 edges, and 8 vertices to 7 faces, 15 edges, and 10 vertices while every subshape remains named. The two stored vertex names still resolve one-to-one, their front-view endpoint moves from -20 to -30 mm, and the placed dimension updates from 20 to 30 mm in deterministic PDF bytes and manifest evidence.

`node scripts/formcad-drawing-t12-core.mjs` exercises two instances of one plate in a real assembly. It preserves the same native vertex names while changing the width from 100 to 150 mm, updates the BOM name, part number and quantity, and verifies a 30-degree occurrence rotation using exact placed points. It also checks every tolerance form, small tolerance values, A0–A4 PDF page sizes, canonical persistence and explicit stale-reference rejection.

`node scripts/formcad-drawing-t12.mjs --channel chrome` runs the corresponding `file://` workflow through visible application controls with network disabled. It downloads actual PDFs before and after the edit, saves and reopens the project in a fresh browser context, and uses independent PyMuPDF readback to check text and 50/75 mm paper vectors at 1:2. Set `FORMCAD_PDF_PYTHON` to a Python interpreter with PyMuPDF installed. Reports identify the exact HTML, verifier, browser and downloaded file hashes; a failed run is not acceptance evidence.

Linear projected distances between two exact face, edge, or vertex reference points are supported in ordinary part and assembly views. Radius, diameter, angle, ordinate, arc-length, chained/baseline and dual-unit dimensions remain outside this implementation. Dimensions on derived views, automatic layout and standards certification are also not claimed.
