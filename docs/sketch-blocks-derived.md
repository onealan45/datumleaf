# Sketch blocks and derived sketches

Datumleaf stores block definitions, instances, and derived-sketch links in `partmode.sketch-instances/v1` in schema-5 documents. Modeling features use closed profiles resolved by the constraint solver and OpenCascade.

## Block definitions and instances

A block definition owns constraint-native point, line, circle, arc, or spline members plus its insertion point. Layouts and mechanisms can use open geometry. An instance refers to that shared definition and stores a translation, rotation, positive uniform scale, and optional fixed state. The solver rejects transforms that collapse the frame or solid. Editing a definition updates every linked instance.

Each resolved member has a `bi:` prefix and a length-qualified owner ID so that IDs containing colons stay unambiguous. Internal distance and radius constraints preserve rigidity. A post-solve orientation check rejects reflections. A free planar instance has two translations and one rotation. Ordinary sketch members can constrain block members in the same solve. Fixing an instance fixes its member points.

Placement relations have stable IDs and explicit create, update, and delete operations. Deleting an instance fails while a relation still references it. **Delete instance** removes an unreferenced instance and its geometry. **Explode block** instead resolves the current instance, materializes editable ordinary sketch members at the solved placement, preserves member IDs and coincident connectivity, rewrites relations that targeted its qualified members, and removes the instance link. The original shared definition remains available to other instances.

## Derived sketches

A derived sketch stores a source-sketch ID plus translation and rotation and inherits the source support plane and offset unless the create operation explicitly supplies another support. While linked, it stores no editable member geometry and rejects direct membership changes. Resolution follows the source, transforms its solved members into collision-free `ds:`-qualified members, and solves placement relations against the rigid derived result. Edits to a definition or source sketch update its dependents on the next evaluation. You cannot relink to another source or derive a sketch from a linked derived sketch. Use **Underive** on the intermediate sketch first.

**Underive** converts the solved result into editable sketch geometry, rewrites member relations, and removes the link. A source sketch cannot be deleted while a derived sketch or modeling feature uses it. The solver rejects cycles, missing sources, invalid member references, non-positive scale, and open modeling profiles.

## Exact profiles and limits

Extrude and Cut accept a closed constrained sketch through `sketchId`. They require a persistent input reference, the original XY, YZ, or ZX base plane and exact sketch execution. They cannot substitute an unrelated `onFace` support. Blank and open sketches remain editable. The worker resolves the constraints and passes the exact profile to OpenCascade. A closed spline can also drive an extrusion.

Extruding a semicircle and its diameter creates two edges shared by the same pair of side faces. A linked block preserves the two endpoint IDs, so each edge gets its own persistent name. The equivalent inline profile loses the point IDs during conversion. In that case the worker reports `TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX` and returns no geometry.

Unsupported operations include nested blocks, mirrored or nonuniformly scaled instances, arbitrary surface supports for derived sketches, derived chains, linked Revolve and Pierce relations.

| Limit | Maximum |
| --- | ---: |
| Sketch, instance or definition member ID | 60 characters |
| Solver entities per resolved sketch | 25,000 |
| Constraints per resolved sketch | 100,000 |
| Weighted solver work before allocating the dense Jacobian | 16,000,000 cells |

## Typed operations

The transaction API supports creating, editing, and deleting sketches and block definitions. For instances, it supports creation, placement changes, deletion, and **Explode block**. For derived sketches, it supports creation, placement changes, and **Underive**. Placement relations support creation, replacement, and deletion by stable ID.

The **Sketch reuse** manager can promote an inline Extrude or Cut sketch, capture a block from selected members, place instances, edit relation JSON, and manage derived sketches. The project tree shows the dependencies.

## Edit members

**New sketch**, **Edit sketch members**, and **Edit block members** open the constraint canvas. Editing a linked derived sketch opens its source and preserves the link. Use the pointer tools, dimensions, constraints, fix and unfix, merge, mirror, offset, and trim. **Apply** commits the draft. **Cancel** leaves the document, revision, history, and bodies unchanged.

The editor solves the draft with its block instances, placement relations, derived sketches, pending insertion point, and downstream solids. Linked geometry appears as read-only context. To move a point controlled by a placement relation, edit its dimensions or relations. Pierce is disabled in this mode.

**Apply** is unavailable if the edit opens an Extrude or Cut profile, breaks a dependent relation, or exceeds a solver limit.

## Verification

`npm run smoke:sketch-blocks-derived` checks free and constrained instances, shared-definition edits, source updates, Explode, Underive, transactions, and reopening. The worker verifies B-reps, volume, bounds, persistent names, member IDs, document hashes, and reevaluation after edits.

`npm run smoke:sketch-reuse-ui` checks canvas input, dimension and insertion-point edits, editing through a derived link, cancellation, and invalid edits. Fresh workers recompute solids before and after edits to compare topology, B-reps, bounds, and volume.
