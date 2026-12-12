# Shared exact edge rendering

Repeated occurrences previously copied every edge position and color into a
single expanded buffer. The replacement keeps each source edge geometry once
per material bucket and supplies one transform and color per occurrence. It
uses the existing exact edge polylines. Original body and edge objects remain
the picking targets; selected or partial edge ranges retain the existing
expanded fallback.

## Measured allocation comparison

`allocation.json` compares both implementations in separate fresh Node
processes, using the same production-kernel response from the unchanged rich
100-definition / 10,000-occurrence fixture. All 10,000 analytic volume checks
pass. Every source position, placement and color is checked; both paths
represent 39,756,800 edge segment vertices.

| Measurement | Expanded baseline | Instanced edges |
| --- | ---: | ---: |
| Actual render buffer payload | 954,163,200 bytes | 5,530,816 bytes |
| Construction elapsed time | 1,593.21 ms | 19.62 ms |
| Process RSS increase during construction | 951,418,880 bytes | 5,505,024 bytes |
| Process high-water RSS | 1,206,390,784 bytes | 264,425,472 bytes |
| Created edge render objects | 1 | 100 |

The actual payload falls by 99.4203%. These are CPU allocation measurements,
not GPU VRAM measurements. High-water RSS includes reading and checking the
native response. Garbage collection can make a process-memory delta differ
from the retained render payload; the report preserves both measurements.

The comparison ran on Linux using Node 24.24.0. Source and native-response
hashes are recorded in the report. It can be reproduced from a V8-serialized
`{ project, result }` production response with:

```sh
node scripts/formcad-edge-instancing-allocation.mjs \
  --native reports/scale-investigation/native-100x10000.v8 \
  --report reports/edge-instancing/allocation.json
```

## Actual Windows WebGL verification

`browser-hardware.json` records the focused test on an NVIDIA GeForce RTX 4060
Laptop GPU through ANGLE / Direct3D11. The observed renderer is hardware, not
SwiftShader. The expanded and instanced implementations render identical
pixels in five nonblank scenarios: ordinary colored and transformed edges,
clipping, intersecting clipping planes, selected-edge fallback and visibility.
Every scenario has zero differing pixels. Twenty render/dispose cycles each
return the renderer's geometry count from one to zero. There are no WebGL,
page or console errors. `edges-hardware.png` captures the final visible scene.

The Windows command used the installed Chrome executable:

```powershell
$env:FORMCAD_TEST_GPU='hardware'
$env:PUPPETEER_EXECUTABLE_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'
node scripts/formcad-edge-instancing.mjs reports/edge-instancing/browser-hardware.json
```

CPU regression checks cover transformed positions, colors, source ownership,
selected and partial range fallback, empty data, and 10,000 occurrences:

```sh
node --test scripts/shared-edge-batches.test.mjs scripts/render-edge-buffers.test.mjs
```

## Scope

This focused evidence does not certify the complete T16 workflow, the original
1,000-definition fixture, its frame-rate target or its thirty-minute soak.
Sharing edges increases draw calls from one per material bucket to one per
repeated source geometry. The original rich hardware workflow must measure
that submission cost along with the memory reduction. Native rebuild,
canonical topology, exact geometry and all acceptance limits remain unchanged
by the edge rendering change.
