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

## 2026-12-28 — attempt 2

- Triggering commit: `dd231f28b600b4ed8dacee8e655959b05da15fd7`.
- GitHub Actions run: [52349199972](https://github.com/amirmk837/Bag-shop/actions/runs/52349199972).
- The Git bundle was verified and imported. Candidate advanced from the pinned
  baseline, but the final mapped-worktree check rejected the preserved upload
  snapshot because the new Candidate `.gitignore` intentionally hides
  `back-end/public/uploads-preserved/` from Git status.
- The helper returned `CANDIDATE_BACKEND_ROLLBACK=PASS`; the previous Candidate
  revision and Live-Staging uploads symlink were restored. The active API PID
  and CWD, Nginx root, database and Production were not changed.
- The mapped-worktree checker was corrected to accept either all 30 preserved
  files visible in Git status or all 30 physically present and fully ignored;
  partial visibility is still rejected. A dedicated ignored-snapshot fixture
  now passes in CI. The helper also records the checker's exact safe reason on
  future failures.
- Project Checks, Staging Preflight and CodeQL passed for the corrected
  integration commit `75dfc6740a57a22581e1f9b5bf1428ae03bc342b`.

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
