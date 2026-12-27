# Persoona Release Readiness

Last verified: 2026-12-27 (UTC)

## Current consolidated release candidate

- Pull request: [#51 — Release Persoona integrated completion candidate](https://github.com/amirmk837/Bag-shop/pull/51)
- Candidate branch: `feature/persoona-completion-pass`
- Code-bearing candidate SHA verified for this report: `ff5e44a97962b10eb69db83612c74fdaa7a56e2f`
- Target branch: `main`
- PR #51 is OPEN and remains **Draft**. GitHub currently reports it as mergeable, but it is not approved for merge while the release gates below remain open.
- Last known Production source commit: `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`.
- Engineering work on this candidate does not authorize Production deployment, Production migrations/configuration changes or live-payment activation. Those actions require separate explicit approval after the release gates below are evidenced as PASS.
- No Production deployment, live payment request, Production migration or Production configuration change was performed during this review.

## CI evidence on the exact code-bearing candidate

The code-bearing candidate SHA is `ff5e44a97962b10eb69db83612c74fdaa7a56e2f`. The three required pull-request workflows completed successfully on this exact SHA:

1. [Project checks — run 52112908052](https://github.com/amirmk837/Bag-shop/actions/runs/52112902118)
   - backend unit tests — success
   - PostgreSQL integration and concurrency tests — success
   - frontend lint/build — success
   - browser-smoke — success
   - Staging host-isolation policy — success

2. [Admin notification outbox checks — run 52112908064](https://github.com/amirmk837/Bag-shop/actions/runs/52112902130)
   - backend-outbox — success
   - frontend-checks — success

3. [CodeQL security analysis — run 52112908028](https://github.com/amirmk837/Bag-shop/actions/runs/52112902336)
   - analysis and SARIF upload — success

The CodeQL SARIF for this exact SHA contains **6 findings, all `js/user-controlled-bypass`** (five Login/Register validation branches and one missing-cookie guard in `requireAuth`). There are zero `js/missing-rate-limiting`, `js/path-injection`, `js/http-to-file-access` or `js/file-system-race` results and no other rule IDs. The callback Status finding is absent after the controller stopped reading and forwarding the browser-supplied `Status` query and the callback service stopped branching on it. The six auth-related findings remain visible; none was dismissed or suppressed. The authentication code now rejects non-object bodies, non-string credential fields, returns HTTP 400 for invalid registration input, requires canonical positive-decimal JWT subjects and accepts only numeric safe-integer tokenVersion claims. PostgreSQL integration tests exercise these cases plus forged roles, wrong passwords, duplicate/malformed cookies, tampered signatures, revocation and inactive accounts.


## CI evidence on the current PR head

The current PR head at this verification is `b3ff6ba71ba2570ea2ffa8b3f3ac1ef12711e41b` (documentation-only follow-up after the code-bearing candidate). All three PR workflows also passed on that exact head: Project checks run `52113316269`, Outbox run `52113316231` and CodeQL run `52113316239`. The SARIF artifact still contains six `js/user-controlled-bypass` findings and no other rule IDs.

An intermediate branch commit `f7df2de` temporarily introduced an over-escaped JWT subject matcher; PostgreSQL integration tests exposed valid sessions receiving HTTP 401. The matcher was corrected in `ff5e44a`, canonical-claim negative tests were added, and all Project checks, PostgreSQL integration/concurrency tests and Outbox tests passed on the corrected candidate. The intermediate commit was not merged or deployed.

## Candidate scope and payment guarantees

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

Automated code validation on the recorded candidate head is **PASS**. The release is **NOT READY** for merge/Production deployment because isolated Staging acceptance PAY-01..PAY-10, live migration-status comparison, Production callback confirmation, topology confirmation and backup/restore rehearsal are still outstanding. The payment gateway is not yet confirmed operational end-to-end.
