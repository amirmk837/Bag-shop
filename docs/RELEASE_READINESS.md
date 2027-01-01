# Current release checkpoint — 2027-01-01

## Latest Production capability audit and release gate — 2027-01-01 12:36 UTC

The newest read-only capability audit [#53139332449](https://github.com/amirmk837/Bag-shop/actions/runs/53139332449) independently compared the exact deployed Production release with the live database:
- Production source migration files: 57.
- Live `_prisma_migrations` rows: 57; applied: 57; pending: 0; DB-only: 0; checksum mismatches: 0; unfinished: 0; rolled back: 0.
- The transaction completed in read-only mode and rolled back successfully.
- The 57 deployed migrations and their checksums are therefore consistent with the live DB. The seven newer mainline migrations are an upgrade gap, not unexplained drift in the current Production baseline.

The same audit inspected host capability without changing paths or permissions:
- `pg_dump`, `pg_restore`, and `psql` are installed.
- `/var/backups/persoona` and `/var/backups/persoona-production` are absent; `/var/backups` is root-owned and not writable by `deploy`.
- `deploy` has read/write access to the active release paths.
- The only detected deployment-adjacent sudo rule is `nginx -t`. No scoped Production API release switch, API service restart, Nginx reload, `pg_dump`/ `pg_restore`, systemd unit write or Nginx config write permission was detected.
- A root-owned, narrowly allowlisted Production release helper and protected backup destination must be installed before any automated Production cutover. Do not grant blanket sudo or make Nginx/systemd configuration writable by `deploy`.

### Hotfix and full-release boundary

- Draft PR [#95](https://github.com/amirmk837/Bag-shop/pull/95) is based on `production/release-657a7ad`, whose base SHA is the exact deployed Production commit `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`. It backports only the side-effect-free `GET /api/payments/availability` endpoint. Its application/test changes passed Project Checks [#53138398853](https://github.com/amirmk837/Bag-shop/actions/runs/53138398853): frontend lint/build/browser smoke, 150/150 backend unit tests, 10/10 PostgreSQL integration tests and no High/Critical backend production-dependency audit findings. A later branch commit only restores the original CI trigger file; the application files in the PR remain unchanged. PR #95 is still Draft and has not been merged or deployed.
- PR #95 is deliberately not a full real-sales release: it does not ship the newer Checkout-attempt flow, seven migrations, order-after-receipt-review flow or bank-transfer accounts, and it does not enable live Zarinpal.
- The seven newer mainline migration directories were statically reviewed: one intentionally empty compatibility migration and six SQL migrations adding tables, nullable columns, indexes, foreign keys and an enum value. No `DROP`, `TRUNCATE`, `DELETE FROM` or `UPDATE ... SET` statement was found. The repository's additive-migration CI guard remains mandatory; static inspection cannot prove production lock duration or replace the isolated restore rehearsal.
- The full Production cutover sequence and current permission blockers are recorded in [`docs/operations/PRODUCTION_CUTOVER_AND_ROLLBACK.md`](operations/PRODUCTION_CUTOVER_AND_ROLLBACK.md). It requires a dedicated protected GitHub Production Environment, separate pinned Production SSH identity, verified backup/restore, additive migrations, API-first/Web-second activation and retained rollback snapshots.
- Exact-head Project Checks and CodeQL passed on the preceding docs head [#53139012666](https://github.com/amirmk837/Bag-shop/actions/runs/53139012666) and [#53139012672](https://github.com/amirmk837/Bag-shop/actions/runs/53139012672). The latest runbook/documentation commit requires its own exact-head CI result before this PR is considered complete.

**Production real-sale decision: NOT READY.** No Production write, backup, migration, service restart, Nginx reload, order or payment request was performed in this audit.


## Latest operational delta — 2027-01-01 12:16 UTC

**Production remains NOT READY.** The last successful functional public audit, run [#53069827595](https://github.com/amirmk837/Bag-shop/actions/runs/53069827595), observed HTTP 200 for the storefront, 46 listed products, 3 active shipping methods, HTTP 404 from `GET /api/payments/availability`, and zero public card-transfer accounts. These are the last successful functional observations, not current confirmations.

A later GET-only audit from GitHub-hosted runners, [#53136404608](https://github.com/amirmk837/Bag-shop/actions/runs/53136404608), received no response bytes from its six Production probes (HTTP 000 after an 8-second timeout). The runner's read-only connectivity check [#53136787268](https://github.com/amirmk837/Bag-shop/actions/runs/53136787268) resolved `persoona.ir` and completed TCP/TLS but received no HTTP first byte within 12 seconds, while Cloudflare and GitHub controls returned HTTP 200.
 
A first GET-only probe from the Staging server, [#53137436819](https://github.com/amirmk837/Bag-shop/actions/runs/53137436819), returned HTTP 200 for homepage, Products API, Shipping API and the card-transfer accounts route, while payment availability returned HTTP 404. A follow-up sanitized GET-only probe [#53137668090](https://github.com/amirmk837/Bag-shop/actions/runs/53137668090) confirmed the account endpoint payload shape and counted **zero active card-transfer accounts** without printing any bank/card details. It reconfirmed the payment availability endpoint as HTTP 404; the homepage/products/shipping responses remained HTTP 200. This establishes that the earlier timeout was specific to the GitHub-runner path, not a general Production outage. Both Production checkout blockers are now independently confirmed from the Staging host.

### New Staging evidence

- Fresh backup/restore rehearsal [#53136600218](https://github.com/amirmk837/Bag-shop/actions/runs/53136600218) passed. The protected archive contained 335 database TOC entries; the isolated local PostgreSQL 16 restore contained 33 public tables and 64 migration records with matching checksums. Both Live and Candidate upload archives were checked (32 and 30 files respectively), restore cleanup passed, and no Staging database write or Production operation occurred.
- Read-only host diagnostics [#53136600202](https://github.com/amirmk837/Bag-shop/actions/runs/53136600202) confirmed active API revision `8072c59214fa1d2efdbe42ad91c24b75cdab4888`, active systemd service, Sandbox configuration, disabled live payments, and 64/64 applied migrations with all checksums matching.
- Web pointer inspection [#53137116659](https://github.com/amirmk837/Bag-shop/actions/runs/53137116659) confirmed the served Staging frontend is revision `8072c59214fa1d2efdbe42ad91c24b75cdab4888`; both root and `/index.html` returned HTTP 200 with the expected content hash.
- PR [#94](https://github.com/amirmk837/Bag-shop/pull/94) adds mocked browser tests for admin card-transfer approval/rejection and the required rejection reason. Its corrected head `794fec505653bc1407ad83afe713888559dbfcee` passed Project Checks [#53137338898](https://github.com/amirmk837/Bag-shop/actions/runs/53137338898) and CodeQL [#53137338886](https://github.com/amirmk837/Bag-shop/actions/runs/53137338886); all 8 browser tests passed, including both new admin review scenarios. The PR remains Draft and these mocked tests do not substitute for a real authenticated admin session on Staging. The deployed Staging admin review remains an operational gate.
- PR [#91](https://github.com/amirmk837/Bag-shop/pull/91), which makes the SELinux release-context correction persistent, remains Draft and unmerged.


**Production real-sale decision: NOT READY.** The earlier functional audit found a payment-availability HTTP 404 and an empty public card-to-card account list; the subsequent connectivity and timeout evidence above means these are historical last-known results, not currently reverified. No Production deployment, database migration, order write or payment request was made during this checkpoint.

## Production payment configuration and mainline candidate — 2027-01-01 12:31 UTC

A further protected audit of the active Production process and database, [run #53138445472](https://github.com/amirmk837/Bag-shop/actions/runs/53138445472) and [run #53138721751](https://github.com/amirmk837/Bag-shop/actions/runs/53138721751), used only sanitized values and a read-only transaction:
- `ZARINPAL_SANDBOX=false`; `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`; `TRUST_PROXY=true`.
- The payment settings encryption key passes the 32-byte Base64 format check.
- The environment fallback `PAYMENT_CALLBACK_URL` is `https://persoona.ir/` (path `/`), but the persisted Production `PaymentSettings.callbackUrl` is `https://persoona.ir/api/payments/callback`. Production service code uses the persisted row first (`row.callbackUrl || config.PAYMENT_CALLBACK_URL)); with the existing row present, the effective callback path is correct. The environment fallback should be corrected in a future controlled configuration release, but it is not currently the effective callback.
- Persisted gateway settings: provider ZARINPAL, environment PRODUCTION, admin `isEnabled=false`, Merchant ID present and encrypted, callback present.
- Production bank-transfer accounts: 0 total, 0 active, 0 inactive.
- Production `_prisma_migrations`: 57 total, 57 succeeded, 0 incomplete. All seven newer Staging migration names are absent from the live history; the audit explicitly rolled back its read-only transaction.

The current `main` candidate at `3b3ae62b1621469ad0440f6b6fcab54accb4053f` contains 64 migration directories and both public payment-availability and checkout-attempt status routes. The focused branch `hotfix/production-payment-availability-657a7ad` was created from the exact deployed Production base and passed CI [#53138398853](https://github.com/amirmk837/Bag-shop/actions/runs/53138398853), but its route/controller/service additions are already represented in mainline, which also contains the broader checkout changes. Prefer one reviewed immutable mainline release rather than a second partial hotfix release.

The current `main/.github/workflows` inventory contains CI, CodeQL and Staging deployment/operations workflows, but no Production deployment or cutover workflow. Production release automation is therefore an explicit remaining engineering gate; it must be purpose-built with an immutable release, protected GitHub Environment approval, backup/restore evidence, additive migrations, health checks, and rollback—not improvised through the Staging operations workflow.

**Production real-sale decision remains NOT READY.** Required next gates: validate and back up the live database; rehearse the exact additive migration sequence against a restore; review the full mainline release and its rollback path; configure at least one real Production bank-transfer account if that method is to be offered; correct the environment fallback callback; and only after explicit approval enable Zarinpal in the admin UI and the server-side live gate. No production configuration or database writes were made by these audits.

## Production backend root-cause confirmation — 2027-01-01 12:23 UTC

Read-only host inspection [#53137897716](https://github.com/amirmk837/Bag-shop/actions/runs/53137897716) identified the live Production API process:
- systemd unit `persoona-api.service` is active, running from `/var/www/persoona-release-657a7ad/back-end`.
- The actual Git worktree HEAD is `657a7ad95faf0d0cdc26d3b336db054b0a0ab277` (commit authored 26 Dec 2026).
- Nginx serves the matching release frontend root and has an active `location /api/` proxy. Raw upstream values/config contents were not exposed.
- The Production commit's `back-end/src/app.js` mounts `/api/payments`, but its `back-end/src/routes/payment.routes.js` contains no GET `/availability` route (and no checkout-attempt status route). The Staging release source `8072c592...` adds the missing availability and checkout-status routes. This source-level mismatch directly explains the confirmed Production HTTP 404; it is not merely an Nginx route-prefix issue.
- The Production code commit contains 57 Prisma migration directories, while the Staging release contains 64. Seven migration directories are absent from the Production release source: `20261111090000_add_product_specifications`, `20261226190000_add_admin_notifications`, `20261226203000_add_admin_notification_outbox`, `20261227030000_add_payment_idempotency`, `20261228180500_add_provider_confirmed_unpaid_audit_action`, `20261229100000_add_checkout_payment_attempt`, and `20261229130000_add_bank_transfer_checkout_after_review`. This is a source-release comparison only; the live Production database migration table has not yet been read, so do not infer its applied count. Before cutover, reconcile the actual Production migration table with the candidate and use additive migrations only.
- The Production process environment inspection did not yield reliable values for the live-payment gate or database identity; do not infer their values from this check. No secret values were printed.
- Production public GET inspection reconfirmed zero public bank-transfer accounts. A real destination account must be added and validated through the Production admin process after the correct backend release and recovery plan are in place.

No Production deployment, restart, migration, account change, order write, or payment request was performed. The remedy is a separately reviewed Production release of the payment-capable Backend and Frontend, after a Production backup/restore and schema-compatibility gate—not an ad hoc route or Nginx edit.

## Verified Staging

- Main source under test: `8072c59214fa1d2efdbe42ad91c24b75cdab4888`.
- Immutable Staging API and frontend were activated from this release. API activation: [#53065041001](https://github.com/amirmk837/Bag-shop/actions/runs/53065041001). Frontend activation after the SELinux repair: [#53066957635](https://github.com/amirmk837/Bag-shop/actions/runs/53066957635).
- Staging backup and isolated restore passed: [#53064805716](https://github.com/amirmk837/Bag-shop/actions/runs/53064805716). The restored PostgreSQL 16 cluster contained 33 public tables and 64 migration records; archive/file checksums, 32 Live upload files, 30 Candidate upload files, restore cleanup, and private file permissions passed.
- Migration-state verification passed: [#53064923231](https://github.com/amirmk837/Bag-shop/actions/runs/53064923231). Staging is at 64/64 migrations with matching checksums and no pending migration; no migration was rerun.
- A complete Zarinpal Sandbox payment simulation passed: [#53069264655](https://github.com/amirmk837/Bag-shop/actions/runs/53069264655). Attempt #3 became Staging order #19 only after provider Verify; the reference ID and `verifiedAt` were stored, the customer order history had exactly one PAID order, duplicate callback and same-idempotency replay did not create another order, stock decreased exactly one unit, and the cart cleared. This is a simulated Sandbox transaction; no funds were transferred and Production was not contacted.
- Public Staging browser/API checks passed: [#53069613908](https://github.com/amirmk837/Bag-shop/actions/runs/53069613908). Homepage, product details, guest Checkout authentication guard, public products/shipping APIs, Sandbox availability and active card-to-card settings were verified.
- The initial Nginx issue was SELinux context, not a bad Build or reload. The exact Staging release was relabelled with the policy-defined `httpd_sys_content_t` type, with file hash and Unix modes unchanged. PR #91 adds this to future Staging release preparation but remains Draft: [PR #91](https://github.com/amirmk837/Bag-shop/pull/91).

## Verified Production public state (read-only)

Production public audit: [#53069827595](https://github.com/amirmk837/Bag-shop/actions/runs/53069827595).

- `https://persoona.ir/` and `/index.html`: HTTP 200.
- Products API: 46 products listed, all 46 reported with positive stock at audit time.
- Active shipping methods API: 3 methods.
- `GET /api/payments/availability`: HTTP 404.
- `GET /api/bank-transfers/accounts`: response succeeds but contains 0 accounts.
- Browser smoke passed for the public homepage and unauthenticated Checkout redirect to `/login`; JavaScript errors = 0 and write requests = 0.

The live site therefore serves the catalog and shipping information, but its current public API surface is not ready for real checkout. The payment-availability route must be deployed/served, and a Production card-to-card account must be configured and verified before these payment methods can be accepted.

## Remaining blockers

1. Production backend/API is not confirmed to be at the current payment-capable release: the payment availability endpoint currently returns HTTP 404.
2. Production card-to-card destination accounts currently return an empty public list.
3. Production backup/restore rehearsal, database migration compatibility and a Production rollback plan have not been executed in this checkpoint.
4. The persistent SELinux release-preparation fix in PR #91 still needs review/merge; it is Draft.
5. Staging bank-transfer receipt submission plus an authenticated administrator approval/rejection on the deployed Staging UI has not yet been proven end-to-end; CI integration tests cover the state transitions but do not replace this operational acceptance.
6. Production application rollout, Production callback verification, Merchant ID/callback validation, and the server-side live-payment gate have not been enabled or tested. No live payment has been attempted.
7. A real customer purchase must be attempted only after the Production API, backup/rollback, payment provider configuration and admin reconciliation gates pass.

**Release decision: NOT READY FOR REAL SALES CHECKOUT.** Staging has passed the end-to-end Zarinpal Sandbox paid-order lifecycle. Production is reachable, but payment availability returns 404 and the card-to-card account list is empty. Keep live-payment enablement disabled until the Production API and payment setup have been separately reviewed and the owner explicitly approves the live rollout.

---

# Latest exact-head release gate — Candidate 8ea2f1b83450215c77608685989acd8f5b2adb43 (28 Dec 2026)

- PR #51 remains OPEN and Draft. No merge or deployment has occurred.
- Exact-head Push Project Checks [#52182100480](https://github.com/amirmk837/Bag-shop/actions/runs/52182100480): PASS. Push CodeQL [#52182100425](https://github.com/amirmk837/Bag-shop/actions/runs/52182100425): PASS.
- Exact-head PR Project Checks [#52182104708](https://github.com/amirmk837/Bag-shop/actions/runs/52182104708): PASS. Admin notification Outbox [#52182104746](https://github.com/amirmk837/Bag-shop/actions/runs/52182104746): PASS. SEO browser validation [#52182104720](https://github.com/amirmk837/Bag-shop/actions/runs/52182104720): PASS. PR CodeQL [#52182104764](https://github.com/amirmk837/Bag-shop/actions/runs/52182104764): PASS.
- The CodeQL fix replaces the migration file lstat-then-read sequence with O_NOFOLLOW open, fstat validation, and hashing through the same file descriptor. The corresponding historical inline review thread is resolved/outdated. Latest exact-head CodeQL completed successfully.
- Exact-head Staging preflight [#52182100404](https://github.com/amirmk837/Bag-shop/actions/runs/52182100404): FAIL. Frontend and Products API return HTTP 200, but product/category prerender validation fails because the live Sitemap includes `https://persoona.ir/product/11` instead of the Staging origin. Sitemap response also returns `Cache-Control: public, max-age=900, stale-while-revalidate=3600` and omits the Candidate Staging policy marker.
- Exact-head read-only Staging diagnostics [#52182100454](https://github.com/amirmk837/Bag-shop/actions/runs/52182100454): FAIL-CLOSED. Pinned SSH authentication and host inspection succeeded. Candidate frontend/backend source parity checks passed. Candidate upload trees are still separate from Live (different device/inode); all 30 Candidate files match the corresponding Live files, but Live has 2 additional files. Candidate uploads are not mapped to persistent Live storage. No copy, move, symlink, rename, delete, or upload mutation occurred.
- Live Staging systemd service remains on the old Live checkout, not Candidate. The Staging API still serves the old Sitemap origin/cache behavior. No service restart, Nginx edit/reload, checkout replacement, or deployment occurred.
- Read-only database verification was deliberately blocked before connection because independent `STAGING_DATABASE_HOST` and `STAGING_DATABASE_ROLE` identity pins are not configured. No database connection, query, migration, or write was attempted.
- Preserve all 118 untracked paths in the Live checkout. The previous diagnostic also recorded a Candidate upload subset and distinct roots; any future cutover must separately snapshot/restore-test the database and both Live/Candidate upload trees, preserve the two Live-only assets, and validate rollback before changing paths.
- Repository governance remains blocked: `main` branch protection/required checks are not enabled, and the available GitHub connection does not expose a branch-protection write operation. PR #51 has no approved human review.
- No Zarinpal Sandbox request, backup/restore rehearsal, live DB query/migration, Staging deployment, or Production operation has been performed.

**Release decision: NOT READY.** Exact-head application CI, browser checks, outbox checks, dependency checks and CodeQL pass. Release remains blocked by Staging Sitemap/prerender behavior, separate Candidate upload storage, missing independent Staging DB identity pins, absent verified backups/restore rehearsal, untested real Zarinpal Sandbox acceptance, missing branch protection, and required human approval. Keep PR #51 OPEN and Draft. Never infer a successful release from CI alone.

---

# Latest verified Candidate and live Staging evidence — 28 Dec 2026

- Current Candidate head at the time of this review: 222b256b9a7b1a6901313a8d2a1da7e10c4ca84e. PR #51 remains OPEN and Draft, with 1,361 commits and 352 changed files. No merge or deployment has been performed.
- Exact-head Push Project Checks [#52178335094](https://github.com/amirmk837/Bag-shop/actions/runs/52178335094): PASS. Push CodeQL [#52178335068](https://github.com/amirmk837/Bag-shop/actions/runs/52178335068): PASS. Read-only Staging diagnostics [#52178335136](https://github.com/amirmk837/Bag-shop/actions/runs/52178335136): PASS. Staging preflight [#52178335135](https://github.com/amirmk837/Bag-shop/actions/runs/52178335135): FAIL.
- Exact-head PR Project Checks [#52178340355](https://github.com/amirmk837/Bag-shop/actions/runs/52178340355): PASS, including backend/frontend lint/build, browser smoke, migration safety, Prisma validation/generation, disposable PostgreSQL migrations and strict Staging host-isolation tests. PR CodeQL, SEO and Admin Outbox runs were still in progress when this section was written; do not treat them as PASS until their exact-head conclusions are available.
- SSH and Candidate application source parity: pinned SSH host/key verification passed. The host diagnostics compared eight Git object identifiers (backend source, Prisma migrations/schema, tracked backend public assets, server entrypoint, backend package manifest/lock/config, and the complete frontend tree) to the exact source commit used by GitHub Actions. All eight comparisons PASS. The Candidate checkout's Git commit is a13e4c5d7f957eec34911e552495717f5167a9fc; the PR is 158 commits ahead, but the GitHub compare contains only .github scripts/workflows, docs/security docs, and back-end/.gitignore changes—no frontend or backend application/migration source differences. The .gitignore difference is intentionally excluded from runtime source fingerprints.
- Active service remains old: systemd service persoona-staging-api is active, with process CWD /var/www/persoona-staging/back-end and Live checkout SHA 056a540ffd10ec393461365aaa4c4826db546baa. The Live tree has 0 tracked changes and 118 untracked paths; names and contents were withheld. Preserve all 118 paths. All eight allowlisted runtime values pass: production-mode Node, Staging flag, port 5001, Staging frontend URL/origin, Zarinpal Sandbox enabled, live payments disabled, and Staging callback URL.
- Nginx: the read-only parser successfully found the actual included server blocks: a shared HTTP port-80 block for the two Staging hostnames, a TLS API block for staging-api.persoona.ir, and a TLS frontend block for staging.persoona.ir. The frontend root still points at Live /var/www/persoona-staging/front-end/dist. The API TLS block showed its location/proxy directive, but the sanitized view contained no add_header, cache, expires, proxy_hide_header, or marker override directive. Upstream targets and raw configuration remain redacted. No Nginx config was edited or reloaded.
- Upload contents and integrity: Live has 32 files; Candidate has 30. All 30 shared paths are SHA-256 identical; Candidate-only paths = 0; content mismatches = 0; Live-only paths = 2 (one product file and one site file). Products: 28 Live / 27 Candidate; banners: 3 / 3 identical; site: 1 Live / Candidate directory absent; footer-trust: 0 / 0. Neither original tree has internal symlinks. Candidate is a content-identical subset of Live, not a replacement for it.
- Upload mapping remains a cutover blocker: Candidate upload root is not a symlink and resolves to a different device/inode from Live. Both roots and existing service-user access areas are rwx on read-write mounts; permissions PASS, but the roots are still SEPARATE DIRECTORIES. No copy, move, symlink, rename, delete, or upload mutation occurred. Candidate has 30 original files that must first be separately snapshotted/restored before the reviewed mapping plan is considered.
- Live frontend dist: 116 files / 9,097,503 bytes. Candidate frontend dist: 117 files / 9,106,395 bytes. Both contain index.html; Nginx still points to Live dist. No frontend root change occurred.
- Sitemap source diagnosis: the Live source at SHA 056a540 contains the hard-coded Production site URL and public cache policy. The Candidate source uses resolveSitemapSiteUrl() with validated FRONTEND_URL/Staging mode and resolveSitemapPolicyHeaders() for Staging no-store plus X-Persoona-Sitemap-Policy: staging-no-store-v1. Because the active service CWD is the old Live checkout and the API vhost shows no visible cache-header override, the old deployed backend is the evidenced cause of the wrong public response.
- Current preflight still confirms HTTP 200 for frontend and Products API, but the Sitemap returns Cache-Control: public, max-age=900, stale-while-revalidate=3600, omits the Staging policy marker, and contains https://persoona.ir/product/11; prerendered product/category origin validation fails. No Production endpoint was probed.
- Repository governance remains blocked: main.protected=false, required status enforcement is off, and no active Ruleset exists. PR reviews are COMMENTED only (no APPROVED review); all six inline threads are resolved, none unresolved. The GitHub connection provides no branch-protection write action.
- No live database query/migration, Staging/Upload backup or restore rehearsal, Zarinpal Sandbox request, service restart, Nginx edit/reload, checkout replacement, upload mutation, or Production operation has been performed.

**Release decision: NOT READY.** Application source parity and CI pass; live Staging still runs the old checkout and returns the Production Sitemap. Before a Staging-only cutover: explicitly approve the operation, recheck/preserve all 118 Live untracked paths, take and restore-test separate Staging database and Live/Candidate Upload snapshots, verify live Staging DB identity and _prisma_migrations checksums read-only, preserve Candidate's 30 files before symlink mapping, and agree on the systemd/Nginx rollback baseline. Then activate Staging only and require the complete preflight PASS. Zarinpal Sandbox acceptance, main branch protection and human approval remain independent gates. PR #51 stays OPEN and Draft.

---

# Latest exact-head CI and Staging diagnostic status — 28 Dec 2026

- PR #51 remains **OPEN / Draft** at docs-updated head 4660416d81226b16f55d1ec321e054275259b80c (1,350 commits; 352 changed files; +32,844 / -4,264). Latest code-bearing head is 02ced0204c33c33c0efa00b9f11ef33919c2c317. No merge or deploy has occurred.
- **Exact docs-head Push checks:** Project Checks [#52176997705](https://github.com/amirmk837/Bag-shop/actions/runs/52176997705), CodeQL [#52176997708](https://github.com/amirmk837/Bag-shop/actions/runs/52176997708), and read-only Staging Runtime Diagnostics [#52176997698](https://github.com/amirmk837/Bag-shop/actions/runs/52176997698): **PASS**. Staging preflight [#52176997703](https://github.com/amirmk837/Bag-shop/actions/runs/52176997703): **FAIL**.
- **Exact docs-head PR checks:** Project Checks [#52177002773](https://github.com/amirmk837/Bag-shop/actions/runs/52177002773), CodeQL [#52177002625](https://github.com/amirmk837/Bag-shop/actions/runs/52177002625), SEO Browser [#52177002782](https://github.com/amirmk837/Bag-shop/actions/runs/52177002782), and Admin Outbox [#52177002778](https://github.com/amirmk837/Bag-shop/actions/runs/52177002778): **PASS**. SARIF reports **0 CodeQL findings**; artifact [18003156476](https://github.com/amirmk837/Bag-shop/actions/runs/52177002625/artifacts/18003156476).
- Exact PR Project test totals: backend unit **184/184**, PostgreSQL integration/concurrency **18/18**, additive migration guard **12/12**, disposable PostgreSQL migrations pass, frontend lint/build, isolated Staging build and browser smoke pass. Production dependency audits report **0 vulnerabilities**.
- Host-isolation validation passes the strict Staging origin allowlist, Nginx included-file/multiline hostname parser, redacted proxy route check, upload SHA-256 subset check, upload-root symlink mapping test, and read-only mount rejection/acceptance tests.
- **Latest read-only host diagnostic** [#52176997698](https://github.com/amirmk837/Bag-shop/actions/runs/52176997698): **PASS**. SSH pinned-key authentication passes. Active Staging service still runs from /var/www/persoona-staging/back-end, not Candidate. Live checkout SHA is 056a540ffd10ec393461365aaa4c4826db546baa; it has **0 tracked changes and 118 untracked paths** (names and contents withheld; preserve every path). Candidate source checkout is separate and retains only its expected generated front-end/.env.staging. All eight allowlisted Staging runtime variables pass.
- **Persistent upload mapping:** Candidate root symlink = **no**; device/inode status = **SEPARATE DIRECTORIES** (still a cutover blocker). The service account deploy has rwx access to both roots and existing upload areas, and findmnt reports **READ-WRITE** mounts. Permission result = **PASS**, but no mapping or filesystem operation was performed.
- **Upload contents:** Live 32 files / Candidate 30; 30 shared paths have identical SHA-256; Candidate-only 0; content mismatches 0; Live-only 2 (one product asset, one site asset); 3 banners match; footer-trust is empty/absent. Neither original tree has internal symlinks. Candidate is a content-identical subset, not yet linked to Live.
- **Confirmed Sitemap root cause:** Live backend seo.routes.js hardcodes https://persoona.ir and the public cache policy. Candidate derives the origin from FRONTEND_URL / IS_STAGING and applies Staging no-store plus X-Persoona-Sitemap-Policy: staging-no-store-v1. The service still runs old Live CWD, explaining the public response.
- **Current Staging preflight** [#52176997703](https://github.com/amirmk837/Bag-shop/actions/runs/52176997703): **FAIL**. Frontend and Products API return HTTP 200, but the live Sitemap returns Cache-Control: public, max-age=900, stale-while-revalidate=3600, lacks the Staging policy marker, and returns https://persoona.ir/product/11.
- **Repository governance:** main.protected=false; required check enforcement is off and the Rulesets endpoint is empty. The available GitHub connection does not provide a branch-protection write action. PR reviews remain COMMENTED (no APPROVED review); six inline threads are resolved, none unresolved.
- No service restart, Nginx edit/reload, DB query/migration, upload path mutation, backup/restore, payment request or Production operation has been performed.

**Release decision: NOT READY.** Source CI and read-only diagnostics are green, but Staging still serves the old Sitemap and Candidate Upload storage remains separate. Remaining: explicit approval for Staging-only cutover, verified restorable Staging DB/Upload backups, confirmed Staging DB identity plus live migration-history/checksum review, reviewed Candidate upload-root symlink/rollback preserving all 118 untracked Live paths and both Live-only assets, actual Zarinpal Sandbox acceptance, main branch protection and complete human approval. Keep PR #51 OPEN and Draft.


---

## Exact-head CI verification — Candidate 76b1543039c00ce10a34968d30cbfabbc17dbc0e (27 Dec 2026)

- PR #51 remains OPEN and Draft. Exact-head PR checks all pass: Project Checks [52158085094](https://github.com/amirmk837/Bag-shop/actions/runs/52158085094), Admin notification Outbox [52158085108](https://github.com/amirmk837/Bag-shop/actions/runs/52158085108), SEO browser validation [52158085097](https://github.com/amirmk837/Bag-shop/actions/runs/52158085097), and CodeQL [52158085180](https://github.com/amirmk837/Bag-shop/actions/runs/52158085180). Push Project Checks [52158079777](https://github.com/amirmk837/Bag-shop/actions/runs/52158079777) also pass.
- Exact PR Project job results: backend unit tests **184/184**, PostgreSQL integration/concurrency tests **18/18**, migration-history/additive-SQL guard **12/12**, disposable PostgreSQL migrations pass, frontend lint/build pass, isolated Staging frontend build pass, Playwright browser smoke pass, and frontend/backend runtime dependency audits report **0 vulnerabilities**.
- The CodeQL job log reports **0 SARIF findings**; artifact [17995182783](https://github.com/amirmk837/Bag-shop/actions/runs/52158085180/artifacts/17995182783) is retained for seven days. The result is tied to this exact Candidate SHA.
- Live Staging gates are still red and independent of CI: preflight [52158079820](https://github.com/amirmk837/Bag-shop/actions/runs/52158079820) fails because the Sitemap returns the Production origin and lacks the Staging no-store policy headers. Runtime diagnostics [52158079906](https://github.com/amirmk837/Bag-shop/actions/runs/52158079906) fail before SSH because the configured private key is passphrase-protected and the optional STAGING_SSH_PRIVATE_KEY_PASSPHRASE secret is empty. No connection or host inspection occurred.
- No Staging/Production deployment, service restart, Nginx change, database migration, upload mutation, or payment request occurred.

**Decision: NOT READY.** Source CI and CodeQL are green on this exact SHA. Live Staging, passphrase Secret setup/read-only diagnostics, Sitemap policy/origin, backup/restore, live migration checksums, Zarinpal Sandbox acceptance, main branch protection and complete human approval remain outstanding.

---

## Latest Staging access and preflight status — Candidate head 9526400bd15a7b8ffafb262e4ced446afb4b3f90 (27 Dec 2026)

- PR #51 remains OPEN and Draft, with 1,266 commits and 350 changed files. No merge or deployment has been performed.
- The four required SSH repository Secrets (STAGING_SSH_HOST, STAGING_SSH_USER, STAGING_SSH_PRIVATE_KEY, and STAGING_SSH_KNOWN_HOSTS) are now present. Runtime diagnostic run [52157976079](https://github.com/amirmk837/Bag-shop/actions/runs/52157976079) confirmed that the private key is passphrase-protected, while the optional STAGING_SSH_PRIVATE_KEY_PASSPHRASE secret is empty. The workflow exited before connecting; **no SSH session or host inspection occurred**.
- The workflow now supports the optional passphrase secret, decrypts only the temporary runner copy, removes temporary key material on failure, and checks the derived public-key fingerprint against the pinned Staging authorized-key fingerprint before attempting SSH. The runbook documents the optional secret. The repository owner must set STAGING_SSH_PRIVATE_KEY_PASSPHRASE in GitHub Actions Secrets; never send it in chat.
- Latest Staging preflight [run 52157976028](https://github.com/amirmk837/Bag-shop/actions/runs/52157976028) still FAILS: frontend and Products API respond HTTP 200, but the live Sitemap returns Cache-Control: public, max-age=900, stale-while-revalidate=3600, omits X-Persoona-Sitemap-Policy: staging-no-store-v1, and includes the Production URL https://persoona.ir/product/11.
- Candidate CI and PR checks triggered by the subsequent workflow/documentation commits were still running when this note was written; do not treat queued or in-progress checks as PASS.
- No Staging checkout, service, Nginx, database, upload, payment, or Production state has been changed.

**Decision: NOT READY.** The next live-host gate is the one-time passphrase Secret configuration, followed by a successful read-only SSH diagnostic. The independent Staging Sitemap policy/origin failure, backup/restore and migration-history review, real Zarinpal Sandbox acceptance, main branch protection and full human PR approval remain blockers.

---

## Latest repository security and governance review — Candidate head `57968a29715318eebc1f3510ac3d19a30105b0b9` (27 Dec 2026)

- PR #51 remains OPEN and Draft at exact head `57968a29715318eebc1f3510ac3d19a30105b0b9`. Its current size is 1,258 commits, 350 changed files, +31,945 / -4,264 lines. The broad diff still requires complete human review; no merge is approved.
- Exact-head PR checks: Project checks [run 52149877411](https://github.com/amirmk837/Bag-shop/actions/runs/52149877411), CodeQL [run 52149877394](https://github.com/amirmk837/Bag-shop/actions/runs/52149877394), Admin notification Outbox [run 52149877386](https://github.com/amirmk837/Bag-shop/actions/runs/52149877386), and SEO browser validation [run 52149877427](https://github.com/amirmk837/Bag-shop/actions/runs/52149877427): **PASS**.
- The CodeQL PR SARIF artifact [17992331192](https://github.com/amirmk837/Bag-shop/actions/runs/52149877394/artifacts/17992331192) was downloaded and inspected. Its `javascript.sarif` contains exactly **0 results**. The six historical inline CodeQL review threads currently associated with PR #51 are all **resolved and outdated**. The three submitted PR review records are COMMENTED; there is no APPROVED review. Historical review comments about earlier CodeQL findings must not be interpreted as findings on this exact head.
- Fresh GitHub branch metadata for `main` reports `protected: false`, with required status-check enforcement `off` and no contexts. The repository Rulesets endpoint returns an empty list. The branch-protection detail endpoint returns HTTP 403 to this integration, and the available GitHub connector exposes read-only `fetch` for these settings, not a branch-protection write action. Therefore no rule was changed. The repository owner must apply and verify the documented rule in [MAIN_BRANCH_PROTECTION.md](operations/MAIN_BRANCH_PROTECTION.md) through GitHub Settings → Branches.
- Staging remains blocked independently: [Preflight run 52149871253](https://github.com/amirmk837/Bag-shop/actions/runs/52149871253) fails because the public Sitemap still uses the Production origin and lacks both Staging policy headers. [Runtime diagnostics run 52149871220](https://github.com/amirmk837/Bag-shop/actions/runs/52149871220) completed its workflow, but the live SSH step was skipped because all four required SSH repository Secrets are absent; no SSH session or host inspection occurred.
- No live Staging or Production operation, database mutation, payment request, deploy, service restart, or Nginx reload was performed.

**Decision: NOT READY.** Source CI, current PR CodeQL (0 SARIF findings), Outbox and SEO checks pass. Merge remains blocked by unprotected `main`, absent human approval, the unresolved live Staging Sitemap/runtime and persistent asset checks, migration-history/checksum review, backup/restore rehearsal, and real Zarinpal Sandbox acceptance.

---

## Latest verification — Candidate head `ab1deb3d7295e6e9ef9eda8aa75915481f7b53a2` (27 Dec 2026)

- PR #51 remains **OPEN / Draft**, targeting `main`. At this snapshot it contains 1,257 commits, 350 changed files, +31,931 / -4,264 lines. The large integration diff still requires full human review; no merge or deployment is approved.
- Exact-head push Project checks [run 52149426978](https://github.com/amirmk837/Bag-shop/actions/runs/52149426978) and push CodeQL [run 52149427002](https://github.com/amirmk837/Bag-shop/actions/runs/52149427002): **PASS**.
- Exact-head PR Project checks [run 52149434334](https://github.com/amirmk837/Bag-shop/actions/runs/52149434334), CodeQL [run 52149434342](https://github.com/amirmk837/Bag-shop/actions/runs/52149434342), SEO browser validation [run 52149434355](https://github.com/amirmk837/Bag-shop/actions/runs/52149434355), and Admin notification Outbox [run 52149434320](https://github.com/amirmk837/Bag-shop/actions/runs/52149434320): **PASS**. Backend unit/integration, frontend lint/build, isolated Staging build, browser smoke and the new diagnostic workflow regression suites are included in the Project checks.
- Staging preflight [run 52149427006](https://github.com/amirmk837/Bag-shop/actions/runs/52149427006): **FAIL**. Frontend, backend root, Products API and Sitemap HTTP 200 checks pass. The response still sends `Cache-Control: public, max-age=900, stale-while-revalidate=3600` and omits `X-Persoona-Sitemap-Policy: staging-no-store-v1`. The independent prerender validation also fails because the Sitemap contains `https://persoona.ir/product/11` instead of the Staging frontend origin. The final policy gate fails as designed.
- GitHub-hosted read-only runtime diagnostics [run 52149426991](https://github.com/amirmk837/Bag-shop/actions/runs/52149426991) completed its workflow successfully, but the SSH execution step was **SKIPPED**. The four required repository Secrets are all absent: `STAGING_SSH_HOST`, `STAGING_SSH_USER`, `STAGING_SSH_PRIVATE_KEY`, and `STAGING_SSH_KNOWN_HOSTS`. Artifact [17991916966](https://github.com/amirmk837/Bag-shop/actions/runs/52149426991/artifacts/17991916966) records the skip; no live SSH connection, runtime inspection, Nginx inspection or asset inventory was performed. A skipped diagnostic is not evidence that the host passed.
- Repository metadata and the branch-protection runbook still report `main` as unprotected; the owner must apply and verify the documented rule in GitHub Settings → Branches. This remains a separate merge blocker.
- The next operational dependency is one-time, least-privilege SSH Secret configuration by the repository owner, followed by the read-only diagnostics run. Do not send private keys or secret values in chat. After the diagnostics, review the live/Candidate process path, Nginx directives and Upload/Dist footprints before considering a Staging-only cutover.

**Decision: NOT READY.** All source CI and CodeQL controls pass on this Candidate snapshot. Staging remains blocked on Production-origin Sitemap URLs, missing no-store/marker headers, absent live runtime diagnostics, unprotected `main`, full human PR review, verified backup/restore and migration-history/checksum review, and real Zarinpal Sandbox acceptance. No server, systemd, Nginx, database, payment or Production state was changed.

---

## Latest main branch protection diagnosis — 27 December 2026

- GitHub branch metadata confirms `main` currently has `protected: false`; the repository Rulesets endpoint returns an empty list.
- The connected GitHub integration receives HTTP 403 for the branch-protection endpoint and cannot change this setting.
- A ready-to-apply manual policy is documented in [MAIN_BRANCH_PROTECTION.md](operations/MAIN_BRANCH_PROTECTION.md), including the exact nine required job contexts observed on successful Candidate PR checks.
- No branch rule was created or changed. PR #51 remains OPEN and Draft; its human review and Staging release gates remain outstanding.

**Action required:** a repository administrator must save the documented rule under GitHub Settings → Branches and verify that `main` is protected before merge.

---

## Latest Staging preflight diagnostics — 27 December 2026

- Candidate head at this verification: `b1906501c60163bcfe8910956bcf124c2596a134`; PR #51 remains open and Draft.
- The Staging Preflight now records Sitemap policy failures and continues into the independent product/category prerender checks using the same cache-busted Sitemap body. A final enforcement step still fails the workflow when either required policy header is missing. This makes the failure report more complete without weakening the release gate.
- The policy-workflow regression suite passed **6/6** in Project Checks' Staging host-isolation job; the same job's existing allowlist/runtime workflow tests passed **5/5**, **7/7**, and **3/3**.
- [Staging Preflight #52148304651](https://github.com/amirmk837/Bag-shop/actions/runs/52148304651): frontend, backend root and Products API returned success. The Sitemap XML itself returned HTTP 200, but the live response still has `Cache-Control: public, max-age=900, stale-while-revalidate=3600` and no `X-Persoona-Sitemap-Policy: staging-no-store-v1`.
- The new independent prerender check also exposed the second live mismatch: the Sitemap contains `https://persoona.ir/product/11`, which is a Production origin, not `https://staging.persoona.ir`. The candidate preflight correctly rejects this. The final Cache Policy gate failed as designed.
- These results are consistent with the previously operator-confirmed active systemd process still running from the old Staging checkout. The current GitHub-hosted Runtime Diagnostics still cannot establish SSH because the four one-time GitHub Secrets are not configured; no live SSH connection was made.
- The next operational gate remains a least-privilege SSH setup and a read-only comparison of Live/Candidate process, Nginx directives and Upload/Dist footprints. Preserve all existing Uploads and backups. No deploy, restart, Nginx edit, migration or payment request is authorized or performed by these diagnostic checks.

**Decision: NOT READY.** The Staging Sitemap requires both correct Staging origin generation and its no-store policy marker before the Preflight can pass.

---

## Latest release verification — 27 December 2026

- Current PR #51 head: `bd19cddc8dc99bbc3ef1ef01c01ffba2a70f1639`; OPEN and Draft; 1,247 commits, 348 changed files (+31,760 / -4,264). Candidate is 1,247 commits ahead of `main` and 0 behind. Full human review remains required.
- [Project checks — PR run 52147648884](https://github.com/amirmk837/Bag-shop/actions/runs/52147648884): PASS. This includes Backend, PostgreSQL integration/concurrency, frontend lint/build, Staging build, browser smoke, migration safety, and full runtime dependency audits.
- [Project checks — Push run 52147643365](https://github.com/amirmk837/Bag-shop/actions/runs/52147643365): PASS. [SEO browser validation — PR run 52147648944](https://github.com/amirmk837/Bag-shop/actions/runs/52147648944): PASS. [Admin notification Outbox — PR run 52147648915](https://github.com/amirmk837/Bag-shop/actions/runs/52147648915): PASS.
- [CodeQL — PR run 52147649134](https://github.com/amirmk837/Bag-shop/actions/runs/52147649134): PASS; SARIF artifact `17989874882` was downloaded and inspected and contains **0 findings**. [Push CodeQL run 52147643309](https://github.com/amirmk837/Bag-shop/actions/runs/52147643309): PASS.
- Both runtime dependency graphs are checked from the final Candidate lockfiles using `npm audit --omit=dev --audit-level=high`; both passed. The native GitHub Dependency Review API returned 403, so that action was not left as a misleading failing check; the current full-graph npm audits are the enforced runtime vulnerability gate. License-delta and native dependency-diff visibility remain out of scope; see [DEPENDENCY_SECURITY.md](security/DEPENDENCY_SECURITY.md).
- [GitHub-hosted Staging runtime diagnostics — run 52147643393](https://github.com/amirmk837/Bag-shop/actions/runs/52147643393): workflow completed but the SSH step was **SKIPPED** because SSH Secrets are not configured. No live Staging SSH session was established. [Staging preflight — run 52147643373](https://github.com/amirmk837/Bag-shop/actions/runs/52147643373): FAIL; public Sitemap still lacks `Cache-Control: no-store` and `X-Persoona-Sitemap-Policy: staging-no-store-v1`.
- The read-only Runtime/Nginx/asset diagnostic suite and the [Staging Cutover and Rollback Runbook](operations/STAGING_CUTOVER_ROLLBACK.md) are ready. Live Upload/Dist footprints, actual Nginx directives and current service process remain unverified until the SSH diagnostic runs or the operator supplies its read-only output.

**Release decision: NOT READY.** CI and CodeQL pass. The live Staging runtime, persistent upload mapping, verified backup/restore, live migration-history/checksum, full Preflight, real Zarinpal Sandbox acceptance, branch protection and complete human review remain outstanding. PR #51 stays Draft.

---

## Latest Staging runtime and cutover status — 27 December 2026

- Current PR #51 head: `285403f5f87862636e3e426ac39fa8dfadd6587b`; PR remains OPEN and Draft, with 1,238 commits, 346 files (+31,603 / -4,264).
- [Project checks — PR run 52146779743](https://github.com/amirmk837/Bag-shop/actions/runs/52146779743): PASS. [Push run 52146773891](https://github.com/amirmk837/Bag-shop/actions/runs/52146773891): PASS. The PR Project job includes the read-only diagnostics syntax and fixture tests.
- [SEO browser validation — PR run 52146779833](https://github.com/amirmk837/Bag-shop/actions/runs/52146779833): PASS. [Admin notification Outbox — PR run 52146779795](https://github.com/amirmk837/Bag-shop/actions/runs/52146779795): PASS.
- [CodeQL — PR run 52146779744](https://github.com/amirmk837/Bag-shop/actions/runs/52146779744): PASS; SARIF artifact `17989704602` was downloaded and inspected and contains **0 results**. [Push CodeQL run 52146773904](https://github.com/amirmk837/Bag-shop/actions/runs/52146773904): PASS.
- [GitHub-hosted Staging runtime diagnostics — run 52146773922](https://github.com/amirmk837/Bag-shop/actions/runs/52146773922): workflow completed but the SSH step was **SKIPPED** because the four required repository Secrets are not configured. Artifact `17990838378` confirms that no SSH connection was attempted. This is not a successful live-host diagnosis.
- [Staging preflight — run 52146773961](https://github.com/amirmk837/Bag-shop/actions/runs/52146773961): FAIL. The public Sitemap returned HTTP 200 but both Staging policy headers are absent: `Cache-Control: no-store` and `X-Persoona-Sitemap-Policy: staging-no-store-v1`. The returned cache policy remains `public, max-age=900, stale-while-revalidate=3600`.
- The filtered Nginx inspector now covers both `staging-api.persoona.ir` cache/header directives and `staging.persoona.ir` frontend `root`/upload `alias`. The read-only asset inventory covers Live and Candidate Upload and frontend Dist footprints. Fixture tests pass; live results are still uncollected.
- [Staging Cutover and Rollback Runbook](operations/STAGING_CUTOVER_ROLLBACK.md) records the verified single-instance topology, mandatory upload preservation, DB backup/migration-history gates, Staging-only activation sequence and rollback. It explicitly does not claim zero downtime; the existing Staging config pins the backend to port 5001.

**Release decision: NOT READY.** No server connection, Staging deployment, service restart, Nginx reload, live migration, payment request or Production change has occurred. The read-only GitHub workflow needs a deliberately configured, least-privilege Staging SSH identity and pinned host key before it can retrieve live diagnostics. Keep PR #51 Draft until the live runtime, persistent upload paths, backup/restore and migration-history gates are verified.

---

## Latest Staging cutover planning — 27 December 2026

- Added [Staging Cutover and Rollback Runbook](operations/STAGING_CUTOVER_ROLLBACK.md), grounded in the operator-confirmed systemd topology and the Candidate source.
- It records that the current backend binds to `127.0.0.1:5001`, while Staging configuration pins port `5001`; a second parallel Candidate listener is not supported by the current config. A single-service restart may briefly interrupt Staging API traffic; no zero-downtime claim is made.
- The runbook requires read-only verification of the Live/Candidate upload paths, a verified Staging backup/restore point, live Prisma migration-history/checksum inspection, and exact Staging Nginx frontend root/API route review before any activation.
- It keeps the old checkout and upload store intact, disallows `git reset --hard`/`git clean`/bulk overwrite, separates migration operations from code cutover, and describes a reversible Staging-only systemd/Nginx rollback. Database rollback is explicitly separate; no migration rows or tables are to be deleted.
- The diagnostic guide now points to the Cutover/Rollback runbook. No server, service, Nginx, database, upload or Production state has been changed.

**Decision remains NOT READY.** The required read-only Staging diagnostic output and a verified restore point are still missing; no cutover should be attempted.

---

## Latest Staging diagnostic tooling verification — 27 December 2026

- Latest tested diagnostic tooling commit: `baa5b39465bb9b3c3305aab1164b0147f75bb9fc` on `feature/persoona-completion-pass`.
- PR #51 remains OPEN and Draft. No merge, Staging deployment, systemd restart, Nginx reload, migration, live payment request or Production change was performed.
- The read-only diagnostic suite now covers the selected Git checkout and dirty state, systemd process/PID/CWD, allowlisted runtime values, HTTP-level and exact Staging API Nginx cache/header directives, and metadata-only comparison of Live/Candidate upload roots and Frontend `dist` directories.
- Nginx output is filtered before display: unrelated virtual hosts, raw configuration, upstream targets and arbitrary directives are omitted. The storage inventory reports resolved paths, apparent byte sizes, regular-file counts and frontend `index.html` presence; it does not print filenames, hashes or file contents.
- Candidate-comparison mode accepts `STAGING_EXPECT_PROCESS_CWD_INSIDE=false` so the still-running old service can be compared with the separate Candidate checkout without falsely treating the expected process-CWD mismatch as a failed deployment. It explicitly reports that the running service is not using the selected Candidate checkout.
- The exact Candidate comparison command is documented in [STAGING_RUNTIME_DIAGNOSTICS.md](operations/STAGING_RUNTIME_DIAGNOSTICS.md). It fetches the latest helper scripts and extracts them to a temporary directory, avoiding changes to the existing Candidate working tree. Git fetch only updates local Git metadata; no checkout reset, cleanup, copy, symlink or service change is performed.

### Latest CI evidence

1. [Project checks — PR run 52144984276](https://github.com/amirmk837/Bag-shop/actions/runs/52144984276): PASS, including both new diagnostic fixture tests and all existing frontend/backend/integration checks.
2. [Project checks — Push run 52144974876](https://github.com/amirmk837/Bag-shop/actions/runs/52144974876): PASS.
3. [SEO browser validation — PR run 52144984143](https://github.com/amirmk837/Bag-shop/actions/runs/52144984143): PASS.
4. [Admin notification Outbox — PR run 52144984104](https://github.com/amirmk837/Bag-shop/actions/runs/52144984104): PASS.
5. [CodeQL — PR run 52144984111](https://github.com/amirmk837/Bag-shop/actions/runs/52144984111): PASS; SARIF artifact `17990531640` contains **zero findings**.
6. [CodeQL — Push run 52144974807](https://github.com/amirmk837/Bag-shop/actions/runs/52144974807): PASS; SARIF artifact `17989354275` contains **zero findings**.
7. [Staging preflight — run 52144974848](https://github.com/amirmk837/Bag-shop/actions/runs/52144974848): FAIL at Sitemap `Cache-Control`; the live endpoint still sends `public, max-age=900, stale-while-revalidate=3600` instead of `no-store`.

### Next safe gate

Run the documented Candidate-comparison command from the existing `/var/www/persoona-staging-candidate` Worktree. It will report whether the Candidate checkout is clean, what source the live service process is actually running, the sanitized Nginx cache/header policy, and whether both Live and Candidate upload/dist roots exist and their sizes/counts. Preserve all existing untracked uploads and backups. Do not repair or switch the runtime until this diagnostic output and a rollback plan are reviewed.

**Release decision: NOT READY.** Repository CI and security scans are PASS. Live Staging source activation and Sitemap policy are still blocked; persistent upload preservation, real Zarinpal Sandbox acceptance, live migration-history/checksum verification, branch protection and complete human review remain outstanding.

---

## Latest operator-confirmed Staging configuration — ۲۷ دسامبر ۲۰۲۶

- systemd unit: `/etc/systemd/system/persoona-staging-api.service`; service user: `deploy`; no drop-ins are configured.
- Active command: `/usr/bin/node server.js`; active PID observed by the operator: `491202`.
- Current systemd WorkingDirectory: `/var/www/persoona-staging/back-end`. EnvironmentFile path: `/etc/persoona-staging/api.env`. The EnvironmentFile contents were not read or exposed.
- Candidate frontend Staging build variables were confirmed as:
  - `VITE_API_URL=https://staging-api.persoona.ir/api`
  - `VITE_SITE_ORIGIN=https://staging.persoona.ir`
- These values exactly match the tracked `front-end/.env.staging.example`; no source/config change is needed for them. The generated `front-end/.env.staging` is untracked and local to the Candidate Worktree; do not commit it or copy it to the original checkout.
- The active systemd WorkingDirectory still points to the original checkout, not Candidate. No systemd unit, EnvironmentFile, Nginx config, process, or server file was modified by this GitHub-only update.
- The prior requested read-only output for old-vs-Candidate upload directory sizes/counts, frontend dist footprints, and the complete Nginx vhost was not included in the operator's latest message. Those facts remain unverified. In particular, do not switch WorkingDirectory until the existing upload store is preserved and the Staging frontend root is confirmed.
- Nginx API routing previously confirmed: `staging-api.persoona.ir` proxies to `http://127.0.0.1:5001`. Production hosts/configuration must remain untouched.

### Next safe gate

The remaining operational work cannot be performed through GitHub: verify the persistent upload paths and frontend Nginx root, then prepare a reversible Staging-only activation plan. Keep the current active service running until the plan is reviewed. Do not expose secrets, overwrite the old checkout, run migrations against a live database, or restart the service without explicit approval.

**Current decision: NOT READY FOR STAGING ACTIVATION OR PRODUCTION RELEASE.** Candidate build, unit tests, Prisma validation and CI PostgreSQL integration passed; runtime activation, persistent storage preservation, live Sandbox payment acceptance, and backup/restore remain outstanding.

---

# Persoona Release Readiness

Last verified: 2026-12-27 (UTC)

## Local Staging Candidate validation — host build and persistent uploads gate (۲۷ دسامبر ۲۰۲۶)

- Candidate Worktree `/var/www/persoona-staging-candidate` at SHA `a13e4c5d7f957eec34911e552495717f5167a9fc` was built and checked on the Staging host in isolation.
- Frontend: `npm ci` succeeded; npm audit reported **0 vulnerabilities**; ESLint finished with **0 errors and 10 warnings** (React effect/state, missing hook dependencies, and Fast Refresh warnings); Vite Staging build succeeded with **278 modules** in 6.30s.
- Backend: `npm ci` succeeded and reported **0 vulnerabilities**; Prisma schema validation passed; Prisma Client 7.10.1 generation passed; local backend unit tests **184/184 passed, 0 failed**. npm emitted an install-scripts approval warning for Prisma engine packages, but the explicit validate/generate/test commands completed successfully.
- The current exact PR head `33ab852eb439a5b66c04fe6e94836d30c52ecd0a` has four successful PR checks: Project `52143204457`, CodeQL `52143204521`, SEO `52143204558`, and Admin Outbox `52143204504`. The Project Checks backend job confirms **184/184 unit tests**, **18/18 PostgreSQL integration/concurrency tests**, migration gate pass and disposable PostgreSQL migrations successfully applied. These database tests ran in CI, not against the Staging database.
- Systemd remains configured with `WorkingDirectory=/var/www/persoona-staging/back-end`, user `deploy`, and EnvironmentFile path `/etc/persoona-staging/api.env`. The active API PID `491202` is running from that old checkout. No unit/service setting was changed.
- Nginx API vhost routes Staging API requests to `http://127.0.0.1:5001`. The first config scan showed no `proxy_cache`, `proxy_ignore_headers`, `proxy_hide_header` or `add_header` directives in the matching lines; full vhost review is still required before excluding all header/filter behavior. Live Sitemap continues to return the old cache policy until the new backend source is activated.
- **Persistent uploads are a mandatory deployment dependency.** Candidate backend product, banner and site upload routes use `path.resolve("public/uploads/…")` relative to the process working directory, and `server.js` serves `public/uploads` relative to that same working directory. `resolveSiteUploadPath` anchors the site-upload path under the Candidate backend source tree. Moving systemd WorkingDirectory directly to Candidate without preserving the old `back-end/public/uploads` contents would make existing uploads unavailable and could create an empty replacement store. Before switching, inspect both old and Candidate upload paths and sizes; if approved, expose the old persistent uploads directory at Candidate's expected path via a verified symlink or mount. Do not copy, delete, overwrite, clean or stash the original local upload directories.
- The frontend Staging build is at Candidate `front-end/dist`; before activation, inspect the complete Nginx frontend vhost root and confirm it is changed only for `staging.persoona.ir`. Keep Production vhosts unchanged.
- Candidate working tree currently has only the generated untracked `front-end/.env.staging` after the successful build. Preserve or deliberately remove only this non-secret generated file after deployment planning; do not touch any original Staging untracked files.

### Next safe gate

Run read-only checks to capture the complete Staging Nginx vhost, systemd `ExecStart`/drop-ins without reading EnvironmentFile contents, old-vs-Candidate upload directory existence/sizes/file counts, and old-vs-Candidate frontend dist status. Do not restart, reconfigure, symlink, migrate, or deploy before these facts and a rollback plan are reviewed.

**Release decision: NOT READY.** Local Candidate frontend build, backend unit tests, Prisma validation and CI PostgreSQL integration are PASS. Staging source activation and persistent upload preservation are not yet done; payment Sandbox and final operational acceptance remain pending.

---

# Persoona Release Readiness

Last verified: 2026-12-27 (UTC)

## Runtime diagnosis — live Staging process confirmed on the old checkout (۲۷ دسامبر ۲۰۲۶)

- Candidate Worktree exists at `/var/www/persoona-staging-candidate` and its `git status --short` output is empty. The operator-reported Worktree SHA is `a13e4c5d7f957eec34911e552495717f5167a9fc`.
- The read-only helper was invoked from that Worktree, but its default `STAGING_APP_DIR` is deliberately `/var/www/persoona-staging`; therefore its checkout section reports the original live checkout, not the Worktree. This is expected behavior and does not mean the Worktree is dirty.
- The original live checkout reports SHA `056a540ffd10ec393461365aaa4c4826db546baa`, branch `feature/persoona-completion-pass`, and a dirty tree. Reported untracked paths include the unexpected quoted filename `===`, a product upload, site uploads directory, dist backup directory, and `front-end/.env.production`. Preserve all of them; do not delete, overwrite, stash, clean, or move them as part of this verification.
- The active systemd service `persoona-staging-api` is PID `491202`, executable `/usr/bin/node`, and process CWD `/var/www/persoona-staging/back-end`. This directly confirms that the running service uses the original old checkout, not `/var/www/persoona-staging-candidate`.
- All eight allowlisted runtime values PASS: `NODE_ENV=production`, `STAGING_ENVIRONMENT=true`, `PORT=5001`, Staging frontend URL/origin, `ZARINPAL_SANDBOX=true`, `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`, and the Staging payment callback URL. The failure is therefore not explained by these inspected environment values.
- The existing Staging sitemap behavior (`Cache-Control: public, max-age=900, stale-while-revalidate=3600` and Production canonical URLs) is consistent with the service running the old checkout. The current evidence identifies the deployment-source mismatch; it does not yet rule out an Nginx response-header override.
- The GitHub PR head subsequently advanced to `382f70c73d38dd04e4f8877e3ea8d14a11640089` with a documentation-only CodeQL triage update. All four PR workflows on that exact head completed successfully: Project Checks `52142867175`, CodeQL `52142867182`, SEO `52142867171`, and Admin Outbox `52142867396`. The app/runtime code being validated is unchanged from the Candidate Worktree's code-bearing ancestry.

### Next safe gate

1. Run the same helper with `STAGING_APP_DIR=/var/www/persoona-staging-candidate` to validate the clean Candidate Worktree and explicitly confirm that the live service CWD is outside it. This is read-only and expected to return BLOCKED because the service has not been switched.
2. Before any Staging deployment, review/preserve all local untracked data, verify the Staging database identity and storage isolation without revealing credentials, confirm backup/restore, and agree on a rollback target. Do not copy over the original checkout or alter the existing service yet.
3. Only after those checks and explicit operational approval, perform a controlled Staging-only deployment and service restart; then require the live Sitemap no-store policy marker, Staging canonical URLs, and full preflight PASS.

**Release decision: NOT READY.** No checkout replacement, service restart, migration, payment request, or Production operation has been performed. PR #51 remains OPEN and Draft.

---


Last verified: 2026-12-27 (UTC)

## Latest verification — PR head 381334a4ca5e46f0915a8b3c58e4eb6a988f3375

This is the authoritative update for the current Staging SEO-origin investigation. Earlier snapshots below are historical.

- PR #51 remains OPEN and Draft. No merge, deployment, runtime edit, service restart, or live database operation was performed.
- Current PR metadata: 1,199 commits; 339 changed files (+30,469 / -4,264). This is a broad consolidated candidate and requires complete human review.
- Source/CI changes in this iteration:
  - Production-mode backend startup rejects the dedicated Staging API port 5001 unless `STAGING_ENVIRONMENT=true`.
  - Sitemap origin selection fails closed in Staging; it no longer falls back to the Production hostname.
  - Staging Sitemap uses `Cache-Control: no-store`; Production retains `public, max-age=900, stale-while-revalidate=3600`.
  - A non-sensitive `X-Persoona-Sitemap-Policy` marker distinguishes `staging-no-store-v1` from `production-cache-v1`.
  - Unit tests cover the port guard, Staging no-store cache policy and runtime policy marker.
  - Read-only Runtime diagnostic script and runbook inspect only allowlisted non-secret process environment values; mismatches are redacted.
  - Staging Preflight requests a unique, cache-busted Sitemap, prints selected non-sensitive response headers, and requires both no-store and the Candidate policy marker before validating product/category canonical URLs.
- CI on exact PR head `381334a4`:
  1. [Project checks — PR run 52141152987](https://github.com/amirmk837/Bag-shop/actions/runs/52141152987): **success**. Frontend lint/build, isolated Staging build, backend unit tests, PostgreSQL integration/concurrency, disposable-database migrations, migration safety gate, browser smoke and diagnostic helper syntax passed.
  2. [Project checks — Push run 52141148065](https://github.com/amirmk837/Bag-shop/actions/runs/52141148065): **success**.
  3. [SEO browser validation — PR run 52141153002](https://github.com/amirmk837/Bag-shop/actions/runs/52141153002): **success**.
  4. [Admin notification Outbox — PR run 52141153009](https://github.com/amirmk837/Bag-shop/actions/runs/52141153009): **success**.
  5. [CodeQL — PR run 52141152997](https://github.com/amirmk837/Bag-shop/actions/runs/52141152997): **success**; SARIF artifact 17989370102 was downloaded and inspected; `javascript.sarif` contains **zero results**.
  6. [CodeQL — Push run 52141147946](https://github.com/amirmk837/Bag-shop/actions/runs/52141147946): **success**.
- Test totals on PR Project checks: Backend unit **184/184 passed**; PostgreSQL integration/concurrency **18/18 passed**; migration safety gate **12/12 passed**. Candidate migrations are applied only to disposable CI PostgreSQL, never a live database.
- Live Staging remains **BLOCKED**: [Preflight run 52141147934](https://github.com/amirmk837/Bag-shop/actions/runs/52141147934) passes frontend, backend and Products API HTTP checks, but the live Sitemap response still uses `Cache-Control: public, max-age=900, stale-while-revalidate=3600`, not the required Staging `no-store`. The response identifies nginx/1.26.3. The preflight stops at this header assertion, so the subsequent policy-marker assertion and product/category origin assertion are not reached in this run.
- Earlier cache-busted preflight runs also returned `https://persoona.ir/product/11` despite a unique query parameter and no-cache request headers. Combined with the live Production cache policy, this strongly suggests the Staging API path is not yet serving the Candidate Sitemap implementation or that the proxy is overriding its response headers. It does not by itself prove which layer is responsible.
- GitHub Actions can validate public HTTP behavior and repository code, but cannot read the live Staging systemd process's `/proc/<pid>/environ`, deployed checkout state, or in-memory Node runtime without an authorized host-level runner/SSH path. The read-only diagnostic is ready. No secrets or EnvironmentFile contents are required.

**Release decision: NOT READY.** Candidate source and CI are PASS. Staging runtime remains a hard blocker until the deployed backend/proxy path is reconciled, the Sitemap serves the Candidate's no-store policy marker, and the complete Staging Preflight passes. Payment Sandbox acceptance, read-only live migration/checksum verification, branch protection, human review and other release controls also remain outstanding.

---


## Current verification addendum — authoritative source status for PR head 1c7381b5

This section supersedes earlier CI/head snapshots below. The application/source head for this report is 1c7381b54920d95d803c214f41487386d7ae3dae.

- PR #51 is OPEN and remains **Draft**; base: main; no merge is authorized.
- PR metadata: 1,176 commits, 337 changed files (+30,097 / -4,264). This remains a very large consolidated diff and requires deliberate human review.
- The main branch is still unprotected (protected=false). Branch protection and required review/checks remain outstanding.

### CI evidence on this candidate

All four PR workflows and core Push workflows completed successfully on this source head:

1. [Project checks — PR run 52124703507](https://github.com/amirmk837/Bag-shop/actions/runs/52124703507): **success**.
   - Migration safety gate: **12/12 dedicated tests passed**.
   - Pinned Production baseline: 58 files checked with no missing/modified entries; exactly four new migration SQL files were scanned.
   - Candidate migrations applied only to disposable PostgreSQL 16 CI.
   - Backend unit tests: **181 passed, 0 failed**.
   - PostgreSQL integration/concurrency tests: **18 passed, 0 failed**.
   - Frontend dependency audit, lint, production build and isolated Staging build — success.
   - Browser smoke and Staging host-isolation — success.
2. [Project checks — Push run 52124698408](https://github.com/amirmk837/Bag-shop/actions/runs/52124698408): **success**.
3. [SEO browser validation — PR run 52124703408](https://github.com/amirmk837/Bag-shop/actions/runs/52124703408): **success**; SEO fixtures, read-only Production API, sitemap prerender and Nginx routing passed.
4. [Admin notification Outbox — PR run 52124703470](https://github.com/amirmk837/Bag-shop/actions/runs/52124703470): **success**.
5. [CodeQL — PR run 52124703414](https://github.com/amirmk837/Bag-shop/actions/runs/52124703414): **success**; SARIF artifact 17982157000 reports **zero findings**.
6. [CodeQL — Push run 52124698464](https://github.com/amirmk837/Bag-shop/actions/runs/52124698464): **success**.

### Production migration-history safety gate

The CI migration gate is pinned to the last known Production source commit 657a7ad95faf0d0cdc26d3b336db054b0a0ab277.

- The baseline file .github/migration-baseline.json contains 58 Production migration-directory files: 57 migration SQL files plus migration_lock.toml.
- The Git blob SHA of the manifest is pinned in .github/scripts/check-additive-migrations.mjs. Editing the baseline manifest without intentionally changing the pin fails CI.
- The gate compares file paths and blob SHAs in the current Git tree. It does not rely on the Production commit being an ancestor of the Candidate branch.
- Any missing or changed historical migration file fails CI. New files are accepted only in the timestamped migration.sql path format.
- New SQL is statically rejected for DROP, TRUNCATE, DELETE FROM, UPDATE ... SET (including CTE updates), existing-column type rewrites, SET NOT NULL, adding NOT NULL without a default, CREATE OR REPLACE, procedural DO/EXECUTE blocks, and stored function/procedure definitions.
- Unit tests cover allowed additive DDL, empty compatibility migrations, comments/string literals/quoted identifiers, destructive operations, data rewrites, CTE-based updates, changed/deleted history, invalid paths, altered manifests and fail-closed behavior.

The latest Project checks run 52124703507 confirms 12/12 dedicated gate tests passed. The manifest comparison found all 58 baseline files unchanged and exactly four new Candidate migration SQL files:

1. 20261111090000_add_product_specifications — intentionally empty compatibility migration.
2. 20261226190000_add_admin_notifications — additive notification table and indexes.
3. 20261226203000_add_admin_notification_outbox — additive durable Outbox table and indexes.
4. 20261227030000_add_payment_idempotency — nullable Payment idempotency fields and unique index.

The same CI run applied those candidate migrations to disposable PostgreSQL 16 and passed backend unit/integration/concurrency tests.

The gate is a conservative static SQL safeguard, not a full PostgreSQL parser or proof of zero lock contention. It cannot determine production row counts, index build duration, table rewrite cost, lock acquisition time, live _prisma_migrations state/checksums or backup validity. Those remain separate Staging/Production release gates. Baseline refresh is permitted only after an explicitly verified Production release; never regenerate it from main or a feature branch.

Permanent operating instructions: [Migration safety gate](operations/MIGRATION_SAFETY_GATE.md).

### Prisma ORM 7 alignment

The backend pins prisma, @prisma/client and @prisma/adapter-pg to exact version 7.10.1. Related Prisma runtime/driver packages are aligned in the lockfile. [Prisma dependency alignment run 52122301195](https://github.com/amirmk837/Bag-shop/actions/runs/52122301195) passed npm ci, exact package checks, Prisma validation/generation, disposable PostgreSQL migrations, unit tests and PostgreSQL integration/concurrency tests. Artifact 17981246651 contains the exact package files and SHA-256 checksums. Prisma 8 is a separate Major upgrade and deliberately not included in this Release; see [Prisma release status](https://www.prisma.io/docs/orm/release-status).

### Live Staging — still BLOCKED

The latest [Staging preflight run 52124698466](https://github.com/amirmk837/Bag-shop/actions/runs/52124698466) failed only at the product/category prerender-origin assertion:

- Staging Frontend root, Backend root, Products API and Sitemap all returned HTTP 200.
- The live API still emitted https://persoona.ir/product/11 instead of https://staging.persoona.ir/product/11.
- Source fixes are present and covered by CI: the backend Sitemap derives its origin from validated FRONTEND_URL; Frontend canonical/SEO uses VITE_SITE_ORIGIN; the Staging Vite build fails closed unless exact Frontend and API origins are supplied.
- The running Staging service has not yet been updated to the corrected source and/or its effective Staging environment remains mismatched. The Preflight output alone cannot distinguish an old deployed backend from an incorrect runtime FRONTEND_URL; verify the deployed SHA and effective non-secret environment in Staging before changing anything.
- No Staging deployment, runtime configuration change or database operation was performed.

### Current release decision

**NOT READY for merge or Production release.** Automated repository code validation, including the migration safety gate and Prisma 7.10.1 alignment, is PASS. Live Staging SEO Preflight remains FAIL/BLOCKED. PAY-01..PAY-10 Sandbox acceptance, read-only live migration-history/checksum comparison, infrastructure isolation verification, Production callback confirmation, topology review, backup/restore rehearsal, branch protection and human review remain outstanding.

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


---

## Verification refresh — exact PR head `ecb002fe4b40a74bcc5309b3425a2a84e8379bfe` (27 Dec 2026)

GitHub Actions was re-queried for the exact current PR head; results are separated from unrelated branch runs:

- PR checks on this exact head: Project checks **PASS** (run 52145315481), CodeQL **PASS** (52145315486), SEO browser validation **PASS** (52145315561), and Admin notification outbox checks **PASS** (52145315490).
- Push checks on this exact head: Project checks **PASS** (52145312767) and CodeQL **PASS** (52145312763).
- Staging preflight on this exact head: **FAIL** (run 52145312761), only at the live Sitemap validation step. Frontend availability, backend root and Products API checks completed before it.
- Exact public response observed by that preflight: HTTP 200, `Server: nginx/1.26.3`, `Cache-Control: public, max-age=900, stale-while-revalidate=3600`. Required `Cache-Control: no-store` was absent, so the workflow stopped before checking the staging policy marker and prerendered product/category pages.
- This is evidence of the current public Staging response, not proof that Nginx itself is the source of the header. The old live API checkout/process and any proxy/header layer must be reconciled using the read-only diagnostics before choosing a fix.
- Do not confuse unrelated push workflow runs on other commits/branches with PR #51. The exact-head results above are the release evidence for this candidate.

**Current decision remains NOT READY.** Keep PR #51 Draft. The public Staging Sitemap cache policy is still failing; Candidate activation, persistent-upload verification, live migration-history/checksum review, real Zarinpal Sandbox acceptance, backup/restore rehearsal, branch protection and full human review remain outstanding. No live host configuration, checkout, process, database, payment, or Production state was changed by this verification refresh.


---

## Verification refresh — exact PR head `ca54f82adf0f901fa9cb295849786060cb45d308` (28 Dec 2026)

- PR #51 is **OPEN / Draft / not merged** at this exact head. The PR contains 352 changed files (+32,890 / −4,264); full human review and a formal approval remain required.
- Exact-head PR workflows: Project Checks [#52178940999](https://github.com/amirmk837/Bag-shop/actions/runs/52178940999), CodeQL [#52178941002](https://github.com/amirmk837/Bag-shop/actions/runs/52178941002), SEO Browser [#52178941012](https://github.com/amirmk837/Bag-shop/actions/runs/52178941012), and Admin Outbox [#52178940992](https://github.com/amirmk837/Bag-shop/actions/runs/52178940992): **PASS**. Exact-head push Project Checks [#52178935209](https://github.com/amirmk837/Bag-shop/actions/runs/52178935209), CodeQL [#52178935216](https://github.com/amirmk837/Bag-shop/actions/runs/52178935216), and Staging Runtime Diagnostics [#52178935242](https://github.com/amirmk837/Bag-shop/actions/runs/52178935242): **PASS**.
- Exact-head Staging Preflight [#52178935227](https://github.com/amirmk837/Bag-shop/actions/runs/52178935227): **FAIL**. Frontend and Products API are HTTP 200, but the live Sitemap response still uses `Cache-Control: public, max-age=900, stale-while-revalidate=3600`, lacks `X-Persoona-Sitemap-Policy: staging-no-store-v1`, and includes Production-origin `https://persoona.ir/product/11`.
- Read-only runtime artifact [18003876918](https://github.com/amirmk837/Bag-shop/actions/runs/52178935242/artifacts/18003876918) verifies all 13 selected Candidate runtime inputs against the exact GitHub commit: backend source, Prisma/migrations, tracked public assets, server entrypoint, dependency manifest/lockfile/Prisma config, frontend source/public assets/index/Vite config/dependency manifest/lockfile. Candidate checkout SHA remains `a13e4c5d7f957eec34911e552495717f5167a9fc`; its only untracked path is the expected generated `front-end/.env.staging`. This is application-input parity, not activation.
- Active Staging API remains on the old Live checkout: process CWD `/var/www/persoona-staging/back-end`, service `persoona-staging-api` active. Live checkout SHA is `056a540ffd10ec393461365aaa4c4826db546baa`; it has zero tracked changes and **118 untracked paths**, all of which must be preserved. The Staging frontend Nginx root still points to the old Live `front-end/dist`.
- Upload integrity remains: Live 32 files, Candidate 30; all 30 shared paths match SHA-256; Candidate-only 0; mismatches 0; Live-only 2 (one product asset and one site asset). The trees are separate directories, Candidate root symlink is absent, and no internal symlinks were found. The `deploy` account has rwx access and both mounts are read-write; this does not prove backup recoverability or complete path mapping.
- No Staging backup/restore rehearsal, live migration-history/checksum verification, upload mapping, Candidate activation, systemd restart, Nginx edit/reload, real Zarinpal Sandbox transaction, or Production operation occurred. The current connected GitHub workflow is explicitly read-only; it cannot perform those actions.
- Fresh repository metadata still reports `main.protected=false`, required-check enforcement `off`, and no rulesets. PR reviews are not APPROVED.

**Decision: NOT READY for Staging acceptance or release.** Required operational gates remain: verified/restorable Staging database and upload backups; confirmation of Staging DB identity plus actual migration history/checksums; an authorized reversible Candidate upload mapping and service/frontend-root activation preserving all 118 Live untracked paths and both Live-only assets; passing exact-origin/cache Sitemap preflight; real Zarinpal Sandbox acceptance; branch protection and approved human review. Keep PR #51 OPEN and Draft. No live or Production state was changed during this verification.


---

## Staging database verification — read-only result (28 Dec 2026)

- Read-only Staging diagnostics [run #52179702335](https://github.com/amirmk837/Bag-shop/actions/runs/52179702335), sanitized artifact [18003253212](https://github.com/amirmk837/Bag-shop/actions/runs/52179702335/artifacts/18003253212): **PASS**.
- The active API process's `DATABASE_URL` was read without printing it. The diagnostic failed closed unless the configured DB name was exactly `persoona_staging`, the role was not the known Production role `persoona_app`, and the Prisma schema was `public`. The connected DB identity then independently returned the dedicated Staging DB name, a non-Production role, and `transaction_read_only=on`.
- Candidate migration files: **61**; Staging `_prisma_migrations` rows: **61**; applied: **61**; checksum matches: **61**; pending Candidate migrations: **0**; DB-only migrations: **0**; checksum mismatches: **0**; unfinished/failed: **0**; duplicate active migration rows: **0**. No schema/data write or migration was performed.
- This verifies the current Staging migration history against Candidate files, but it does **not** prove independent Production-vs-Staging database hosts, separate credentials/encryption keys, or backup recoverability. Those remain separate controls.
- The same run confirms the service still uses the old Live backend checkout; Candidate Uploads remain a separate directory; Live has 118 untracked checkout paths and two additional upload assets; the Staging frontend root still points to the old `dist`.
- Staging preflight remains **FAIL** on the public Sitemap's Production origin and public cache policy. The database migration-history gate can now be marked PASS; backup/restore, controlled Staging storage mapping/cutover, Sitemap acceptance, Sandbox payment acceptance, branch protection and approved human review remain open.

**Updated decision: NOT READY FOR CUTOVER OR RELEASE.** The live Staging migration-history/checksum comparison is now PASS (61/61). No database mutation, migration, backup, service restart, Nginx change, upload mutation, payment request or Production operation occurred.


---

## Latest pinned Staging runtime audit — 28 Dec 2026

- Read-only runtime diagnostics [run #52181332525](https://github.com/amirmk837/Bag-shop/actions/runs/52181332525), exact Candidate head `4b8ee74301c9bd85ab64f6880053437c3b80c11b`: SSH authentication and host-key pinning passed. All 13 Candidate application/runtime input fingerprints passed. Both Staging Nginx inspections and the Live/Candidate asset inventory passed.
- Upload storage remains **SEPARATE DIRECTORIES**; Candidate root symlink is absent. Permission inspection reports rwx and read-write mounts but explicitly does not prove backup recoverability. The previous confirmed inventory remains Live 32 files / Candidate 30, 30 shared paths identical, and 2 Live-only assets; preserve them and all 118 Live untracked checkout paths.
- The DB check now requires two independently sourced GitHub Actions secrets: `STAGING_DATABASE_HOST` and `STAGING_DATABASE_ROLE`. The latest run reports both missing and **refused to open a PostgreSQL connection**. This is intentional fail-closed behavior, not a database checksum pass or a detected mismatch. The historical 61/61 checksum result above was obtained before these independent pins were introduced; repeat it with the pins before treating database identity/migration history as finally approved.
- Latest Staging Preflight [run #52181332537](https://github.com/amirmk837/Bag-shop/actions/runs/52181332537): **FAIL** on public Sitemap origin/cache policy. Live API still serves the old checkout and the Staging frontend root still points to old `dist`.
- No DB write/migration, backup/restore, upload mutation, service restart, Nginx edit/reload, payment request or Production operation occurred. The current connected workflow remains read-only.
- Governance remains open: `main` is unprotected with required checks enforcement off; PR #51 has no APPROVED human review and remains OPEN / Draft.

**Decision: NOT READY for Staging acceptance or release.** Before proceeding, obtain the independently trusted DB host and dedicated Staging role values from the hosting/database control plane, configure only the two GitHub Actions secrets, and rerun the read-only migration audit. Then complete verified DB/Upload backup and restore, approved reversible Upload mapping and Candidate activation, green Sitemap preflight, real Zarinpal Sandbox acceptance, branch protection and approved human review.


---

## Independent Staging DB identity pins supplied — awaiting exact-head recheck (28 Dec 2026)

- The operator confirmed that GitHub Actions repository secrets `STAGING_DATABASE_HOST` and `STAGING_DATABASE_ROLE` have now been created.
- The values were independently cross-checked against the active Staging service process environment and PostgreSQL metadata: database `persoona_staging`, connection host `127.0.0.1`, login role `persoona_staging_app`; PostgreSQL reports `listen_addresses=localhost`, and the active Staging connection uses that role. Secret values are intentionally not repeated here.
- This confirms the intended pin values at the source, but GitHub Actions secret storage cannot be read back. The next exact-head read-only diagnostics run must confirm that the secrets are present, that the pinned identity matches the active process, and that the migration checksums still match before this gate can be marked PASS.
- No database write/migration, backup/restore, upload mutation, service restart, Nginx edit/reload, Sandbox payment or Production operation is authorized or performed by this documentation update.


## Latest Staging source and payment readiness — 2026-12-28

The inactive Staging Candidate checkout has been synchronized to
`c0c0ed141b66c59024673705ceff557eed44231d`. Exact-head Staging runtime
diagnostics [run 52351569836](https://github.com/amirmk837/Bag-shop/actions/runs/52351569836)
passed all 13 Backend/Frontend source fingerprints, persistent upload mapping,
Nginx vhost inspection, Staging database identity, and all 61 applied migration
checksums. Push Project Checks [#52351569820], Staging Preflight [#52351569807],
CodeQL [#52351569793], PR Project Checks [#52351587306], Admin Outbox
[#52351587069], and PR CodeQL [#52351587330] passed.

This confirms source synchronization only. The Staging API still runs from the
Live Staging backend checkout, Nginx still serves the Live Staging frontend,
and the root-owned no-reload cutover wrapper has not been installed or run.
The next deployment prerequisite is the server administrator's one-time
installation of that fixed wrapper with its narrowly scoped no-argument
sudoers permission. Do not execute Sandbox StartPay/Callback/Verify until a
safe REQUESTED/PAID test-order reconciliation path is implemented and tested.
Production live payments remain disabled. PR #51 remains OPEN and Draft, with
no merge or Production deployment authorized.


---

## Post-cutover Staging status — 29 Dec 2026

- **Staging Candidate cutover: PASS** at 2026-12-28T20:54:09Z. The root-owned cutover result records Candidate backend activation, Candidate frontend content under the fixed Staging Nginx root, 68 frontend assets, Products API HTTP 200, no Nginx configuration edit/reload, and `livePaymentsAllowed=false`.
- **Post-cutover operator readback:** API root HTTP 200; Products API HTTP 200 with JSON; frontend HTTPS response SHA-256 equals Candidate index SHA-256 `fd22e0b5e33783aae1f585fa3603218dddb9cdca6f43f55bc76a0f3b67c5f447`. The prior frontend remains at the designated rollback tree and its old index hash matches the protected manifest.
- The active systemd drop-in sets the Staging API WorkingDirectory to the Candidate backend. Nginx continues to use the unchanged fixed Staging document-root path; only the directory contents were atomically exchanged.
- Pre-cutover read-only diagnostics recorded Staging DB identity as dedicated, migration history/checksums 62/62 with zero pending/mismatch/failed/database-only records, Sandbox payment settings READY, Sandbox mode true, and live-payment allowance false. A protected post-migration backup was successfully restored in an isolated PostgreSQL 16 cluster before cutover. These records predate the final Candidate activation and must not be presented as a fresh post-cutover inspection.
- Exact branch commit `6050c0f3ad09b40c81da17d5e1353effcc6c7c0f` passed Project Checks, CodeQL, Staging runtime diagnostics, and core Staging preflight. The latter two runs occurred before final cutover; this documentation commit triggers a fresh read-only runtime diagnostic and core HTTP preflight for the post-cutover state.
- **Still NOT READY for production sales:** no real Zarinpal Sandbox StartPay/redirect/callback/Verify round-trip has been completed; PAY-02 through PAY-10 remain open. Interactive registration, address, cart, checkout, duplicate callback/idempotency and cleanup acceptance must be exercised against Staging. Payment live gate remains false.
- PR #51 remains OPEN / Draft with no APPROVED human review. `main` branch protection/required checks remain outstanding. No merge, Production deploy, Production database mutation, or live payment operation has occurred.

**Decision:** Staging cutover is PASS; operational payment acceptance and Production release remain NOT READY.
