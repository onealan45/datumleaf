# Assembly selection refresh

Selecting an existing body used to rebuild the entire assembly tree through
`selectBody → renderHistory → renderAssemblyTree`, even though selection does
not change the tree structure. The semantic-selection wrapper also refreshed
the meshes before installing the final multi-selection. The change retains
existing rows, installs the complete selection, and updates the row classes,
context panel and mesh presentation once. Part-document selection keeps its
existing history refresh. Exact raycasting and occurrence identity are
unchanged.

## Actual Windows measurements

The four JSON reports record the original rich 10-definition / 100-occurrence
and 100-definition / 1,000-occurrence fixtures, loaded as exact geometry in
offline Chrome on an NVIDIA GeForce RTX 4060 Laptop GPU through ANGLE /
Direct3D11. Every occurrence passes its analytic-volume check. Each measurement
uses six real UI clicks and waits for the expected selection and a completed
render. The nearest-rank p95 therefore equals the largest of these six samples;
it includes browser automation transport and is a focused diagnostic, not a
large-sample latency estimate.

| Measurement | Before | After |
| --- | ---: | ---: |
| 10 / 100 viewport selection p95 | 40.07 ms | 22.93 ms |
| 100 / 1,000 viewport selection p95 | 155.35 ms | 46.72 ms |
| 10 / 100 tree selection p95 | 64.31 ms | 60.57 ms |
| 100 / 1,000 tree selection p95 | 84.18 ms | 86.96 ms |
| 10 / 100 viewport: added / removed tree nodes | 660 / 660 | 0 / 0 |
| 100 / 1,000 viewport: added / removed tree nodes | 6,060 / 6,060 | 0 / 0 |
| First tree row survives viewport selections | No | Yes |

Viewport p95 falls by 42.8% and 69.9% respectively in these runs. Tree selection
already retained its rows; these results do not demonstrate a tree-selection
speedup.

The before 100 / 1,000 viewport CPU profile contains 927.48 ms of sampled time.
`renderHistory` accounts for 170.14 ms inclusive, `renderAssemblyTree` for
110.21 ms, and raycasting for 15.95 ms (about 1.7%). Inclusive times overlap and
must not be added. Together with the observed node replacement, this identifies
unnecessary UI reconstruction as the first fix; no bounding-box-only picking,
BVH, tessellation reduction or raycast shortcut was introduced. The compressed
raw Chrome CPU profiles are included for independent inspection.

## Correctness controls

Both after runs additionally pass actual UI checks outside the timed samples:

- Shift-selecting two bodies highlights both bodies.
- Clicking the center of a bearing's through-hole selects no body.
- Hiding an occurrence through its visible tree control makes its chamber
  unpickable; restoring visibility makes the same exact body pickable again.
- After restoring visibility, canonical document JSON has the same SHA-256 as
  before selection.
- No page errors, console errors or HTTP requests occur.

Fixture SHA-256 values match across before and after. The before HTML SHA-256
is `e6f3b49a2a2af828c8a3e845de8bc5656a63f6097082266519ae99ec4ace94a0`;
the after HTML SHA-256 is
`169623ca70a4c3c5c8dd8a6b3eb6d83f3fe6340d274d62b499ea55789fe3865f`.
The after build also contains the concurrent T03 and F11 changes. The paired
runs establish behavior on those two actual builds; the DOM counts and CPU
profile supply direct evidence for the selection-refresh mechanism.

## Reproduction and scope

Run against a built offline artifact with installed hardware Chrome:

```powershell
node scripts/formcad-picking-profile.mjs --case equipment-10x100 --report reports/picking/after-10x100.json
node scripts/formcad-picking-profile.mjs --case equipment-100x1000 --report reports/picking/after-100x1000.json
```

The driver accepts `--html`, `--channel` and `--executable`. It deliberately
limits this diagnostic to at most 100 original rich definitions. The six timed
samples are identical between the recorded before and after driver versions;
the additional correctness controls were added after the baseline capture.
`manifest.json` records the captured files and current diagnostic source hashes.

These focused results do not certify the 1,000-definition / 10,000-occurrence
T16 workflow, its original picking thresholds, frame-rate gate, memory gate or
thirty-minute soak. Those gates require the final complete artifact and the
unchanged full fixture.
