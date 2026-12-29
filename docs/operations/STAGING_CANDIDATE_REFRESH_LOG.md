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

## 2026-12-28 — attempt 3: successful Candidate source synchronization

- Triggering commit / resulting Candidate source SHA:
  `c0c0ed141b66c59024673705ceff557eed44231d`.
- GitHub Actions Staging Runtime Diagnostics:
  [run 52351569836](https://github.com/amirmk837/Bag-shop/actions/runs/52351569836)
  completed successfully.
- The exact Git bundle was imported into the inactive Candidate checkout.
  The mapped-worktree checker passed with the complete 30-file preserved
  snapshot correctly ignored by `.gitignore`.
- All 13 Backend/Frontend source fingerprints matched the exact GitHub commit:
  Backend source, Prisma schema/migrations, tracked public assets, server
  entrypoint, dependency manifest/lock/config, Frontend source/public assets,
  HTML entrypoint, Vite config and dependency manifest/lock.
- Read-only Nginx inspection, asset inventory and persistent upload mapping
  passed. The dedicated Staging DB identity and all 61 applied migration
  checksums matched the Candidate source.
- The existing Staging API PID/CWD remained on the separate Live Staging
  checkout. Nginx configuration/root remained unchanged. No API restart,
  Nginx reload, database write/migration, payment request or Production
  operation occurred.
- Exact-head push Project Checks [#52351569820], Staging Preflight
  [#52351569807], CodeQL [#52351569793], PR Project Checks [#52351587306],
  Admin Notification Outbox [#52351587069], and PR CodeQL [#52351587330]
  all passed.
- The baseline for future marker-gated Candidate source refresh is now
  `c0c0ed141b66c59024673705ceff557eed44231d`. The cutover wrapper and future
  Candidate refresh helpers are pinned to this exact verified Candidate SHA.

## Next Candidate refresh preconditions and acceptance

The successful refresh above established the new current baseline
`c0c0ed141b66c59024673705ceff557eed44231d`. Any later Candidate refresh must
start from exactly that baseline and must verify
the preserved upload snapshot, the active API process CWD/PID, the fixed Live
Staging Nginx root, and the unchanged dependency manifests before advancing the inactive Candidate checkout. On success, the Candidate source SHA must equal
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
