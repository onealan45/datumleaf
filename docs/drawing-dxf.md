# Drawing-sheet DXF

An initialized drawing set exports its active sheet through **Output > DXF** or **Output > PDF / Print > Download active sheet DXF**. The file includes that sheet's paper size, scale, chosen views, dimensions and tolerances, notes, balloons, BOM, and authored tables. Select another sheet to export it. Each filename includes the stable sheet ID.

## Coordinates and content

Complete sheets use DXF R2013 (`AC1027`), UTF-8 text, and paper millimetres. A 150 mm model dimension at 1:2 has a 75 mm vector in the DXF and a 150 mm dimension label. The output status states the selected sheet and scale. `$INSUNITS=4` identifies millimetres, and the header records the complete physical paper bounds, including ISO A0–A4 and custom sheets.

The exporter consumes the same validated page layout and vector operations as PDF, SVG, and browser print. It uses native `TEXT`, `LINE`, `LWPOLYLINE`, `SPLINE`, and `HATCH` entities. Cubic page curves remain cubic splines. Full, half, and broken-out section hatching retains its actual contour boundaries and holes through normal odd-parity hatch rules. The exporter preserves hidden-line patterns and colours and selects the nearest supported DXF lineweight.

Text stays editable as UTF-8 CAD text, including Chinese, manufacturing symbols, percentages, and literal backslashes. The receiving CAD viewer uses its local Arial-compatible font or fallback. The file does not fetch fonts or other resources. Editable persistent dimensions, source topology references, and model associations remain in the `.mcad` project. The DXF carries the evaluated drawing-sheet text and vectors.

A missing persistent reference, stale exact view, invalid table source, or explicit scale that does not fit prevents the download and produces a visible error. Unsupported vector or clipping operations also fail explicitly. The exporter refuses more than 100,000 entities or 16 MiB rather than truncating the sheet.

## Geometry interchange

Without a drawing set, **Output > DXF** exports front, top, and right projections at 1:1 in model millimetres. This mode, [sketch interchange](./dxf-export.md), and [flat patterns](./sheet-metal.md#flat-pattern) use R12 (`AC1009`). The typed `drawing-dxf` export follows the same selection and records the version, sheet scale, and projection.

Sketch import accepts only the R12 subset. A complete R2013 sheet cannot be imported as a sketch.

## Verification

The core test reads exported files with `ezdxf` 1.4.5. It checks dimensions, tolerances, symbols, balloons, BOM and revision rows, active-sheet selection, Unicode, and section hatches with holes. A 100 to 150 mm edit must change the 1:2 paper vector from 50 to 75 mm. Missing sheets and stale references must stop export.

The browser test downloads PDF, SVG, and DXF for A0 through A4 sheets. It checks the four tolerance forms, BOM values, section views, reopening, stale-reference repair, and output controls at a 640-pixel viewport.

Run the tests with PyMuPDF and the pinned reader dependencies.

```sh
python -m pip install ezdxf==1.4.5 Pillow==11.3.0
npm run build:offline
node scripts/formcad-drawing-dxf-core.mjs
node scripts/formcad-drawing-t12.mjs --channel chrome
```

Set `FORMCAD_PDF_PYTHON` when the independent readers are installed in a different Python environment. The application runs without Python or a network connection.

The inspector checks native units, paper bounds, coordinates, text, splines, and hatches and requires a repair-free audit. It records the local Arial or Liberation Sans font. Page rounding, font metrics, and DXF lineweights can affect raster output. At 72 dpi, the comparison with the PDF allows a one-pixel margin and up to 4% ink difference in either direction. Native coordinates and text are checked separately.

The writer follows Autodesk's published [SPLINE](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-E1F884F8-AA90-4864-A215-3182D47A9C74.htm), [HATCH](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-C6C71CED-CE0F-4184-82A5-07AD6241F15B.htm), [hatch boundary](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-DC5215D6-E73F-4DFF-8BE9-01CA9610FAEE.htm), and [hatch pattern](https://help.autodesk.com/cloudhelp/2016/ENU/AutoCAD-DXF/files/GUID-7C05C0EC-B0FB-4A86-A164-B9E5C6C03990.htm) group-code definitions.
