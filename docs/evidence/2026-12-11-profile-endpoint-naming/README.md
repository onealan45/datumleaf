# F03 / T03 exact profile endpoint naming

The original Extend acceptance fixture uses a real semicircle, made from one arc and its diameter line. Extending the arc preserves its authored endpoint IDs and adds explicit coincidence between `end` and `corner`. Before this repair, its exact 4 mm extrusion was rejected because the two vertical edges shared the same named adjacent faces:

`E(Farc-extrude:side:boundary|Farc-extrude:side:extend-arc)`

`extend-before.json` is the actual failing run, reproduced by this reviewer before editing. It records `TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX` for two exact edges, ambiguous vertices at both caps, and two unnamed edges. The kernel published no accepted semicircle body. The original 26 sketch checks passed before this native failure.

## Repair and ownership

The geometry builder was already producing the intended closed arc profile. Its naming adapter discarded the solved sketch's authored point IDs and coincidence relations, so face incidence alone could not distinguish the two vertical edges.

The worker now carries that existing creation provenance to `creationNamesForSweep`. The naming module groups explicitly coincident point IDs, sorts only those IDs, and predicts each complete swept segment from its authored point and extrusion extent. It accepts a name only when that segment matches exactly one native edge incident to both already named faces. Both native endpoint vertices must match the expected segment, every source must be used once, and the resulting edge table must cover the exact shape. Names contain authored IDs; they contain no coordinate ordering, traversal index, display hash, or guessed suffix.

Successful tables use the existing owned `explicitEdgeTable` API, including its exact membership and uniqueness validation, checkpoint capture, propagation and disposal. Temporary native wrappers are disposed on success, refusal and exception. The generic incidence derivation and its ambiguity refusal are unchanged. Existing face names and unambiguous edge names are unchanged. No worker pool code was changed.

The two new names in the original fixture are the existing incidence name followed by:

- `:point:arc-profile/a`
- `:point:arc-profile/corner+end`

## Executed checks

| Actual command | Outcome |
| --- | --- |
| `node scripts/formcad-sketch-extend.mjs reports/native-pool-review/arc-naming-before/report.json` | Exit 1 before repair; exact naming ambiguity reproduced |
| `node scripts/formcad-sketch-extend.mjs reports/native-pool-review/arc-naming-after/report.json` | Exit 0; all 28 checks, both exact solids and fresh-worker reopening |
| `node scripts/formcad-profile-endpoint-naming.mjs reports/native-pool-review/profile-endpoint-naming/report.json` | Exit 0; eight actual native rebuild cases and eight check groups |
| `node .build/scripts/topology-hash-hardening-smoke.js` | Exit 0; exact identities under forced hash collision, generic suffix refusal, box and fillet |
| `node scripts/formcad-topology-lifecycle.mjs reports/native-pool-review/topology-lifecycle-after/report.json` | Exit 0; seven native cases, upstream holes and dimensions, fresh reopening, no signature fallback, ambiguity refusal |
| Syntax checks for both changed product files and the new verifier; `git diff --check` | Exit 0 |

The endpoint regression checks all four faces, six edges and four vertices have unique persistent names. It also verifies the physical position of each named vertical edge and its two endpoint vertices, so a mere unchanged set of swapped names cannot pass.

The original radius 10 mm, height 4 mm semicircle has volume `200π = 628.3185307179589 mm³` in the actual result. With radius 15 mm and height 7 mm, the result is `2474.004214701962 mm³`, matching `787.5π`. Both surface areas are checked against independent analytic formulas. Each result is a valid single solid with no topology diagnostics.

The verifier then checks:

- Original names through radius and height changes, a 180° rotation that reverses the spatial order of the endpoints, reversed entity/constraint arrays, and a cached unchanged rebuild.
- Three transitively coincident original point IDs; reversing coincidence order and relation direction preserves their names.
- An actual saved `.mcad` read into a newly created native worker; canonical document hash, complete names and BREP bytes match the corresponding saved case.
- The accepted BREP read separately through OCCT, with native BREP validity and analytic volume checked again.
- Missing provenance, missing coincidence, and false endpoint coordinates still leave the two ambiguous edges unnamed and produce `TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX`.
- The exact naming result under an injected native `HashCode` collision in which every shape returns 7.

`endpoint-regression.json`, both BREP files and `semicircle.mcad` are copied from the real run without modification. `extend-after.json` and `topology-lifecycle.json` preserve their raw reports. `verification.json` records the separate hash-hardening output. `manifest.json` binds these artifacts and the product/verifier source hashes. The new kernel test is registered for F03 and T03 in the acceptance matrix.

## Scope and limits

This is local production-worker and exact OCCT evidence for the original arc extrusion defect and its persistent endpoint identities. The separate BREP reader uses the same OCCT build; it is not a different CAD engine. Reordering the profile can change BREP serialization order, so byte identity is required for the unchanged cached case and saved/fresh-worker reopen, while reordered cases require exact geometry, semantic names and physical name-to-endpoint correspondence.

No build or Windows browser was launched for this repair while the Windows performance run was exclusive. The earlier `9326…` HTML predates this repair and cannot certify it. Windows Chrome/Edge evidence belongs to the subsequent fully rebuilt artifact and the actual Extend UI gate. No T16, GPU, large-assembly, or cross-machine performance claim is made here.

The applied pstack methods were **Fix Root Causes**, which kept the correction at the lost creation-provenance boundary, and **Prove It Works**, which required the same failing native fixture, analytic geometry, identity assertions and saved fresh-worker reopen before freezing the source.
