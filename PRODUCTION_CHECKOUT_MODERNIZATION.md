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

## Verification required before this PR can become review-ready

- Backend unit and PostgreSQL integration tests.
- Frontend lint, production build, and browser smoke tests.
- Zarinpal Sandbox round-trip with server-side verification and return/status refresh.
- Duplicate callback and duplicate idempotency-key tests proving one payment/one order/one stock transition.
- Tampered amount, wrong authority, invalid callback, and provider uncertainty tests.
- Card-transfer submit, resubmit-after-rejection, expiration, admin reject, and admin approve tests.
- Explicit assertions that no order exists and no stock is reserved before a successful gateway verification or an approved card-transfer receipt.
- Compatibility tests against representative legacy pending orders/payments already present in Production.
- Migration dry-run and backup/restore rehearsal on a Production-like isolated database.

## Current Production blockers (read-only audit)

- Production database currently has 57 successful migrations with exact checksum parity to the deployed source; the new schema migrations are not applied.
- The Production `deploy` account can write into active release directories, but it lacks the required controlled service switch/restart and Nginx reload permissions.
- The inspected backup destination is absent or not writable by `deploy`; `pg_dump` being installed is not sufficient proof of a usable, protected backup process.
- Therefore no safe Production deployment or migration can be executed through the currently verified permissions. A root-owned release/backup operation or an equivalent approved deployment runner is required.
- Production currently has no active bank-transfer account records. Account details must be entered only through the authenticated administration UI, never in source control or chat.
- Production live Zarinpal remains blocked by the server-side policy flag; this branch must not change it.

## Separate availability hotfix

PR #95 (`[Production hotfix] Add read-only Zarinpal availability endpoint`) remains a separate Draft PR against the exact Production line. It is not a complete checkout implementation and should not be merged as a substitute for this work.

## Explicit non-goals

- No wholesale merge of `main`.
- No Production writes, migrations, restart/reload, or cutover.
- No change to payment-provider enablement or live-payment policy.
- No SEO work.
- No storing bank, merchant, or payment secrets in GitHub content, workflow output, or this document.
