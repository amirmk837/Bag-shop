# Persoona Payment & Operational Acceptance

This runbook is the release gate for the payment subsystem. It distinguishes automated verification from a real provider round-trip. A green CI run is not evidence that Zarinpal accepted a live request or delivered a callback.

## Current verified baseline — 2026-12-28

- Current integrated candidate: `feature/persoona-completion-pass`, commit `843abecc66cd1197684300747aebba054a05505f`; PR #51 remains OPEN and Draft.
- Candidate frontend is built with `VITE_PAYMENT_FLOW_READY=true` (278 modules; 68 assets). Its build metadata confirms the Staging API/site origins and `serverLivePaymentsAllowed=false`. The build is not yet served by Nginx.
- The Staging runtime diagnostic [run #52335702376](https://github.com/amirmk837/Bag-shop/actions/runs/52335702376) passed read-only checks: dedicated Staging DB identity, 61/61 Candidate migrations with all checksums matching, Sandbox payment settings row/encrypted merchant present, callback URL correct, and `ZARINPAL_SANDBOX=true` with `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`.
- Candidate upload mapping now resolves to the existing Staging upload store. The diagnostic compared 32 files in each root; all shared paths matched, with zero extra/missing paths or content mismatches. The original Candidate upload snapshot remains separately preserved.
- Core Staging HTTP preflight [run #52335702401](https://github.com/amirmk837/Bag-shop/actions/runs/52335702401) passed: frontend, backend root and Products API responded successfully. This check is health-only; it does not prove Candidate is active and sends no payment request.
- The API process still runs from `/var/www/persoona-staging/back-end`, and the frontend vhost still serves the old `front-end/dist`. The Candidate backend and frontend have not been cut over. No Staging service restart or Nginx reload has been performed.
- Exact PR-head checks on `843abecc` passed: Project Checks [#52335710737](https://github.com/amirmk837/Bag-shop/actions/runs/52335710737), CodeQL [#52335710736](https://github.com/amirmk837/Bag-shop/actions/runs/52335710736) (zero new alerts), and Admin Outbox [#52335710673](https://github.com/amirmk837/Bag-shop/actions/runs/52335710673). The new descriptor-based private backup/evidence I/O tests also passed.
- CI payment tests use controlled/mocked provider responses. They do not prove that Zarinpal accepted a real Sandbox request or sent a callback. No Sandbox StartPay, redirect, callback or provider Verify round-trip has been completed.

## Callback verification authority

- The browser-returned `Status` query parameter (`OK` or `NOK`) is untrusted input. The callback controller passes only the stored `Authority` to the payment service; `Status` never decides whether a payment is accepted or rejected.
- The service looks up the existing payment by its stored `Authority`, then sends the stored merchant snapshot, stored `amountRial` and stored provider-environment snapshot to the server-side Zarinpal Verify endpoint.
- An order/payment can transition to `PAID` only when Verify returns code `100` or `101` and a non-empty reference ID. The reference is stored and uniqueness is enforced.
- A browser `Status=NOK` combined with a successful Verify response is treated as paid because the provider Verify response is authoritative. Conversely, a browser `Status=OK` combined with a rejected Verify response remains pending and is not paid. A missing reference, timeout or transport error also leaves the payment/order pending and reconcilable; it must never be treated as paid based on the redirect.
- An already-PAID record is returned idempotently without re-verifying the same callback. Concurrent callbacks converge on one financial transition and one durable `PAYMENT_PAID` outbox event.

## Environment isolation — mandatory

1. Use a dedicated Staging API and Staging database. Never point this procedure at Production.
2. Staging must set `STAGING_ENVIRONMENT=true`, `NODE_ENV=production`, `PORT=5001`, `TRUST_PROXY=true`, `ZARINPAL_SANDBOX=true`, `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`, `FRONTEND_URL=https://staging.persoona.ir`, `FRONTEND_ORIGINS=https://staging.persoona.ir`, and `PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback`. `DATABASE_URL` must target the dedicated `persoona_staging` database. `PAYMENT_SETTINGS_ENCRYPTION_KEY` must be a dedicated, valid 32-byte Base64 key. Use separate Staging JWT/database/storage secrets; never reuse Production secrets.
3. Configure a dedicated Sandbox Merchant ID through the authenticated admin payment-settings screen. Do not put credentials in source control, CI variables, chat, shell history, or screenshots.
4. Confirm the settings API reports `environment=SANDBOX`, `status=READY`, `serverPolicyAllows=true`, and the exact Staging callback URL before enabling the provider.
5. Build the Staging frontend with `VITE_PAYMENT_FLOW_READY=true`; otherwise the checkout radio option is disabled and PAY-02 cannot be executed. This is a UI-only switch: the backend's Sandbox mode and live-payment deny gate remain authoritative.
6. Confirm Production remains isolated: Production live payment enablement requires the explicit server-side `ZARINPAL_LIVE_PAYMENTS_ALLOWED=true` gate; never set this for Sandbox acceptance. Keep the Production frontend UI flag false until the separately approved live-payment release is ready.
7. Confirm Staging callback resolves over HTTPS and reaches only the Staging API. Do not use localhost or the Production callback.

## Sandbox acceptance sequence

Run each case once with a unique test customer/order unless the case explicitly tests replay.

| ID | Scenario | Pass condition |
|---|---|---|
| PAY-01 | Settings and isolation | Sandbox is READY on Staging; Production live-payments gate remains disabled. |
| PAY-02 | Start payment | A single order/payment is created, inventory is reserved once, and the browser is redirected to the Sandbox StartPay URL. |
| PAY-03 | Successful provider payment | Server-side Verify returns code `100` or `101` with a non-empty reference ID; payment and order become PAID exactly once; reference ID is persisted. This remains true even if the browser query says `Status=NOK`. |
| PAY-04 | Duplicate callback | Replaying the same callback does not create another order, payment, stock mutation, or duplicate PAYMENT_PAID notification. |
| PAY-05 | Failed/cancelled checkout | The browser `Status` value alone never changes payment state. Verify is still called for the stored Authority: a valid successful Verify makes the order PAID; a negative/non-success Verify leaves it pending and not PAID. Inventory is not released solely because the browser returned `NOK`; reconciliation remains available. |
| PAY-06 | Verify rejection / timeout | No false PAID state; ambiguous provider result remains pending/reconcilable and is surfaced to admins. |
| PAY-07 | Duplicate submit / retry | Repeated request with same idempotency key reuses the same logical checkout; changed address/cart/shipping/price with same key returns conflict. |
| PAY-08 | Bank transfer alternative | One order/payment and one stock reservation; receipt upload is private; admin approval/rejection changes state once. |
| PAY-09 | Admin observability | Outbox delivers the expected order/payment lifecycle notifications once; failures remain retryable and visible in logs/monitoring. |
| PAY-10 | Cleanup | Test orders are cancelled/closed using supported application flows; stock is restored once; no direct SQL edits. |

## Evidence to retain

For each case record: UTC timestamp, environment, order ID, payment ID, provider environment, masked authority/reference only, expected and observed state transitions, admin notification event keys, and CI/trace links. Never store card number, CVV, password, full Merchant ID, secret key, or raw payment credentials in the evidence.

## Stop conditions

Stop immediately and disable the Staging payment setting if:
- callback reaches any non-Staging host;
- an order becomes PAID without a successful server-side Verify;
- repeated callback/retry changes stock or creates duplicate financial records;
- a Sandbox run is routed to the Production provider endpoint;
- payment settings report an unexpected environment or callback URL;
- a provider response is ambiguous and the application attempts a second provider request rather than reconciliation.

## Latest Staging payment readiness — 2026-12-28

**Candidate source synchronized; Staging migration 62/62 and both rollback/cutover restore rehearsals are verified. Candidate API cutover and the real provider Sandbox round-trip remain pending.**

The inactive Staging Candidate application checkout is synchronized to
`c700625f4f9eb380d8e45220654ca9921540b726`. All 13 application source
fingerprints pass. Candidate's persistent uploads link points to the existing
Live Staging upload store, and its original 30-file upload snapshot remains
preserved.

The controlled Staging workflow applied exactly one additive migration:
`20261228180500_add_provider_confirmed_unpaid_audit_action`. The dedicated
`persoona_staging` database now records 62/62 migrations with matching
checksums, zero pending or failed rows, zero checksum mismatches, and no
database-only migration records. The active API process PID/CWD remained
unchanged while the migration ran.

### Pre-migration rollback point

A private backup was created immediately before the additive migration for
Candidate commit `c700625f4f9eb380d8e45220654ca9921540b726`:

- Backup: `persoona-staging-backup-20261228T190952Z-c700625f4f9e-f5956d`.
- Directory mode 0700; backup files mode 0600.
- Six backup files passed SHA-256 verification.
- PostgreSQL dump structure verification passed (304 TOC entries).
- Upload archive checks passed: Live 32 files and Candidate 30 files.
- Upload restore rehearsal passed; both source upload trees were left unchanged.
- This intentional pre-migration rollback point contains 61 applied migration
  records; the live Staging database now has 62.

Its isolated restore rehearsal passed in
[run #52366501533](https://github.com/amirmk837/Bag-shop/actions/runs/52366501533):
31 public tables and all 61 pre-migration records were restored to a private
local PostgreSQL 16 cluster. The live Staging database was inspected read-only.
The temporary cluster was stopped and removed, and private restore evidence
was written with mode 0600.

### Current 62-migration Candidate backup

A second backup was created after the migration, pinned to the exact Candidate
revision rather than the newer documentation/workflow commit:

- Backup: `persoona-staging-backup-20261228T192435Z-c700625f4f9e-3f3208`.
- `STAGING_DATA_BACKUP=CREATED`; `BACKUP_VERIFY_STATUS=PASS`.
- PostgreSQL dump structure verification passed (304 TOC entries).
- Live upload archive: 32 files; preserved Candidate archive: 30 files.
- The backup's source commit is the Candidate checkout SHA
  `c700625f4f9eb380d8e45220654ca9921540b726`.

The current-state isolated restore passed in
[run #52367924297](https://github.com/amirmk837/Bag-shop/actions/runs/52367924297):
31 public tables and all 62 applied migration records were restored to a
private local PostgreSQL 16 cluster. The live Staging database remained
read-only. The temporary cluster was stopped and removed; the restore
evidence was recorded in the protected backup directory as
`database-restore-rehearsal.json` with mode 0600.

The second backup is the latest verified Staging backup and is the one the
restricted Candidate cutover wrapper will validate. The first 61-migration
backup is retained separately as the pre-migration rollback point.

### Payment configuration and remaining operations

The Staging payment settings remain READY for Zarinpal Sandbox:
encrypted Merchant ID present, the exact Staging callback is configured,
`ZARINPAL_SANDBOX=true`, `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`, and the
payment setting is enabled. The Candidate frontend build has
`paymentFlowReady=true`, Staging API/site origins and
`serverLivePaymentsAllowed=false`.

**Candidate is not active yet.** The Staging API still runs from
`/var/www/persoona-staging/back-end`, not Candidate, and the Staging frontend
vhost still serves `/var/www/persoona-staging/front-end/dist`. The restricted
root-owned Staging cutover wrapper has not been installed or executed. No real
StartPay request, redirect, callback or provider Verify round-trip has been
sent. PAY-01 configuration is ready, but PAY-02 through PAY-10 remain pending
until the Candidate is safely activated and the real provider acceptance
sequence is executed. Production live payments remain disabled.

## Sandbox test-order cleanup and reconciliation — implemented, not yet exercised against provider

The application now has a narrow admin-only transition for definitive unpaid
Zarinpal Sandbox verification results:

- Only Verify codes `-21` (no financial operation found) and `-22` (transaction
  unsuccessful), with no reference ID, are classified as definitive unpaid
  results. A network/transport error, an unknown code, or any result carrying a
  reference ID remains unresolved.
- The transition is available only through the authenticated admin
  reconciliation flow, only for `ZARINPAL` / `SANDBOX`, and only when at least
  15 minutes have passed since the latest payment update. A compare-and-swap
  update changes the Payment from `REQUESTED` to `FAILED`; it does not cancel
  the Order and does not release stock.
- The decision is written to `AdminAuditLog` and an idempotent
  `PAYMENT_FAILED` admin notification outbox event. The reconciliation queue
  keeps the failed payment visible and explicitly identifies the next step as
  a separate administrator review/cancellation.
- After confirming the provider result, an administrator can separately cancel
  the still-`PENDING` order through the ordinary guarded order-cancellation
  operation. That separate action records the order transition and releases
  reserved stock once. The existing protections for `PAID`, `REQUESTING`,
  `REQUESTED` and bank-transfer review states remain in force; `forceOverride`
  is not a payment-cleanup mechanism.
- Production payment failures do not use this Sandbox finalizer. A successful
  verification (code 100/101 with a non-empty reference) stays on the normal
  PAID path. Unknown, recent, ambiguous or transport-failed results remain
  pending for manual provider reconciliation; no automatic retry or stock
  release occurs.

PostgreSQL integration tests cover the definitive unpaid path, audit/outbox
records, exactly-once notification, the separate later order cancellation and
stock release, a too-recent result, and a Production payment remaining
untouched. Pure rule tests reject unknown or reference-bearing codes. These
tests use a mocked Verify response: they do not prove the live Zarinpal
Sandbox contract and do not replace the real provider acceptance cases.

Never delete or rewrite test orders/payments with direct SQL. Do not start a
real Sandbox transaction until the Staging enum migration has been applied and
verified, the Candidate API has been safely activated in Staging, and the admin
reconciliation/cleanup flow is available for operator review. PAY-10 cannot be
signed off until the real provider round-trip demonstrates that a confirmed
unpaid order can be safely cancelled and stock released exactly once, while
ambiguous and paid orders remain protected.

## Release decision

The automated integration/concurrency baseline is verified by CI. Operational acceptance is **NOT YET SIGNED OFF** until PAY-01 through PAY-10 are executed against the actual Zarinpal Sandbox from the isolated Staging environment and the evidence is recorded. This requires a valid Sandbox Merchant ID and access to the Staging environment. No Production payment, database write, migration, deployment, or live gateway request is part of this runbook.

## Controlled Staging migration execution — approved and completed 2026-12-28

- Scope: the dedicated Staging database `persoona_staging` only.
- Authorized operation: apply the single reviewed additive migration
  `20261228180500_add_provider_confirmed_unpaid_audit_action`.
- Pre-migration checks passed: independent database host and non-Production
  role verified; all 61 existing migration checksums matched; this exact
  migration was the only pending migration; no failed, rolled-back, duplicate
  or database-only migration rows were present.
- The workflow refreshed the inactive Candidate source to the exact triggering
  commit, created a fresh protected Staging database/upload backup, verified
  all six backup-file SHA-256 hashes, and then ran Candidate
  `prisma migrate deploy`.
- Result: **PASS**. The migration was applied and read-only post-verification
  confirmed 62/62 Candidate migration records with matching checksums, zero
  pending migrations, and the expected audit enum value.
- The active Staging API PID and CWD remained unchanged. No API restart,
  Nginx reload, Production database access, Production service operation, or
  Production payment setting change occurred.
- Backup restore rehearsal is tracked separately because the Staging database
  role does not have `CREATEDB`. The protected backup is retained and its
  pre-migration 61-migration state is intentionally suitable for rollback.
- No real Sandbox transaction is included in this migration operation.
  Sandbox acceptance remains a separate gated step after Candidate activation
  and health verification.

The protected pre-migration database restore rehearsal is the next Staging-only
verification step. It restores only into a private local PostgreSQL cluster;
the live Staging database is inspected read-only and is never restored into.
