# Offline nested worker origin repair

## Reproduced failure

The actual Windows Chrome 159 run of HTML `2bb670963326f6469125b63a278cbbb20cadc9ef2c00901fbea5951f2cdb0bef` could not open the 50-definition pool. Native progress reached `definitions 0/100`, showing that the parallel tasks had been selected. The parent then returned a kernel error saying its `blob:null/...` script could not be accessed from origin `null` when constructing a child Worker. No child was created and no exact bodies were published.

The original driver only waited for five browser worker targets and eventually timed out. Page/console/network errors were empty because this failure was delivered through the kernel message protocol. `before-diagnostic.json` preserves the same failure with the repaired diagnostic oracle, including target history, document/revision state and the actual kernel error.

## Controlled origin experiment

A tiny worker experiment ran under the same original file:// HTML and unchanged CSP:

| Child source | Child worker type | Observed result |
| --- | --- | --- |
| Reused document-created parent Blob URL | classic | SecurityError |
| Reused document-created parent Blob URL | module | SecurityError |
| New Blob URL created inside the parent worker | classic | Child replied successfully |
| New Blob URL created inside the parent worker | module | Worker error |

`blob-origin-probe.json` records these outcomes. Switching the type alone was insufficient. The production repair therefore gives the parent an origin-owned classic worker source.

## Repair and resource ownership

The offline packager wraps its existing kernel bundle in a named bootstrap function. When a definition pool first needs a child, the running parent stringifies that function into one Blob URL created in its own global scope. All four bounded children share it. The bootstrap does not allocate child source eagerly, and does not store a separate raw source string after creating the Blob.

Each child releases its reference on termination or worker error. The last release revokes the URL, and a later pool creates a new one. Constructor failure releases an otherwise unused URL while preserving any source still in use. Repeated, reentrant and throwing termination cannot decrement ownership twice. The Node adapter and ordinary HTTP module-worker path are unchanged.

Five Node ownership tests use actual Blob URL allocations with a controlled Worker constructor to exercise normal and failure branches. They check that revoked URLs are absent from the Node Blob registry. Actual browser threads and exact geometry are verified separately by the Windows lifecycle run.

## Windows before/after result

The isolated candidate applies the same production wrapper to the saved original HTML. It preserves the original kernel payload byte-for-byte and retains exactly one copy. HTML size increases from 20,479,563 to 20,480,548 bytes: **985 bytes**, with unchanged CSP. The candidate SHA-256 is `247c3721a1565e60c10a71be215793e9bf5b10d1c1c8aaeb6281d1d76b948ccf`.

The same finalized driver fails promptly on the original HTML and passes on this candidate:

- The browser exposes one parent plus four actual child workers. All children share one Blob URL distinct from their parent's URL.
- User cancellation removes all five worker targets; none return during the 1,500 ms stale-result window, and the pending document remains unchanged.
- Retry completes all 50 exact valid single-solid bodies and all independent analytic volume checks. Only one parent remains.
- Opening the five-definition replacement removes the old parent, publishes the five correct exact bodies, and leaves only the new parent.
- No page, console or network errors are recorded.

`candidate-pool.json` is the unmodified Windows report. Each copied report was checked against its original remote SHA-256. The driver retains the original 5/0/1 target requirements and now records native messages, observed targets and state transitions, failing promptly on native errors or page crashes.

## Integrated candidate2 verification

After the full source sync, build and integrity check, the same driver also passed sequentially on Windows Chrome 159.0.8154.58 and Edge 158.0.4370.61. Both runs first checked the integrated HTML SHA-256 `9326fa39b4489aaf936940e6e9c6447e1cf72f6f2041621f070251c09c89ff47` (20,483,069 bytes).

`integrated-chrome.json` and `integrated-msedge.json` preserve the original reports. Each independently records five live workers, cancellation to zero with the 1,500 ms stale-result window, retry with all 50 exact analytic volumes and one retained parent, then five exact replacement bodies and a new parent. Both processes exited 0 and closed their browsers. The copied files match their remote SHA-256 values.

## Scope

The isolated candidate demonstrates the origin fix, and the additional integrated reports verify the bounded lifecycle on the identified candidate2 artifact. Subsequent HTML changes require verification against their own hash. No large-model benchmark, GPU measurement or T16 acceptance claim is made here. The existing 300-second and 4-GiB gates were not changed.
