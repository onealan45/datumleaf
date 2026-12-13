# Node worker startup delivery

The two candidate-2 CI runs both passed 139 of 141 document/kernel regressions.
The native scale and definition-pool tests timed out before receiving their first
pooled result. The original runs remain available:
[push](https://github.com/onealan45/datumleaf/actions/runs/48823458742) and
[PR](https://github.com/onealan45/datumleaf/actions/runs/48823539476).

## Reproduction and fix

An isolated Node 22.13.1 runtime reproduced the same 60-second pool request
timeout locally. A smaller real-worker probe sent one memory request immediately
and a second after the kernel's ready signal. Node 22 lost only the initial
request; Node 24.24.0 delivered both. This is an observed difference in the
application's startup behavior, not a claim that Node itself is defective.

The Node shim attached its `parentPort` listener before dynamically importing the
browser kernel. A message dispatched during import was forwarded to an empty
handler set. The fix buffers those messages until the actual module handlers
exist, then delivers them in arrival order. It changes no geometry, browser
worker, request identity or performance threshold.

The new `headless-kernel-startup` regression sends two memory queries and a real
five-family exact rebuild before readiness. Both Node 22 and Node 24 passed all
three request deliveries, valid BREP and persistent topology checks, and all five
independently computed analytic volumes.

## Further pool verification

The first full fixed-pool run was interrupted when a concurrent application build
removed its compiled worker entry. That raw failure is explicitly preserved as
`node22-pool-interrupted-by-build.json`; it establishes neither product failure
nor success. Builds and tests using the compiled entry are now run sequentially.

A subsequent uninterrupted run passed cold/warm equivalence, project-reference
isolation, incremental/fresh-worker equivalence, child-error refusal, mixed
dependencies, cancellation and supersession. Its cleanup-window control then
timed out while waiting for the entire real 50-definition build: that predicate
had used the short 10-second worker-discovery wait, although the unchanged build
request deadline is 60 seconds. The corrected control uses that existing
60-second request deadline and records its actual wait. It still requires actual
child termination, enters the same 200 ms cleanup window, rejects the obsolete
request, and checks native resource release. No product deadline or cancellation
assertion was relaxed.

That longer synchronization wait still requires a complete new passing pool run;
the partially passing report is not promoted to green. Final CI must run all
regressions on its actual Node 22 environment. Every raw file here is unchanged
and bound by the accompanying manifest.
