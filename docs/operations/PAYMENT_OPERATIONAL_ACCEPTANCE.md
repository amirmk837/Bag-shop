# Current release evidence — 2027-01-01

## Latest Production migration and deployment capability evidence — 2027-01-01 12:36 UTC

The latest protected read-only Production capability audit [#53139332449](https://github.com/amirmk837/Bag-shop/actions/runs/53139332449) confirms exact baseline parity:
- 57 deployed migration source files and 57 live `_prisma_migrations` rows.
- 57 applied successfully; zero pending, DB-only, checksum mismatch, unfinished or rolled-back entries.
- The metadata transaction was read-only and ended with a successful rollback.
- The seven additional directories on mainline are new release work, not evidence that the current Production database is corrupt or drifted from its deployed 57-migration release.

Host capability:
- PostgreSQL client/backup/restore executables exist.
- No dedicated protected Production backup directory exists yet; `/var/backups` is not writable by `deploy`.
- No narrow sudo rule for Production API release switching, API restart, Nginx reload or direct PostgreSQL backup/restore was detected. Only `nginx -t` was detected among the checked deployment commands.
- The Production cutover must remain blocked until a root-owned, narrowly allowlisted release helper and protected backup destination are installed and verified.

The Production payment row is `ZARINPAL/PRODUCTION` but remains admin-disabled; the server live-payment gate is false. The persisted callback is the expected `/api/payments/callback`; the environment fallback remains `/` but does not override the present persisted row. Production has zero bank-transfer account rows. No live payment or order write has been attempted.

PR [#95](https://github.com/amirmk837/Bag-shop/pull/95) is a Draft, exact-base hotfix for the missing public availability route only. Its application/test patch passed Project Checks [#53138398853](https://github.com/amirmk837/Bag-shop/actions/runs/53138398853), but this does not close the full Checkout, migration, backup, active bank-account, admin-session or live-payment gates. It has not been merged or deployed.

The full operator sequence, protected backup requirements, restricted helper contract and rollback policy are maintained in [`PRODUCTION_CUTOVER_AND_ROLLBACK.md`](PRODUCTION_CUTOVER_AND_ROLLBACK.md).


## Latest operational verification — 2027-01-01 12:16 UTC

### Staging backup, restore and active release

- A newer protected backup/restore rehearsal passed in [run #53136600218](https://github.com/amirmk837/Bag-shop/actions/runs/53136600218). Archive TOC entries: 335; Live upload archive: 32 files; Candidate upload archive: 30 files. The backup was restored into an isolated local PostgreSQL 16 instance, not the Staging database. Restore evidence: 33 public tables, 64 migration records, matching immutable-release migration checksums, private evidence permissions, and successful temporary restore cleanup.
- The app database role still lacks `CREATEDB`; this was not relaxed. The dedicated restore helper used a separate isolated PostgreSQL 16 cluster, so the rehearsal passed without granting broader privileges or writing to the live Staging database.
- Read-only host verification [#53136600202](https://github.com/amirmk837/Bag-shop/actions/runs/53136600202) confirmed the running API process and immutable release identify as `8072c59214fa1d2efdbe42ad91c24b75cdab4888`; systemd is active; Staging remains Sandbox-only; `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`; and the 64/64 migration history has matching checksums.
- Read-only frontend inspection [#53137116659](https://github.com/amirmk837/Bag-shop/actions/runs/53137116659) confirmed the served frontend release is the same `8072c592...` revision and both root and `/index.html` return HTTP 200 with matching expected content hashes.

### Production public connectivity — UNVERIFIED

- The last successful functional audit [#53069827595](https://github.com/amirmk837/Bag-shop/actions/runs/53069827595) reported homepage/index HTTP 200, 46 products with positive stock, 3 active shipping methods, `/api/payments/availability` HTTP 404, and zero public card-transfer accounts.
- A later GET-only audit from GitHub-hosted runners [#53136404608](https://github.com/amirmk837/Bag-shop/actions/runs/53136404608) timed out on all six public probes with HTTP 000 after 8 seconds. The runner connectivity diagnostic [#53136787268](https://github.com/amirmk837/Bag-shop/actions/runs/53136787268) resolved the Production hostname and completed TCP/TLS but received no HTTP first byte within 12 seconds; Cloudflare and GitHub controls returned HTTP 200.
- A follow-up GET-only probe executed **from the Staging server itself**, [#53137436819](https://github.com/amirmk837/Bag-shop/actions/runs/53137436819), received HTTP 200 from Production homepage, Products API and Shipping API; payment availability returned HTTP 404 and card-transfer accounts returned HTTP 200. A second sanitized probe [#53137668090](https://github.com/amirmk837/Bag-shop/actions/runs/53137668090) re-confirmed the 404 and counted **zero active public card-transfer accounts** without printing bank/card details. The earlier timeouts are specific to the GitHub-runner network path; they do not indicate a general Production outage. Both checkout API blockers are currently confirmed from the Staging host.

- No Production write request, deployment, migration, order creation, or payment request occurred.

### Production live configuration and callback precedence — 2027-01-01 12:31 UTC

The protected audit of the active Production process and its own database [#53138445472](https://github.com/amirmk837/Bag-shop/actions/runs/53138445472), repeated with callback path-only output in [#53138721751](https://github.com/amirmk837/Bag-shop/actions/runs/53138721751), confirms:
- Environment flags: `ZARINPAL_SANDBOX=false`, `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`, `TRUST_PROXY=true`; encryption key passes the 32-byte Base64 shape check.
- `PAYMENT_CALLBACK_URL` fallback is currently the site root (`/`), not the callback endpoint. However, the persisted `PaymentSettings.callbackUrl` is `https://persoona.ir/api/payments/callback`; Production source selects the persisted row first and falls back to the environment value only when the row is absent/empty. Since the row is present and the stored callback path is correct, the effective callback currently resolves to the expected endpoint. Correct the fallback in a future controlled configuration change to avoid a latent failure if the DB value is ever cleared.
- Stored payment settings: `ZARINPAL`, `PRODUCTION`, admin-disabled; Merchant ID exists encrypted; callback is present.
- Bank-transfer account table: zero total, zero active, zero inactive.
- Production migration history: 57 total, 57 succeeded, 0 incomplete; all seven migrations listed above are absent. The read-only transaction ended with `ROLLBACK=PASS`.

Mainline commit `3b3ae62b1621469ad0440f6b6fcab54accb4053f` contains the full 64 migration directories and both payment availability and checkout-attempt status routes. The focused five-commit hotfix branch based exactly on Production's deployed commit passed CI [#53138398853](https://github.com/amirmk837/Bag-shop/actions/runs/53138398853), but mainline already contains those route/controller/service additions together with the broader payment-checkout changes. A single reviewed immutable mainline release is preferable to separately shipping the partial hotfix.

### Confirmed Production backend mismatch — 2027-01-01 12:23 UTC

Read-only host inspection [#53137897716](https://github.com/amirmk837/Bag-shop/actions/runs/53137897716) found the active Production API process in `/var/www/persoona-release-657a7ad/back-end`, with Git HEAD `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`. The Production Nginx configuration uses an active `location /api/` proxy and serves the frontend from the corresponding immutable release root.

At this exact Production commit, `back-end/src/app.js` mounts `/api/payments`, but `back-end/src/routes/payment.routes.js` does **not** register GET `/availability` or the checkout-attempt status endpoint. The payment-capable Staging source at `8072c592...` registers both. This code mismatch explains why the live Production endpoint returns HTTP 404 while the payment route exists in the current candidate source.

The Production release source contains 57 Prisma migration directories versus 64 in Staging. Seven are missing from the Production source tree: `20261111090000_add_product_specifications`, `20261226190000_add_admin_notifications`, `20261226203000_add_admin_notification_outbox`, `20261227030000_add_payment_idempotency`, `20261228180500_add_provider_confirmed_unpaid_audit_action`, `20261229100000_add_checkout_payment_attempt`, and `20261229130000_add_bank_transfer_checkout_after_review`. These counts describe migration files bundled in each code release, **not** migrations applied to the live Production database. The Production `_prisma_migrations` history remains to be inspected read-only before any migration plan; only additive migration deployment is acceptable.

The same sanitized public probe [#53137668090](https://github.com/amirmk837/Bag-shop/actions/runs/53137668090) confirmed zero active public card-transfer accounts. The read-only process-environment check did not establish reliable values for the Production live-payment gate or database identity; those settings remain unverified rather than assumed. No secret values were printed.

**Required before Production sale:** prepare and review a new immutable Production release containing the payment-capable backend/frontend; verify the live database schema against that exact release; complete a fresh Production backup and isolated restore rehearsal; configure and validate the Production bank-transfer destination account; confirm the live Zarinpal merchant/callback and server-side policy using the protected admin/runtime process; then perform only the separately approved Production cutover. Do not patch the route or Nginx directly on the active release.

### Card-transfer administrative acceptance

- Existing PostgreSQL integration coverage in `back-end/tests/bankTransferCheckoutAfterApproval.integration.js` exercises the no-order-before-approval invariant, receipt rejection/resubmission, duplicate approval, stock checks, and cleanup against the disposable CI database.
- Draft PR [#94](https://github.com/amirmk837/Bag-shop/pull/94) adds browser-level mocked UI tests for admin approval/rejection and the mandatory rejection reason. Corrected head `794fec505653bc1407ad83afe713888559dbfcee` passed Project Checks [#53137338898](https://github.com/amirmk837/Bag-shop/actions/runs/53137338898) and CodeQL [#53137338886](https://github.com/amirmk837/Bag-shop/actions/runs/53137338886); all 8 browser tests passed. The tests still use mocked API responses and do not prove a live authenticated administrator session.
- Actual receipt upload followed by authenticated admin receipt viewing, approve/reject, customer status refresh, and final order verification on the deployed Staging origin remains unproven. Keep this gate open until a real Staging admin session is available and the test is completed.


This dated checkpoint supersedes earlier statements in this runbook wherever the earlier text says that no Sandbox provider round-trip, backup/restore rehearsal, or Staging activation has been performed. It does **not** authorize a Production deployment or live payment activation.

## Verified Staging release

- Main source revision under test: `8072c59214fa1d2efdbe42ad91c24b75cdab4888`.
- The immutable Staging API and frontend were both activated from this release. API activation run: [#53065041001](https://github.com/amirmk837/Bag-shop/actions/runs/53065041001). Frontend activation after the SELinux context repair: [#53066957635](https://github.com/amirmk837/Bag-shop/actions/runs/53066957635).
- The Staging frontend release initially failed Nginx access because its SELinux label was `var_t`; the policy expected `httpd_sys_content_t`. The exact Staging release was relabelled with `restorecon`, validated with `matchpathcon -V`, and its file hash and Unix permissions were unchanged. SELinux remained Enforcing.
- A persistent release-preparation correction is proposed in [PR #91](https://github.com/amirmk837/Bag-shop/pull/91). It is still Draft and has not been merged; therefore the currently active Staging release has the one-time relabel repair, but future releases do not yet inherit the correction from `main`.
- A fresh Staging backup was verified at `persoona-staging-backup-20270101T005107Z-8072c59214fa-d6275f`. The archive had 335 database TOC entries, 32 Live upload files and 30 Candidate upload files; SHA-256 checks and a PostgreSQL 16 isolated restore passed. The restored database contained 33 public tables and 64 applied migrations.
- The latest read-only Staging migration-state check confirmed 64/64 immutable-release migrations with matching checksums. No migration was rerun; `prisma migrate reset` and `prisma db push` were not used. API process identity remained unchanged during the migration-state verification.

## Sandbox provider round-trip — PASS

Run [#53069264655](https://github.com/amirmk837/Bag-shop/actions/runs/53069264655) completed the following against the dedicated Staging database and the Zarinpal Sandbox host only:

- Registered a synthetic Staging-only customer, saved a test delivery address, and added one in-stock product to that customer's cart.
- Opened `https://sandbox.zarinpal.com/pg/StartPay/...`; the Sandbox page returned HTTP 200 and its title was `سند باکس`.
- Selected the Sandbox page's explicit **پرداخت** action. The provider callback returned to the Staging result route.
- The authenticated checkout attempt transitioned from `REQUESTED` to `PAID`. The resulting Staging order was **#19** (checkout attempt **#3**); a non-empty provider reference and `verifiedAt` were stored.
- The customer's order history showed exactly one matching PAID order. Replaying the callback preserved the same order; replaying the same idempotency key returned that same paid order. No duplicate order or second stock decrement occurred.
- Product stock in Staging decreased by exactly one unit and the customer's cart was empty after the paid order.
- No Production payment request or real-money charge occurred. This is a simulated Sandbox order, not evidence of a live Production charge. It remains a test artefact in the Staging database; the Staging stock count for the tested product is therefore lower by one.

## Public Staging smoke — PASS

- The Staging root and `/index.html` return HTTP 200 and identical HTML.
- The public build marker identifies revision `8072c592...`, the Staging API origin and `serverLivePaymentsAllowed=false`.
- Products, shipping methods, Zarinpal Sandbox availability, and the public card-to-card configuration are present. At the latest public Staging check there was one in-stock product before the Sandbox success order and one active bank-transfer account.
- Browser smoke opened the homepage and an actual product detail route, confirmed that an unauthenticated visitor to `/checkout` is redirected to `/login`, recorded zero JavaScript runtime errors, and sent no order/payment write request.

## Real Production domain — current blockers

Read-only public checks against `https://persoona.ir` observed:

- Homepage and `/index.html`: HTTP 200.
- Products API: 46 listed products, 46 with positive stock.
- Active shipping-method API: 3 methods.
- `GET /api/payments/availability`: HTTP 404 — the live API currently does not expose the payment-availability endpoint required by this release's checkout readiness flow.
- `GET /api/bank-transfers/accounts`: successful response but zero returned public destination accounts.
- No Production write, customer login, order creation, or payment request was performed during the audit.

The Production site is reachable, but the current public API response is **not sufficient to accept a real paid order**. The payment-availability 404 is a version/API compatibility blocker; the empty card-to-card account list is a configuration blocker. The Production merchant configuration and server-side live-payment allow gate have not been enabled or verified by this Staging acceptance process.

## Remaining release gates

1. Diagnose and resolve the Production API version mismatch so `/api/payments/availability` is served by the intended backend release.
2. Configure and verify the Production card-to-card destination account, private receipt storage and an authorised admin review/approval flow.
3. Prepare a separate Production database backup and restore/recovery plan; verify schema compatibility and all additive migrations against the actual Production database before any migration.
4. Merge the reviewed SELinux release-preparation correction only after human review and required CI. PR #91 remains Draft.
5. Perform an explicitly approved Production application release and read-only post-deploy smoke tests. No Production deploy or migration has been run by this checkpoint.
6. Configure the Production Zarinpal merchant/callback and test the live-payment server gate. Enabling `ZARINPAL_LIVE_PAYMENTS_ALLOWED=true` and making any real charge require a separate explicit owner approval after all preceding gates pass.
7. Complete a real customer-facing purchase test only after Production release and payment readiness are independently verified.

**Release decision: NOT READY FOR REAL SALES CHECKOUT.** Staging's full Sandbox online payment and callback/order lifecycle is verified; Production is publicly reachable but its payment availability API currently returns 404 and its public card-to-card account list is empty. No Production mutation or real charge has occurred.

---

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

**Candidate source synchronized; Staging database 62/62 and post-migration restore are verified. Candidate API cutover and the real provider Sandbox round-trip remain pending.**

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
Evidence: [Staging migration/runtime run #52365181241](https://github.com/amirmk837/Bag-shop/actions/runs/52365181241).

A protected post-migration backup and restore rehearsal were completed:

- Backup: `persoona-staging-backup-20261228T193151Z-c700625f4f9e-fe0d36`.
- Backup directory mode 0700; files and manifest mode 0600.
- PostgreSQL custom dump passed archive inspection (304 TOC entries).
- Candidate upload archive passed with 30 files sourced from the preserved
  Candidate snapshot; Live Staging uploads were separately inventoried.
- The backup was restored into a private PostgreSQL 16 cluster with TCP
  listeners disabled and Unix-socket-only access.
- The restored database contained 31 public tables and all 62 applied
  migrations. The temporary cluster was stopped and its private directory
  removed.
- Protected `database-restore-rehearsal.json` evidence was recorded and
  verified with file mode 0600.
- Result: `DATABASE_RESTORE_REHEARSAL=PASS`,
  `RESTORED_APPLIED_MIGRATIONS=62`,
  `DATABASE_RESTORE_TEMP_CLEANUP=PASS`, and
  `DATABASE_RESTORE_EVIDENCE=PASS`.
Evidence: [Staging restore/runtime run #52369178349](https://github.com/amirmk837/Bag-shop/actions/runs/52369178349).

The earlier 61-migration backup
`persoona-staging-backup-20261228T190952Z-c700625f4f9e-f5956d` remains
retained as the exact pre-migration rollback point. It is not the current
post-migration restore evidence. The newer 62-migration backup and its
successful isolated restore are now the current Cutover prerequisite.

The Staging payment settings remain READY for Zarinpal Sandbox: encrypted
Merchant ID present, the exact Staging callback is configured,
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

## Controlled Staging migration and current restore evidence — completed 2026-12-28

- Scope: the dedicated Staging database `persoona_staging` only.
- Authorized operation: apply the single reviewed additive migration
  `20261228180500_add_provider_confirmed_unpaid_audit_action`.
- Pre-migration checks: independently pinned DB host and non-Production role;
  all 61 existing checksums matched; only the named migration was pending;
  no failed, rolled-back, duplicate or database-only rows.
- The workflow refreshed the inactive Candidate source, created and verified
  a protected pre-migration backup, and ran Candidate `prisma migrate deploy`.
- Post-migration read-only check: **62/62** migrations with matching checksums,
  zero pending/failed/mismatched/database-only rows, and the expected audit enum.
  The active Staging API PID/CWD remained unchanged.
  Evidence: [migration/runtime run #52365181241](https://github.com/amirmk837/Bag-shop/actions/runs/52365181241).
- A second protected backup was created after migration:
  `persoona-staging-backup-20261228T193151Z-c700625f4f9e-fe0d36`.
  It passed SHA-256 verification; PostgreSQL dump inspection reported 304 TOC
  entries and the Candidate upload archive contained the 30 preserved files.
- This post-migration backup was restored into a private PostgreSQL 16 cluster
  with network listeners disabled. The restored database contained 31 public
  tables and all 62 migrations. The temporary cluster was stopped and removed,
  and the private restore evidence was recorded and verified.
  Evidence: [post-migration restore run #52369178349](https://github.com/amirmk837/Bag-shop/actions/runs/52369178349).
- The earlier backup
  `persoona-staging-backup-20261228T190952Z-c700625f4f9e-f5956d`
  is retained as the pre-migration rollback point and intentionally contains
  61 migrations. It is not the current 62-migration restore rehearsal.
- No API restart, Nginx reload, Production DB/service operation, or real Sandbox
  payment request occurred during migration or restore rehearsal.

The current post-migration Backup and restore evidence are ready for the
separate Staging cutover gate. Real Zarinpal Sandbox acceptance remains pending
until the Candidate API is safely activated and its order reconciliation flow
is operationally demonstrated.



## Post-cutover Staging activation record — 29 Dec 2026

The pinned Staging Candidate was activated successfully at
2026-12-28T20:54:09Z. The protected cutover result records
`CUTOVER_PASS`, Candidate API working directory
`/var/www/persoona-staging-candidate/back-end`, Candidate frontend content
under the existing Staging Nginx document-root path, 68 frontend assets,
HTTP 200 for the Products API, unchanged Nginx configuration, no Nginx
reload, and `livePaymentsAllowed=false`.

Post-cutover operator checks independently confirmed:

- Staging API root: HTTP 200 with the expected backend health marker.
- Staging Products API: HTTP 200 and valid JSON.
- HTTPS frontend response SHA-256:
  `fd22e0b5e33783aae1f585fa3603218dddb9cdca6f43f55bc76a0f3b67c5f447`,
  matching the pinned Candidate `index.html`.
- Previous frontend rollback tree remains present at
  `/var/www/persoona-staging/front-end/.persoona-candidate-dist-next`;
  its index fingerprint matches the recorded old frontend.
- Candidate systemd drop-in points to the pinned Candidate backend.

The immediately preceding read-only diagnostics recorded the dedicated
Staging database identity, 62/62 applied migration checksums with no pending,
failed, mismatched, or database-only migrations, Sandbox settings READY,
`ZARINPAL_SANDBOX=true`, and
`ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`. The current post-migration
PostgreSQL backup had passed an isolated PostgreSQL 16 restore rehearsal
before cutover. These diagnostics predate the final cutover; a fresh
post-cutover read-only diagnostics run is required to close the runtime gate.

The latest exact-code branch checks on
`6050c0f3ad09b40c81da17d5e1353effcc6c7c0f` passed Project Checks,
CodeQL, Staging runtime diagnostics, and Staging core preflight. The runtime
diagnostics and core preflight runs were recorded before the final cutover;
the new run triggered by this documentation update must be used for
post-cutover confirmation.

**Payment acceptance remains NOT SIGNED OFF.** The cutover did not send a
Zarinpal StartPay request and did not exercise the provider redirect,
callback, or Verify. PAY-01 configuration is evidenced by the prior
read-only runtime audit, but PAY-02 through PAY-10 remain pending until the
real Staging Sandbox sequence is executed and reconciled. No Production
endpoint, Production database, live merchant, or live payment path was used.
PR #51 remains OPEN and Draft; no Production deployment or merge is
authorized.
