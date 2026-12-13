# Configurations and drawings

A part configuration stores a named set of parameter overrides. The active
configuration determines the dimensions used for rebuilds, inspection,
drawings, pattern freezing, and geometry exports.

## Switch configurations in the editor

1. Open a part with a design table. For a sample part, choose
   {{ux-path:templates.iso4017-screw.existing-editor}}.
2. Choose {{ux-path:configurations.existing-editor}}.
3. Select the configuration in the design table. Leave table-driven parameters
   unchanged when switching sizes.
4. Wait for the rebuild to finish. Check the dimensions and solid geometry.
5. Choose {{ux-path:drawing.existing-editor}} for an SVG sheet. To export
   geometry, select **STEP**, **STL**, **AMF**, or **3MF** under **Output**.

In the offline editor, the corresponding menus are **管理 > 組態** and
**輸出 > 工程圖**. Save the `.mcad` project to keep the editable design table.

## Check the drawing

Check the active configuration, units, dimensions, tolerances, and title block.
OpenCascade calculates the visible and hidden lines. The project defines the
annotations, tables, symbols, and any additional views. Review the completed
sheet against the applicable standard before sending it for manufacture.

## Export through the optional web service

The hosted agent workflow requires a browser session in the web editor.
`Datumleaf.html` does not connect to this service.

1. Read `partmode://help/agent-workflow` and connect to the approved tab
   containing the configured project.
2. Call `cad_capabilities` to check available commands and artifact formats.
3. Preview `configuration.activate` with the target `configurationId`.
4. Commit the approved preview at the matching revision.
5. Inspect the active configuration and rebuilt geometry.
6. Call `cad_artifact` for `drawing-svg` or another supported format.

A headless server session supports `partmode_headless_export_step` for its
own project. It cannot import the browser project or template, create a
configuration table, or call `cad_artifact`.
