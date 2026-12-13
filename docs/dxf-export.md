# DXF R12 geometry export and sketch import

Datumleaf uses `partmode.dxf/v1` in `src/static/studio-drawing-dxf.js` for ASCII
DXF R12 (`AC1009`) geometry in millimetres. If a drawing set exists,
**Output > DXF** and `drawing-dxf` export the [active sheet as R2013](./drawing-dxf.md)
with its scale, annotations, and tables.

| Operation | Entry point | Result |
| --- | --- | --- |
| Drawing without a drawing set | **Output > DXF** or `drawing-dxf` | `createStudioDrawingDxf` exports three orthographic projections. |
| Sketch export | `sketch-dxf` with `sketchFeatureId` | `createStudioSketchDxf` exports one solved sketch. |
| [Flat pattern](./sheet-metal.md#flat-pattern) | `flat-dxf` with `flatFeatureId` | The sketch writer exports the developed outline. |
| Sketch import | **Open** a `.dxf`, call `sketch.importDxf`, or import format `dxf` | `importStudioSketchDxf` adds one constrained sketch to the active part. |

Exports require `artifact.export-drawing`. Sketch import requires `project.edit`.
The importer rejects R13 and later, including complete R2013 drawing sheets.
DWG import and export are unsupported.

## File contract

- ASCII DXF with LF newlines, one trailing newline, no user-controlled text.
- Leading `999` comments declare the schema, content kind, millimetre units,
  the active spline policy, and (for sheets) the documented per-view offsets.
- `HEADER` carries `$ACADVER`, `$INSBASE`, and exact `$EXTMIN`/`$EXTMAX`
  drawing extents. Extents for arcs use the conservative full-circle box.
- `TABLES` declares `CONTINUOUS` and `DASHED` linetypes plus only the layers
  actually used.
- Entities are `LINE`, `ARC`, `CIRCLE`, and optional `LWPOLYLINE`.
  Coordinates are millimetres rounded deterministically at 1e-6 mm. Arcs are
  DXF-conventional counterclockwise start/end angles in degrees.
- Output limits are 20,000 entities and 8 MiB. Drawing input accepts up to
  100,000 exact paths and 16 MiB of path text.

## Drawing sheet mapping

The writer requires a successful `drawing-v5` result with
`occt-hlr-exact` evidence and exactly the four standard views (front, top,
right, iso), then emits the three orthographic views. R12 cannot represent the elliptical arcs
in an isometric projection.

The writer restores the model y-axis and preserves 1:1 scale. In third-angle
projection, the front view stays at its original coordinates. The top view sits
20 mm above it and the right view sits 20 mm to its right. The `999` comments
record the offsets. Visible layers use `PM-FRONT`, `PM-TOP`, and `PM-RIGHT`
with color 7 and `CONTINUOUS`. Corresponding `-HIDDEN` layers use color 8 and `DASHED`.

Circular edges become `ARC` entities. The writer treats a large arc with a
chord of at most 0.001 mm as a full `CIRCLE`.

## Sketch profile mapping

The writer calls `solveSketch`. Solved lines, circles, and arcs become `LINE`,
`CIRCLE`, and `ARC` on `PM-SKETCH`. The writer converts clockwise arcs to
counterclockwise angles and omits construction geometry and free points.
Empty sketches, unsolved sketches, and noncircular arcs stop export.

## Spline policy

The default `fail` policy rejects quadratic and cubic Bezier spans and sketch
splines with `DXF_UNSUPPORTED_CURVE`. Both policies reject elliptical edges.

`tessellate-v1` converts Bezier spans to polylines with 32 uniform parameter
steps per span. For sketch splines it uses `sampleSplineThrough`, the solver's
Catmull-Rom sampler, at 16 steps per segment. Closed splines produce closed
polylines. This option emits `LWPOLYLINE`, an extension to strict R12.

## Sketch import mapping

`importStudioSketchDxf` accepts `LINE`, `ARC`, `CIRCLE`, and straight
`LWPOLYLINE` entities. The importer merges coincident endpoints within
0.0001 mm into one sketch point. Arc and circle centers stay independent.
It adds no inferred constraints and checks the result with `solveSketch`.

| Error | Cause |
| --- | --- |
| `DXF_IMPORT_UNSUPPORTED_ENTITY` | Any other entity, including `POLYLINE`, `SPLINE`, `ELLIPSE`, `INSERT`, or `TEXT`. |
| `DXF_IMPORT_UNSUPPORTED_CURVE` | A polyline contains a bulge arc. |
| `DXF_IMPORT_UNSUPPORTED_VERSION` | Binary input or a declared `$ACADVER` other than `AC1009`. |
| `DXF_IMPORT_UNSUPPORTED_UNITS` | `$INSUNITS` specifies a value other than 4. An absent header implies millimetres. |
| `DXF_IMPORT_INVALID` | Malformed or incomplete pairs, unsupported or repeated scalar codes, invalid numbers, nonplanar or degenerate geometry, or content after `EOF`. |
| `DXF_IMPORT_LIMIT_EXCEEDED` | More than 8 MiB of text, 5,000 entities, or 4,096 vertices per polyline. |
| `DXF_IMPORT_UNSOLVED` | The solve fails or moves points beyond the 0.0001 mm tolerance. |

**Open** uses `sketch.importDxf`, also available through `cad_commit`.
The chunked `dxf` import edits the active project. The `project` and `step`
formats replace it and require `project.replace`.

## Verification

`npm run smoke:drawing-dxf` runs `scripts/studio-drawing-dxf-smoke.ts` after
compilation. An independent parser checks projection and sketch geometry,
arc direction, extents, and repeatable output. The test round-trips a sketch,
imports and extrudes a rectangle with a circular hole, and checks the resulting
volume. It also checks tolerance limits, invalid inputs, and file selection in Chrome.
