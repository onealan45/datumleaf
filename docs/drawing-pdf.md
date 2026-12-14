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

Choose **Searchable PDF** to download a drawing with Traditional Chinese labels. The browser uses installed Noto Sans or Serif TC, Source Han Sans or Serif TC, Noto Sans CJK TC or Noto Sans HK. Open **Local font for searchable PDF** to choose a TTF or OTF licensed for subset embedding. The selection stays in memory until you reset it or close the app. The input rejects restricted, no-subsetting and bitmap-only fonts. A font's embedding flags cannot establish your right to redistribute a document. Check the license of any custom font you choose.

The writer retains exact vector geometry and Helvetica for WinAnsi text. It traces missing Helvetica glyphs from locally rendered contours at 160 pixels per em, embeds only the used outlines as PDF Type 3 paths and maps them back to Unicode with ToUnicode. A built-in blank width probe detects missing characters. No local font file travels with the project. The writer supports up to 4,096 distinct supplementary glyphs in the Basic Multilingual Plane. The diameter sign ⌀ uses a geometric symbol. This path does not shape complex scripts. If a required character is unavailable, choose a different font or use **Print**.

**PDF (WinAnsi)** retains the strict legacy behavior. Characters outside WinAnsi stop the download. **Print** uses browser fonts and the same sheet geometry. Choose **Save as PDF** at actual size or 100% scale for the browser fallback.

## Automatic layout

Initialize the drawing set. Choose **Go to…** and **Scale and layout**. Enable automatic arrangement. Select the labels and tables to keep at their authored coordinates, then choose **Apply sheet**. Refresh the preview. The same layout is used for PDF, SVG, DXF and print. Disable automatic arrangement and apply again to restore authored coordinates.

The solver reserves the title block, revision clouds and locked positions. It fits tables, the aligned view group, dimensions, labels, leaders and automatic balloons into the remaining area. BOM and table cells wrap long values. Only **Fit** may try a smaller standard scale. A conflict names the blocked items and stops output. Unlock an item, assign a larger sheet or smaller scale, or add another sheet and place fewer items on each. The solver is deterministic and conservative. It may refuse a layout that could fit with manual adjustment. Review detailed geometry and leader routing before releasing a drawing.

## Drawing sets

Each page manifest records the [profile, layers, and line fonts](./drawing-standards.md) for its [sheet](./drawing-book.md). Sheets can include [annotations](./drawing-annotations.md), [manufacturing symbols](./drawing-symbols.md), and [tables](./drawing-tables.md).
