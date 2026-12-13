# Print-ready drawing PDF

Datumleaf can download a vector PDF or print an ordered drawing set from the exact OpenCascade hidden-line result. Open **Output > PDF / Print**, initialize a drawing set, select each sheet's format, views and scale, then download the PDF or open the browser's native print dialog. A set contains 1–20 sheets and supports ISO A0–A4, ANSI, DIN and custom sizes. The default single-sheet output is A4 landscape.

## Scale policy

The Fit option chooses the largest supported standard scale that fits all selected exact views on each sheet, including the isometric view. Explicit choices are 10:1, 5:1, 2:1, 1:1, 1:2, 1:5, 1:10, 1:20, 1:50, 1:100, 1:200, 1:500, 1:1000, 1:2000, 1:5000 and 1:10000. If even 1:10000 cannot fit, select a larger paper size or fewer views.

If the projection does not fit at the explicit scale, output fails with `DRAWING_SCALE_DOES_NOT_FIT` and reports the available fit boundary. At 1:2, a 100 mm model edge occupies 50 mm on paper and its dimension label retains the 100 mm model value. Select actual size / 100% in the print dialog to preserve the authored physical scale.

## Large drawing limits

The common PDF / print / complete-sheet SVG writer accepts at most 750,000 exact paths and 80 MiB of UTF-8 path data across the requested views. One path remains limited to 1,000,000 bytes. The larger visible/hidden or tangent-edge presentation is counted, including section contours. Serialized vector output is limited to 256 MiB. Exceeding any limit stops output with an error.

## PDF output

The `partmode.drawing-pdf/v1` writer consumes exact `drawing-v5` HLR paths. Straight, cubic, quadratic, reflected, and elliptical-arc SVG path commands are emitted as PDF vector paths. Each page carries its authored physical MediaBox, Helvetica text, hidden-line dash geometry, overall and authored dimensions, selected scale, title block, and assembly BOM and balloon annotations when present. Persistent dimensions and their manufacturing tolerances are reevaluated against the current model. An unresolved reference rejects output with a visible error.

The writer generates a deterministic PDF 1.7 file locally for a fixed drawing result, name, and scale.

Direct PDF download supports the font's WinAnsi character repertoire, including `°`, `×`, `·`, `Ø` and `±`. Unsupported characters such as Chinese are rejected explicitly in that download path. For Chinese or other Unicode text, use **Print**. Browser printing uses the same page geometry with locally available fonts. The browser's **Save as PDF** can embed those fonts. Font coverage and physical printer output depend on the local system.

## Drawing sets

Each page manifest records the [profile, layers, and line fonts](./drawing-standards.md) for its [sheet](./drawing-book.md). Sheets can include [annotations](./drawing-annotations.md), [manufacturing symbols](./drawing-symbols.md), and [tables](./drawing-tables.md).
