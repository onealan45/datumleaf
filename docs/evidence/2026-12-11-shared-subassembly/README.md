# Shared subassembly navigation: candidate evidence

This directory preserves actual Windows Chrome and Edge results for candidate HTML
`153870b6d365176c1c41d17ae91186a2cebaf18b9073790db04f88eb2c7ca088`.
The manifest records hashes computed on Windows; every copied file was checked
again after transfer. Original reports and images are unchanged.

Both initial runs passed the physical and persistence checks: three-level shared
navigation, two linked instances, visibility, replacement cancellation, exact
volume and BOM changes, unchanged mates/IDs/placements, Undo/Redo, and real saved
project reopening in a fresh browser context. The screenshots nevertheless
revealed an untested defect: after returning to the root, the inspector still
referred to an occurrence belonging to the former active definition.

The stricter driver was then run against the same unchanged candidate HTML. It
failed on its first run with `occurrence-inspection-spare` instead of the required
empty selection. That red report is preserved in
`completion-candidate3-subassembly-selection-red/`. The earlier green reports do
not establish that navigation selection was correct and cannot satisfy the newer
verifier contract.

The source fix clears view-local selection, isolation, export selection and
select-other state when the project/active-definition scope changes. It is in the
shared post-document-change pipeline so that Undo/Redo follows the same rule.
Verification of that fix requires a newly built HTML and new actual browser
reports; no historical result is rewritten as evidence for new bytes.

Candidate 4 (`f68653f0…de45c8068`) passed the new stale-selection assertions in
both actual browsers. The screenshots show an empty inspector after returning.
The first formal evidence check still rejected those reports because this new
driver omitted the real browser user-agent field. The reports and rejection
receipt are preserved. The driver now records `navigator.userAgent`; it must be
run again to produce acceptable evidence instead of filling in historical data.

The second candidate-4 run did execute the complete workflow again in Chrome
and Edge. Both passed all eight checks and the formal evidence validator with
their actual user agents and downloaded project bytes. Those four original
files are under `completion-candidate4-subassembly-r2-*`; the separate r2
manifest, inventory and validation receipt bind them to the same `f68653f0…`
HTML. This verifies the candidate navigation fix, not a later HTML or the
overall PRD release.
