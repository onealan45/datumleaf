# Windows full representative baseline — failed memory/performance acceptance

This is the unchanged 1,000-definition / 10,000-occurrence, five-family representative project on the user's i5-12500H / RTX 4060 Laptop / 16 GB Windows computer. It is a diagnostic baseline, not a completed T16 run or a formal release approval.

- Source: `0d45343559253ae8725ecfc17951a7e459ba941f`.
- HTML: 20,409,238 bytes; SHA-256 `198871d060aaf001c5c56392e5203a1f555b416ae66f02c6f1a3e56cc87fe59b`.
- Canonical project: `9636b1965ff70a9581e6b386b4072efd69688a169dfc80d3fbfa528cfe51f0eb`.
- Started: 2026-12-11 19:39:08 Asia/Taipei. Visible Chrome; actual ANGLE NVIDIA RTX 4060 / Direct3D 11; software WebGL false.
- Command: `node scripts/formcad-representative-browser.mjs --channel chrome --gpu auto --headless false --mode baseline --case equipment-1000x10000 --cycles 0 --duration-minutes 0 --memory-budget-mib 4096 --load-timeout-ms 900000 --report reports/target-representative-1000x10000-0d45343/report.json`.

## Observed results

The native worker completed with 10,000 bodies, 1,000 source meshes, no errors and no invalid bodies. The read-only observer received that result at 535,377.8 ms; the next main-thread task observed the current applied revision and all 10,000 rendered bodies at 542,156.4 ms. The measured cold-start total was 541,840.2168 ms. All 10,000 actual solid volumes passed independent analytic checks, covering 1,000 distinct variants and all five families. This resolves the prior build's inability to finish rendering in the 900-second diagnostic window; it does not satisfy the proposed 60-second cold target.

The framebuffer reported 1,001 draw calls and 24,436,560 occurrence triangles. Tree and viewport picks reached the expected actual selections, but their nearest-rank p95 values were 274.3376 ms and 2,637.9736 ms respectively, above the proposed 150 ms target. Functional selection success is not a latency pass.

The process sampler recorded a **maximum observed 8,455,614,464 private bytes** (about 7.88 GiB) across the browser processes, above the unchanged 4,294,967,296-byte budget. That sample included 4,779,978,752 private bytes in the main renderer and 3,549,270,016 in the GPU process, with no missing listed PIDs. An earlier post-selection sample had already reached 7,920,861,184 bytes before the visibility round trip. The measured spike must therefore not be attributed solely to hiding a component. Private process memory is not dedicated VRAM usage, and the sampled maximum is not a proof of the absolute peak.

The run correctly failed on its configured memory budget after 566 seconds and saved its complete report. The visibility, section, fault, repeated native open/close and soak requirements are not established by this run. No gate, cold-time definition, memory budget or old failure was replaced.

## Immutable raw report

`report.json.gz` is a lossless GZip of the original Windows JSON (307,415 uncompressed bytes). It contains every memory sample, process IDs, GPU identity, source/HTML verifier hashes, exact counts, timing samples and the failure.

- Original JSON SHA-256: `4966ed59db3bd2d279aaaa851e84f5b3f8bb1508e423cb9d8028e6dec461502f`.
- GZip bytes: 21,088; SHA-256: `9a02dcabd6b792ef2f43a9012c6bd9a6b787df8b2a5b146b9ca046cb099e60a5`.

These bytes were transferred from the Windows evidence directory and both digests were verified after decompression. They were not reconstructed from this summary.
