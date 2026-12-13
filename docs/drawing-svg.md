# Exact drawing SVG

Datumleaf exports SVG locally through **Output > Drawing**. An initialized drawing set exports its active sheet, with the same validated page geometry as PDF and browser print. Open **Output > PDF / Print**, choose the active sheet, and use **Download active sheet SVG** to make this selection explicit. Each SVG contains one sheet. Select another sheet to export it. The filename includes the stable sheet ID.

## Authored drawing sets

The sheet retains its actual paper dimensions, projection, chosen scale, visible line styles, selected standard/named/derived views, automatic dimensions, associative dimensions and tolerances, notes, manual and automatic balloons, assembly BOM, and authored tables. Full, half, and broken-out section hatching uses vector clipping paths, including contour holes. SVG, PDF and browser print share the page-layout and annotation resolver. A missing reference, stale derived view, or explicit scale that does not fit stops the export.

Physical `width` and `height` are millimetres. The `viewBox` uses print points with an explicit page transform, so a 150 mm model dimension at 1:2 occupies 75 mm on paper. SVG text preserves Unicode and manufacturing symbols as UTF-8. The viewer uses installed fonts without fetching external resources. Its metadata records `datumleaf.drawing-sheet-svg/v1`, the active sheet, resolved annotation/table evidence, and the current exact projection evidence.

The saved `.mcad` retains editable drawing associations. The SVG contains visible text and vector geometry. Editing it leaves the model and its references unchanged.

## Generic sheet without a drawing set

If no drawing set has been initialized, the `partmode.drawing-svg/v1` writer creates a 297 by 210 millimetre generic sheet in third-angle projection. The front, top, right, and isometric views share a standard scale. Automatic dimensions show front width, front height, and top depth. Assembly output retains exact-projection BOM rows and automatic balloons. The typed `drawing-svg` export uses the active sheet when a drawing set exists and the generic sheet otherwise.

The writer escapes user-facing text, bounds path payloads to 100,000 paths and 16 MiB of path data, and bounds BOM and balloon payloads to 100 records each. Missing exact evidence, incomplete or duplicated view sets, invalid bounds, empty visible paths, and over-limit payloads stop output.

## Verification

`node scripts/formcad-drawing-svg-core.mjs` reads the SVG with XML and MuPDF. It checks scale after model edits, tolerances, BOM updates, balloons, revision tables, active-sheet selection, Unicode, and stale references. It compares ordinary views with a separately rendered PDF.

MuPDF's SVG reader ignores `clipPath`. `node scripts/formcad-drawing-t12.mjs --channel chrome` renders downloaded full, half, and broken-out section SVGs in the browser to compare the hatching and holes with the PDF. It also checks scale and text on A0 through A4 sheets after reopening the project.
