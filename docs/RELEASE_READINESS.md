# Persoona Release Readiness

Last verified: 2026-12-27 (UTC)

## Current verification addendum — authoritative status for PR head `065114a6c8242782ade0e2b6f402e0b8a8d7e990`

This addendum supersedes older SHA and CI snapshots retained below for historical traceability.

- PR: [#51](https://github.com/amirmk837/Bag-shop/pull/51), base `main`; still OPEN and **Draft**, not merged.
- Latest PR head: `065114a6c8242782ade0e2b6f402e0b8a8d7e990`.
- Latest application-code head: `97d94a671f92883b8f48d960a079a8760099c0ae`; the later `065114a` commit only enables the SEO browser workflow for PRs targeting `main`.
- PR metadata: 1,161 commits, 332 changed files (+29,096 / -4,230). This consolidated diff still requires deliberate human review.
- `main` currently reports `protected=false`; do not merge until branch protection, required reviews and mandatory CI checks are configured.

### Latest automated evidence on this PR head

1. [Project checks — PR run 52120201019](https://github.com/amirmk837/Bag-shop/actions/runs/52120201019): **success**. Frontend lint/build, the isolated Staging build, backend unit tests, PostgreSQL integration/concurrency tests, browser smoke and Staging host-isolation checks passed.
2. [SEO browser validation — PR run 52120200934](https://github.com/amirmk837/Bag-shop/actions/runs/52120200934): **success**. Fixture-based product/category SEO, read-only Production API validation, sitemap-driven HTML prerender and Nginx routing validation passed. Artifact `persoona-seo-prerender-dist` is available as artifact ID `17980796192` (8,533,275 bytes).
3. [Admin notification Outbox — PR run 52120200976](https://github.com/amirmk837/Bag-shop/actions/runs/52120200976): **success**.
4. [CodeQL — PR run 52120200950](https://github.com/amirmk837/Bag-shop/actions/runs/52120200950): **success**; the uploaded SARIF summary reports **zero findings** (artifact `17979638964`).

The corresponding latest Push Project checks (`52120195629`) and CodeQL (`52120195634`) also completed successfully; CodeQL SARIF reports zero findings.

### Staging SEO origin defect — source fixed, live service not updated

The live Staging preflight is automatically run on pushes to `feature/persoona-completion-pass`; it also remains manually dispatchable. Latest [Staging preflight run 24](https://github.com/amirmk837/Bag-shop/actions/runs/52120195625) **failed** only at the product/category prerender-origin assertion:

- Frontend root, backend root, products API and sitemap all returned HTTP 200.
- The live API still emitted `https://persoona.ir/product/11` instead of the Staging frontend origin `https://staging.persoona.ir/product/11`.
- This proves the currently deployed Staging backend is still serving the old hard-coded sitemap origin. It does not indicate that the source fix failed: the corrected backend source is in the application-code head `97d94a6`, and the repository CI is green.
- No Staging deployment has been performed. A Git push does not update the running Staging service. The Backend and Frontend changes must be deployed to the isolated Staging application before re-running the live preflight.

### Source remediation delivered

- Backend Sitemap origin now derives from validated `FRONTEND_URL`; Staging startup guards require the exact Staging origin.
- SEO metadata/canonical generation reads `VITE_SITE_ORIGIN`; Staging Vite build fails closed unless both the exact Staging site origin and API origin are configured.
- Added `npm run build:staging` and `front-end/.env.staging.example`.
- Prerender/live SEO/Nginx checks use configured site origin and reject mixed-origin sitemap entries rather than silently filtering them.
- Added backend regression tests for Staging-origin generation and invalid/missing origins.
- Added the Staging build to Project checks and enabled the SEO browser validation workflow for PRs targeting `main`.
- Updated the staging-origin build/run documentation.

### Release decision

**NOT READY for merge or Production release.** Source remediation and repository CI are verified; live Staging remains BLOCKED until the updated candidate is deployed to the isolated Staging service and the preflight succeeds. PAY-01..PAY-10 Sandbox acceptance, read-only migration-history/checksum comparison, infrastructure isolation verification, Production callback confirmation, topology review, backup/restore rehearsal, branch protection and human review also remain outstanding.

No Production deployment, migration, service restart, DNS/firewall change, live payment request, or Production configuration change was performed. The PR remains Draft.

---

Last verified: 2026-12-27 (UTC)

## Current consolidated release candidate

- Pull request: [#51 — Release Persoona integrated completion candidate](https://github.com/amirmk837/Bag-shop/pull/51)
- Candidate branch: `feature/persoona-completion-pass`
- Code-bearing candidate SHA verified for this report: `e3202d0cd1454288e2b73a964da89e23fc5caf41`
- Target branch: `main`
- PR #51 is OPEN and remains **Draft**. GitHub currently reports it as mergeable, but it is not approved for merge while the release gates below remain open.
- Last known Production source commit: `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`.
- Engineering work on this candidate does not authorize Production deployment, Production migrations/configuration changes or live-payment activation. Those actions require separate explicit approval after the release gates below are evidenced as PASS.
- No Production deployment, live payment request, Production migration or Production configuration change was performed during this review.

## CI evidence on the exact code-bearing candidate

The code-bearing candidate SHA is `e3202d0cd1454288e2b73a964da89e23fc5caf41`. The three required pull-request workflows completed successfully on this exact SHA:

1. [Project checks — run 52116634091](https://github.com/amirmk837/Bag-shop/actions/runs/52116634091)
   - backend unit tests and PostgreSQL integration/concurrency tests — success
   - frontend lint/build — success
   - browser-smoke — success
   - Staging host-isolation policy — success

2. [Admin notification outbox checks — run 52116634081](https://github.com/amirmk837/Bag-shop/actions/runs/52116634081)
   - backend-outbox — success
   - frontend-checks — success

3. [CodeQL security analysis — run 52116634086](https://github.com/amirmk837/Bag-shop/actions/runs/52116634086)
   - analysis and SARIF upload — success
   - SARIF artifact `17979147240` contains **zero CodeQL results**.

The six `js/user-controlled-bypass` findings reported on the previous code-bearing SHA were removed by changing the authentication control flow, not by suppressing or dismissing alerts. Login/Register controllers now always delegate to the existing service-layer validators rather than gating service invocation on user-controlled field conditions. `requireAuth` always invokes the JWT verifier, passing an empty token when no valid cookie is present; the verifier rejects it and the middleware returns HTTP 401. Integration tests cover malformed bodies, wrong credential types, invalid registration values, missing/duplicate/malformed/tampered cookies, strict JWT subject/tokenVersion claims, forged roles, revoked sessions and inactive users.

The SARIF contains no `js/user-controlled-bypass`, `js/missing-rate-limiting`, `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule results. This result is tied to the exact SHA above; any later code changes require fresh CodeQL validation.

## Current PR-head and Merge-control evidence

- The PR head has advanced through documentation-only updates after the code-bearing SHA `e3202d0cd1454288e2b73a964da89e23fc5caf41`; no later application-code change has been introduced. The validated code-bearing head includes the dedicated privacy page, analytics opt-out browser test, sitemap entry and reload-persistence regression check.
- All three required PR workflows passed on the exact code-bearing head `e3202d0`: Project checks run `52116634091`, CodeQL run `52116634086`, and Admin notification Outbox run `52116634081`. The SARIF artifact `17979147240` contains zero results.
- After those code checks, the current docs-only head `d66d137` triggered a new Project checks, CodeQL and Outbox run (`52116442973`, `52116442937`, `52116442903` respectively); at the time of this document update those runs were still in progress. Do not treat them as complete until fetched as `completed/success`.
- PR #51 is still Draft and has no requested human reviewers. Draft status must not be changed until the release gates and human review are complete.
- GitHub compare from `main` (`e12c6fe36f4711c9c353a89870a38ad3f801bfe9`) to this PR head reports 1,154 commits ahead and 0 behind. PR metadata reports 329 changed files (+28,912 / -4,222); this is a large consolidated diff. This is a large consolidated diff; the full file/commit scope requires deliberate owner review before merge. Do not equate green CI with approval of the entire diff.
- The `main` branch currently reports `protected=false`; the repository has no active rulesets and no required status checks are enforced at branch level. The connected GitHub integration can inspect this setting but cannot enable branch protection. Before any merge, a repository administrator must protect `main` with pull-request review, required passing Project checks/Outbox/CodeQL, and restrictions on force-push/deletion.
- No merge, branch-protection change, Production deployment, migration or live-payment activation was performed.

## Candidate scope and payment guarantees
- A dedicated `/privacy` page is restored separately from `/terms`; its analytics opt-out persists in browser storage, removes the current visitor ID, and is covered by a Playwright regression test. The public sitemap includes `/privacy`.

- Durable transactional admin-notification Outbox for order, payment and support lifecycle events; PostgreSQL `FOR UPDATE SKIP LOCKED` leasing, idempotent fan-out, retry/backoff and pending-event retention.
- Payment request idempotency and immutable checkout replay validation.
- Global API limits use `express-rate-limit@8.7.6`: 1,200 requests per IP per 15 minutes on `/api`, plus 600 per IP per 15 minutes on `/api/admin`; narrower per-account/per-admin budgets remain on sensitive routes.
- The callback controller ignores the browser-supplied `Status` query. Every callback with an authority is checked by server-side Zarinpal Verify using the stored payment, merchant snapshot, amount and provider-environment snapshot. The order and payment become `PAID` only after a successful provider Verify result with a valid reference ID.
- Duplicate callbacks do not create a second financial transition or duplicate `PAYMENT_PAID` event. A failed callback, rejected Verify or ambiguous Verify timeout leaves the payment pending/reconcilable.
- Automated PostgreSQL tests cover callback replay/concurrency, reference collisions, failed/uncertain Verify, payment idempotency, Outbox retry, multi-worker delivery and duplicate prevention. The lifecycle test proves both directions: `Status=NOK` cannot suppress Verify when the provider confirms payment, and `Status=OK` cannot mark an order paid when Verify rejects it. A provider rejection or timeout leaves it pending. These are CI tests with an injected verifier; they are not a real Zarinpal transaction.

## Migration comparison against the last known Production source tree

A Git tree comparison was performed between the candidate head and the last known Production source commit above:

- Production source tree: 57 migration SQL files.
- Candidate source tree: 61 migration SQL files.
- All 57 paths from the Production source tree remain present in the candidate.
- Four candidate paths are additional:
  - `20261111090000_add_product_specifications` — intentionally empty compatibility migration.
  - `20261226190000_add_admin_notifications` — creates the admin notification table and indexes.
  - `20261226203000_add_admin_notification_outbox` — creates the durable Outbox table and indexes.
  - `20261227030000_add_payment_idempotency` — adds nullable idempotency fields to Payment and a unique index.

The three non-empty new migrations add structures; they do not contain `DROP TABLE`, `DROP COLUMN`, `TRUNCATE` or `DELETE FROM`. The unique idempotency key is nullable for existing payment rows.

Some older, non-additive migration files are already present in the last known Production source tree, including historical drops of unused support/comment fields and conversion of the social-platform enum to text. Those files are not newly introduced by this candidate and must not be rewritten. A source-tree comparison does **not** prove which migrations are recorded as applied in either live database. Before any migration, read and compare the actual `_prisma_migrations` records/checksums and `prisma migrate status` for Staging and Production. Do not infer database state from Git.

The monetary `INTEGER` to `BIGINT` conversion is also part of the existing deployed source history; despite preserving numeric values, it can take locks and requires a planned maintenance/compatibility assessment if it is still pending in any database.

## Security and infrastructure constraints

- The project-specific per-admin/per-account limiter stores counters in an in-process `Map`; `express-rate-limit` global IP budgets also use their default in-memory store. Both reset on process restart and are not shared across replicas. The current backend starts one Node.js listener and the known systemd deployment is a single API service; this matches the currently known topology but is not cluster-wide enforcement. A future multi-replica deployment requires a shared store (such as Redis) and explicit trusted-proxy/IP configuration.
- Staging must use its dedicated process, `persoona_staging` database, role, uploads/private storage, JWT secret and 32-byte payment-encryption key. It must run on port `5001`, with `STAGING_ENVIRONMENT=true`, `ZARINPAL_SANDBOX=true` and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`.
- Staging callback is pinned to `https://staging-api.persoona.ir/api/payments/callback`; Staging cannot select Production.
- Production callback must resolve to the exact application route `/api/payments/callback` over HTTPS. The previously recorded Production environment value was the site root URL; re-check the live environment fallback and persisted admin setting before any live enablement. Do not share secrets or a full Merchant ID when recording this evidence.
- The admin panel's IP status is intentionally `UNVERIFIED` because the implemented Zarinpal API contract does not expose authoritative server-IP verification. Do not mark it verified based on an assumption.

## Release gates

### 1. Staging version and database

- [ ] Deploy the exact approved candidate SHA to the isolated Staging environment; the last Staging server head previously reported was `056a540`, not this candidate head.
- [ ] Read-only verification of Staging and Production `prisma migrate status` and migration history. Confirm no pending historical migration would rewrite/drop data unexpectedly.
- [ ] Verify Staging database, role, storage, JWT secret, payment-encryption key and provider credentials are independent from Production.
- [ ] Run the [Staging preflight workflow](https://github.com/amirmk837/Bag-shop/actions/workflows/staging-preflight.yml) with the exact Staging frontend/API origins.
- [ ] The manual preflight workflow has not yet been dispatched; execute it from GitHub Actions with the default dedicated Staging origins and retain the run result.

### 2. Staging operational acceptance

The manual Staging preflight workflow checks only the two allowlisted HTTPS origins, frontend/API availability, products API JSON, sitemap and prerendered product/category pages. It performs no SSH operation, database query, credential inspection, payment request or deployment. Passing it is not evidence that the Staging database, role, storage, encryption key or payment provider configuration is isolated; verify those separately using the release-gate checklist.

Execute and record all PAY-01 through PAY-10 cases in [Payment Operational Acceptance](operations/PAYMENT_OPERATIONAL_ACCEPTANCE.md), and all relevant browser/operational cases in [Staging Release Gate](STAGING-RELEASE-GATE.md):

- Sandbox settings and environment isolation.
- Payment start, redirect, successful provider Verify and persisted reference.
- Duplicate callback and duplicate submit/idempotency behavior.
- Failed/cancelled callback, Verify rejection and timeout reconciliation.
- Bank-transfer receipt privacy, approval/rejection and retry behavior.
- Admin notifications, retry, duplicate prevention and visibility.
- Supported test-order cleanup and one-time stock restoration.
- RTL desktop/mobile flows, logs, network/console errors and backup/restore rehearsal.

CI simulation is not a substitute for provider Sandbox acceptance. Untested or ambiguous cases remain **BLOCKED**, not PASS.

### 3. Production release

- [ ] Confirm migration history/checksums and rehearse every still-pending migration against a disposable copy of the Production schema.
- [ ] Take a fresh PostgreSQL backup and verify a restore rehearsal.
- [ ] Confirm Production callback route, persisted gateway callback, environment fallback, server-side live-payment gate and single-/multi-instance topology.
- [ ] Verify artifact checksum and exact candidate SHA.
- [ ] Use an atomic/blue-green deployment with the previous release and uploads preserved for immediate rollback.
- [ ] After deployment, verify health, API error rates, order/payment transitions, stock consistency and Outbox delivery before enabling live checkout.
- [ ] Enable live payments only after the above checks pass and keep a reconciliation/rollback operator available.

## Non-negotiable safety rules

- Never run `migrate reset`, `prisma db push`, `git reset --hard`, `git clean`, destructive DDL or an unreviewed data rewrite.
- Never point Staging at the Production database, uploads, credentials or encryption keys.
- Never mark an order paid based on the browser redirect or callback `Status`; only successful server-side Verify can do that.
- Never issue a second provider request after an ambiguous result; reconcile the existing authority/payment first.
- Do not merge this Draft PR, run a Production migration, change Production configuration or deploy until the gates above are evidenced as PASS.
- Preserve payment/audit history and customer uploads during release and rollback.

## Current decision

Latest source changes and the CI workflows listed in the authoritative verification addendum above are **PASS**. The latest live Staging preflight is **FAIL/BLOCKED** because the deployed Staging backend still returns Production-origin sitemap URLs; the source fix has not yet been deployed to that environment. PR #51 remains OPEN and Draft, with 1,161 commits and 332 changed files requiring human review. The `main` branch is not protected. PAY-01..PAY-10 Sandbox acceptance, live migration-history comparison, infrastructure isolation verification, Production callback confirmation, topology review and backup/restore rehearsal remain outstanding. Do not merge or deploy to Production.
