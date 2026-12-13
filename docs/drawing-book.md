# Drawing sets

Open **Output > PDF / Print** to create a drawing set, manage sheets, and choose the active sheet. Datumleaf saves the set in `partmode.drawing-book/v1`. PDF and print use the complete set in sheet order. **Download active sheet SVG** and **Download active sheet DXF** export the active sheet at its specified paper size and scale.

See [SVG](./drawing-svg.md), [DXF](./drawing-dxf.md), [drawing standards](./drawing-standards.md), [annotations](./drawing-annotations.md), [manufacturing symbols](./drawing-symbols.md), and [tables](./drawing-tables.md).

## Formats and sizes

Reusable formats include ISO A0–A4 landscape sheets, ANSI A and B landscape sheets, and DIN A4 and A3 landscape sheets. ISO dimensions are A4 297×210, A3 420×297, A2 594×420, A1 841×594, and A0 1189×841 mm. These are the physical page dimensions in the generated PDF. A custom format accepts dimensions from 100 through 2,000 millimetres and retains its name, standard label, size label, projection convention, and title-block identity across canonical save and reopen.

Each sheet has a unique stable identity and name. A drawing set contains 1 through 20 sheets, retains exactly one active sheet, rejects duplicate names, and cannot delete its final sheet.

## Views and scales

Each sheet can use 1 to 16 exact hidden-line views. Standard views include front, top, right, left, bottom, back, and isometric. [Named views](./drawing-views.md) define a normalized direction and an orthogonal sheet x-axis. The `drawing-v5` worker processes the combined set once. If any requested view is missing, the entire export fails.

Views can align horizontally or vertically at a specified gap. Alignment rejects cycles, duplicate children, and multiple children on the same parent axis. Tangent edges can be visible, removed, or drawn with a phantom line font.

**Fit** chooses the largest [standard scale](./drawing-pdf.md#scale-policy) that fits each sheet. Explicit scales range from 10:1 to 1:10000. An explicit scale that does not fit stops output.

## Derived views

Schema-5 part drawings support derived views based on one standard or named view. Assemblies use ordinary views. Derived views cannot serve as sources for other views, view-bound annotations, associative dimensions, GD&T, or manufacturing symbols.

| View | Construction |
| --- | --- |
| Full section | Retain one half-space and align the camera to the cutting plane's normal and x-axis. |
| Half section | Use a source-normal section plane and a source-axis split plane. Remove the intersection of the two discarded half-spaces. |
| Aligned section | Partition the cut body at the ordered plane hinges. Transform each complete region into the first plane's frame and run hidden-line removal on the combined result. |
| Broken-out section | Cut a rectangular or circular profile to a numeric depth measured from the front of the exact body in the source camera frame. Arbitrary sketches and picked depth origins are unsupported. |
| Detail and crop | Clip all projected edge classes to the boundary. Apply detail magnification after clipping. |
| Auxiliary | Derive the camera from one uniquely named planar face. |
| Break | Clip two bands of the source projection and translate the second band by the stored offset. |

Detail, crop, and break views leave the model B-rep unchanged. Their records map source paths to output paths for each edge class.

### Validation

`partmode.drawing-derived-view-evidence/v1` binds each view to the document hash, source frame, and definition hash. Section records include intersection counts, topology, volumes, generated faces, and the hashes and bounds of closed hatch contours.

Aligned sections require non-overlapping regions that cover the cut body. The worker records their joints, original and transformed B-reps, rigid 4×4 transforms, and paths before and after unfolding. Broken-out sections use `BRepBndLib.AddOptimal` in the camera frame. The PDF writer checks `end = front + depth` against the cutter interval and end plane.

A missing face, mismatched camera, stale hash, empty clip or band, or incomplete view stops the drawing request. Invalid solids, cuts that miss or leave the body unchanged, incomplete partitions, and non-rigid transforms also stop the request.

## Typed operations

The drawing manager and headless agent share these atomic operations.

- `drawing.book.initialize`
- `drawing.sheet.create`
- `drawing.sheet.update`
- `drawing.sheet.delete`
- `drawing.sheet.activate`
- `drawing.sheet.reorder`
- `drawing.derivedView.create`
- `drawing.derivedView.update`
- `drawing.derivedView.delete`

Each sheet is a `drawing-sheet` entity. The transaction rejects invalid formats, views, orders, references, or scales before it changes the project.
