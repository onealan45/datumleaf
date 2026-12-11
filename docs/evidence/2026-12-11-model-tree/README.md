# Windowed and searchable model tree

This evidence covers the design-tree requirement in PRD sections 3 and 7. It does not replace the full T16 hardware, cold-start, frame-time, soak or open/close acceptance runs.

## Implemented behavior

The assembly tree keeps stable logical occurrence rows independently of mounted DOM elements. Large assemblies mount only the existing sidebar's visible window and a small overscan. Search preserves matching ancestors, temporarily reveals matches under collapsed parents, and restores the original expansion state when cleared. Keyboard navigation can reach rows that are not mounted. BOM and viewport selection reveal the same exact runtime body, and export selection survives unmounting.

Part documents use their existing feature, body, sketch and datum rows with semantic-name and ID filtering. The same search is available from the mobile Model panel. Selection of an already mounted occurrence updates state without replacing its rows.

An ordinary exact project open now frames the complete settled geometry once when the file has no active saved orientation. This completion is bound to the original project/revision/hash and camera generation; a later document, manual navigation or subsequent edit cannot claim that initial framing. The verifier projects the observed raw assembly bounds through the actual camera matrices, and also exercises manual view input during rebuild, two later visibility edits and a fresh file with a saved orthographic view.

The complete T16 verifier still uses its original rich geometry, target entities, 20 tree clicks, 20 viewport hits and unchanged thresholds. It now locates each tree target using the visible search and normal scrolling before starting the click-to-render timer. That preparation is reported separately as `locationElapsedMs`.

## Candidate 1 observation

The first actual Windows Chrome run used HTML SHA-256 `2bb670963326f6469125b63a278cbbb20cadc9ef2c00901fbea5951f2cdb0bef` and Chrome `159.0.8154.58`, with a fresh offline `file:` context. The unchanged representative fixture had 10 definitions and 1,000 exact bodies; every analytic volume passed.

| Observation | Recorded result |
| --- | ---: |
| Complete logical tree rows | 1,100 |
| Initially mounted rows | 28 |
| Mounted rows at keyboard End | 34 |
| Mounted rows after BOM reveal | 33 |
| Mounted rows after viewport reveal | 34 |
| Child-list mutations on repeat selection of a mounted row | 0 |
| Page/console errors and network requests | 0 |

All nine functional checks passed, including collapse/search restoration, exact body identity, export state, keyboard navigation, BOM/viewport reveal, unchanged canonical data, all four Part search categories and the 390-by-844 mobile panel. Raw observations and three screenshots are retained in `candidate1/`.

Visual inspection found that a datum name inherited a 22-pixel icon grid column and wrapped vertically. The follow-up CSS fix gives datum-row labels the full text column, with the name and type on separate lines. The browser verifier now measures the visible mobile label width and height, and release validation rejects the previous narrow-column result. Candidate 1 is therefore diagnostic evidence only; it is not the current final UI acceptance report.

The same screenshots exposed a separate initial camera problem: ordinary exact files without a saved orientation retained the previous small scene's framing. Clicking a standard view fit the whole model, proving that the complete scene was present. The guarded exact-open framing fix and its positive and negative controls are included in the next candidate verification.

## Reproducible verification

```sh
node --test scripts/model-tree.test.mjs scripts/formcad-release-evidence.test.mjs
node scripts/offline-model-tree-smoke.mjs --executable <chrome.exe-or-msedge.exe> --html dist/Datumleaf.html --report <new-directory>/report.json
```

The pure tests exercise 10,000 logical rows, stable body mapping, bounded windows and search/expansion behavior. The browser verifier performs ordinary visible UI interactions; its debug reads observe geometry, selection and canonical hashes. Release contracts independently require the exact browser/platform, current HTML, verifier and fixture/helper hashes, bounded DOM evidence, all functional checks and readable mobile labels. Synthetic validator fixtures and deliberately altered reports test refusal behavior; they are not browser execution evidence.

Current final candidate verification will be added after the corrected HTML is rebuilt and both target browsers have run.
