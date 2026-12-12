# Part measurement and parameter scope

An independent service probe found that a saved Part measurement was present
in `studioV5Measurements()` but absent from `project.tree`; `entity.detail`
returned `MISSING_REFERENCE`. The same probe found that a scoped Part parameter
update changed the correct value while its preview's `parameterDiffs` stayed
empty. `service-scope-before.json` records those observations.

Part measurements now join the canonical entity map and project tree, with
their Part parent. The visible UI's entity-existence check accepts measurements
owned by either active document kind. Parameter preview diffs include explicit
`partId` for Part parameters and retain the previous unscoped project format.

`scripts/measurement-entity-scope.test.mjs` and
`scripts/measurement-command.test.mjs` pass all six tests. They verify
Part/assembly queryability, the correct tree parent, active-owner update and
delete, scoped before/after preview values, unchanged same-name project
parameters, immutable previews, persistent spherical-face command references,
and rejection of the wrong reference geometry or owner.

## Spherical measurements from actual geometry

The shared Radius and Diameter choices previously excluded a sphere even
though the native evaluator supports spherical faces. The metadata now permits
the existing exact capability. `spherical-report.json` records a production
BREP import and actual native-kernel verification of the 12.3456789 mm sphere:

| Check | Radius | Diameter |
| --- | ---: | ---: |
| Imported Part | 12.3456789 mm | 24.6913578 mm |
| Saved project, fresh worker reopen | 12.3456789 mm | 24.6913578 mm |
| Translated assembly occurrence | 12.3456789 mm | 24.6913578 mm |

The evaluator resolves the current persistent spherical face. Deliberately
forged saved signature radius/center values are ignored. All three cases pass
the original 1e-7 mm scalar tolerance. The exact one-solid volume is
7,881.947554728406 mm³ and agrees with the analytic sphere formula to 1e-7 mm³.
The report records fixture, kernel and driver hashes; the fixture's generation
procedure is in `tests/fixtures/measurement-sphere.md`.

Reproduction after building the headless host:

```sh
node --test scripts/measurement-entity-scope.test.mjs scripts/measurement-command.test.mjs
node scripts/formcad-spherical-measurement.mjs
```

This is focused scope and exact-kernel evidence. It does not replace final
offline browser acceptance or the complete PRD gate.
