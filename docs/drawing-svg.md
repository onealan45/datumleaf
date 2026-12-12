# Exact drawing SVG

Datumleaf exports SVG locally through **Output > Drawing SVG**. An initialized drawing set exports its active sheet, with the same validated page geometry as PDF and browser print. Open **Output > PDF / Print**, choose the active sheet, and use **Download active sheet SVG** to make this selection explicit. Each SVG is one standalone sheet; select another sheet to export it. The filename includes the stable sheet ID.

## Authored drawing sets

The sheet retains its actual paper dimensions, projection, chosen scale, visible line styles, selected standard/named/derived views, automatic dimensions, associative dimensions and tolerances, notes, manual and automatic balloons, assembly BOM, and authored tables. Full, half, and broken-out section hatching uses vector clipping paths, including contour holes. SVG, PDF and browser print share the page-layout and annotation resolver; a missing persistent topology reference, stale derived-view result or non-fitting explicit scale fails the export visibly.

Physical `width` and `height` are millimetres. The `viewBox` uses print points with an explicit page transform, so a 150 mm model dimension at 1:2 occupies 75 mm on paper. SVG text preserves Unicode and manufacturing symbols as UTF-8. It does not fetch fonts or other resources; the receiving viewer uses its installed font fallback. Its metadata records `datumleaf.drawing-sheet-svg/v1`, the active sheet, resolved annotation/table evidence, and the current exact projection evidence.

The saved `.mcad` retains editable drawing associations. The exported SVG retains visible text and vector geometry; external edits to the SVG do not modify the CAD model or its persistent references.

## Generic sheet without a drawing set

If no drawing set has been initialized, the existing `partmode.drawing-svg/v1` writer creates a 297 by 210 millimetre generic sheet in third-angle projection. It contains exact front, top, right, and isometric views at one fitting standard scale plus three automatic overall dimensions: front width, front height, and top depth. Assembly output retains exact-projection BOM rows and automatic balloons. The typed `drawing-svg` artifact route uses the same selection: the active authored sheet when a set exists, otherwise this generic sheet.

The writer escapes user-facing text, bounds path payloads to 100,000 paths and 16 MiB of path data, and bounds BOM and balloon payloads to 100 records each. Missing exact evidence, incomplete or duplicated view sets, invalid bounds, empty visible paths, and over-limit payloads fail closed.

## Verification

`scripts/formcad-drawing-svg-core.mjs` generates actual OCCT drawings and independently reads the SVG with XML and MuPDF. It checks 100→150 mm model edits, 50→75 mm paper vectors, tolerances, BOM updates, manual balloons, revision tables, multiple active sheets, Unicode, and stale-reference refusal. Ordinary-sheet raster coverage is compared with independently rendered PDF. `scripts/formcad-drawing-t12.mjs` downloads actual offline UI outputs for A0–A4 and checks the same physical scale and text after fresh-context reopen.

MuPDF's SVG reader ignores `clipPath`, so it cannot certify section hatching. The offline browser test separately renders the actual downloaded full/half/broken-out section SVG in Chrome or Edge, then independently compares those pixels with the PDF. This verifies the delivered clipping and holes instead of accepting XML metadata alone.
