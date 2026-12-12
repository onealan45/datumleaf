# Print-ready drawing PDF

Datumleaf can download a vector PDF or print an ordered drawing set from the exact OpenCascade hidden-line result. Open **Output > PDF / Print**, initialize a drawing set, select each sheet's format, views and scale, then download the PDF or open the browser's native print dialog. A set contains 1–20 sheets and supports ISO A0–A4, ANSI, DIN and custom sizes. The default single-sheet output is A4 landscape.

## Scale policy

The Fit option chooses the largest supported standard scale that fits all selected exact views on each sheet, including the isometric view. Explicit choices are 10:1, 5:1, 2:1, 1:1, 1:2, 1:5, 1:10, 1:20, 1:50, 1:100, 1:200, 1:500, 1:1000, 1:2000, 1:5000 and 1:10000. If even 1:10000 cannot fit, output rejects the sheet; select a larger paper size or fewer views. Fit never falls back to an oversized, clipped drawing.

An explicit scale is never silently reduced. If the exact projection does not fit the selected sheet at that scale, output fails with `DRAWING_SCALE_DOES_NOT_FIT` and reports the available fit boundary. At 1:2, a 100 mm model edge occupies 50 mm on paper and its dimension label retains the 100 mm model value. Select actual size / 100% in the print dialog to preserve the authored physical scale.

## Large drawing limits

The common PDF / print / complete-sheet SVG writer accepts at most 750,000 exact paths and 80 MiB of UTF-8 path data across the requested views. One path remains limited to 1,000,000 bytes. The larger visible/hidden or tangent-edge presentation is counted, including section contours. Serialized vector output is limited to 256 MiB; exceeding a bound produces an explicit error and does not return a clipped or partial sheet.

A diagnostic replay of 10,000 equipment instances contained 591,346 visible and hidden paths and 59,919,958 path bytes. Its complete four-view A3 SVG was 138,469,168 bytes at 1:1000. That result informed these finite resource limits. It is an output-resource measurement; completion of the native 10,000-instance model and the final Windows workflow are separate acceptance checks.

## PDF evidence boundary

The `partmode.drawing-pdf/v1` writer consumes exact `drawing-v5` HLR paths. Straight, cubic, quadratic, reflected, and elliptical-arc SVG path commands are emitted as PDF vector paths. Each page carries its authored physical MediaBox, Helvetica text, hidden-line dash geometry, overall and authored dimensions, selected scale, title block, and assembly BOM and balloon annotations when present. Persistent dimensions and their manufacturing tolerances are reevaluated against the current model. An unresolved reference rejects output with a visible error.

The writer is deterministic for a fixed drawing result, name, and scale. It validates its source paths and builds a complete PDF 1.7 object table, content stream, cross-reference table, trailer, and producer identity without a remote conversion service.

Direct PDF download supports the font's WinAnsi character repertoire, including `°`, `×`, `·`, `Ø` and `±`. Unsupported characters such as Chinese are rejected explicitly in that download path. Browser printing uses the same validated vector page geometry with the original Unicode text and locally available fonts; its native Save as PDF function can embed those fonts. The two paths therefore have separate text coverage. A PDF readback check verifies serialized pages and text, not a physical printer or installed font coverage on every system.

## Drawing sets

A persisted drawing set can now supply reusable ISO, ANSI, or DIN sheet templates, custom dimensions, ordered multiple sheets, and a standard scale per sheet. Its project-owned drawing-style extension controls semantic layers plus reusable custom line fonts, and the PDF manifest records the resolved profile and exact styles for every page. Project-owned annotations add notes, manual and automatic balloons, revision clouds, reusable blocks, and manufacturing symbols. Project-owned tables add exact-body cut lists, Hole Wizard schedules, and controlled revision records. See [Drawing sets](./drawing-book.md), [Drawing standards](./drawing-standards.md), [Drawing annotations](./drawing-annotations.md), [Manufacturing drawing symbols](./drawing-symbols.md), and [Associative drawing tables](./drawing-tables.md) for the document and output boundaries.

Specialized manufacturing symbols and additional drawing-view types remain separate drawing parity groups.
