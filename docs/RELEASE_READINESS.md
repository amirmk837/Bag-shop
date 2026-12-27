# Persoona Release Readiness

Last verified: 2026-12-27

## Current release candidate

- Pull request: [#43 — integrated release candidate](https://github.com/amirmk837/Bag-shop/pull/43)
- Candidate branch: `feature/persoona-release-candidate`
- Candidate commit: `3d2f06d0f1a66d857d61e94655d190f2b42df539`
- Target branch: `feature/persoona-completion-pass`
- Branch comparison: 50 commits ahead, 0 behind; PR is mergeable.
- PR remains open and unmerged. No deployment or Staging mutation has been performed.
- Production remains on the previously pinned release commit `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`.

## Latest-head validation

All three workflows passed on the exact candidate commit above:

1. [Project checks — Run 52033798391](https://github.com/amirmk837/Bag-shop/actions/runs/52033798391)
   - Frontend production dependency audit, lint and build.
   - Playwright browser smoke against production preview.
   - Prisma validation/generation and all migrations on disposable PostgreSQL 16.
   - Backend unit tests, PostgreSQL integration/concurrency tests and JavaScript syntax checks.

2. [SEO browser validation — Run 52033798406](https://github.com/amirmk837/Bag-shop/actions/runs/52033798406)
   - Strict Staging host allowlist regression suite.
   - Product/category SEO fixtures and read-only validation against public Production API.
   - Sitemap-driven prerender generation from public read-only data.
   - Disposable Nginx `try_files` routing validation.
   - Uploaded artifact: `persoona-seo-prerender-dist`, artifact ID `17945281920`, 8,528,929 bytes, expires 2027-01-03.

3. [Admin notification outbox — Run 52033798456](https://github.com/amirmk837/Bag-shop/actions/runs/52033798456)
   - Prisma and additive migration validation.
   - PostgreSQL integration, concurrency, retry/replay and load tests.
   - Frontend lint and production build.

A green CI result proves the tested code against disposable CI infrastructure; it does not prove Staging payment-provider connectivity, production data migration, or live deployment readiness.

## Included in PR #43

- Durable admin notification outbox: transactional event enqueueing, PostgreSQL `FOR UPDATE SKIP LOCKED` leasing, idempotent recipient fan-out, retries/backoff, poison-event retention and graceful shutdown.
- Admin order/payment/support lifecycle notifications and reconciliation workflow.
- Public popular-products analytics endpoint with bounded ranges and limits, in-stock filtering, parameterized SQL and safe BigInt JSON serialization.
- Product/category SEO metadata, canonical/Open Graph tags and JSON-LD.
- Sitemap-driven static prerendering and Nginx routing verification.
- Strict Staging origin allowlist and regression coverage.
- Combined CI fixes for stale Staging host assertions and the support integration test CORS origin.

## Remaining release gates

### 1. Integration approval

- [ ] Obtain explicit owner approval to merge PR #43 into `feature/persoona-completion-pass`.
- [ ] Merge only PR #43 as the consolidated integration candidate; do not separately merge superseded component PRs #24, #25 or #35.
- [ ] Re-run full CI on the resulting integration commit and record its exact SHA.

### 2. Isolated Staging environment

- [ ] Confirm DNS and TLS for `staging.persoona.ir` and `staging-api.persoona.ir`.
- [ ] Provision a separate Staging process, PostgreSQL database and role, upload/private-file storage, JWT secret and encryption key.
- [ ] Ensure Staging has no access to Production database, credentials, private uploads or live payment merchant configuration.
- [ ] Set `STAGING_ENVIRONMENT=true`, `ZARINPAL_SANDBOX=true` and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` only in the isolated Staging service.
- [ ] Run the manual read-only GitHub Actions workflow `Staging preflight` with the exact two allowed HTTPS origins.
- [ ] Record HTTP, TLS, API, sitemap and prerender checks. A preflight PASS is not a payment or security acceptance PASS.

### 3. Staging acceptance

Run and record the scenarios in `docs/STAGING-RELEASE-GATE.md`:

- [ ] Product browsing, cart, checkout, shipping and order creation.
- [ ] Zarinpal Sandbox request, callback, verification, duplicate callback and uncertain payment reconciliation.
- [ ] Bank-transfer receipt upload, private access control, approval, rejection and resubmission.
- [ ] Inventory reservation/release, cancellation, archive and concurrent last-unit purchase.
- [ ] Admin RBAC, audit records, notification delivery, retry and duplicate prevention.
- [ ] Product/category SEO and prerendered HTML through the actual Staging Nginx.
- [ ] Mobile and desktop RTL browser checks, console/network errors and Lighthouse evidence.
- [ ] Backup and restore rehearsal for the Staging database.

Any unknown or untested payment/inventory scenario is BLOCKED, not PASS. Do not use real payment requests.

### 4. Production release

- [ ] Obtain separate explicit authorization for Production migration and deployment.
- [ ] Review every pending migration as additive and rehearse it against a disposable copy of the Production schema.
- [ ] Take a fresh verified PostgreSQL backup and test its restore before release.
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

The consolidated candidate has passed all latest-head CI workflows and is mergeable. The remaining blockers are owner approval for integration, actual isolated Staging provisioning and acceptance, Sandbox payment verification, and a separately authorized Production release. CI success alone does not complete these gates.
