# Persoona Release Readiness

Last verified: 2026-12-27

## Current release candidate

- Pull request: [#43 — integrated release candidate](https://github.com/amirmk837/Bag-shop/pull/43)
- Candidate branch: `feature/persoona-release-candidate`
- Candidate head with completed CI: `a07ca084912ed8cfdb04c9d3bd893db3284de223`
- Target branch: `feature/persoona-completion-pass`
- PR #43 is open, mergeable, and unmerged. No merge or deployment has been performed.
- Production remains on the previously pinned release commit `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`.
- PR #43 currently contains 55 commits and 49 changed files.
- The six checks below passed on the exact candidate SHA above. This evidence must not be attributed to any later commit without fresh checks.

## Current-head CI evidence

All six GitHub Actions check runs completed successfully on exact head `a07ca084912ed8cfdb04c9d3bd893db3284de223`:

1. [Project checks — Run 52035956606](https://github.com/amirmk837/Bag-shop/actions/runs/52035956606)
   - Frontend production build.
   - Backend checks.
   - Browser smoke tests.

2. [Admin notification outbox — Run 52035956641](https://github.com/amirmk837/Bag-shop/actions/runs/52035956641)
   - Frontend checks.
   - Backend outbox checks.

3. [SEO browser validation — Run 52035956713](https://github.com/amirmk837/Bag-shop/actions/runs/52035956713)
   - SEO browser tests and static HTML generation from the public sitemap (read-only).
   - Nginx installation and prerendered route validation through `try_files`.
   - Successful upload of the generated frontend artifact.

SEO artifact:
- Name: `persoona-seo-prerender-dist`
- Size: 8,529,126 bytes.
- SHA-256: `459de11f681d0bf739abb56525f4584eea4e7a869baeb33818ed3cf2b79d8ac8`
- [Workflow artifacts](https://github.com/amirmk837/Bag-shop/actions/runs/52035956713); retention expires 2027-01-03.

A green CI result validates only the tested commit and disposable CI infrastructure. It does not prove Staging payment-provider connectivity, production data migration, or live deployment readiness.

## Included in PR #43

- Durable admin notification outbox: transactional event enqueueing, PostgreSQL `FOR UPDATE SKIP LOCKED` leasing, idempotent fan-out, retries/backoff, poison-event retention and graceful shutdown.
- Admin order/payment/support lifecycle notifications and reconciliation workflow.
- Public popular-products analytics endpoint with bounded ranges/limits, in-stock filtering, parameterized SQL and BigInt-safe JSON serialization.
- Product/category SEO metadata, canonical/Open Graph tags and JSON-LD.
- Sitemap-driven static prerendering and Nginx routing verification.
- Strict Staging origin allowlist and regression coverage.
- Staging bootstrap runbook with independent database, role, storage and secrets; Sandbox-only payment requirements; exact `PAYMENT_SETTINGS_ENCRYPTION_KEY` Base64 format (32 decoded bytes).

## Release gates

### 1. Integration approval

- [ ] Obtain explicit owner approval to merge PR #43 into `feature/persoona-completion-pass`.
- [ ] Merge only PR #43 as the consolidated candidate; do not separately merge superseded component PRs #24, #25 or #35.
- [ ] Re-run full CI on the resulting integration commit and record its exact SHA.

### 2. Isolated Staging provisioning

Follow [`docs/STAGING-ENVIRONMENT-BOOTSTRAP.md`](STAGING-ENVIRONMENT-BOOTSTRAP.md) and [`docs/STAGING-RELEASE-GATE.md`](STAGING-RELEASE-GATE.md).

- [ ] Confirm DNS and TLS for `staging.persoona.ir` and `staging-api.persoona.ir`.
- [ ] Provision a separate Staging process, PostgreSQL database `persoona_staging` and role, upload/private-file storage, JWT secret and encryption key.
- [ ] Ensure Staging has no access to Production DB, credentials, private uploads or live payment merchant configuration.
- [ ] Set `STAGING_ENVIRONMENT=true`, `ZARINPAL_SANDBOX=true` and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` only in the isolated Staging service.
- [ ] Use backend port `5001`, trusted HTTPS proxy and the exact role-specific HTTPS origins.
- [ ] Run manual read-only GitHub Actions workflow `Staging preflight` with the two exact allowed origins.
- [ ] Record HTTP, TLS, API, sitemap and prerender results. Preflight PASS is not payment/security acceptance PASS.

No Staging host, DNS, TLS, server, database, secret or deployment has been provisioned.

### 3. Staging acceptance

Run and record all applicable scenarios in `docs/STAGING-RELEASE-GATE.md`:

- [ ] Product browsing, cart, checkout, shipping and order creation.
- [ ] Zarinpal Sandbox request, callback, verification, duplicate callback and uncertain-payment reconciliation.
- [ ] Bank-transfer receipt upload, private access control, approval, rejection and resubmission.
- [ ] Inventory reservation/release, cancellation, archive and concurrent last-unit purchase.
- [ ] Admin RBAC, audit records, notification delivery, retry and duplicate prevention.
- [ ] Product/category SEO and prerendered HTML through actual Staging Nginx.
- [ ] Mobile/desktop RTL browser checks, console/network errors and Lighthouse evidence.
- [ ] Staging database backup and restore rehearsal.

Unknown or untested payment/inventory scenarios are BLOCKED, not PASS. Never use real payment requests.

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

The exact candidate head `a07ca084912ed8cfdb04c9d3bd893db3284de223` has six successful CI checks, including Nginx `try_files` validation and a retained prerender artifact. PR #43 remains open, mergeable and unmerged. The code candidate is CI-validated, but integration approval, isolated Staging provisioning, Staging acceptance (including Sandbox payment verification), and separately authorized Production release remain outstanding. CI success alone does not complete these gates.
