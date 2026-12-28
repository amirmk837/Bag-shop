# Staging Candidate source-refresh log

This ledger records only the guarded refresh of the inactive Staging Candidate
checkout. It is not a deployment approval.

## 2026-12-28 — attempt 1

- Candidate baseline: `a13e4c5d7f957eec34911e552495717f5167a9fc`.
- GitHub Actions run: [52347694049](https://github.com/amirmk837/Bag-shop/actions/runs/52347694049).
- The workflow authenticated to the Staging host, confirmed the exact refresh
  marker, transferred the helper and source bundle, and entered the remote
  helper.
- The helper stopped at the fail-closed validation of the preserved upload
  snapshot path because two Bash array expansions had been escaped as literals.
  This occurred before `refresh_started=1`; the Candidate uploads symlink was
  not removed and `git reset` was not called.
- The helper returned `CANDIDATE_BACKEND_REFRESH=FAIL`. The workflow then
  removed its uniquely scoped remote temporary directory.
- No Candidate checkout files, uploads, frontend build, environment file,
  dependencies, service, Nginx configuration, database or Production resource
  were changed. No payment request was sent.

## Retry preconditions and acceptance

The variable-expansion issue was corrected in the Candidate refresh helper and
covered by static tests. The retry must still verify the original baseline,
the preserved upload snapshot, the active API process CWD/PID, the fixed Live
Staging Nginx root, and the unchanged dependency manifests before advancing the
inactive Candidate checkout. On success, the Candidate source SHA must equal
the exact triggering GitHub commit; the Candidate uploads symlink must continue
to resolve to Live Staging uploads; the existing Candidate frontend build must
remain byte-identical; and the active API PID/CWD and Nginx root must remain
unchanged.

A successful source refresh is not API activation, a frontend cutover, a payment
acceptance test, or a Production deployment. The Staging API remains on the
existing Live checkout until the separate root-owned cutover wrapper is
installed by the server administrator and its guarded Staging-only procedure
is explicitly executed. Do not start a Sandbox provider round-trip while the
REQUESTED/PAID test-order reconciliation and cleanup gap remains unresolved.
Production live payments remain disabled.
