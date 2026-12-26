# Prisma 8 read-route migration plan

## Scope and safety

This plan extends the isolated Prisma 7/8 experiment. It does not change the production runtime, deployment workflow, database ownership, or payment/order transaction paths. Prisma 7 remains the application default until an explicitly reviewed rollout.

The first production-facing candidate is a read-only route behind a default-off feature flag. No write operation is included in this phase.

## Source-verified route inventory

The service query definitions were inspected on `feature/persoona-completion-pass`. This inventory records the current Prisma 7 query contract that a Prisma 8 implementation must preserve.

| Domain | Current read query contract | Initial migration scope |
|---|---|---|
| Site settings | Singleton `id=1`; missing row returns normalized defaults; existing row is merged with defaults; `legalContent` and `storeBenefits` have null/type fallbacks | Public GET only; preserve shared normalizer |
| Categories | Order `sortOrder ASC, name ASC`; select id/name/slug/image/parentId/sortOrder/timestamps, parent summary, children ordered `sortOrder ASC, name ASC`, product and child counts | GET only; preserve nested projection and counts |
| FAQ | Public: `isActive=true`, selected id/question/answer/linkText/linkUrl, order `sortOrder ASC, id ASC`; admin: all fields, same ordering | Both GETs only |
| Banners | Public: `isActive=true`, order `createdAt ASC, id ASC`; admin: all fields, order `isActive DESC, updatedAt DESC, id DESC` | Both GETs only; no upload or mutation |
| Social links | Public: `url IS NOT NULL AND isActive=true`, selected id/platform/label/url/channelName/isActive/sortOrder, order `sortOrder ASC, id ASC`; admin: same projection without public filter | Both GETs only |
| Footer trust badges | Public: `isActive=true`, selected id/title/imageUrl/altText/linkUrl/sortOrder, order `sortOrder ASC, id ASC`; admin: all fields, same ordering | Both GETs only |

## Compatibility invariants

1. Preserve exact JSON response shape, nullable fields, array ordering, and empty-result behavior.
2. Preserve authorization boundaries: public routes remain public; admin routes remain behind their current permission middleware.
3. Do not migrate upload handling, validators, controllers, write methods, or transaction boundaries as part of read-route work.
4. Do not change numeric representation, especially product/order BigInt fields, in this phase.
5. Keep Prisma 7 as the fallback and compare Prisma 8 results against Prisma 7 using the same disposable PostgreSQL fixture.
6. Contract signature and verification must pass before any Prisma 8 read is executed.
7. Close both clients deterministically in tests; no shared singleton or concurrent query reuse in teardown.
8. No staging or production database may be used by the experiment workflow.
9. Select the client before executing the query; never retry the same request on Prisma 7 after a Prisma 8 query partially executes.
10. Keep the legacy Prisma 7 service as the behavioral oracle until parity tests and route-level checks pass.

## Batch implementation sequence

### Batch A — reusable parity harness
- Create disposable PostgreSQL fixtures for each read model.
- Run the same logical read through Prisma 7 and Prisma 8.
- Compare JSON-serialized values and separately assert date, JSON, null, and ordering semantics.
- Assert route permission metadata remains unchanged.
- Record query count and elapsed time as diagnostic metrics, not hard performance gates initially.
- Add a deterministic fixture reset/seed strategy that does not invoke destructive schema commands.

### Batch B — low-risk content reads
- FAQ public/admin reads.
- Social link public/admin reads.
- Footer trust badge public/admin reads.
- Banner active/admin reads.
- Cover empty tables, inactive-only rows, nullable URLs, mixed sort orders, duplicate timestamps, and deterministic id tie-breakers.

### Batch C — structural reads
- Site settings public GET, including missing singleton and malformed/null JSON fallback behavior.
- Category tree GET, including parent summary, ordered children, product count and child count.
- Cover empty categories, root and child categories, categories with zero/multiple products, and stable nested ordering.

### Batch D — opt-in route integration
- Add a default-off environment feature flag for each route family.
- Select Prisma 8 only for reads when the flag is explicitly enabled.
- Retain Prisma 7 fallback and emit structured error telemetry.
- Do not silently fall back after a partial response; choose the client before executing the query.
- Keep writes on Prisma 7, even when the matching read route is enabled for Prisma 8.

### Batch E — performance and release evidence
- Compare p50/p95 latency, query count, pool behavior, CPU and memory on equivalent fixtures.
- Run concurrency tests and repeated request soak tests.
- Validate API response snapshots, permission behavior and browser smoke tests.
- Stage only after the experiment is reviewed; production remains a separate approval.

## Test matrix

| Case | Expected parity assertion |
|---|---|
| Empty dataset | Both clients return same empty arrays or normalized singleton defaults |
| Inactive-only content | Public reads exclude inactive rows; admin reads retain them |
| Null social URL | Public social links exclude null URL; admin read retains row |
| Equal sort values | Stable id tie-breaker is preserved |
| Banner ordering | Public createdAt/id ordering and admin active/updatedAt/id ordering are preserved |
| Category relationships | Parent, ordered children and aggregate counts match |
| Site settings singleton absent | Both services return the same complete defaults |
| JSON/date fields | JSON serialization and date normalization match exactly |
| Admin endpoint | Existing authorization middleware and response contract remain unchanged |

## Current blockers

- The Prisma 8 runtime scaffold and lockfile must be committed reproducibly by CI.
- The CI workflow must demonstrate a clean checkout, npm ci, Prisma 7 generation, Prisma 8 contract generation, existing migrations on disposable PostgreSQL, db sign/db verify, unit/integration tests, and successful scaffold persistence.
- The single SiteSettings pilot is not sufficient evidence to migrate the other services yet.
- The latest completed CI run passed all schema, migration, contract, unit and integration checks (11 integration tests, 0 failures). The scaffold commit was created, but the persistence step failed because the Prisma initializer left unstaged workspace changes; Git refused to rebase with a dirty worktree. The generated scaffold was uploaded as a workflow artifact. The workflow now stashes only remaining tracked/untracked workspace changes, rebases the committed scaffold onto the latest remote branch, restores the workspace, and performs a normal non-force push. This correction still needs a fresh green run.

## Explicitly excluded

Orders, payments, stock reservation, cart, bank transfers, reconciliation, notifications, admin mutations, and any route that writes data or depends on interactive transactions. These require separate risk assessments and are not part of this read-route batch.


## Next CI gate: clean reproducibility and service parity

The next workflow run must prove both the compatibility spike and the persistence mechanism. Required gates:

1. Existing Prisma 7 application installs from the committed lockfile with `npm ci`.
2. The official initializer creates the Prisma 8 toolchain and contract from the checked-in Prisma 7 schema.
3. All 59 existing migrations apply only to disposable PostgreSQL 16; contract signing and verification succeed there.
4. Unit and PostgreSQL integration/concurrency tests pass.
5. The generated dual-client scaffold is committed to this experiment branch using a normal fast-forward push; no force push is permitted.
6. A subsequent run starts from that committed scaffold and proves it is reproducible rather than relying on ephemeral generated files.

Only after gates 1–6 pass should the parity harness be expanded to FAQ, banners, social links and footer trust badges. Keep those service migrations out of the public request path until a clean-checkout run validates the committed runtime.
