# Persoona Prisma ORM 7 to 8 — incremental migration assessment

Date: 2026-12-26  
Branch: `experiment/prisma8-route-by-route`  
Status: assessment only; no runtime or database changes.

## Decision

Use Prisma's official PostgreSQL route-by-route migration, not a package-only upgrade and not a one-shot rewrite.

Official guide: https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql-incremental

The guide keeps Prisma ORM 7 and Prisma ORM 8 side by side, moves one route at a time, and leaves Prisma ORM 7 in charge of schema migrations until the application routes have been migrated. Migration ownership is transferred only in a later, separately approved phase.

## Current repository facts

- Backend is Node.js ESM (`"type": "module"`) and uses JavaScript source files.
- Runtime Prisma 7 initialization is in `back-end/src/config/prisma.js`.
- Current Prisma 7 client is generated into `back-end/src/generated/prisma`.
- Existing config is `back-end/prisma.config.ts`; it reads `DATABASE_URL` and points to `prisma/schema.prisma` and `prisma/migrations`.
- Current runtime uses `PrismaPg` from `@prisma/adapter-pg` and `PrismaClient` from the generated Prisma 7 client.
- `pg` is already a backend dependency (manifest range `^8.23.0`); the Prisma 8 PostgreSQL guide requires pg 8.22 or newer.
- The backend uses Prisma 7 for many reads and writes, including interactive and array `$transaction` calls in order, cart, payment, stock and admin workflows. Those are explicitly out of scope for the first pilot.
- The current schema contains `SiteSettings` with a fixed singleton ID, JSON fields (`supportHours`, `storeBenefits`), optional text fields, booleans and an optional `DateTime` field.

## First pilot route

Candidate: public read-only `GET /api/site-settings`.

Implementation path:
- Route: `back-end/src/routes/siteSettings.routes.js` — `router.get("/", getSiteSettingsController)`.
- Controller: `back-end/src/controllers/siteSettings.controller.js` — `getSiteSettingsController`.
- Service: `back-end/src/services/siteSettings.service.js` — `getSiteSettings`.
- Current query: one Prisma 7 `siteSettings.findUnique({ where: { id: 1 } })`.
- The service merges database data with defaults and normalizes `legalContent` and `storeBenefits`. This response contract must remain byte-for-byte compatible for the pilot.

Why this route:
- Read-only; no writes, transactions, stock reservations, payment callbacks, authentication mutations or file operations.
- Narrow service boundary with one database query.
- Existing API response can be captured and compared before and after the pilot.

## Pilot acceptance criteria

1. Keep all existing Prisma 7 routes and migrations operational.
2. Add Prisma 8 packages/config/client only in this isolated branch, following the official route-by-route guide exactly; pin compatible package versions and keep Prisma 7 under its separate command/config/package identity.
3. Do not change the existing schema or apply any migration during the pilot.
4. Instantiate Prisma 7 and Prisma 8 clients separately; never share generated output directories or CLI config names.
5. Route only `GET /api/site-settings` through Prisma 8. Keep `PUT /api/site-settings` on Prisma 7.
6. Compare JSON output for: no row (defaults), populated row, null optional fields, JSON arrays/objects, and `legalUpdatedAt` serialization.
7. Run backend unit tests, integration tests against disposable PostgreSQL, lint/syntax checks, Prisma 7 schema validation/generation, and the complete CI workflow.
8. Verify Prisma 7 writes are visible to the Prisma 8 read route and vice versa on the disposable database.
9. Verify both clients close cleanly on process shutdown and do not exhaust the connection pool.
10. No production credentials, production DB connection, production deploy, `db sign`, baseline generation, Prisma 8 migration planning, or schema changes.

## Explicitly out of scope

- Any order, payment, bank transfer, inventory, cart or admin reconciliation route.
- Rewriting interactive/array transactions or raw SQL.
- Transferring migration ownership to Prisma 8.
- Removing Prisma 7 or its generated client.
- Production or staging database changes.
- Merging this branch.

## Stop conditions

Stop and keep Prisma 7 unchanged if:
- Prisma 8 cannot read the existing schema contract without schema edits.
- The dual-client setup requires changing the production connection/configuration.
- JSON/BigInt/Date serialization differs from the current API contract.
- Any test shows a behavior or query regression.
- The CI workflow cannot isolate Prisma 8 tooling from Prisma 7 migration commands.


## Expanded read-route inventory (static code review)

| API read path | Current service/query shape | Risk | Order |
|---|---|---:|---:|
| `GET /api/site-settings` | `SiteSettings.findUnique(id=1)`, then defaults/JSON normalization | Low | Pilot 1 |
| `GET /api/categories` | One `Category.findMany` with parent, children and count projections | Low–medium (nested relation serialization) | Pilot 2 |
| Public FAQ read | `FaqItem.findMany` with explicit projection and deterministic ordering | Low | Batch A |
| Public social links read | `SocialLink.findMany` with explicit projection/filter/order | Low | Batch A |
| Active banners read | `Banner.findMany` filtered by active flag | Low | Batch A |
| Footer trust badges read | Public read route; inspect exact service contract before implementation | Low–medium | Batch A |
| `GET /api/products/:productCode` | Product read with category and color-stock relations; BigInt fields | Medium | Batch B |
| `GET /api/products` | Dynamic filters, relation includes, count+pagination, raw SQL sorting and Prisma.sql/Prisma.raw | High | Later |
| Popular products | Analytics controller/service; inspect aggregation and raw SQL dependencies | Medium–high | Later |

### Migration sequencing

- **Batch A (read-only content/config):** site settings, categories, FAQ, public social links, active banners, footer trust badges. Each route keeps the same HTTP status, JSON envelope, ordering, null handling, BigInt serialization and default behavior.
- **Batch B (catalog detail):** product-by-code after explicit BigInt/relations contract tests.
- **Batch C (catalog listing):** product list only after validating Prisma 8 query filters, raw SQL composition, sort stability, pagination boundaries and count consistency.
- **Excluded from all early batches:** admin writes, cart, checkout, orders, stock, payments, bank transfers, notification writes and any transaction-sensitive flow.

### Static review findings that affect implementation

- Product services import the Prisma 7 namespace `Prisma` directly for `Prisma.sql`, `Prisma.join` and `Prisma.raw`. The listing path must not be mechanically switched to the Prisma 8 client until the raw SQL API and parameter binding are proven equivalent.
- Product prices and order monetary fields are BigInt. The existing `bigintJson` middleware is part of the HTTP contract; preserve it unchanged and add explicit serialization assertions.
- The category endpoint returns nested parent/children and `_count`; compare the exact response shape and ordering.
- Keep writes on Prisma 7 even for models whose public GET routes move to Prisma 8. This is the intended dual-client boundary.

## CI implementation added

Workflow: `.github/workflows/prisma8-route-by-route-spike.yml`.

The workflow runs only for this experiment branch (and PRs targeting the feature branch) and uses an ephemeral PostgreSQL 16 service. It starts from the committed Prisma 7 lockfile, runs Prisma's official `orm init --from-prisma7-schema` initializer in the disposable runner, checks both CLI versions, regenerates the Prisma 7 client, emits the Prisma 8 contract, deploys the existing migration history only to the disposable CI database, runs backend unit/integration tests, and uploads the generated configs/lockfile/client as a review artifact. It never receives production credentials and does not run `db sign`, migration planning, or Prisma 8 database writes.

Schema scan: No `@db.Citext` fields were found, so the documented automatic initializer path is not blocked by that known limitation.

## Next implementation task

Use the spike workflow result to validate the generated dual-client setup and dependency lockfile. Only after both Prisma 7 migration/test commands and Prisma 8 contract emission pass, implement the read-only `GET /api/site-settings` route migration as a separate commit. No production database operation is permitted in this experiment.