# Sheet metal

Datumleaf stores four sheet metal operations as schema-5 `sheet-metal-flange`
features with `partmode.sheet-metal/v1` recipes. OpenCascade builds exact solids.

- **Base flange** extrudes a closed polyline sketch on a datum plane by the sheet
  thickness. The recipe stores thickness, neutral-axis K-factor, and default bend radius.
- **Edge flange** bends one straight base edge through 1 to 179 degrees. The bend
  spans radii `R` to `R + t` and joins a straight wall of the specified length.
  Both extend over the full edge after any corner reliefs.
- **Corner relief** cuts a rectangle or quarter circle through the sheet at a
  perpendicular base corner.
- **Flat pattern** creates a read-only solid from the developed outline, including
  the flanges and reliefs.

## Bend allowance and bend tables

The bend allowance along the neutral fiber is computed exactly as

```text
bendAllowance = (bendRadius + kFactor * thickness) * angleInRadians
```

Use `angleInRadians = bendAngleDegrees * pi / 180`. An omitted angle defaults
to 90 degrees. Edge flange angles must be finite and within 1 to 179 degrees.
The base flange has no bend-angle field.

Changing the base thickness recomputes all dependent bend allowances and relief
sizes. Changing a bend angle updates its allowance and the flat pattern. Both
document validation and the worker reject a stored allowance that differs from
the formula.

A part can store one table in `part.extensions.sheetMetalBendTable`. It contains
1 to 64 rows of `{ thickness, bendRadius, kFactor }` sorted by thickness and then
bend radius. Each pair must be unique.

- `sheetMetal.bendTable.set` sorts the rows, resolves every flange K-factor,
  and recomputes allowances.
- While a table exists, creation and edits require an exact `(thickness, bendRadius)`
  match. Literal K-factors, missing rows, and mismatched stored factors are invalid.
- `sheetMetal.bendTable.delete` removes the table and retains the resolved
  factors as literals.

## Corner relief

Adjacent edge flanges require a relief at their shared corner. The cut runs
immediately after the base flange and shortens both bend edges so the two
flanges can meet without overlapping. You cannot delete the relief while both
flanges depend on it.

The relief size is stored and validated as exactly

```text
reliefSize = baseBendRadius + thickness
```

Use the base flange's default bend radius. A rectangular relief removes
`reliefSize^2 * thickness`. A circular relief removes
`(pi/4) * reliefSize^2 * thickness`. Each perpendicular corner accepts one
relief, which must leave part of each adjacent segment intact. A cut that removes
an incorrect volume produces no geometry.

## Flat pattern

The flat pattern stores only its base association. Each rebuild derives a closed
outline in the base plane from the current profile, flanges, and reliefs. Each
flanged segment extends outward by `bendAllowance + flangeLength` over its
relief-shortened length. Each relieved corner keeps its square or quarter-arc
cutout facing the developed gap.

```text
flatArea = profileArea + sum(effectiveLength * developedLength) - sum(reliefArea)
```

Only the display name is editable. Other features cannot use the flat body as a
target, tool, or source. Deleting it also deletes the flat-pattern feature. To
add a flange, delete the flat pattern first and recreate it last.

`studioSheetMetalFlatPatternSketch` converts the outline to fixed points,
lines, and relief arcs. The `flat-dxf` export uses the [R12 sketch writer](./dxf-export.md)
with `flatFeatureId` and requires `artifact.export-drawing`.

The offline **展開／避讓** dialog exports that outline together with bend
references through `createFlatPatternWithBendLines`. `FC-BEND-UP` and
`FC-BEND-DOWN` contain the neutral-axis center lines. `FC-BEND-TANGENT`
contains the two limits of each developed bend region. The center is at
half the bend allowance. The base outline is the inside tangent boundary,
and flange length is the straight leg after the bend. The drawing therefore
does not interpret an outside overall dimension as a straight flange leg.

## Create and edit features

Create a datum plane and a closed polyline profile sketch. Choose
**3D Tools > Sheet metal** to create the base flange. For an edge flange,
select a base flange, one profile segment, and the up or down side.
The feature stores the persistent edge, sheet-face, and attachment-face names
derived from the base feature. The worker resolves them by name and derives
the bend frame from the adjacent faces. The attachment face must remain a
rectangle with the current edge length and sheet thickness.

Use `sheetMetal.flange.create`, `sheetMetal.flange.update`,
`sheetMetal.flange.delete`, `sheetMetal.cornerRelief.create`, and
`sheetMetal.flatPattern.create` to edit sheet metal features. Generic update and
configuration commands reject them. Kind, profile, base association, segment,
side, corner, and style are fixed. Reliefs and flat patterns allow name edits only.

Before deleting a base flange, remove its dependent flanges, reliefs, and flat
patterns. Deleting a body removes its sheet metal history. The offline
**展開／避讓** dialog supports relief creation, flat patterns, folded and flat
display, and DXF downloads. Create the base, reliefs, edge flanges, and flat
pattern in that order. Bend tables require typed operations.

Each result must be one valid solid with a canonical B-rep, unique names for
all faces, edges, and vertices, and no topology diagnostics. A volume mismatch
stops the rebuild.

| Operation | Expected volume or change |
| --- | --- |
| Base flange | `profileArea * thickness` |
| Edge flange | Add `(angleInRadians/2) * ((R + t)^2 - R^2) + flangeLength * t` per unit of current edge length. |
| Corner relief | Subtract the [relief volume](#corner-relief). |
| Flat pattern | `flatArea * thickness` |

## Limits

The following operations are unsupported.

- Miter flanges, hems, jogs, tabs, partial-width flanges, and flanges attached to other flange walls
- Closed corners, sketched bends, non-perpendicular reliefs, and per-flange relief sizing
- Gauge tables, bend-table interpolation, and unit conversion during lookup
- Associative flat-pattern views on drawing sheets, export scaling, kerf, and nesting
- Solid conversion, rip, unfold, fold, forming tools, louvers, and lances

The calculations do not certify manufacturing suitability or standards compliance.

## Verification

Run `npm run build:offline` to build the host and offline page. This includes `npm run build`.

```text
npm run smoke:sheet-metal
npm run smoke:sheet-metal-flat
npm run test:sheetmetal
node scripts/offline-sheetmetal-ui-smoke.mjs --channel chrome
node scripts/offline-sheetmetal-ui-smoke.mjs --channel msedge
```

`smoke:sheet-metal` checks bend allowance, relief size, bend tables, edits,
reopening, invalid recipes, volume, topology, and repeatability across workers.
`smoke:sheet-metal-flat` checks the read-only flat pattern, developed lengths,
volume, and independently parsed `partmode.dxf/v1` outlines. `test:sheetmetal`
checks bend-line coordinates, bends at 1, 45, 120, and 179 degrees, thickness
changes, invalid angles, and reopening.

The browser tests cover flange edits, Undo and Redo, invalid-angle rejection,
flat-pattern creation, DXF download and parsing, and offline reopening. Reports
identify the tested HTML and verifier by SHA-256.
