# Associative external mounting holes

The Sketch reuse panel can project circular hole profiles from another component while editing a part in an assembly. The target sketch stores a source assembly, an occurrence path, the source part/Cut/sketch IDs, and selected circle entity IDs. It does not store copied circle coordinates. Source constraints, dimensions, component placement, and target placement are resolved again for each document operation and exact kernel rebuild.

## Project mounting holes

1. Create the source holes with a constrained sketch and a Cut.
2. Create or select the target part and enter **Edit in assembly**.
3. Open **Sketch reuse > External mounting holes**. Choose the source hole feature and circles, then the target local plane and offset.
4. For tilted source planes, enable **Project tilted circles as ellipses**. Choose **Create projection**, then **Cut with sketch**. The resulting Cut remains linked to the selected source circles.
5. Edit the source dimensions or the component placement. The target updates from the current solved source geometry.

**Update link** changes the selected source, circles, projection option or support plane. **Detach link** converts the resolved profiles into an ordinary editable sketch and removes the external dependency. Undo and Redo use the normal document history.

## Source and placement rules

The stored extension is `datumleaf.external-hole-projection/v1`. The supported source is a Cut consuming a constrained sketch with directly authored, non-construction circle entities. The circles' centers and radii come from the solver's exact output, including dimension expressions. Each source circle has a deterministic target entity ID, so radius and center changes retain semantic identity.

The default mode requires parallel planes. The solver projects centers along the target plane normal. With `projectEllipse` enabled, a tilted circle of radius r produces an ellipse with semiaxes r and r × |cos θ|, where θ is the angle between the plane normals. Edge-on projections and degenerate minor radii are rejected. Local XY, YZ, and ZX supports, nested occurrence rotations and translations, and explicit occurrence parameter overrides are resolved. Assembly poses must solve without conflicts or retained last-valid transforms. If a pose requires unavailable body references, the operation returns `EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED`.

Cross-part dependencies form a directed acyclic graph. Reciprocal and self references are rejected before mutation. Missing or replaced occurrences, missing circles, suppressed source occurrences or source hole features, and source holes outside the active feature history invalidate the operation with a specific reference diagnostic. Suppressing a target occurrence remains permitted. Removing or independently importing a linked definition requires detaching the link first.

A projection accepts up to 256 circles. The project limit is 25,000 resolved entities. Each circle reserves two entities by default and four when ellipses are enabled.

The kernel uses the resolved profiles for extrusion, topology naming, and cache signatures. A fresh worker reconstructs the profiles from the saved references.

## Typed operations

`sketch.external.create` accepts `id`, `name`, `assemblyId`, `source`, `targetOccurrencePath`, and optional `plane`, `z` and boolean `projectEllipse`. `source` contains `occurrencePath`, `partId`, `featureId`, `sketchId`, and `entityIds`.

`sketch.external.update` accepts `sketchId` and a patch of the same source/support fields. `sketch.external.detach` accepts `sketchId`. The operations share the UI and kernel resolver and support atomic preview and commit.

## Verification

After building the headless host and offline page, run both checks.

```sh
node scripts/formcad-external-hole-test.mjs
node scripts/offline-external-hole-smoke.mjs --html dist/Datumleaf.html
node scripts/studio-equipment-series-smoke.mjs chrome dist/Datumleaf.html
```

The kernel test checks solid validity, volume, centroid, nested rotations, source edits, target suppression, detachment, and reopening in a fresh worker. It rejects broken links, direct edits to linked members, oblique projections in default mode, and dependency cycles before changing the project. The series test exercises an opt-in 30° projection, linked source movement, edge-on rejection and exact cut volume after reopening.

The browser test creates the projection and Cut, edits the source, checks Undo and Redo, and rejects an oblique plane. It then reopens the downloaded project offline, edits the source again, and detaches the link. Both reports include source or HTML hashes under `reports/external-holes/`.
