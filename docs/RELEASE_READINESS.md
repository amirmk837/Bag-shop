# Persoona Release Readiness

Last verified: 2026-12-27

## Canonical consolidated release candidate

- Pull request: [#48 — payment idempotency integrated on latest release candidate](https://github.com/amirmk837/Bag-shop/pull/48)
- Candidate branch: `feature/persoona-payment-outbox-final-rc2`
- Candidate head verified for this report: `9c8f0054a4b426d70dda9d007fd46c94c8d9afc7`
- Target branch: `feature/persoona-completion-pass`
- Target base SHA: `9afbcfee73d5cb4ccf14902545dcecbb2c8a1eb9`
- PR #48 is OPEN, non-draft, mergeable, and UNMERGED.
- Compare result: 82 commits ahead, 0 behind; 60 changed files (+3,530 / -386).
- No merge, deployment, migration, or live payment request is authorized by this document.

## Current-head CI evidence

All three workflows and all six jobs completed successfully on the exact candidate head above:

1. [Project Checks — Run 52038551442](https://github.com/amirmk837/Bag-shop/actions/runs/52038551442)
   - frontend — success
   - backend — success
   - browser-smoke — success

2. [Admin notification outbox — Run 52038551420](https://github.com/amirmk837/Bag-shop/actions/runs/52038551420)
   - backend-outbox — success
   - frontend-checks — success

3. [SEO browser validation — Run 52038551447](https://github.com/amirmk837/Bag-shop/actions/runs/52038551447)
   - seo-browser-tests — success

All jobs were re-fetched from GitHub Actions and reported `completed/success`. Any subsequent code commit requires fresh CI evidence.

## Included scope

- Durable transactional admin notification Outbox for order, payment and support lifecycle events; PostgreSQL `FOR UPDATE SKIP LOCKED` worker leasing, idempotent recipient fan-out, retry/backoff and pending-event retention.
- Payment request idempotency for Zarinpal and bank transfer, request fingerprints, immutable checkout replay validation and additive unique-key migration.
- Synchronous checkout submit guard and session-scoped idempotency key.
- Payment callback verification, duplicate callback protection, reconciliation signals and lifecycle notifications.
- Analytics API, product/category SEO metadata, sitemap-driven prerendering, Nginx validation and strict Staging preflight.
- PostgreSQL integration/concurrency coverage for checkout retries, callback replay, Outbox event uniqueness and concurrent cancellation/stock release.

## Release gates

### 1. Integration approval

- [ ] Obtain explicit owner approval to squash-merge PR #48 into `feature/persoona-completion-pass`.
- [ ] After merge, record the resulting integration SHA and verify all required CI on that exact SHA.
- [ ] Do not separately merge superseded component PRs; PR #48 is the consolidated candidate.

### 2. Isolated Staging provisioning

Follow [Staging Bootstrap Runbook](STAGING-ENVIRONMENT-BOOTSTRAP.md).

Required independent resources:
- DNS/TLS for `staging.persoona.ir` and `staging-api.persoona.ir`.
- Separate Staging process, PostgreSQL database `persoona_staging` and database role.
- Separate upload/private-file storage, JWT secret and encryption key.
- Secret Store injection; no secrets in Git, build artifacts or workflow logs.
- Backend port `5001`; exact role-specific HTTPS origins.
- `STAGING_ENVIRONMENT=true`, `ZARINPAL_SANDBOX=true`, and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`.
- No shared Production database, uploads, credentials, encryption keys or live merchant.

Once provisioned, run the manual [Staging preflight workflow](https://github.com/amirmk837/Bag-shop/actions/workflows/staging-preflight.yml) with the exact two HTTPS origins. It checks the host allowlist, frontend, backend, products API, sitemap and prerendered product/category routes. It does not perform a migration, payment request or deployment.

### 3. Staging acceptance

Execute and record all scenarios in [Staging Release Gate](STAGING-RELEASE-GATE.md), including:
- Product browsing, cart, checkout, shipping and order creation.
- Zarinpal Sandbox request, redirect, callback, verification, duplicate callback and uncertain-payment reconciliation.
- Bank-transfer receipt upload, private access control, approval, rejection and resubmission.
- Inventory reservation/release, cancellation, archive and concurrent last-unit purchase.
- Admin RBAC, audit records, notification delivery, retries and duplicate prevention.
- Product/category SEO and prerendered HTML through Staging Nginx.
- Mobile/desktop RTL browser checks, console/network errors and Lighthouse evidence.
- Staging database backup and restore rehearsal.

CI simulation is not a substitute for live Staging acceptance. Untested cases remain BLOCKED, not PASS.

### 4. Production release

- [ ] Obtain separate explicit authorization for Production migration and deployment.
- [ ] Review every pending migration as additive and rehearse against a disposable copy of the Production schema.
- [ ] Take a fresh verified PostgreSQL backup and test restore before release.
- [ ] Verify artifact checksum, target commit SHA, environment variables, callback URL and migration status.
- [ ] Deploy with an atomic/blue-green switch and preserve the previous release for immediate rollback.
- [ ] Run post-deploy health checks and monitor API errors, order/payment transitions, stock consistency and notification delivery.

## Non-negotiable safety rules

- Never run `migrate reset`, `prisma db push`, destructive DDL or an unreviewed data rewrite.
- Never point Staging to Production database, uploads, JWT/encryption secrets or live payment credentials.
- Never automatically retry an ambiguous payment-provider request; reconcile it before changing order or stock state.
- No Production or Staging write, migration, payment request, merge or deployment without the appropriate explicit authorization.
- Keep financial and audit history intact; do not delete or rewrite payment records during rollback.

## Current status

The consolidated PR #48 candidate is branch-conflict-free and all six CI jobs across the three workflows passed on the recorded head. This validates the automated code/test gates only.

Still outstanding:
1. Owner approval and merge, followed by CI on the resulting integration SHA.
2. Isolated Staging provisioning and preflight.
3. Manual Staging acceptance, especially the Zarinpal Sandbox end-to-end flow and bank-transfer receipt workflow.
4. Backup/restore rehearsal and final release review.
5. Separately authorized Production deployment and post-deploy monitoring.

The payment gateway is **not yet confirmed operational end-to-end**: CI uses mocked provider behavior and does not prove live Sandbox callback reachability, merchant configuration or real provider verification. Production payment readiness must remain BLOCKED until Staging Sandbox acceptance passes.

