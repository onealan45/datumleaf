# Limits, evidence, and safety

The offline editor in `Datumleaf.html` uses OpenCascade through replicad.
It calculates exact boundary representation (B-rep) geometry on the device.
The viewport uses a mesh for display and selection.

## Check a result

After a failed edit, the viewport may still show the last successful model.
Before you rely on a measurement, drawing, or export, check the following.

- The kernel has applied the intended document revision and configuration.
- The solid is valid and the referenced faces, edges, and vertices resolve.
- Reopening the saved project reproduces the dimensions and geometry.
- Drawing views have the expected projections and hidden lines.
- The exported file contains the intended units, geometry, and parts.

For STEP assemblies and multi-body files, compare names, hierarchy, placements,
and exact geometry. OpenCascade can assign different entity numbers to
equivalent files.

## Modeling limits

**Propagate exact tangent chain** supports constant-radius edge fillets.
The project stores the selected seed edges and the
`partmode.kernel-robustness/v1` policy. At each rebuild, the kernel follows
the non-branching tangent contour and checks each edge identity. An unresolved
or ambiguous contour stops the operation. Variable-radius fillets do not
support this propagation option.

STEP import cannot restore the source system's feature history, mates, or
product manufacturing information. Keep the editable project alongside
the exchange file.

Large assemblies and software rendering may reduce display detail during
interaction. Interference checks cover the positions tested. A collision can
occur between samples. The editor does not simulate forces or stress, run
CAM operations, or certify a design.

## Drawings and templates

Each project supports up to 100 custom line fonts, 50 reusable drawing
blocks, and 500 authored drawing annotations. The editor checks line widths,
dash patterns, and RGB values. It does not author native DWG files.

Review the drawing's dimensions, tolerances, notes, and applicable standard
before manufacture. If direct PDF export cannot encode the text, use the
browser's **Print** command and choose **Save as PDF**.

The templates illustrate modeling techniques. Check standard parts against
the applicable specification. The turbofan assembly has no aerodynamic,
structural, or airworthiness certification.

## Project storage

Save important offline projects as `.mcad` files. Clearing browser data can
remove local recovery copies. The offline editor does not sign in to an
account or send projects to the hosted agent service.

## Optional web service

A browser session requires visible approval in the web editor. The browser
keeps the project. Commands and results pass through a relay over HTTPS.
The relay holds them temporarily in memory without end-to-end encryption.

A headless session requires a key with an explicit grant. The server stores
committed projects, including full document JSON, under the account. Session
expiry and key revocation leave those records intact. Account deletion
removes all server projects and leaves local browser data on the device.

- Each account supports four concurrent headless sessions, 32 stored project
  IDs, and 120 headless requests per minute.
- Each session allows up to 20 commits and lasts at most one hour.
- The server can refuse new work when its workers are busy.
- Headless previews run without human approval. Headless export supports
  STEP. Browser artifacts such as `drawing-svg` require a browser session.

See `partmode://help/agent-workflow` for connection and key management.
