# Associative external mounting holes

The Sketch reuse panel can project circular hole profiles from another component while editing a part in an assembly. The target sketch stores a source assembly, an occurrence path, the source part/Cut/sketch IDs, and selected circle entity IDs. It does not store copied circle coordinates. Source constraints, dimensions, component placement, and target placement are resolved again for each document operation and exact kernel rebuild.

## Project mounting holes

1. Create the source holes with a constrained sketch and a Cut.
2. Create or select the target part and enter **Edit in assembly**.
3. Open **Sketch reuse > External mounting holes**. Choose the source hole feature and circles, then the target local plane and offset.
4. Choose **Create projection**, then **Cut with sketch**. The resulting Cut remains linked to the selected source circles.
5. Edit the source dimensions or the component placement. The target updates from the current solved source geometry.

**Update link** changes the selected source, circles, or support plane. **Detach link** converts the currently resolved circles into an ordinary editable sketch and removes the external dependency. Undo and Redo use the normal document history.

## Source and placement rules

The stored extension is `datumleaf.external-hole-projection/v1`. The supported source is a Cut consuming a constrained sketch with directly authored, non-construction circle entities. The circles' centers and radii come from the solver's exact output, including dimension expressions. Each source circle has a deterministic target entity ID, so radius and center changes retain semantic identity.

The source and target planes must be parallel. Their offsets may differ. The solver projects centers along the target plane normal. Local XY, YZ, and ZX supports, nested occurrence rotations and translations, and explicit occurrence parameter overrides are resolved. Oblique projections require ellipses and are rejected by this circular-hole command. Assembly poses must solve without conflicts or retained last-valid transforms. If a pose requires unavailable body references, the operation returns `EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED`.

Cross-part dependencies form a directed acyclic graph. Reciprocal and self references are rejected before mutation. Missing or replaced occurrences, missing circles, suppressed source occurrences or source hole features, and source holes outside the active feature history invalidate the operation with a specific reference diagnostic. Suppressing a target occurrence remains permitted. Removing or independently importing a linked definition requires detaching the link first.

A projection accepts up to 256 circles. All projections in one project are limited to 25,000 resolved point/circle entities. The normal project and sketch validation limits continue to apply.

The kernel uses the resolved circles for extrusion, topology naming, and cache signatures. A fresh worker reconstructs the circles from the saved references.

## Typed operations

`sketch.external.create` accepts `id`, `name`, `assemblyId`, `source`, `targetOccurrencePath`, and optional `plane`/`z`. `source` contains `occurrencePath`, `partId`, `featureId`, `sketchId`, and `entityIds`.

`sketch.external.update` accepts `sketchId` and a patch of the same source/support fields. `sketch.external.detach` accepts `sketchId`. The operations share the UI and kernel resolver and support atomic preview and commit.

## Verification

After building the headless host and offline page, run both checks.

```sh
node scripts/formcad-external-hole-test.mjs
node scripts/offline-external-hole-smoke.mjs --html dist/Datumleaf.html
```

The kernel test checks solid validity, volume, centroid, nested rotations, source edits, target suppression, detachment, and reopening in a fresh worker. It rejects broken links, direct edits to linked members, oblique projections, and dependency cycles before changing the project.

The browser test creates the projection and Cut, edits the source, checks Undo and Redo, and rejects an oblique plane. It then reopens the downloaded project offline, edits the source again, and detaches the link. Both reports include source or HTML hashes under `reports/external-holes/`.
