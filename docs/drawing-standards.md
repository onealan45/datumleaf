# Drawing standards, layers, and line fonts

Datumleaf stores drawing settings in the `partmode.drawing-standards/v1` extension. Open **Output > PDF / Print** to choose an ISO, ANSI, or DIN profile for each sheet, control its drawing layers, and create reusable custom line fonts.

Profiles set line widths, dash patterns, colors, and templates. They do not certify standards compliance. Set the projection angle in the sheet format.

## Layers

Each sheet has seven layers.

- Border and title block
- Visible geometry
- Hidden geometry
- Tangent edges
- Dimensions
- Annotations and balloons
- Tables and BOM

Each layer has independent visible and printable states plus a line-font reference. PDF output requires both states before emitting that layer. Applying a profile resets all seven layers to that profile's defaults. Deleting a sheet removes its authored layer state.

## Line fonts

A custom line font has a stable ID such as `line-font-000001`, a unique name, a width from 0.05 through 2 mm, an optional even-length on/off dash pattern, and an RGB color with each channel from 0 through 1. A project supports at most 100 custom line fonts. Remove a line font from all layers before deleting it.

The vector PDF writer converts authored millimetre widths and dash lengths to PDF points. It records the resolved profile, all seven layers, and their exact line-font values in each page manifest.

## Typed operations

- `drawing.standard.apply`
- `drawing.layer.update`
- `drawing.lineFont.create`
- `drawing.lineFont.update`
- `drawing.lineFont.delete`

Changes are atomic and persist when you save and reopen the project.

## Verification

`npm run smoke:drawing-standards` checks all three profiles, layer visibility, custom line styles, PDF output, persistence, typed entities, controls, and invalid input.
