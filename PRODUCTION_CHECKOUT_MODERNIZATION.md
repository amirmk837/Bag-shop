# Production Checkout Modernization — Backport Manifest

## Status and release boundary

This branch is based on the exact Production runtime source revision:

- Production baseline: `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`
- Target release line: `production/release-657a7ad`
- Reference implementation: `main` at `8072c59214fa1d2efdbe42ad91c24b75cdab4888`

This is a selective backport plan, not a merge of `main`. The histories are materially divergent, so merging or rebasing all of `main` onto the Production line is explicitly out of scope.

No Production application, database, systemd unit, Nginx configuration, environment variable, payment setting, or live payment has been changed by this work.

## Required checkout invariants

1. Starting a Zarinpal checkout creates an idempotent checkout-payment attempt, not an order or stock reservation.
2. An order is created only after the provider's server-to-server verification positively confirms the exact amount and authority.
3. An uncertain provider response must remain reconcilable; it must not be converted into a successful order or trigger a duplicate payment.
4. Starting a card-transfer checkout creates only a payment attempt and captures a snapshot of the selected active destination account.
5. Submitting or resubmitting a card-transfer receipt must not create an order or reserve stock.
6. Only an authorized administrative approval of a valid receipt may create the order and move stock, transactionally and idempotently.
7. Rejected, expired, or incomplete attempts must leave the customer's cart and stock unchanged.
8. Existing unresolved legacy payments/orders must be detected before a new checkout attempt is accepted.
9. Public payment availability must disclose no merchant identifier, callback URL, ciphertext, or internal policy details.
10. Production live-payment policy remains disabled until a separate explicit release authorization.

## Selective backport inventory

The newer implementation is not a single-file change. The following dependency groups must move together and be adapted against the Production baseline.

### Database (seven additive migrations)

- `20261111090000_add_product_specifications` — empty placeholder; do not treat as a structural change.
- `20261226190000_add_admin_notifications`
- `20261226203000_add_admin_notification_outbox`
- `20261227030000_add_payment_idempotency`
- `20261228180500_add_provider_confirmed_unpaid_audit_action`
- `20261229100000_add_checkout_payment_attempt`
- `20261229130000_add_bank_transfer_checkout_after_review`

The six non-empty migrations were reviewed as additive (new tables, nullable columns, indexes, constraints, or an enum value). No destructive SQL was identified in those files. Before release, their exact contents and checksums must still be revalidated against the final backport commit, in order, with a verified Production backup and a rehearsal restore.

### Backend dependency groups

- Prisma schema and the six non-empty migrations above.
- Payment idempotency and request-fingerprint utilities, encrypted checkout snapshots, and serializable transaction retry support.
- `payment.service.js`, `payment.controller.js`, `payment.routes.js`, payment callback/status services, and the corresponding transaction/audit tests.
- `order.service.js` helper that creates a paid order from the verified checkout snapshot within the same transaction.
- `bankTransferCheckout.service.js`, plus compatible changes to bank-transfer controller/routes/service and administrative receipt review.
- Admin notification/outbox integration and the worker/scheduled expiration path, if required by the selected implementation.
- Private receipt storage validation, path ownership checks, and authorization/rate-limit middleware.

The current Production runtime already has the legacy payment and bank-transfer routes mounted, but it does not have the newer checkout-attempt routes or their schema. Copying only the frontend or only the new service would therefore produce a broken deployment.

### Frontend dependency groups

- `front-end/src/services/paymentApi.js` — availability, idempotency key, attempt status, and receipt APIs.
- `front-end/src/pages/Checkout.jsx` — actual attempt-driven checkout; remove reliance on the compile-time flag as the sole payment readiness source.
- The checkout result and bank-transfer receipt/status pages and their route registration.
- Tests covering unavailable payment providers, duplicate submit, reload/resume, callback return, expired receipt window, and server-confirmed status.

## Verification completed on current branch head

- Current head: `6e7662ffb30965e1f7eb7dbefbe31bf9861dc9cb`.
- GitHub Actions run `53144033142`: all three jobs succeeded.
- Frontend lint, production build, and production dependency audit: passed.
- Playwright browser smoke: 4/4 passed.
- Prisma validate and generate: passed.
- All seven additive migrations applied successfully to the disposable CI PostgreSQL database.
- Backend unit tests: 164/164 passed, including the regression test for callback redirect fallback to the validated frontend origin.
- PostgreSQL integration/concurrency tests: 18/18 passed.
- Backend JavaScript syntax checks: passed.
- CI used only its disposable `persoona_test` database. No Staging or Production database was used.

The completed CI run does not replace the remaining release rehearsals below:
- A fresh Zarinpal Sandbox end-to-end pass on this exact backport commit, including callback return and server verification.
- A Production-like database backup/restore rehearsal with the final seven migration checksums and final release bundle.
- Compatibility checks using representative legacy pending Production orders/payments on an isolated copy.
- Manual-review/refund runbook validation for payment-confirmed-but-order-not-created cases.

## Current Production blockers (read-only audit)

- Production database currently has 57 successful migrations with exact checksum parity to the deployed source; the new schema migrations are not applied.
- The Production `deploy` account can write into active release directories, but it lacks the required controlled service switch/restart and Nginx reload permissions.
- The inspected backup destination is absent or not writable by `deploy`; `pg_dump` being installed is not sufficient proof of a usable, protected backup process.
- Therefore no safe Production deployment or migration can be executed through the currently verified permissions. A root-owned release/backup operation or an equivalent approved deployment runner is required.
- Production currently has no active bank-transfer account records. Account details must be entered only through the authenticated administration UI, never in source control or chat.
- Production live Zarinpal remains blocked by the server-side policy flag; this branch must not change it.

- Production's environment did not provide a usable `FRONTEND_URL` in the read-only audit. The callback now falls back only to the first startup-validated `FRONTEND_ORIGINS` entry, verifies it remains allowlisted, and has a dedicated regression test. This fixes the post-callback redirect path without widening the CORS/CSRF allowlist.
- When an approved card-transfer receipt cannot become an order due to stock or checkout snapshot validation, the submission is recorded as approved and the checkout attempt enters `NEEDS_REVIEW`; no partial order or stock reservation remains. This state requires a manual refund/reconciliation decision. No automatic refund capability is claimed or implemented.
- The Production frontend example keeps `VITE_PAYMENT_FLOW_READY=false`; the client flag cannot authorize live charging and remains closed pending the separate release approval.

## Separate availability hotfix

PR #95 (`[Production hotfix] Add read-only Zarinpal availability endpoint`) remains a separate Draft PR against the exact Production line. It is not a complete checkout implementation and should not be merged as a substitute for this work.

## Explicit non-goals

- No wholesale merge of `main`.
- No Production writes, migrations, restart/reload, or cutover.
- No change to payment-provider enablement or live-payment policy.
- No SEO work.
- No storing bank, merchant, or payment secrets in GitHub content, workflow output, or this document.
