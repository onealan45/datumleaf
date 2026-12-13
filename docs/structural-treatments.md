# Structural treatments

Datumleaf stores structural treatments as `weldment-treatment` features with a
`partmode.weldment-treatment/v1` recipe. OpenCascade rebuilds them from
[`partmode.structural-member/v1` members](./structural-members.md).

## Operations

Choose **3D Tools > Structural treatment** to create a treatment.

- **Trim / extend** moves a named start or end boundary inward or outward by a
  positive literal distance. Trim keeps one side of the boundary.
  Extension fuses the member's complete catalog profile over the added length.
- **Corner treatment** accepts two coincident named member ends. Miter cuts the
  selected target member at their exact bisector plane. Cope subtracts the
  current exact other-member body from the selected target and refuses a
  non-overlapping pair. Apply reciprocal miter treatments when both members of
  a joint must be cut.
- **Gusset** creates a separate triangular exact plate body in the plane of two
  non-collinear coincident member ends. Both leg lengths and plate thickness
  remain editable.
- **End cap** creates a separate exact plate body from the complete catalog
  profile at a named member end. Plate thickness remains editable.

Trim/extend and corner treatments remain downstream modifiers in the selected
member body's history. Gussets and end caps own stable result-body identities.
Treatment kind, member associations, body associations, and named ends are
fixed at creation. Delete and recreate the treatment to change them.
The typed command lets you edit dimensions and switch between trim and extend
or between miter and cope.

A named member endpoint can participate in only one treatment. The sole
exception is a reciprocal pair of miter treatments, which cuts both members at
the same joint along the same bisector. You can apply different treatments
at opposite ends of a member.

Deleting a treatment either restores the source member history or removes its
owned plate body. A member or member body cannot be deleted while a treatment
depends on it. Delete the treatment first.

## Geometry checks

Every published treatment result must be one valid exact solid with a complete,
unique persistent name for every face, edge, and vertex. Trim, miter, and cope
must remove positive material. Extension must add exactly profile area times
extension distance. Gusset and cap volumes must equal their persisted profile
area times thickness. Invalid recipes, detached member/body identities,
noncoincident joint endpoints, collinear gusset members, same-member corners,
zero dimensions, whole-member trims, non-overlapping copes, incomplete topology
history, and stale UI previews fail without publishing new geometry.

For [weld beads and tables](./weld-beads.md), [weld symbols](./drawing-symbols.md),
and [cut lists](./weldment-cut-lists.md), use the corresponding tools. Member
groups, custom profile authoring, and manufacturing certification are unsupported.

## Verification

After `npm run build`, run both checks.

```text
npm run smoke:structural-treatments
npm run smoke:structural-treatments-ui
```

The worker test checks document hashes, B-reps, volume, topology, all five
end-cap families, member edits, reopening, fresh-worker output, deletion,
and invalid inputs. The Chrome test covers the dialog and treatment edits.
