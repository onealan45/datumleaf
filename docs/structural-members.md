# Structural members

Datumleaf stores each structural member as an exact Sweep using the
`partmode.structural-member/v1` document recipe. The part stores the metric profile,
placement, Path, construction plane, profile sketch, and catalog source.

## Profile catalog

Each sharp-corner profile has three nominal sizes. The families are rectangular
bar, equal angle, channel, I section, and tee. The catalog is a design aid
without structural, manufacturing, or procurement certification.

## Create and edit a member

Create one direct Path sketch containing exactly one nonzero straight segment,
then choose **3D Tools > Structural member**. Select a family, preset, insertion
point, rotation, and literal X/Y profile offset. The operation creates one new
solid body with its own profile plane and profile sketch.

Each two-point Path supports one member. Unsupported inputs include splines,
helices, projected or composite reference curves, multi-segment groups,
and a reversed Path that makes the persisted profile frame
ambiguous. The member follows associative endpoint and direction changes using
deterministic minimum-rotation frame transport.

Editing the preset or placement preserves topology IDs within the same family.
To change the profile family, create a new member.

Use [**3D Tools > Structural treatment**](./structural-treatments.md) for trim,
extend, miter, cope, gussets, and end caps. See [weld beads and tables](./weld-beads.md)
and [weldment cut lists](./weldment-cut-lists.md) for seam and cut measurements.

Deleting a member deletes its exact body and owned construction helpers while
retaining the authored Path. The part-level catalog record is removed after the
last member is deleted.

Member groups, automatic corner propagation, and hollow or custom profiles are
unsupported.

## Verification

After `npm run build`, run both checks.

```text
npm run smoke:structural-members
npm run smoke:structural-members-ui
```

The worker test checks every preset, volume, persistent names, B-reps, edits,
reopening, fresh-worker output, deletion, and invalid inputs. The Chrome test
covers the dialog, history, inspector, editing, cancellation, and deletion.
