# Imported model dimensions

Datumleaf stores each imported driving dimension as a `model-dimension` record in the `partmode.drawing-annotations/v1` graph. The operations are `drawing.annotation.create`, `drawing.annotation.update`, and `drawing.annotation.delete`.

Open **Output > PDF / Print > Imported model dimensions** to select the active sheet, an exact view, a persistent feature ID, the driving field, two projection endpoints, and a sheet label position.

## Supported model sources

- `h` imports the depth of an unsuppressed Extrude or bounded Cut. Through All cuts do not expose a finite driving depth and are rejected.
- `r` imports the radius of an unsuppressed Fillet or Chamfer.
- `t` imports the thickness of an unsuppressed Shell.

The record preserves the authored number or expression. PDF resolution evaluates that expression with the same safe parameter, units, functions, comparison, and arithmetic grammar used by the production kernel. Project and part parameters retain the same shadowing and cyclic-reference behavior. A parameter edit therefore changes the displayed value without replacing the imported-dimension record.

The same symmetric, upper/lower limit and unilateral [dimensional tolerance controls](./drawing-associative-dimensions.md#dimensional-tolerances) are available for these imported model dimensions. Deviations are stored in millimetres and resolved against the current evaluated feature dimension. The label shows the nominal value or limits. Without tolerances it also includes the feature name and field description. The manifest retains the feature ID.

## Exact evidence and output

Resolution requires a successful current `drawing-v5` result with `occt-hlr-exact` evidence. The document hash must match the project being printed, the selected exact view must still exist, and both authored endpoints must remain inside its projection bounds. The deterministic PDF writer draws extension lines, a dimension line, arrowheads, and the resolved feature name, semantic field, value, and millimetre unit through the controlled dimensions layer.

Each resolved PDF manifest record retains the persistent feature and field, authored expression, resolved value and unit, exact view frame, and current document hash. Missing, suppressed, incompatible, non-positive, unevaluable, collapsed, out-of-view, non-exact, or stale sources stop output.

## Limits

Both endpoints use coordinates in one projection. For dimensions that follow subshapes, use [Topology-associative placed dimensions](./drawing-associative-dimensions.md). Automatic import, assembly-occurrence feature dimensions, angles, dual units, and standards certification are unsupported.

## Verification

`npm run smoke:drawing-model-dimensions` checks edits, reopening, expression evaluation, controls, PDF output, and invalid sources. Changing `stock` must update the imported plate depth from 20 to 30 mm.
