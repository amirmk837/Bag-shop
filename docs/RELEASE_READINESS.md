# Persoona Release Readiness

Last verified: 2026-12-27

## Exact release candidate

- Pull request: [#43 — integrated release candidate](https://github.com/amirmk837/Bag-shop/pull/43)
- Candidate branch: `feature/persoona-release-candidate`
- Exact candidate head at this verification: `52fd77232186e85ec4a104296996d86cf59a5b0b`
- Target branch: `feature/persoona-completion-pass`
- Target base SHA at this verification: `9afbcfee73d5cb4ccf14902545dcecbb2c8a1eb9`
- PR #43 is OPEN, mergeable, and UNMERGED.
- Compare result: 59 commits ahead, 0 behind; 49 changed files (+2,858 / -372).
- No review submissions or inline review threads were present at verification.
- Squash merge is enabled for this repository. Merge still requires explicit owner approval.

## Current-head CI evidence

All three workflow runs / six underlying checks completed successfully on the exact candidate SHA above:

1. [Project checks — Run 52037369529](https://github.com/amirmk837/Bag-shop/actions/runs/52036834489)
   - frontend — success
   - backend — success
   - browser-smoke — success

2. [Admin notification outbox — Run 52037369580](https://github.com/amirmk837/Bag-shop/actions/runs/52036834574)
   - backend-outbox — success
   - frontend-checks — success

3. [SEO browser validation — Run 52037369543](https://github.com/amirmk837/Bag-shop/actions/runs/52036834570)
   - seo-browser-tests — success

These results apply only to the exact SHA listed above. Any subsequent commit or merge requires fresh CI evidence.

## Included in PR #43

- Durable admin notification outbox with transactional event enqueueing, PostgreSQL `FOR UPDATE SKIP LOCKED` leasing, idempotent recipient fan-out, retry/backoff, poison-event retention and graceful shutdown.
- Admin order/payment/support lifecycle notifications and reconciliation workflow.
- Public popular-products analytics endpoint with bounded ranges/limits, in-stock filtering, parameterized SQL and BigInt-safe JSON serialization.
- Product/category SEO metadata, canonical/Open Graph tags and JSON-LD.
- Sitemap-driven static prerendering and Nginx routing verification.
- Strict Staging origin allowlist and regression coverage.
- Staging bootstrap runbook with isolated database, role, storage and secrets; Sandbox-only payment requirements; independent 32-byte encryption key.

## Release gates

### 1. Integration

- [ ] Obtain explicit owner approval to squash-merge PR #43 into `feature/persoona-completion-pass`.
- [ ] After merge, record the resulting integration SHA and run/check all required CI on that exact SHA.
- [ ] Do not separately merge superseded component PRs #24, #25 or #35.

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

Once those resources exist, run the manual [Staging preflight workflow](https://github.com/amirmk837/Bag-shop/actions/workflows/staging-preflight.yml) with the exact two HTTPS origins. The workflow checks the host allowlist, frontend, backend, products API, sitemap and prerendered product/category routes. It performs no database migration, payment request or deployment.

### 3. Staging acceptance

Execute and record all 28 scenarios in [Staging Release Gate](STAGING-RELEASE-GATE.md), including:
- Product browsing, cart, checkout, shipping and order creation.
- Zarinpal Sandbox request, redirect, callback, verification, duplicate callback and uncertain-payment reconciliation.
- Bank-transfer receipt upload, private access control, approval, rejection and resubmission.
- Inventory reservation/release, cancellation, archive and concurrent last-unit purchase.
- Admin RBAC, audit records, notification delivery, retries and duplicate prevention.
- Product/category SEO and prerendered HTML through Staging Nginx.
- Mobile/desktop RTL browser checks, console/network errors and Lighthouse evidence.
- Staging database backup and restore rehearsal.

A CI simulation is not a substitute for live Staging acceptance. Untested cases remain BLOCKED, not PASS.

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

## Payment idempotency integration (PR #47)

- Rebased payment idempotency and checkout replay-integrity changes onto the latest Release Candidate head.
- Includes an additive unique idempotency-key migration, request fingerprints, duplicate checkout replay handling, address/shipping/cart integrity checks, and frontend submit protection.
- PostgreSQL integration coverage includes concurrent bank-transfer retries, mocked Zarinpal request replay, callback replay, Outbox event uniqueness and concurrent cancellation stock release.
- PR #47 head: `484e1c9f0c2506088a8aff78e842aeac79aad787` (superseded by later commits on that branch if any).
- [PR #47](https://github.com/amirmk837/Bag-shop/pull/47) is draft and requires fresh CI on its exact current head. No payment-idempotency change is merged or deployed.

## Current status

The integrated candidate and payment idempotency changes have passed their respective CI suites on their tested commits. PR #43 and PR #47 remain unmerged. The next gates are conflict-free integration, fresh CI on the exact combined head, isolated Staging provisioning and acceptance (including Sandbox payment verification), then separately authorized Production release. CI success alone does not complete these gates.
