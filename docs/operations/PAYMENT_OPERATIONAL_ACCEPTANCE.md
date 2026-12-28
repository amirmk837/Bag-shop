# Persoona Payment & Operational Acceptance

This runbook is the release gate for the payment subsystem. It distinguishes automated verification from a real provider round-trip. A green CI run is not evidence that Zarinpal accepted a live request or delivered a callback.

## Current verified baseline

- Integrated release candidate: `feature/persoona-completion-pass`.
- The Staging Checkout flag fix is in commit `fa02e4b7eb6590bf02c8c83853affce0643da590`: Staging build requires `VITE_PAYMENT_FLOW_READY=true`, while the server's Sandbox/live-payment policy remains authoritative.
- The inactive Candidate frontend has now been built with the flag enabled (68 assets; 278 modules transformed) and exact Vite blob verification. Evidence: [Staging refresh run 52320193847](https://github.com/amirmk837/Bag-shop/actions/runs/52320193847). This build is not yet served; the API process and Nginx frontend root still use the old Live Staging checkout.
- Latest payment implementation: `1a6512ee2bd25309f513a86c050dde219204f819` (PR #51). The latest regression test also asserts that browser `Status=OK` plus a failed provider Verify leaves the payment pending. Check CI against the exact PR head before any merge.
- Post-merge project checks and CodeQL completed successfully on the integrated commit.
- Project checks, browser smoke, Backend unit tests, PostgreSQL integration/concurrency tests, Outbox checks and CodeQL passed on code-bearing commit `1a6512e` (PR runs: Project `52111577590`, Outbox `52111577462`, CodeQL `52111577538`). The CI verifier is injected/mocked and is not a real provider transaction.
- Zarinpal HTTP calls in CI are not a real provider transaction. No real Sandbox request, redirect, callback, or Verify round-trip is claimed by this document.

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

The protected read-only runtime audit confirms the Staging payment settings row is present and enabled for Zarinpal Sandbox, an encrypted Merchant ID is present, the callback matches `https://staging-api.persoona.ir/api/payments/callback`, and the Staging runtime keeps `ZARINPAL_SANDBOX=true` and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`. The Staging encryption key passed canonical 32-byte Base64 validation; its value was never printed.

This establishes configuration and inactive Candidate Checkout-build readiness only. The new Candidate frontend contains the Zarinpal option, but Nginx does not yet serve it and the API process still runs from the old Staging checkout. No Sandbox StartPay, redirect, callback or server-side Verify round-trip has been completed. PAY-02 through PAY-10 remain unaccepted until the restricted Staging cutover activates Candidate and those tests are executed. Production live payments remain disabled.

## Sandbox test-order cleanup — current safety limitation

The current application has a deliberately narrow stock-release path:

- The admin `expire-unsent` operation accepts only a Zarinpal payment in `CREATED` with no saved Authority, a `PENDING` order, and an age of at least 15 minutes. It atomically changes the payment to `FAILED`, cancels the order, and releases reserved stock once.
- Normal order cancellation is blocked while a Zarinpal payment is `REQUESTING` or `REQUESTED`, because the provider may have accepted the payment even when the callback has not arrived.
- The admin `forceOverride` switch bypasses those payment and order-state protections. It is **not** an approved Sandbox cleanup mechanism and must not be used to cancel an order whose provider payment could have succeeded.
- A failed or ambiguous server-side Verify currently leaves the payment `REQUESTED` and the order pending for reconciliation. This is the safe financial behavior, but it does not provide an automatic way to release a Sandbox test order.

Accordingly, do not start a full Checkout Sandbox transaction until the test operator can preserve an ambiguous or successfully paid Sandbox record, or a separately reviewed provider-confirmed-not-paid cleanup transition has been implemented. Never delete or rewrite test orders/payments with direct SQL. PAY-10 cannot be signed off until a supported cleanup path is demonstrated to release stock exactly once without overriding a potentially successful payment.

## Release decision

The automated integration/concurrency baseline is verified by CI. Operational acceptance is **NOT YET SIGNED OFF** until PAY-01 through PAY-10 are executed against the actual Zarinpal Sandbox from the isolated Staging environment and the evidence is recorded. This requires a valid Sandbox Merchant ID and access to the Staging environment. No Production payment, database write, migration, deployment, or live gateway request is part of this runbook.
