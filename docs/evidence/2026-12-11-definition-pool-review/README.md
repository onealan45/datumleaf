# Native definition pool: independent review repairs

## Result

Two reproduced defects in the new pool were repaired. The focused production-worker lifecycle command completed with exit code 0 and all 10 checks passed on Linux. This directory preserves the final report and the smaller diagnostic records; it does not establish Windows browser, GPU, or final T16 release acceptance.

## Cleanup-window cancellation

All definition replies may arrive before asynchronous child termination completes. Previously, a release or newer rebuild received during that cleanup await could abort an already-completed controller without rejecting the successful snapshot return. The obsolete rebuild could then restore and publish old geometry after the newer request was accepted.

State-changing requests now carry a private request-sequence guard. The guard is checked after kernel initialization, after child replies, after the pool cleanup barrier has been resolved, and before delayed rebuild replies. Resolving the cleanup barrier before checking request identity lets the newer request proceed while the old request rejects with `KERNEL_REQUEST_CANCELLED`. Old snapshots cannot enter the parent cache after that guard fails.

The regression uses actual parent and nested Node workers. It wraps real child termination and waits 200 ms only after termination has completed, making the existing cleanup-await window deterministic. Both release and a replacement rebuild are issued inside this window. The obsolete request must reject; no obsolete rebuild-result may appear; all nested workers must be gone. Release leaves zero cached bodies, and replacement leaves exactly the five bodies belonging to the new document. `cleanup-probe-after.json` is a post-fix diagnostic; the comprehensive check is in `lifecycle-after.json`.

## Whole-project display references

The child input previously spread the full project while replacing its resources with an empty array. A valid project-level embedded reference mesh therefore remained in `extensions.meshReferences` without its resource. Preparing this child input failed with “Reference mesh geometry is absent from the project bundle.” `reference-isolation-before.json` records this source-construction/validation reproduction; it is not a full worker benchmark.

The child input now lists its exact-definition fields explicitly: schema and project identity, name and units, global parameters and materials, the effective part definition, and empty assembly/configuration/resource collections. Whole-project display metadata stays in the parent. Eligibility still excludes imported exact geometry and external sketch projections from the parallel path.

The added production-worker regression rebuilds 50 definitions plus one embedded OBJ reference mesh. It confirms the pool was used, the full parent canonical hash is preserved, and exact BREP, physical properties, persistent topology names, and mesh buffers match the fixture without the display reference. The shared exact-evidence SHA-256 is `ea9777c4dce2f64407ed88ade035aacef94983b4a40f3791593384301427bfd1`.

## Retained verification

The same focused run also covers cold/warm equivalence, one changed definition with 49 reused bodies, fresh-worker equivalence, matching serial diagnostics for failed child geometry, mixed external-projection dependencies, progress scope, cancellation during active work, parent termination with all nested heartbeats stopped, and restart. No full-size benchmark was repeated and the 300-second / 4-GiB gates were not changed.

Read-only review of the topology indexing and prepared-mesh ownership found no additional demonstrated identity or aliasing defect: hash buckets retain `IsSame` as the final identity check; restored shapes own their checkpoint name tables; prepared meshes require the same shape and name-table objects, are consumed once, and are discarded when the shape is deleted. This is a scoped review conclusion, not proof of every possible feature combination.

## Reproduction and identity

Run after the normal headless build prerequisites are present:

```sh
node scripts/formcad-definition-pool.mjs reports/native-pool-review/definition-pool-final.json
```

The lifecycle report records source hashes. At that run, `studio-kernel.worker.js` was `7ecbe02c6890755464a04cbcbce9faf7d8e0804bb26617635d4878fcadfb97ce`, and the lifecycle script was `5a1b7de5ce656833acfeca2f96736daafdb336670e0408c53fc3b921009bdce5`. A later source change requires appropriate integrated verification; these component results do not identify a frozen HTML release artifact.
