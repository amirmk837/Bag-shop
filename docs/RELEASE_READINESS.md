# Persoona Release Readiness

Last verified: 2026-12-27

## Exact release candidate

- Pull request: [#43 — integrated release candidate](https://github.com/amirmk837/Bag-shop/pull/43)
- Candidate branch: `feature/persoona-release-candidate`
- Exact candidate head at this verification: `dad9c99ca9e8bca5c19bd0215db352bc91eeb420`
- Target branch: `feature/persoona-completion-pass`
- Target base SHA at this verification: `9afbcfee73d5cb4ccf14902545dcecbb2c8a1eb9`
- PR #43 is OPEN, mergeable, and UNMERGED.
- Compare result: 61 commits ahead, 0 behind; 49 changed files (+2,850 / -372).
- No review submissions or inline review threads were present at verification.
- Squash merge is enabled for this repository. Merge still requires explicit owner approval.

## Current-head CI evidence

The three workflow runs below passed on the immediately preceding candidate commit; the documentation-only head `dad9c99ca9e8bca5c19bd0215db352bc91eeb420` has fresh CI running:

1. [Project checks — Run 52037899831](https://github.com/amirmk837/Bag-shop/actions/runs/52037899831)
   - browser-smoke — success
   - frontend — success
   - backend — success

2. [Admin notification outbox — Run 52037899867](https://github.com/amirmk837/Bag-shop/actions/runs/52037899867)
   - frontend-checks — success
   - backend-outbox — success

3. [SEO browser validation — Run 52037899847](https://github.com/amirmk837/Bag-shop/actions/runs/52037899847)
   - seo-browser-tests — success

These results were independently checked on the preceding code commit. The three fresh runs for the current documentation-only head are pending; any subsequent commit or merge requires fresh CI evidence.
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

## Current status

The candidate code is validated on the preceding code SHA; fresh CI for the latest documentation-only head is pending. PR #43 remains open, mergeable and unmerged. Integration approval, post-merge CI, isolated Staging provisioning, Staging acceptance (including Sandbox payment verification), and separately authorized Production release remain outstanding. CI success alone does not complete these gates. The integration approval, post-merge CI, isolated Staging provisioning, Staging acceptance (including Sandbox payment verification), and separately authorized Production release remain outstanding. CI success alone does not complete these gates.

## Payment idempotency integration (PR #47)

- Adds an additive unique payment idempotency-key migration and request fingerprints.
- Protects Zarinpal and bank-transfer checkout retries with address, shipping, cart, variant, quantity and server-side price replay-integrity checks.
- Adds synchronous frontend submit protection and session-scoped idempotency keys.
- PostgreSQL integration coverage includes concurrent bank-transfer retries, mocked Zarinpal request replay, duplicate callback handling, Outbox event uniqueness and concurrent cancellation stock release.
- PR #47 head tested: `6382ecde8fea6c5cfbc3bd3bc6c57022c48e0f46`; Project Checks run `52037858349` passed frontend, backend/PostgreSQL integration and browser-smoke jobs.
- This PR head is three commits behind the current RC and had a documentation conflict; this commit synchronizes the readiness document with the current RC. Fresh CI is required after synchronization. No payment-idempotency change is merged or deployed.
