# Datumleaf roadmap

The next release candidate must run offline on Windows from one HTML file. Its [requirements](docs/MCAD-PRD-v1.0.md) cover mechanical parts, automation cells, and process equipment. The [acceptance matrix](tests/formcad-acceptance.json) tracks implementation and test coverage. Check the build report for results on a particular version.

## Before release

1. Build the standalone HTML and run the document, geometry, and browser regressions against the same source revision. Check that saving and reopening preserves geometry, dimensions, and references.
2. Use fresh Chrome and Edge profiles on Windows to open the local file offline. Move the HTML and a saved project to a second Windows machine. Reopen, verify, and save the project there.
3. Run both equipment workflows. [Build the automation cell](docs/G7-AUTOMATION-ACCEPTANCE.md), change the source geometry, and check the updated parts and drawings. For the large assembly, import STEP, edit and replace parts, inspect clearances, and [verify the drawing and BOM](docs/release-evidence-checks.md).
4. Measure representative assemblies with 1,000 and 10,000 instances on the target Windows hardware. Record cold start, memory use, frame times, and selection latency. Complete 20 open and close cycles and 30 minutes of active use. Keep [synthetic benchmarks](docs/FORMCAD-SCALE.md) separate from these results.
5. Run the [release check](docs/FORMCAD-ACCEPTANCE.md#7-正式發布證據檢查) with the final source, HTML, and reports. If a fix changes the build, rerun the affected checks against the final files.

## Scope

The offline edition keeps a separate `.mcad` file for each project. Account management, server automation, and cloud collaboration belong to the upstream [PartMode project](README.upstream.md).

See [supported formats and limitations](docs/FORMCAD-LIMITATIONS.md) before planning an exchange workflow. STEP imports cannot recover the original feature history, mates, or PMI. This release targets geometric inspection and dimensioned drawings. It does not cover CAM, native DWG authoring, simulation, engineering approval, or standards certification for GD&T and PMI.

See [Contributing to Datumleaf](CONTRIBUTING.md) for how to propose and test a change.
