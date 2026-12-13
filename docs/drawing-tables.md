# Associative drawing tables

Datumleaf stores cut lists, hole tables, weld tables, and revision tables in the `partmode.drawing-tables/v1` extension. Open **Output > PDF / Print** to add, update, or delete tables on the active sheet. Each table retains a stable identity, sheet position, width, and name when reopened. Names must be unique within each sheet.

## Table kinds

- A `body-axis` cut list measures the X, Y, or Z extent of 1 to 50 selected bodies using current B-rep bounds.
- A `structural-member` [weldment cut list](./weldment-cut-lists.md) reports axial length and end cuts for 1 to 50 members in the root part. To change the source type, delete and recreate the table.
- A hole table references 1 through 100 persistent Hole Wizard features. It resolves the stored exact standard recipe into tag, X/Y center, and clearance, counterbore, countersink, or tapped-hole callout rows. Arbitrary circular cuts are not represented as Hole Wizard holes.
- A weld table references 1 to 100 modeled weld beads. The exporter checks both support edges for a shared straight seam and verifies volume against `0.5 × equal leg size² × seam length`. Rows use the current length and volume.
- A revision table stores 1 to 100 unique revision IDs. Enter a description, a valid `YYYY-MM-DD` date, and an approver for each revision.

A project supports 60 total drawing tables. Deleting a sheet removes its tables. If a source is missing or replaced, repair or remove its table reference before exporting.

## Typed operations

- `drawing.table.create`
- `drawing.table.update`
- `drawing.table.delete`

The visible table manager and the headless agent use the same atomic operations. The canonical entity graph exposes every persisted table as a `drawing-table` entity.

## PDF output

The multi-page PDF writer resolves model-derived tables only from a successful `drawing-v5` result carrying `occt-hlr-exact` projection evidence whose document hash matches the project being printed. Cut-list lengths additionally require current B-rep-valid single-solid evidence for every referenced body. Weld tables require current valid one-solid bead and source-body evidence, exact named LINE endpoints and lengths, and an exact analytic-volume match. Tables render as deterministic vector grids and text on the controlled tables layer, and their resolved rows and evidence are recorded in the PDF manifest.

Assembly BOM rows use occurrence data. Cut lists do not aggregate across assemblies. Automatic geometric hole recognition and user-defined table formulas are unsupported.

## Verification

`npm run smoke:drawing-tables` checks table edits, reopening, a 20 to 30 mm length change, an M6 counterbore, revisions, PDF output, sheet deletion, and invalid references. `npm run smoke:weld-beads` checks weld rows, seam-length changes, and PDF output with Poppler.
