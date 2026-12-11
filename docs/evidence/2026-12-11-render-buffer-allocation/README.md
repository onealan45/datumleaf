# Render-buffer allocation diagnostic

This diagnostic uses the original rich equipment generator with **100 distinct
parametric definitions and 10,000 occurrences**. It does not certify the
1,000-definition case, Windows interaction, a graphics-driver result, or T16.
It also does not establish why an earlier Windows renderer stopped responding.

`native-source.json` records the actual production-kernel rebuild: 100 unique
mesh templates, 10,000 exact bodies, five equipment families, and the source and
WASM hashes. The native rebuild completed in 49.1 seconds. Its captured response
was then used by the independent before/after buffer comparison.

`buffer-comparison.json` records these concrete checks:

- All 100 templates preserve position bytes, edge ranges, signatures and names.
- All 10,000 actual placement transforms participate in the comparison. Deliberate
  base-color and selected-edge variations exercise both color paths.
- The 39,756,800 expanded edge vertices produce two Float32 buffers totaling
  954,163,200 bytes. Both buffers match the previous implementation byte for
  byte, in occurrence order. The previous implementation is an unchanged
  algorithm extracted from source commit `711b5877d894f59ff98d76ac99e4d6cfa6345522`.
- The replacement allocates exactly two arrays at their final lengths and wraps
  them with `BufferAttribute` without another typed-array copy. Buffer creation
  took 3.78 seconds in this Linux run. The process high-water RSS, including the
  bounded comparison with the old implementation, was 1,311,555,584 bytes.

The old implementation's two JavaScript number arrays require at least
1,908,326,400 bytes of number storage in addition to the final Float32 arrays.
This is an arithmetic lower bound, not a measurement of its full-process peak;
array capacity and allocator overhead are excluded. The oracle compares chunks
of 100 occurrences to avoid recreating that unnecessary multi-gigabyte peak.
Every occurrence and every output byte is still compared.

The same native response contains 1,202,200 expanded face, edge and vertex
entries. The former empty-selection path constructed that complete topology
inventory before checking whether any subshape was selected. The focused
selection test verifies that empty and whole-body selections clear old overlays
and request a render without constructing this inventory. Subshape selection
still requests the inventory.

Reproduce the source-level tests with:

```sh
node --test scripts/render-edge-buffers.test.mjs
```

After the normal headless build, reproduce the actual native comparison with:

```sh
node --expose-gc scripts/formcad-render-edge-buffers.mjs
```

The latter uses the original 300-second native request deadline and creates a
fresh 100-definition / 10,000-occurrence response. Its report remains explicitly
marked `notReleaseEvidence`. Browser behavior and the original complete T16
requirements need their own current-source verification.
