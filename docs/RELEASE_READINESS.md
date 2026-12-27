# Persoona Release Readiness

Last verified: 2026-12-27

## Current candidate

- Integration branch: `feature/persoona-completion-pass`
- Latest verified integration commit: `d2614aed00e594e945c5b67268fa387000c02b65`
- Latest CI: [Run 52020262015](https://github.com/amirmk837/Bag-shop/actions/runs/52020262015) — backend, frontend, and browser-smoke jobs all passed.
- Production remains on the previously pinned release. This branch has not been deployed.

## Completed and CI-verified

- Core backend/frontend checks, Prisma validation and additive migrations on disposable PostgreSQL.
- Admin order/payment notification UI and lifecycle event coverage.
- Analytics report now exposes and displays most-viewed products; browser smoke asserts the section and rendered metrics.
- Outbox implementation is prepared in PR #35, with its own successful PostgreSQL concurrency/load-test workflow.
- Product/category SEO metadata is prepared in PR #24; sitemap-driven prerendering and disposable-Nginx routing are prepared in dependent PR #25.

## Integration queue (no automatic merges)

1. Review and integrate PR #35 (transactional notification outbox) into the integration branch; rerun the full integration workflow.
2. Review and integrate PR #24, then PR #25 in dependency order; rerun their latest-head workflows against the updated base.
3. Reconcile the 18 commits by which `main` is ahead of the integration branch. Do not bulk-merge or cherry-pick blindly: compare each change with the existing implementation and retain only missing, compatible functionality.
4. Produce one frozen release-candidate commit and run the full CI suite plus a migration-from-production-schema rehearsal on a disposable database.
5. Validate the exact build and migrations on dedicated Staging, including checkout in payment sandbox, bank-transfer review, admin RBAC, notifications, SEO/prerender output, uploads, and rollback.
6. Obtain explicit release approval, take a fresh verified backup, then deploy with an atomic/blue-green switch and post-deploy health checks. Keep the previous release available for immediate rollback.

## Mandatory safety gates

- No production or staging writes, migrations, payment requests, merges, or deployments without explicit authorization.
- No destructive schema operations; migrations must remain additive and be rehearsed against a production-schema copy.
- Never retry an ambiguous payment-provider request automatically. Reconcile uncertain payment states before changing order or inventory state.
- Confirm backup integrity and rollback procedure before any production switch.
- Verify the exact commit SHA, artifact checksum, environment origins, and migration status at every release boundary.


## Branch synchronization gate (checked 2026-12-27)

The open feature PRs have successful CI on their recorded heads, but their source branches have drifted from their target branches. Re-run CI after synchronization; do not treat the earlier green checks as validation of a future merge commit.

| PR | Target | Current source-branch drift | Required next action |
|---|---|---:|---|
| #35 transactional outbox | `feature/persoona-completion-pass` | 4 target commits not in source branch | Synchronize with latest integration head, then rerun outbox PostgreSQL concurrency workflow. |
| #24 SEO metadata | `feature/persoona-completion-pass` | 5 target commits not in source branch | Synchronize with latest integration head, then rerun SEO browser/build workflow. |
| #25 SEO prerender | `feature/persoona-product-seo` | 8 target commits not in source branch | Synchronize with latest PR #24 head, then rerun prerender and Nginx validation. |

Comments documenting these exact head/base SHAs and required validation were added to PRs #24, #25, and #35. PR #27 remains a duplicate staging-allowlist hardening change already covered by PR #25; defer closing it until the dependent change is integrated.

## Remaining validation

- Staging environment access and end-to-end validation are not yet confirmed.
- Payment gateway sandbox flow and callback reconciliation must be exercised in Staging.
- PRs #24, #25, and #35 remain separate review/integration steps; passing CI does not mean they are merged.
- Production deployment and post-deploy monitoring remain outstanding.
