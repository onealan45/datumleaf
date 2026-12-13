# Drawing-sheet DXF

An initialized drawing set exports its active sheet through **Output > DXF** or **Output > PDF / Print > Download active sheet DXF**. The file includes that sheet's paper size, scale, chosen views, dimensions and tolerances, notes, balloons, BOM, and authored tables. Select another sheet to export it; each filename includes the stable sheet ID.

## Coordinates and content

Complete sheets use DXF R2013 (`AC1027`), UTF-8 text, and paper millimetres. A 150 mm model dimension at 1:2 has a 75 mm vector in the DXF and a 150 mm dimension label. The output status states the selected sheet and scale. `$INSUNITS=4` identifies millimetres, and the header records the complete physical paper bounds, including ISO A0–A4 and custom sheets.

The exporter consumes the same validated page layout and vector operations as PDF, SVG, and browser print. It uses native `TEXT`, `LINE`, `LWPOLYLINE`, `SPLINE`, and `HATCH` entities. Cubic page curves remain cubic splines. Full, half, and broken-out section hatching retains its actual contour boundaries and holes through normal odd-parity hatch rules. Hidden-line patterns and colours are retained; stroke widths use the nearest supported DXF lineweight.

Text stays editable as UTF-8 CAD text, including Chinese, manufacturing symbols, percentages, and literal backslashes. The receiving CAD viewer uses its local Arial-compatible font or fallback. The file does not fetch fonts or other resources. Editable persistent dimensions, source topology references, and model associations remain in the `.mcad` project; the DXF carries the evaluated drawing-sheet text and vectors.

A missing persistent reference, stale exact view, invalid table source, or explicit scale that does not fit prevents the download and produces a visible error. Unsupported vector or clipping operations also fail explicitly. The exporter refuses more than 100,000 entities or 16 MiB rather than truncating the sheet.

## Existing geometry interchange

When no drawing set exists, **Output > DXF** retains the existing R12 (`AC1009`) front/top/right projection export in model millimetres at 1:1. The sketch and flat-pattern DXF routes retain their existing R12 geometry contracts. The typed `drawing-dxf` artifact route follows the same active-sheet selection as the visible control and records the actual version, sheet scale and projection in its receipt.

Importing a DXF as a constrained sketch remains a separate bounded R12 operation. A complete R2013 sheet is a drawing output and is not accepted as a sketch profile.

## Verification

`scripts/formcad-drawing-dxf-core.mjs` generates real OCCT projections and reads the actual exported files with the independent `ezdxf` 1.4.5 reader. Its required checks cover:

- Complete dimensions, tolerances, manufacturing symbols, manual and automatic balloons, BOM, and a revision table.
- The T12 model change from 100 to 150 mm, matching paper vectors from 50 to 75 mm, and current BOM name, part number and quantity.
- Stale-reference and missing-sheet rejection.
- Selection of a second active sheet, Unicode and literal text escapes.
- Full, half, and broken-out section boundaries and hatch patterns, plus a hollow section with separate inner and outer contours.

`scripts/formcad-drawing-t12.mjs` exercises visible offline UI controls and independently reads the files actually downloaded. It covers PDF, SVG and DXF for A0–A4, all four tolerance forms, current BOM, active-sheet selection, fresh-context `.mcad` reopen, visible stale-reference rejection and repair, and the three section types. It also verifies that all four output controls fit a 640-pixel viewport. The report binds the HTML, verifier, helper readers, and fixtures to their SHA-256 hashes.

Run with the project's existing PyMuPDF test environment and the pinned CAD reader:

```sh
python -m pip install ezdxf==1.4.5 Pillow==11.3.0
npm run build:offline
node scripts/formcad-drawing-dxf-core.mjs
node scripts/formcad-drawing-t12.mjs --channel chrome
```

Set `FORMCAD_PDF_PYTHON` when the independent readers are installed in a different Python environment. The application itself gains no Python or network dependency.

For comparable text metrics, the independent inspector uses local Arial or Liberation Sans and records the actual resolved font. It requires a repair-free DXF audit and checks the native entity coordinates, declared units and paper bounds, actual `TEXT`, and native spline/hatch construction. It also renders the DXF with ezdxf/PyMuPDF and compares its visible ink against the corresponding PDF page. The reader's PDF backend truncates its own page canvas to whole points, and installed CAD font metrics and legal DXF lineweights can differ from PDF. The raster comparison therefore records a one-pixel margin at 72 dpi and a maximum four-percent ink difference in either direction; the direct native coordinate and text checks remain separate and strict.

The writer follows Autodesk's published [SPLINE](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-E1F884F8-AA90-4864-A215-3182D47A9C74.htm), [HATCH](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-C6C71CED-CE0F-4184-82A5-07AD6241F15B.htm), [hatch boundary](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-DC5215D6-E73F-4DFF-8BE9-01CA9610FAEE.htm), and [hatch pattern](https://help.autodesk.com/cloudhelp/2016/ENU/AutoCAD-DXF/files/GUID-7C05C0EC-B0FB-4A86-A164-B9E5C6C03990.htm) group-code definitions.
