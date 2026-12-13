# Three representative scenes with twenty actual selection samples

All three unchanged reference scenes completed on candidate 3, with 20 actual tree clicks and 20 viewport hits per scene. Every sample, including the first interaction, is retained. The observed p95 selection values are below the original 150-millisecond proposal in all three scenes. The largest scene still exceeds the 60-second proposed cold-start target; this diagnostic run does not approve new thresholds or establish full T16 acceptance.

The measured standalone HTML is `153870b6d365176c1c41d17ae91186a2cebaf18b9073790db04f88eb2c7ca088` (20,498,444 bytes). Execution used a fresh visible Chrome `159.0.8154.58` browser per case, offline `file:` contexts, a 1920-by-1080 viewport, actual RTX 4060 Laptop hardware through ANGLE D3D11, an Intel Core i5-12500H and nominal 16 GB RAM. Windows Node was `v24.19.0`. Other validation browsers were closed during the run.

```powershell
node scripts/formcad-representative-browser.mjs --mode baseline --case all --channel chrome --gpu auto --headless false --cycles 0 --duration-minutes 0 --memory-budget-mib 4096 --load-timeout-ms 300000 --report reports/completion-candidate3-baseline-all20/report.json
```

The process exited 0 in 338.63 seconds and closed every browser. No deadline, memory budget, geometry fixture or performance criterion was relaxed.

| Definitions / occurrences | Cold start | Open and exact rebuild | Tree p95, 20 clicks | Viewport p95, 20 hits | Render interval p95 | Sampled browser private peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 / 1,000 | 25,295.71 ms | 23,529.32 ms | 58.15 ms | 22.21 ms | 16.90 ms | 2,370,125,824 bytes |
| 100 / 10,000 | 26,390.10 ms | 24,360.54 ms | 112.26 ms | 79.01 ms | 17.00 ms | 1,969,795,072 bytes |
| 1,000 / 10,000 | 215,486.47 ms | 213,638.51 ms | 134.50 ms | 90.24 ms | 16.80 ms | 3,399,041,024 bytes |

All 21,000 occurrence bodies across the three cases passed exact BRep and independent analytic-volume checks, and each canonical project hash was unchanged after selection, visibility and camera interaction. The largest scene retained 24,436,560 rendered triangles, 1,000 solid batches and 1,000 edge batches. Its maximum measured browser-private memory was 3.17 GiB, within the unchanged 4 GiB budget. These peaks are sampled values; they are not allocation-traced absolute peaks, GPU VRAM measurements or long-run retention results.

The largest scene's first viewport hit took 156.09 milliseconds. The other 19 took 82.88–90.24 milliseconds, giving the recorded nearest-rank p95 of 90.24 milliseconds. The first sample was neither discarded nor warmed up before timing. The tree target is located by ordinary visible search and scrolling before its click timer; each separately recorded `locationElapsedMs` keeps that preparation explicit. Render intervals measure completed scene-render submissions during real pointer orbit, not GPU completion timestamps.

With 100 definitions fixed, increasing occurrences from 1,000 to 10,000 added 1.09 seconds to this observed cold start. Increasing definitions to 1,000 at 10,000 occurrences added 189.10 seconds. This supports investigating per-definition native/checkpoint work for the remaining cold-start gap; it does not prove a single function's contribution.

`report.json.gz` preserves the unmodified raw report. Its uncompressed SHA-256 is `afd8dc5813ca5f18ec714673f43277ebd1700d092aec024066df456bd83570bc`. The report, compressed bytes and three screenshots all match actual Windows SHA-256 values in `manifest.json`. `summary.json` extracts measured fields without replacing the full observations. `validation.json` records independent strict baseline validation passing with matching source hashes, and full T16 correctly rejecting the missing 30-minute interaction and 20 actual open/clear/reopen cycles. Final source changes require a rebuilt artifact and final acceptance runs.
