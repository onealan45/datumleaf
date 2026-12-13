# Windows hardware identity for cross-machine evidence

The former `sha256-hostname-v1` identity could reject separate Windows runners that reuse the same hostname. It could also treat a renamed copy of the same host as a different machine. The distinct-host requirement remains in place; the Windows identity now hashes a normalized SMBIOS UUID.

## Implementation

`scripts/host-identity.mjs` executes Windows PowerShell with `execFile`, without a shell, profile, or interactive prompt. It queries `Get-CimInstance -ClassName Win32_ComputerSystemProduct` for UUID, with a 10,000 ms timeout and bounded output. Canonical lowercase UUID formatting is hashed with SHA-256 and reported as `sha256-smbios-uuid-v1`. Empty, malformed, multiple, all-zero and all-F values are refused. Query failure and timeout also fail closed. Raw UUIDs and subprocess output are not included in reports or failure messages.

There is no random, boot, process, job, region or hostname fallback for Windows. Ordinary Linux browser reports retain their existing hostname method; the transfer verifier explicitly requires Windows hardware identity.

Both browser and transfer verifiers record the identity helper's source hash. The transfer verifier validates the source browser's current helper identity, and the release checker requires current dependency hashes on both reports. Cross-machine acceptance also requires two different Windows SMBIOS hashes and a consistent echoed source identity, alongside the existing saved-project, HTML, geometry, resource and resave checks.

## Verification

`verification.json` records stable source hashes and successful exits for:

```sh
node --test --test-reporter=tap scripts/host-identity.test.mjs scripts/formcad-release-evidence.test.mjs
node --check scripts/offline-browser-smoke.mjs
node --check scripts/offline-transfer-smoke.mjs
git diff --check
```

The combined run passed all 58 tests, including seven identity-helper tests and 14 cross-machine rejection cases. They cover normalization, invalid/placeholder UUIDs, identity stability after hostname changes, different UUIDs with reused hostnames, bounded query settings, unavailable or timed-out queries without fallback, Linux ordinary-report compatibility, legacy identity rejection, missing/stale/duplicate helper hashes, source identity substitution, wrong operating systems, substituted projects and changed exact geometry.

The same helper was synchronized alone to the authorized isolated Windows repository and executed through Remote Desktop Commander. Two actual CIM reads returned the same valid hash and method. The helper SHA-256 matched the tested local source: `88c898d65c9fee4474b0d63a8610058a134fe12720183cad4b5a36a7e58e291f`. `windows-probe.json` preserves only the hashed identity. No browser was started, and no Windows build or repository reset was performed.

## Evidence boundary

This is a stronger machine identifier than hostname, including for virtual Windows machines whose firmware supplies the UUID. It is not remote hardware attestation. If two machines expose the same UUID, or either UUID cannot be read, distinct-machine acceptance remains blocked.

The historical CI result for 66f089 is unchanged. This single-machine probe establishes availability and repeated-read stability; it does not establish a successful cross-machine transfer. A fresh source and target run must produce different valid hardware hashes and satisfy the complete existing portability gate against the final artifact.
