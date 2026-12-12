# Native scale diagnostics, 2026-12-11

These measurements guide implementation. They are **not formal T16 acceptance**,
Windows GPU results, or evidence that all PRD requirements are complete.
The archive contains the original reports, every recorded memory sample and
definition volume check, and the exact diagnostic drivers. `manifest.json`
records each file's byte length and SHA-256, plus the archive SHA-256.

## Complete representative geometry

The production worker completed the original rich 1,000-definition /
10,000-occurrence fixture using the adopted native core. All 10,000 exact
body volume checks passed. Rebuilding took **540,624.523 ms**, with sampled
process RSS reaching **2,196,598,784 bytes**. The result contained 265,200
occurrence faces, 26,520 unique source faces and 2,443,656 source triangles.
Positions, normals and indices alone used 88,422,816 bytes.

The diagnostic allowed 900 seconds to determine whether the geometry could
finish correctly. It did **not** pass the existing 300-second native gate or
the proposed 60-second cold-start target. The report retains that distinction.

## Independent-definition throughput experiment

| Workers | Definitions | Time | Sampled process RSS |
|---|---:|---:|---:|
| 1 | 100 | 45,003.392 ms | 467,890,176 bytes |
| 4 | 100 | 13,561.082 ms | 1,222,049,792 bytes |

The two runs produced the same tested per-definition geometry, mesh and naming
digest: `463cc35edb3daaa95149dd8ec29febcba35e0a7d90ab6656ce0f9aee42431aed`.

The measured throughput ratio was **3.319**. The experiment runs the unmodified
production kernel against independent definition-only documents. It excludes
assembly placement, mates, cross-part dependencies, assembly features, and
transferring BRep ownership between separate WASM heaps. It therefore does not
establish application-level parallel rebuilding or a Windows speedup.

These results support reducing repeated work and implementing lightweight
viewing with explicit on-demand exact geometry. A worker pool alone cannot
justify a claim that the full 540.6-second rebuild now meets 60 seconds.

## Reproducing or inspecting the diagnostic

Extract `native-diagnostics.tar.gz` at the repository root. Its paths are under
the ignored `reports/representative-diagnostic/` directory. Build the matching
source revision, then run:

```sh
node reports/representative-diagnostic/full-native.mjs --case equipment-1000x10000 --memory-budget-mib 3072 --report reports/representative-diagnostic/repeated-full.json
node reports/representative-diagnostic/parallel-prototype.mjs
```

The reports record the worker, native WASM and fixture hashes used originally.
Running a changed worker produces a new measurement, not a reproduction of the
old source. The parallel driver replaces its default report, so preserve the
archived original when comparing results. RSS is a sampled process high-water
mark, not an absolute peak, and the recorded Linux host differs from the
reference Windows laptop.
