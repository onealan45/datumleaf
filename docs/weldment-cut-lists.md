# Weldment cut lists

In **Output > PDF / Print**, select a cut-list source. `body-axis` measures the
X, Y, or Z extent of selected bodies. `structural-member` measures the final
length and end cuts of each selected member along its own axis. To switch
source types, delete and recreate the table.

## Persistent contract

A structural-member cut list stores the drawing sheet, name, placement, width,
`sourceType: "structural-member"`, and an ordered `sourceMemberIds` list
of 1 to 50 unique members in the root part.
It does not store body IDs, an axis, authored lengths, authored angles, or cached
rows. Each member ID resolves to its current owned body during exact drawing
generation, so Path, profile-placement, trim, extend, miter, and cope changes do
not require rewriting the table.

## Exact measurement convention

The production worker evaluates the current structural-member recipe and final
OCCT body. Length is the long-point axial envelope of the final exact vertices
along the member's straight centerline.

```text
max(dot(vertex, axis)) - min(dot(vertex, axis))
```

The worker also publishes the exact B-rep digest, complete persistent topology counts and
names, vertex extrema, and unquantized planar-face points and unit normals.

For a planar end cut, the table reports the angle in degrees off square.

```text
acos(abs(dot(cutFaceNormal, memberAxis)))
```

The start value applies to the end nearest the Path start. The end value
applies to the opposite end. Square cuts are `0` degrees and a
perpendicular miter is `45` degrees. A cope has no single cut plane.
Its numeric value is `null` and the table displays `COPE`.

## Resolution and repair

Exact table resolution requires evidence bound to the current canonical
document hash, one positive valid OCCT solid per selected member, complete
unique face/edge/vertex identity, zero topology diagnostics, a matching B-rep
digest, a corroborated member axis, and unambiguous supported terminal evidence.
Missing, suppressed, rollback-excluded, duplicated, stale, incomplete, tampered,
or unsupported nonplanar terminal inputs stop export. A verified cope is the
only supported nonplanar end cut.

A referenced member or owned body cannot be deleted until the table is deleted
or repaired. Structurally valid stale records remain inspectable, repairable,
and deletable even though their exact PDF resolution refuses output.

## Limits

Each selected straight member produces one row with quantity one. The table
supports catalog profiles with trim, extend, one-sided or reciprocal miter,
and cope treatments. It excludes automatic grouping, pattern or assembly totals,
multi-segment members, curved centerlines, stock nesting, cut optimization,
signed 3D cut rotation, custom hollow profiles, and manufacturing certification.
