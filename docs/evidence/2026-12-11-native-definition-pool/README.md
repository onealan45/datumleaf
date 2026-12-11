# Bounded native definition pool

This directory preserves actual component measurements taken during development. They are not final Windows or T16 release evidence. Each benchmark records the source identity it measured; later lifecycle and drawing changes require a fresh integrated build and verification.

## Measured geometry and performance

The original rich 1,000-definition / 10,000-occurrence dataset took 540,624.523 ms in the serial baseline. The product definition pool rebuilt the same dataset in 204,441.857 ms, below the unchanged 300,000 ms native gate. All 10,000 analytic volumes and valid single-solid BREP checks passed.

The full geometry, persistent topology names and every mesh buffer have the same SHA-256 as the serial result: `58c466f6586096df157dbc0f822ba12260e02de18003676b4d13608b4a6d20d3`. Both results have 265,200 occurrence faces, 26,520 source faces and 2,443,656 source triangles. No fixture simplification or tessellation reduction was used.

The measured Node process RSS peaked at 2,299,424,768 bytes, including all nested worker threads. The retained parent WASM heap was 50,331,648 bytes after the workers finished. These are Node measurements; they do not establish a Windows browser/GPU process-memory pass or a total-process memory improvement over the serial baseline.

## Ownership and reuse

The cold path uses at most four workers for eligible independent definitions. Each child produces exact feature checkpoints and the existing persistent mesh representation. Children terminate before the parent restores final exact BREP carriers and independently verifies their geometry. Subsequent assembly solving uses the original path. Warm rebuilds retain incremental checkpoints; imported resources, external projections and other unsupported dependency cases remain on the serial path.

Native hash codes are used only to select candidate buckets. `IsSame` remains the final identity test. Forced collisions preserve the naming and registry corpus; no hash or traversal position becomes a persistent reference.

## Validation and limits

The included lifecycle report covers cold/warm/fresh-worker consistency, updating one definition while reusing 49, exact child error propagation, mixed external projection dependencies, progress identity, mid-build cancellation, supersede, restart and actual nested-thread termination. Independent review subsequently reproduced a cancellation window after all child results arrive but before asynchronous cleanup finishes. The original lifecycle report does not cover that window; its repair and added regression must pass before release.

Windows verification must observe real embedded parent/child worker targets, cancellation to zero workers, retry to one retained parent, and project replacement. Full T16 still requires real hardware, all three rich cases, complete browser-process memory, 20 product open/clear cycles and a 30-minute active soak against the final HTML.

Raw report identities are in `manifest.json`. Reproduction commands and the original source snapshot are in `native-ready.json`.
