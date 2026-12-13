# Getting started

Open `Datumleaf.html` in Chrome or Edge to work offline. The browser runs
OpenCascade locally. You can model, save, and export without an account.
The single-file editor starts in Traditional Chinese. Choose **EN** in the
upper right to use the English control labels in this guide.

## Build and save a part

1. On the welcome screen, choose {{ux-path:project.blank.first-visit}}.
2. Draw a rectangle on the base plane.
3. Select the rectangle and enter its dimensions in millimetres.
4. Enter the extrusion height and choose **Apply**. Check the feature in
   **History** and the solid in **Bodies**.
5. Choose **Save** to download the project. In the offline editor, check that
   your folder contains the `.mcad` file.
6. Choose **Open** to reopen the file and check the dimensions.

Download a project before clearing browser data. Browser recovery can disappear
when you clear site data. If the active project fails validation, the editor
protects its stored data from automatic saves until you open, recover, or start
a project.

## Start with an editable template

On the welcome screen, choose {{ux-path:templates.library.first-visit}}.
In an open editor, choose {{ux-path:templates.library.existing-editor}}.
Select a part and choose **Open editable template**. Inspect its dimensions
in **Parameters** and its construction steps in **History**.

For a standard part, open **Standard parts** and select a screw, nut, or
washer. Choose the designation in **Configurations**. The library uses
nominal dimensions for ISO 4017:2022 screws, ISO 4032:2023 nuts, and
ISO 7089:2000 washers. The screw and nut templates use smooth thread
envelopes with metric callouts. Verify tolerances, material, coating, and
property class against the applicable standard before ordering hardware.

To inspect a sample assembly, choose
{{ux-path:templates.exploded-turbofan.first-visit}} on the welcome screen.
In an open editor, choose {{ux-path:templates.exploded-turbofan.existing-editor}}.
Expand a module to inspect its parts. **Service exploded layout** separates
the modules on screen while preserving the positions set by the mates.

## Link dimensions with equations

Define a name such as `wall` in **Parameters**. Use that name in a dimension
field. For example, `if(wall > 5mm, 2in, 1in)` selects a length based on
the wall thickness. The expression `sin(30deg) * 10mm` evaluates to 5 mm.

- Arithmetic supports `+`, `-`, `*`, `/`, `^`, parentheses, comparisons, and
  functions such as `sin`, `sqrt`, `min`, `max`, and `if`.
- Lengths accept `mm`, `cm`, `m`, `um`, `in`, `ft`, and `mil`. The kernel uses
  millimetres.
- Angles accept `deg` and `rad`. Trigonometric arguments and inverse
  trigonometric results use degrees.

If a rebuild fails, check for unknown names, functions, units, non-finite
results, and circular references. The viewport may still show the last
successful rebuild.

## Inspect mass properties

1. Choose **Inspect > Material** for each body. Check the density against the
   actual material grade.
2. Choose **Mass & health** to review volume, surface area, mass, center of
   mass, inertia, principal axes, and radii of gyration.
3. If any density is missing, check which bodies contribute to the partial
   result. The center of volume remains available.

Assembly calculations use the solved placement of each occurrence and apply
the parallel axis theorem.

## Choose a mate reference

Use a component origin, a part datum, or an analytic face. A planar face
defines an origin and a normal. Cylinders and cones define axes. Spheres
define centers.

A concentric mate between two axes allows translation along the axis and
rotation around it. A concentric mate between two spheres allows rotation
around the shared center. You cannot pair a sphere with an axis. If a solve
fails, the editor keeps the last valid placement or the original placement
if no solve has succeeded.

## Edit a part inside an assembly

1. Select a direct part occurrence and choose **Edit component**.
2. Edit the highlighted part. Other occurrences appear dimmed. Changes to a
   shared definition affect every linked occurrence.
3. To reuse hole locations from another component, choose **Sketch reuse >
   External mounting holes**. Select circles in a source cut and a parallel
   target plane. Choose **Create projection**, then **Cut with sketch**.
4. Choose **Return to assembly** and check the affected occurrences.

## Export a project or drawing

- **Project file** preserves the editable schema-5 project, including
  configurations, reusable definitions, and embedded imported geometry.
- **STEP** exchanges exact bodies and assembly structure.
- **STL** exports a triangle mesh. **AMF** and **3MF** also preserve body
  names and specify millimetres.
- **Drawing** exports an SVG sheet for the active configuration.

## Optional web service

PartMode is free to use and is intended to remain free. See
[About](/about) for details about the service and its creator,
[Sphinx](https://x.com/protosphinx). The [privacy notice](/privacy) and
[cookie details](/cookies) apply to the website. Hosted agent sessions
require the web service and are unavailable in `Datumleaf.html`.
