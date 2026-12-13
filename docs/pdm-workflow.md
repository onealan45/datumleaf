# Datumleaf project versions and review

Open **Manage > PDM** to track versions, branches, and review decisions. The offline editor saves these records inside the `.mcad` file under `project.extensions.pdm` using the `partmode.pdm/v1` schema. Save the project after each change you want to keep.

## Content versions

Each version records a project snapshot, its SHA-256 hash, parent IDs, author, timestamp, and message. The snapshot excludes the PDM records. The initial version has no parent. Checkout verifies the hash and rejects a mismatch with `PDM_VERSION_TAMPERED`.

New versions require a change on the active branch. The editor rejects a stale `expectedHeadVersionId` with `PDM_HEAD_CONFLICT` and unchanged content with `PDM_NO_CHANGES`.

## Branches

Save a version before switching branches to keep your edits. **New branch** starts at the selected version and checks it out. **Check out branch** replaces the working model with the selected branch's latest snapshot. Both actions preserve the PDM records.

## Review and release states

| Action | Required state | Result |
| --- | --- | --- |
| **Submit review** | `work-in-progress` | Starts a new round in `in-review`. |
| **Approve** or **Reject** | `in-review` | Records one decision per reviewer per round. |
| **Return for changes** | `in-review` with a rejection in this round | Returns the version to `work-in-progress`. |
| **Release** | `in-review` with enough approvals and no rejection in this round | Marks the version as `released`. |
| **Mark obsolete** | `released` | Marks the version as `obsolete`. |

The editor compares the **Actor ID** you enter with the version author's ID and rejects a match for review decisions. It does not authenticate the person behind an ID. The manager requires one approval for release. A typed release operation can require 1 to 20 approvals.

## Typed operations

- `pdm.initialize`
- `pdm.version.create`
- `pdm.branch.create`
- `pdm.branch.checkout`
- `pdm.review.submit`
- `pdm.approval.record`
- `pdm.review.return`
- `pdm.version.release`
- `pdm.version.obsolete`

PDM operations use the same atomic transactions as modeling commands. Project inspection and change sets identify branches as `pdm-branch` and versions as `pdm-version`.
