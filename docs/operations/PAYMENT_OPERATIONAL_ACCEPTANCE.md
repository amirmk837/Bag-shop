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

**Candidate source synchronized; one additive Staging migration is pending. API cutover and provider Sandbox round-trip remain pending.**

The inactive Staging Candidate checkout has been synchronized to
`55b89b8ee6d2ff651daf6aa5b8faa4ca1d82bbc9`. Its Backend application source,
Prisma schema/migrations, Frontend source and 13 application fingerprints pass
the exact-head Staging inspection. Candidate contains 62 Prisma migrations;
the dedicated Staging database still has 61 applied with matching checksums
and exactly one pending migration:
`20261228180500_add_provider_confirmed_unpaid_audit_action`.

This is one additive enum migration:
`ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS`.
It changes no existing table, order, payment record or prior migration. The
marker-gated Staging workflow synchronizes Candidate from its exact baseline,
creates and verifies a fresh protected backup of the same commit, verifies
the dedicated `persoona_staging` database and independently pinned
non-Production role, requires only this one migration to be pending, then runs
Candidate `prisma migrate deploy` and checks 62/62 checksums and the new audit
enum value. The Backup helper now archives the preserved 30-file Candidate
upload snapshot rather than following Candidate's intentional Live-Uploads
symlink; its symlink target is separately verified against Live Staging.
Runtime diagnostics fail closed while any Candidate migration remains pending.

The Staging payment settings remain configured for Zarinpal Sandbox with the
encrypted merchant credential present, Staging callback URL,
`ZARINPAL_SANDBOX=true` and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`. The
Candidate frontend build has `paymentFlowReady=true`, Staging API/site origins
and `serverLivePaymentsAllowed=false`.

**Important distinction:** Candidate source is synchronized, but Candidate is
not active. The Staging API process CWD remains
`/var/www/persoona-staging/back-end`; Nginx continues to serve the fixed
Live-Staging frontend path `/var/www/persoona-staging/front-end/dist`. The
root-owned no-reload cutover wrapper is pinned to the current Candidate SHA but
still must be installed by the server administrator with the narrow no-argument
sudoers rule described in
`docs/operations/STAGING_ADMIN_ENABLEMENT.md`. The wrapper has not been
installed or run. It does not edit, test, reload or restart Nginx; it restarts
only the Staging API service after changing its working directory to Candidate
and atomically exchanges frontend directory contents at the existing document
root.

The payment reconciliation code and PostgreSQL integration tests cover the
safe unpaid Sandbox path below. No actual StartPay, redirect, callback or
provider Verify transaction has been sent yet. PAY-01 configuration is verified
but operational acceptance is not signed off; PAY-02 through PAY-10 remain
pending until the complete real Sandbox round-trip is demonstrated. Production
live payments remain disabled and outside this Staging procedure.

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

## Controlled Staging migration execution — approved 2026-12-28

- Scope: Staging database `persoona_staging` only.
- Authorized operation: apply the single reviewed additive migration
  `20261228180500_add_provider_confirmed_unpaid_audit_action`.
- Preconditions: verify the independent database host and non-Production role,
  require all 61 existing migration checksums to match, require this exact
  migration to be the only pending migration, create and verify a fresh
  protected database/upload backup for the exact Candidate commit, then apply
  the migration and verify 62/62 matching migration records.
- The workflow must stop without applying the migration if any precondition,
  backup, identity check, or checksum check fails.
- Production database, Production API, Production frontend, Nginx configuration,
  and Production payment settings are explicitly out of scope. No Production
  migration, restart, deployment, gateway request, or payment setting change
  is authorized by this Staging approval.
- No real Sandbox transaction is included in the migration operation. Sandbox
  acceptance is a separate gated step after Candidate activation and health
  verification.
