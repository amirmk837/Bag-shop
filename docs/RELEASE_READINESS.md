# Persoona Release Readiness

Last verified: 2026-12-27 (UTC)

## Current verification addendum — authoritative status for PR head `3f96e9a9740ca47c799001d8ba55a5e761ffef2e`

This section is the current record; older snapshots below are retained for historical traceability.

- PR #51 is OPEN and remains **Draft**. Base: `main`; no merge or Production deployment is authorized.
- Current PR head: `3f96e9a9740ca47c799001d8ba55a5e761ffef2e`.
- PR metadata at this head: 1,168 commits, 333 changed files (+29,326 / -4,264). This very large consolidated diff still requires human review.
- `main` remains unprotected in GitHub; branch protection and required approvals/checks are outstanding.

### Prisma 7 dependency alignment — completed and verified

The backend now pins these packages to the same exact release:

- `prisma: 7.10.1`
- `@prisma/client: 7.10.1`
- `@prisma/adapter-pg: 7.10.1`

The lockfile also resolves the related Prisma 7 runtime packages to `7.10.1`, including `@prisma/config`, `@prisma/driver-adapter-utils`, `@prisma/client-runtime-utils`, `@prisma/debug` and the Prisma engine packages.

Verification: [Prisma 7 alignment run 52122301195](https://github.com/amirmk837/Bag-shop/actions/runs/52122301195) completed successfully. It regenerated the lockfile with npm on the CI runner, installed it with `npm ci`, verified exact package versions, ran `prisma validate` and `prisma generate`, applied migrations only to a disposable PostgreSQL 16 CI database, then passed backend unit tests and PostgreSQL integration/concurrency tests. Artifact `17981246651` (`persoona-prisma-7.10.1-alignment`) contains the resulting `package.json`, `package-lock.json` and SHA-256 checksums.

This project deliberately remains on Prisma ORM 7 for this release. Prisma ORM 8.0.1 was announced as GA on 25 December 2026 and has a separate upgrade path; the official support notice says Prisma 7 remains supported until 22 June 2028. A Prisma 8 upgrade is not bundled into this dependency-alignment change. See [Prisma release status](https://www.prisma.io/docs/orm/release-status) and [Prisma 8 GA notes](https://www.prisma.io/changelog/2026-12-25).

The temporary lockfile-generation workflow used for verification has been removed after producing the tested dependency files. No schema change or migration was applied to Staging or Production in this step.

### Latest broader CI evidence before Prisma dependency alignment

The previous complete full-PR validation on head `065114a6c8242782ade0e2b6f402e0b8a8d7e990` succeeded:

1. [Project checks — run 52120201019](https://github.com/amirmk837/Bag-shop/actions/runs/52120201019): success, including backend unit/integration, frontend lint/build, isolated Staging build and browser smoke.
2. [SEO browser validation — run 52120578676](https://github.com/amirmk837/Bag-shop/actions/runs/52120578676): success, including fixture SEO, read-only Production API validation, sitemap prerender and Nginx routing.
3. [Admin notification Outbox — run 52120200976](https://github.com/amirmk837/Bag-shop/actions/runs/52120200976): success.
4. [CodeQL — run 52120578714](https://github.com/amirmk837/Bag-shop/actions/runs/52120578714): success; SARIF reported zero findings.

The automatic PR workflows initially returned `action_required` on the bot-created dependency commit because GitHub did not start new PR runs for that `GITHUB_TOKEN` push. A follow-up repository commit is used to trigger the normal push and PR workflows on the completed source tree; no `action_required` result is counted as a pass.

### Staging SEO origin defect — source fixed, live service not updated

The automatic [Staging preflight run 52120574001](https://github.com/amirmk837/Bag-shop/actions/runs/52120574001) still failed at the prerender-origin assertion:

- Frontend, Backend root, Products API and Sitemap all returned HTTP 200.
- The running Staging API still emitted `https://persoona.ir/product/11` instead of `https://staging.persoona.ir/product/11`.
- Source changes already make Sitemap origin derive from validated `FRONTEND_URL`; Frontend canonical metadata derives from `VITE_SITE_ORIGIN`; Staging Vite build fails closed unless the exact Staging API/site origins are supplied.
- This is a runtime/deployment mismatch: the corrected source has not yet been deployed to the isolated Staging service. The actual live backend's deployed SHA and effective environment still need an authorized Staging inspection.
- No Staging deployment or runtime configuration change was performed.

### Current release decision

**NOT READY for merge or Production release.** Prisma dependency alignment is complete and verified in disposable CI. Full PR workflows must pass again on the follow-up repository commit. Live Staging SEO preflight, PAY-01..PAY-10 Sandbox acceptance, read-only database migration-history/checksum comparison, infrastructure isolation verification, Production callback confirmation, topology review, backup/restore rehearsal, branch protection and human review remain outstanding.

No Production deployment, migration, restart, DNS/firewall change, live payment request, or Production configuration change was performed. PR #51 remains Draft.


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
