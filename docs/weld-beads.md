# Modeled weld beads

Datumleaf stores each `weld-bead` feature in `partmode.weld-bead/v1`.
OpenCascade creates a separate solid from two `partmode.structural-member/v1`
bodies. The supported weld is a continuous, straight, equal-leg fillet at 90 degrees.

## Create and edit a weld bead

Choose **3D Tools > Weld bead** after selecting one named planar face and one
named straight edge on each of two distinct structural-member bodies. Capture
the four selections, then author an equal leg size and optional process label.

The feature persists both member identities, both created-body identities, and
both face/edge pairs as canonical topology references. Its result body has a
stable identity. You can edit the name, leg size, and process.
Support associations are fixed. Delete and recreate the bead to choose different supports.

A support member or body cannot be deleted while a bead depends on it. A bead
referenced by a drawing weld table cannot be deleted until that table is
removed. Use the weld bead commands to change the feature or body.

## Geometry checks

Before publishing geometry, the worker requires both selected edges to remain
incident to their selected exact planar faces, to resolve to the same endpoint
pair and positive length, and to lie on perpendicular support planes. The two
source solids must touch without volumetric overlap. Both bead toes must remain
inside the bounded support faces.

The accepted result is one triangular-prism solid with 5 faces, 9 edges, and 6
vertices. Its exact volume must equal `0.5 × leg size² × current seam length`.
The bead must contact both source bodies without being embedded in either one,
and every face, edge, and vertex must retain a unique persistent name. Exact
intersection checks use private B-rep operands so evidence gathering cannot
mutate the cached source members.

Missing or ambiguous topology, a curved or detached seam, non-perpendicular
supports, overlapping sources, out-of-bounds toes, invalid dimensions, stale UI
previews, and tampered recipes fail without publishing bead geometry.

Unsupported welds include intermittent or multi-segment beads,
curved seams, unequal-leg, convex, or concave profiles, groove, plug, or slot
welds, and assembly welds. The tool does not infer joints, simulate processes,
or certify standards compliance or manufacturing suitability.

## Weld tables

An associative drawing weld table references 1 through 100 weld-bead feature
identities. During PDF generation it requires current document-hash-bound exact
drawing evidence, resolves both persisted support edges from exact topology,
recomputes their shared seam length, and verifies the current bead body's exact
volume against the fillet formula. Its rows contain item, bead name, type, size,
current length, authored process label, and modeled volume. A copied authored
total, stale worker result, or missing source stops output.

## Verification

After `npm run build`, run both checks.

```text
npm run smoke:weld-beads
npm run smoke:weld-beads-ui
```

The worker test checks bead edits, reopening, document hashes, support changes,
fresh-worker output, weld rows, PDF output with Poppler, and invalid inputs.
The Chrome test covers support selection, creation, editing, cancellation,
deletion, and tables.
