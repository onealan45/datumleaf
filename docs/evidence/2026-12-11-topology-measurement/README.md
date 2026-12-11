# Topology reference repair and exact measurement UI evidence

These are focused Windows Chrome observations while the completion branch is being developed. They are retained as raw before/after evidence, not as final release approval. Final Chrome and Edge gates must rerun against the released HTML and current verifier fingerprints.

## T03 topology lifecycle

`topology-before.json` records the original failure: one stored, ambiguous signature was expanded into two picked edges when reopening the fillet editor. It must remain a failed report.

`topology-after.json` records six successful checks on the real offline file: radius-only editing, adding/removing holes while retaining the original fillet, save and fresh-context reopening, explicit ambiguity diagnostics, refusing the ambiguous stored reference, and repairing it through real viewport clicks. The ambiguous editor starts with zero picked edges; actual clicks change the count from one to two to one before the named repair is committed.

The repaired reference is checked with the native BREP, persistent names and the analytic solid volume. The verifier does not accept a display-only preview or arbitrary first-match fallback.

## F11 measurement UI

`measurement-after.json` records all nine authored measurement types through their visible form: coordinates, point distance, edge length, radius, diameter, face angle, wall thickness, bounding box and minimum clearance. It includes real material assignment, exact mass/area/volume/centroid checks, upstream parameter updates, invalid-reference refusal, and fresh-context save/reopen for both parts and assemblies. Part parameters are edited in their owning part instead of creating a project-level shadow.

All checks use a Windows Chrome 159.0.8154.58 offline `file:` context. Both passing reports used HTML SHA-256 `169623ca70a4c3c5c8dd8a6b3eb6d83f3fe6340d274d62b499ea55789fe3865f`. There were no page/console errors or HTTP requests. Subsequent UI refinements and the new native definition pool are not covered by this HTML.

The bounding-box comparison permits 0.000001 mm because OCCT reports its geometric tolerance padding on both bounds; other numeric measurement comparisons retain 0.0000001 mm tolerance. Source and fixture hashes are embedded in each report.

| Raw report | SHA-256 |
| --- | --- |
| `topology-before.json` | `4dbcba5b88bb871646156c2bcb0ca6ee76695336d70cd0a83070d084a6294432` |
| `topology-after.json` | `6c14066b270ad3d32592107b9792a90fb8e6f6dbee20b97bc8e47267c35caf2a` |
| `measurement-after.json` | `d660fdb15fec08612626fa04e56f2e714bc955b4ed22b7bad8bf6d68d382aae8` |
