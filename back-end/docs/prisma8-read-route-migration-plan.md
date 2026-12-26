# Prisma 8 read-route migration plan

## Scope and safety

This plan extends the isolated Prisma 7/8 experiment. It does not change the production runtime, deployment workflow, database ownership, or payment/order transaction paths. Prisma 7 remains the application default until an explicitly reviewed rollout.

The first production-facing candidate is a read-only route behind a default-off feature flag. No write operation is included in this phase.

## Route inventory

| Domain | Public read | Admin read | Writes | Initial migration scope |
|---|---|---|---|---|
| Site settings | GET /api/site-settings, favicon lookup | Settings read may share the same service | PUT settings | Public GET only; favicon is a separate consumer |
| Categories | GET /api/categories | Same list currently serves public/admin consumers | POST/PATCH/DELETE | GET only; preserve nested parent/children/count selection |
| FAQ | GET /api/faq | GET /api/faq/admin | POST/PUT/DELETE | Both GETs only; preserve active filter and stable ordering |
| Banners | GET /api/banners/active | GET /api/banners | POST/PATCH/activate/DELETE | Both GETs only; no upload or mutation |
| Social links | GET /api/social-links | GET /api/social-links/admin | POST/PUT/DELETE | Both GETs only; preserve URL-not-null + active public filter |
| Footer trust badges | GET /api/footer-trust-badges | GET /api/footer-trust-badges/admin | POST/PATCH/DELETE | Both GETs only; preserve public projection and sort |
 
## Compatibility invariants

1. Preserve exact JSON response shape, nullable fields, array ordering, and empty-result behavior.
2. Preserve authorization boundaries: public routes remain public; admin routes remain behind their current permission middleware.
3. Do not migrate upload handling, validators, controllers, write methods, or transaction boundaries as part of read-route work.
4. Do not change numeric representation, especially product/order BigInt fields, in this phase.
5. Keep Prisma 7 as the fallback and compare Prisma 8 results against Prisma 7 using the same disposable PostgreSQL fixture.
6. Contract signature and verification must pass before any Prisma 8 read is executed.
7. Close both clients deterministically in tests; no shared singleton or concurrent query reuse in teardown.
8. No staging or production database may be used by the experiment workflow.

## Batch implementation sequence

### Batch A — reusable parity harness
- Create disposable PostgreSQL fixtures for each read model.
- Run the same read query through Prisma 7 and Prisma 8.
- Compare JSON-serialized values and separately assert date, JSON, null, and ordering semantics.
- Assert route permission metadata remains unchanged.
- Record query count and elapsed time as diagnostic metrics, not hard performance gates initially.

### Batch B — low-risk content reads
- FAQ public/admin reads.
- Social link public/admin reads.
- Footer trust badge public/admin reads.
- Banner active/admin reads.

### Batch C — structural reads
- Site settings public GET.
- Category tree GET, including parent, children, product count and child count.
- Test empty tables, missing singleton records, inactive records, and stable ordering.

### Batch D — opt-in route integration
- Add a default-off environment feature flag for each route family.
- Select Prisma 8 only for reads when the flag is explicitly enabled.
- Retain Prisma 7 fallback and emit structured error telemetry.
- Do not silently fall back after a partial response; choose the client before executing the query.

### Batch E — performance and release evidence
- Compare p50/p95 latency, query count, pool behavior, CPU and memory on equivalent fixtures.
- Run concurrency tests and repeated request soak tests.
- Validate API response snapshots and browser smoke tests.
- Stage only after the experiment is reviewed; production remains a separate approval.

## Current blockers

- The Prisma 8 runtime scaffold and lockfile must be committed reproducibly by CI.
- The CI workflow must demonstrate a clean checkout, npm ci, Prisma 7 generation, Prisma 8 contract generation, existing migrations on disposable PostgreSQL, db sign/db verify, unit/integration tests, and successful scaffold persistence.
- The current single SiteSettings pilot is not sufficient evidence to migrate the other services yet.

## Explicitly excluded

Orders, payments, stock reservation, cart, bank transfers, reconciliation, notifications, admin mutations, and any route that writes data or depends on interactive transactions. These require separate risk assessments and are not part of this read-route batch.
