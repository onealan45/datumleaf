# Associative external mounting holes

The Sketch reuse panel can project circular hole profiles from another component while editing a part in an assembly. The target sketch stores a source assembly, an occurrence path, the source part/Cut/sketch IDs, and selected circle entity IDs. It does not store copied circle coordinates. Source constraints, dimensions, component placement, and target placement are resolved again for each document operation and exact kernel rebuild.

## User workflow

1. Create the source holes with a first-class constrained sketch and a Cut.
2. Create or select the target part and enter **Edit in assembly**.
3. Open **Sketch reuse → External mounting holes**. Choose the source hole feature and circles, then the target local plane and offset.
4. Choose **Create projection**, then **Cut with sketch**. The resulting Cut remains linked to the selected source circles.
5. Edit the source dimensions or the component placement. The target updates from the current solved source geometry.

**Update link** changes the selected source, circles, or support plane. **Detach link** converts the currently resolved circles into an ordinary editable sketch and removes the external dependency. Undo and Redo use the normal document history.

## Contract and boundaries

The stored extension is `datumleaf.external-hole-projection/v1`. The supported source is a Cut consuming a constrained sketch with directly authored, non-construction circle entities. The circles' centers and radii come from the solver's exact output, including dimension expressions. Each source circle has a deterministic target entity ID, so radius and center changes retain semantic identity.

The source and target planes must be parallel. Their offsets may differ; centers are projected along the target plane normal. Local XY, YZ, and ZX supports, nested occurrence rotations and translations, and explicit occurrence parameter overrides are resolved. Oblique projections require ellipses and are rejected by this circular-hole command. Assembly poses must solve without conflicts or retained last-valid transforms. A pose requiring unavailable exact body-reference evidence is rejected with `EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED`; it is never replaced by a guessed base placement.

Cross-part dependencies form a directed acyclic graph. Reciprocal and self references are rejected before mutation. Missing or replaced occurrences, missing circles, suppressed source occurrences or source hole features, and source holes outside the active feature history invalidate the operation with a specific reference diagnostic. Suppressing a target occurrence remains permitted. Removing or independently importing a linked definition requires detaching the link first.

A projection accepts up to 256 circles. All projections in one project are limited to 25,000 resolved point/circle entities. The normal project and sketch validation limits continue to apply.

The execution copy of a part contains freshly resolved circles and projection evidence. This copy feeds the existing exact constrained-sketch extrusion, topology naming, and feature cache. It is not written back to the authoritative project. Source changes therefore participate in cache signatures without baking coordinates into saved files. Fresh workers reconstruct the same geometry from the saved references.

## Production transaction operations

`sketch.external.create` accepts `id`, `name`, `assemblyId`, `source`, `targetOccurrencePath`, and optional `plane`/`z`. `source` contains `occurrencePath`, `partId`, `featureId`, `sketchId`, and `entityIds`.

`sketch.external.update` accepts `sketchId` and a patch of the same source/support fields. `sketch.external.detach` accepts `sketchId`. All use the existing atomic preview/commit path and the same resolver as the visible UI and kernel.

## Verification

Run `node scripts/formcad-external-hole-test.mjs` after building the headless host. It creates real source and target solids, verifies exact BRep validity, independent analytic volume and centroid oracles, source center/radius changes, two levels of rotated placement, and saved-file reconstruction in a fresh worker followed by another source edit. The same test rejects source deletion/suppression, invalid entity references, direct edits of linked members, oblique projection, replacement, and a reciprocal dependency cycle before the input project changes. It also checks independent geometry after detaching and target suppression.

Run `node scripts/offline-external-hole-smoke.mjs --html dist/Datumleaf.html` for actual UI verification. The fixture uses production transactions to build the source and bracket blank. The browser then creates the projection and Cut through visible controls, edits source parameters, exercises Undo/Redo, rejects an oblique plane without changing the document, downloads a project file, opens it in a fresh offline context, changes the source again, and detaches the link. Browser evidence is separate from kernel evidence; a passing kernel test does not establish a passing browser run.

Both verifiers record their source or HTML hashes and write reports under `reports/external-holes/`. These targeted tests do not replace the complete G7 automation-machine acceptance or T16 representative-scale measurements.
