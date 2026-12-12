# Largest representative scene: candidate 2 hardware baseline

The unchanged 1,000-definition / 10,000-occurrence scene completed in actual Windows Chrome with the 4 GiB browser-private-memory budget and 300-second exact-load deadline. This is a successful diagnostic baseline, not full T16 acceptance. The original 60-second proposed cold-start target and 150-millisecond viewport-selection target are not both met by these observations.

## Artifact and execution

- HTML: `9326fa39b4489aaf936940e6e9c6447e1cf72f6f2041621f070251c09c89ff47`, 20,483,069 bytes.
- Windows 11, Intel Core i5-12500H, 16 GB nominal RAM, Chrome `159.0.8154.58`, visible 1920-by-1080 browser.
- Actual WebGL: NVIDIA GeForce RTX 4060 Laptop GPU through ANGLE D3D11; software rendering was false.
- Fresh browser and offline `file:` context. No other validation browsers ran during this measurement.
- Fixture file SHA-256: `4dfeb280ad3fff09b1f82513f6e7fb8b80803e2836c8aed46c8a0afcd75e3e68`.
- Canonical document SHA-256 before and after all interactions: `9636b1965ff70a9581e6b386b4072efd69688a169dfc80d3fbfa528cfe51f0eb`.

```powershell
node scripts/formcad-representative-browser.mjs --mode baseline --case equipment-1000x10000 --channel chrome --gpu auto --headless false --cycles 0 --duration-minutes 0 --memory-budget-mib 4096 --load-timeout-ms 300000 --report reports/completion-candidate2-baseline-largest/report.json
```

The process exited 0 and closed its browser. The exact scene had all 10,000 valid BRep solids, 10,000 successful analytic-volume checks, 1,000 distinct source geometries, 265,200 occurrence faces and 24,436,560 rendered triangles. All five required equipment families retained 200 definitions and 2,000 occurrences each. Hiding and restoring the first module recovered all exact bodies. Page errors, console errors, HTTP requests, crashes, cleanup errors and memory-sampling errors were absent.

## Measured outcome

| Measurement | Original recorded baseline | Candidate 2 |
| --- | ---: | ---: |
| Fresh browser to first full-resolution exact scene | 541,840.22 ms | 215,569.60 ms |
| File open and exact rebuild | 540,056.00 ms | 213,767.09 ms |
| Tree selection nearest-rank p95, three clicks | 274.34 ms | 142.76 ms |
| Viewport selection nearest-rank p95, three hits | 2,637.97 ms | 170.39 ms |
| Sampled browser-process private-memory peak | 8,455,614,464 bytes | 3,577,184,256 bytes |
| Scene draw calls | 1,001 | 2,000 |
| Observed orbit render-interval p95 | Not reached | 16.80 ms |

The original report is preserved in `../2026-12-11-windows-memory-baseline/`. The same geometry and target entities are used. The current tree verifier locates each target using ordinary search and scrolling before its click timer; those preparation times are separately recorded as 102.88, 70.66 and 71.07 milliseconds. The earlier verifier included scrolling in the timed tree interaction, so the tree timing comparison includes that measurement-boundary difference. Viewport timing still measures an actual hit through the next completed render submission, including automation transport. Its three candidate samples were 170.39, 83.72 and 80.10 milliseconds. Three samples are diagnostic and do not replace the required 20-sample run.

Cold start decreased by 60.2% and sampled process-private memory by 57.7% across the combined native, rendering and tree changes. These end-to-end differences do not attribute the gain to a single patch. The 3.33 GiB measured memory peak occurred during the visibility round trip and remained under the unchanged 4 GiB budget. Fifty samples cover this short run; process-private memory includes the measured browser/GPU processes and excludes GPU VRAM. It is a sampled high-water mark, not an allocation-traced absolute peak or a long-run retention result.

The edge-instancing draw-cost tradeoff is now observed on the largest scene: 1,000 solid batches and 1,000 edge batches render 10,000 instances each, with 58,341,184 bytes of edge buffers. Actual pointer orbit produced 243 completed render submissions in 4,064.10 milliseconds, with a 16.80-millisecond p95 interval. Full pixel ratio and all 24,436,560 triangles remained active; interaction LOD was false. These are observed scene-render submissions, not GPU-completion timestamps.

## Evidence integrity and remaining acceptance

`report.json.gz` contains the unmodified actual report bytes. Its uncompressed SHA-256 is `197e6368658013f1fa13deac7a4f45e212052368bdd1beb229862d1325a9caa7`. The compressed file and screenshot were checked against SHA-256 computed on Windows; `manifest.json` records both. The screenshot was visually reviewed and shows the whole exact assembly and the selected occurrence.

`validation.json` records the independent baseline validator passing with the report-matching verifier/fixture hashes and exact HTML hash at the time of this run. It also records full T16 correctly rejecting this report: the other required scenes, 20 tree/viewport samples, 30-minute continuous interaction and 20 real open/clear/reopen cycles have not been supplied here. Following this observation, baseline runs were strengthened to require the same 20 selection samples as full runs, retaining the first interaction without a warm-up exclusion. The historical three-sample report is correctly rejected by that newer contract; its rejection is also recorded. No performance threshold or memory-retention criterion was automatically confirmed. Later product changes require the final gates to be run against their newly built HTML.

## Independent baseline review

The independent native reviewer read the actual compressed report and recomputed its uncompressed hash. This is valid diagnostic evidence, not an accepted T16 review. The PRD permits confirming its proposed thresholds after representative hardware baselines, but a single observed duration does not justify raising the acceptance threshold to fit that result. The proposals remain 60 seconds, 150 milliseconds and 33.3 milliseconds; the execution limits remain 300 seconds and 4 GiB.

The observed 215.570-second cold start is 3.59 times the proposed target and would require a further 155.570-second reduction, about 72.17%, to meet it. File opening and exact rebuilding account for 99.16% of that measured total. Progress observations cross from 983/2000 at 149.3 seconds to 1030/2000 at 154.1 seconds, then reach 1935/2000 at 209.2 seconds. Together with the bounded definition-pool implementation, these observations identify child geometry building and parent snapshot restoration as the next phases to profile; they do not identify an individual CPU hot function or justify a predicted speedup.

Twenty selection samples can resolve the current picking uncertainty while retaining the first interaction. The three required scenes, 30-minute active soak and twenty normal open/clear/reopen cycles are still required to establish coverage and memory retention. Completing those checks alone cannot remove the cold-start gap. No accepted review or replacement performance threshold was produced. Further native profiling and measured optimization are required before deciding whether the proposed cold target can be met reliably.
