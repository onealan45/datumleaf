# G7 equipment output and T16 evidence checks

These checks strengthen the release evidence contract. They do not mark a
feature, scenario, or release complete. The acceptance matrix, the current
offline HTML, source fingerprints, all required regressions, and all external
gates still have to pass together.

## Actual G7 B output

`scripts/offline-equipment-workflow.mjs` uses the visible SVG and BOM download
controls. A read-only Worker listener records the exact `drawing-result` used
by that download. It does not replace a worker message or generate a substitute
drawing. The report directory contains the downloaded SVG and CSV, the observed
native response, its current sheet layout, and the independent inspection.

The SVG download follows the actual drawing request, with a 90-second inactivity
deadline and a fixed 900-second total deadline. Only a matching, increasing
native progress receipt moves the inactivity deadline. Native failures, kernel
load failures, and explicit output refusals stop the wait immediately. A real
terminal response starts a bounded serialization interval; repeated polling
cannot extend it. The report retains these observed checkpoints and failures.

Large evidence stays outside the browser's document tree. The native result is
transferred in bounded text chunks without splitting Unicode surrogate pairs,
and the downloaded SVG is hashed as a stream. The independent Python reader
returns the actual SVG's sheet metadata and text. The driver does not send the
complete downloaded SVG back through the browser protocol or build a second
browser DOM from it.

The inspector requires Python with `PyMuPDF==1.26.6` and `fonttools==4.61.1`.
It reads the CSV with Python's CSV parser and checks each engineering PN,
integer quantity, and part name against the native fixture plus the changes
actually performed in the workflow. Missing, duplicate, substituted, or
miscounted rows fail.

For SVG, ElementTree reads the actual document and fontTools parses the model
paths independently of the application writer. Every visible and hidden native
path must have a distinct matching delivered path. The comparison uses a total
paper-space tolerance of 0.003 mm. Each independent cubic subdivision reserves
0.00025 mm inside that bound; bidirectional segment coverage checks curves with
different legitimate subdivisions. Matching a 180-degree arc does not require
the two writers to choose the same number of cubic segments. The actual paper
dimensions, complete four-view set, path extents, and physical sheet containment
are also checked. This is a drawing-output tolerance and does not change CAD
geometry, modeling, or native-volume tolerances.

An arc whose start and end are exactly equal has no arc span. The independent
recorder retains that position as a zero-length segment when matching the
writer's serialized commands. Zero-radius arcs keep their line-segment meaning;
ordinary arcs still use fontTools. A degenerate native path consumes a distinct
delivered path at the same paper position. Removing it or moving its anchor
fails. Reports separately count native and serialized zero-extent paths; small
nonzero paths can also collapse under the writer's existing coordinate rounding.

MuPDF then renders the actual SVG and an independent native-path reference at
144 dpi. The expected visible model ink must remain visible, with less than 1%
missing after one raster pixel of alignment allowance. This catches hidden or
white-covered model paths that are present in XML. Geometry metadata or a
rendered title alone cannot satisfy the check.

The release validator opens every linked output file and compares its byte
length and SHA-256 with the independent report. It also binds the actual
inspection file and current inspector/helper sources. A replacement file cannot
inherit an earlier `ok: true` claim.

Run the focused contract tests with:

```sh
node --test scripts/drawing-scale.test.mjs scripts/drawing-output-limits.test.mjs scripts/equipment-download-watch.test.mjs scripts/formcad-release-evidence.test.mjs scripts/g7-workflow-report.test.mjs scripts/representative-scale-report.test.mjs
python scripts/formcad-inspect-equipment-output.test.py
```

The Python unit fixtures are deliberately synthetic rejection controls. They
do not count as native CAD or Windows browser acceptance evidence. A production
G7 report must come from the current single HTML and include all downloaded
files in its report directory.

## T16 measured results and baseline acceptance

The representative browser driver keeps the original rich fixtures, actual
Windows browser interactions, 20 open/clear/reopen cycles, and 30-minute soak.
The evidence validator recomputes each memory sample from unique, measured
browser-process rows, checks that every live process was observed, and applies
the recorded budget to the sum. A false `budgetExceeded: false` flag cannot
override actual over-budget data. Case budgets must match the run's setting.

The full soak requires at least 20 actual process-memory samples spanning at
least 80% of the active interval. Retained-memory trends are recomputed from
those samples and the post-warmup open/clear samples. The assessment records
growth, ordinary-least-squares slope, and three consecutive window means. A
positive slope with increasing window means is unresolved persistent growth;
it cannot become a formal pass merely by remaining below the process budget.

A completed measurement report keeps
`performanceTargetsConfirmed: false` and `certified: false`. The original PRD's
numerical targets are proposals awaiting a reviewed baseline. Full release
acceptance therefore also needs a separate review file in the external-evidence
inventory:

```json
{
  "schema": "formcad.external-evidence/v1",
  "reports": {
    "windows-representative-scale": {
      "path": "reports/representative-scale/report.json",
      "review": "reports/representative-scale/baseline-review.json"
    }
  }
}
```

That review must use `datumleaf.representative-scale-review/v1`, have status
`accepted`, identify the exact raw measurement report with `reportSha256`, and
give a substantive `rationale`. Its `criteria` must state `coldStartMs`,
`selectionP95Ms`, `renderP95Ms`, `maximumPrivateBytes`,
`maximumCycleGrowthBytes`, `maximumCycleSlopeBytesPerCycle`,
`maximumSoakGrowthBytes`, and `maximumSoakSlopeBytesPerMinute`. Times and peak
memory must be positive; retained-growth allowances must be nonnegative.

The validator compares the actual measurements with those criteria. Missing or
stale review, incomplete raw measurements, sustained growth, or failed numerical
criteria reject formal T16 acceptance. The driver does not create an acceptance
review automatically. A review does not relax any of the existing geometry,
fixture, hardware-rendering, duration, interaction, or complete-release gates.
