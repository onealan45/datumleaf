# Drawing GD&T reference records

Datumleaf stores datum symbols, feature-control frames, and tolerance stacks in the `partmode.drawing-annotations/v1` graph. Open **Output > PDF / Print > GD&T and tolerance stacks** to manage the records used by the transaction API and PDF writer.

## Datums and feature-control frames

A datum symbol stores its sheet, exact view, one selected persistent face, edge, or vertex reference, a 1 to 3 letter identifier, and its sheet label position. Identifiers exclude I, O, and Q and must be unique on a sheet.

A feature-control frame stores one topology reference, one of 12 geometric characteristics, a positive tolerance in millimetres, and a label position. It can specify a diameter zone and up to three ordered datums on the same sheet. Material conditions include regardless of feature size, maximum material, and least material. Remove references to a datum before deleting it.

The `drawing-v5` worker provides current `partmode.drawing-topology-evidence/v1` records for exact bodies. Datum and frame resolution requires document-hash-bound `occt-hlr-exact` evidence and exactly one current topology match for the stored body, kind, and kernel-owned persistent name. The current three-dimensional representative point is projected through the selected exact view. Missing bodies, missing or ambiguous topology names, missing datum records, and stale drawing data stop output. There is no proximity, signature, or traversal-order fallback.

The PDF writer emits vector datum leaders and boxed identifiers plus boxed feature-control-frame cells. The page manifest retains the exact reference, current three-dimensional point, projection frame, document hash, authored characteristic, tolerance, material condition, and resolved datum identifiers.

## Tolerance stacks

A tolerance stack stores 2 to 50 terms. Each term has a label, nominal millimetre value, non-negative plus and minus tolerances, and a positive or negative contribution direction. Resolution publishes nominal, worst-case minimum and maximum, worst-case plus and minus, and root-sum-square values. PDF output renders the authored terms and calculated results in a bounded vector table. A table that does not fit at its specified position stops output.

## Limits

The controls use ASME Y14.5 terminology. They do not certify drawings or manufactured parts. Unsupported features include composite frames, projected tolerance zones, datum targets, movable datum modifiers, statistical distributions beyond RSS, automatic model-based tolerance analysis, and standards checks.

## Verification

`npm run smoke:drawing-gdt` checks datums A and B, a 0.1 mm diameter position tolerance at maximum material condition, and a three-term stack. Expected results include a 90 mm nominal value, 89.75 to 90.35 mm worst-case limits, and a 0.229128785 mm RSS value. The test checks the PDF, manifest, record edits, and reopening.
