# F14 installation datum verification

The existing eight-family equipment regression checks 16 native before/after geometries and analytic volumes, but does not assert datum frames or a mounted component's response to a specification change. This was a coverage gap, not a reproduced product defect. A fixed origin datum is expected to stay at the authored origin when dimensions change.

The new formal command is:

```sh
node scripts/formcad-equipment-datums.mjs reports/equipment-datums/report.json
```

It passed with exit code 0 on Linux. The preserved report records the verifier and product source hashes; all recorded hashes matched the files when the result was checked.

## Origin references across eight families

For every family, the test applies its existing example specification change, saves and reopens the canonical project, retains every datum ID, and verifies all three origin axes and all three origin planes. Their origins remain `[0, 0, 0]`, with the intended axis directions and plane normals. The original project remains unchanged. This supplies explicit datum assertions without requiring an origin reference to move.

## Native mounting update

The test extracts the existing automation example's rail and carriage, retaining both original slider/travel mates and their authored occurrence placements. The only edit is rail height, from 15 to 20 mm. It verifies the four height-dependent rail datums keep their IDs and resolve from Z = 15 to Z = 20 mm.

Two production OpenCascade worker rebuilds then independently check exact BRep validity, one connected solid per body, exact model bounds, and rendered placement:

| Measured value | Before | After |
| --- | ---: | ---: |
| Fixed rail base Z | 750 mm | 750 mm |
| Exact rail top Z | 765 mm | 770 mm |
| Exact carriage bottom Z | 765 mm | 769.9999999999983 mm |
| Exact carriage top Z | 785 mm | 789.9999999999983 mm |
| Rail/carriage contact error | 0 mm | 1.7053025658242404e-12 mm |

The measured carriage shift is 4.999999999998295 mm against an independent 5 mm expectation. The Y-up rendered carriage translation follows the same mounting height. Both mates and authored occurrence transforms remain unchanged, so the observed motion is produced by resolving the changed datum and solving the original assembly constraints.

This is direct component evidence for parametric installation references. It does not certify all possible family installations, vendor dimensions, Windows UI behavior, or the final frozen HTML. The test does not repeat the larger equipment examples or performance benchmarks.
