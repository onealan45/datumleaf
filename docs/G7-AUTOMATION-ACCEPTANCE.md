# G7 A: cumulative automation-machine acceptance

This acceptance implements PRD §9 case A in one saved project. The project starts
with an empty part. Every stage applies production atomic CAD commands to the
previous stage; no finished equipment template replaces the project midway.

## Model

The fictional handling cell contains 10 part definitions, 18 leaf occurrences,
and 32 exact bodies. The frame is a multi-body structural part with 15 generic
40 × 40 mm T-slot members and 16 miter treatments. Its solid-center nominal
section has area 1,096 mm². The other components are a work deck, a folded
enclosure, two guide rails sharing one definition, a moving carriage and
locating fixture, a mounting pad, a hole-linked sensor bracket, a cylinder,
a sensor, and eight occurrences of one ISO 4017 M6×12 screw definition.

The slider follows the Y axis over a −100 to +100 mm stroke. Four bracket holes
reference the source mounting pad by occurrence path, Cut feature, sketch,
and circle IDs. The saved bracket contains references rather than copied hole
coordinates. The source hole pitch changes from 60 to 64 mm and the radius from
3.5 to 4 mm after the bracket and screws exist. Both exact hole locations and
hole volume are checked. The hole rows are 36 mm apart so the enlarged holes
and screw heads retain clearance from the upright wall.

Catalog equipment is a declared generic installation model. This fixture makes
no manufacturer, manufacturing, or machine-safety certification claim.

## Reproduce

Build the current sources with the normal repository build. Run the document
command boundary check and the actual production worker chain:

```sh
node scripts/formcad-component-import-test.mjs
node scripts/formcad-g7-automation-kernel.mjs reports/g7-automation/kernel.json
```

After building the offline HTML, run each supported Windows browser separately:

```sh
node scripts/offline-g7-automation.mjs --channel chrome --html dist/Datumleaf.html --report reports/g7-automation/chrome/report.json
node scripts/offline-g7-automation.mjs --channel msedge --html dist/Datumleaf.html --report reports/g7-automation/edge/report.json
```

The browser driver requires Playwright and the existing independent PyMuPDF
inspection helper. `FORMCAD_PDF_PYTHON` can select its Python executable. The
generated HTML is opened through `file:` in a new, offline browser context.
Reports bind the HTML, verifier, fixture, and local module dependencies by
SHA-256 and record the actual browser channel, executable, version, user agent,
platform, errors, and attempted HTTP requests.

## Coverage and evidence

| Stage | Production path | Required observations |
| --- | --- | --- |
| Blank → frame | Parameter, path, structural member and miter commands | 15 valid exact bodies; per-member volume from section area and effective length |
| Deck and cover | In-assembly part creation, profile, base flange and edge flanges | 17 valid exact bodies; two opposed folded walls |
| Rails and carriage | Saved-part import, linked occurrence, extrudes and through holes | 20 bodies; exact plate/fixture/pin volume |
| Catalog fasteners | Configuration-controlled standard part and nested module | Four shared screws inside the moving subassembly |
| Mounting pad and bracket | Constrained sketch, in-context external hole projection, Cut | Four persistent references; actual named cylindrical BRep faces at the expected centers and radii |
| Bracket bolts, cylinder, sensor | Definition reuse, datum-based mates and saved-part import | 32 bodies; eight screws in total |
| Slider | Slider mate plus limit-distance mate | One remaining carriage DOF; limits −100 and +100 mm |
| Source change | Browser parameter inputs | Updated exact cylinder axes and analytic cut volume; actual Undo and Redo |
| Part drawing | Part active, drawing book and model-linked dimension | Four exact views; A3 at 1:2; downloaded PDF retains 6 mm model dimension and a 50 mm vector for a 100 mm model edge |
| Total assembly | Assembly active, drawing/BOM output | Four exact views; assembly BOM agrees with definitions and occurrences |
| Travel and fault injection | Visible Move/rotate fields and exact query API | Five discrete poses have zero overlap; requests outside the interval fail before mutation; a deliberately misplaced sensor creates the independently expected overlap |
| BOM and save | Visible BOM property form, CSV and project download | 18 included occurrences; shared screw quantity 8; edited bracket PN appears in CSV and final assembly PDF |
| Reopen | Close old context, open downloaded project in a new offline context | Canonical equality, unchanged BOM, 32 fresh valid bodies, and a further source edit rebuilding the bracket |

The deliberate sensor/carriage collision has volume
`π × (6² × 45 + 2² × 5) = 1,640π mm³`. The browser restores the clean project
with the visible Undo control, verifies canonical equality, and runs the exact
interference inspection again. Five sampled poses are recorded explicitly; the
test does not label them continuous swept-volume collision proof.

Model authoring uses the application's public `cad_preview` and `cad_commit`
protocol. Every preview must report valid exact geometry and every commit must
settle. Browser interactions use real inputs, tree selection, pointer-driven
camera motion, commands, downloads, and fresh context creation. The report
identifies these methods separately.

## Drawing scope

The current drawing book renders its active document. The driver exports the
bracket detail while the bracket is active, then activates the assembly and
exports its drawing. The saved book contains the assembly sheet. It does not
claim that different sheets have independent model bindings.

The test model uses Latin drawing names to exercise the portable vector PDF
download path. Unicode drawing names and actual browser printing are covered
by the separate offline output acceptance.

## Atomic saved-part insertion

`component.import` exposes the existing saved-part importer through the command
protocol. It copies and remaps the source part with its configurations, local
parameters and referenced resources, then inserts its occurrence in the active
assembly. These changes form one atomic transaction. Rejection of the source,
units, part ID, occurrence ID, or destination leaves the original source and
destination unchanged. The existing visible saved-part import remains the same
production path.

## Result interpretation

Only a completed report with `ok: true` is a pass for that recorded artifact and
environment. A native run does not establish a browser pass. A report from an
earlier HTML or core cannot certify the final release. T16 scale and sustained
interaction acceptance are separate; this 32-body equipment case does not
stand in for those measurements.
