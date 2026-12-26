# Persoona database capacity review

Date: 2026-12-26

## Scope and safety

This is a development-branch code/schema review plus repeatable benchmarks on disposable PostgreSQL 16 databases. No production or staging credentials, databases, schema changes, or deployments are involved. Benchmark fixtures and experimental indexes are created and removed inside the isolated CI benchmark database.

## Findings from current application code

### Product catalogue

- The Product model has no explicit secondary indexes for the high-traffic catalogue predicates. The primary key and unique productCode index exist.
- The common product list path filters by categoryId, may filter discountedPrice IS NOT NULL, and orders by id.
- Discounted sorting uses an expression over price and discountedPrice.
- Case-insensitive substring searches use ILIKE/contains. Trigram GIN indexes may help selective terms but require write-amplification and index-size review.
- The legacy unpaginated product list behavior can return every matching product with category and color-stock relations. API callers must be audited before changing compatibility behavior.

### Cart reads and writes

- getCart loads all cart items and product image/price/stock fields. This is reasonable for ordinary small carts, but cart-size limits and query latency should be measured.
- addCartItem uses a Serializable transaction, reads product/color stock, reads the existing cart item, then writes and reloads the full cart. Correctness is prioritized; benchmark contention and retry rates before considering a narrower response query.
- CartItem has a unique index on (cartId, productId, color), supporting its composite lookup. The separate productId index supports product-centric cleanup.

### Order creation and stock reservation

- Order creation reads the address, shipping method and cart inside a Serializable transaction.
- Stock reservation loops over cart items and performs color-stock existence checks, conditional color decrements, and conditional product decrements.
- This correctness-first pattern can create sequential round trips and extend transaction duration for larger carts. Any batching proposal must preserve conditional decrements, serializable retry handling, and all-or-nothing rollback.
- Customer order history currently returns all matching orders and nested order items, plus the latest payment. Pagination is a potential scalability improvement, but requires frontend/admin/customer API compatibility review.

## 200k product benchmark — previous CI run 77

Run: https://github.com/amirmk837/Bag-shop/actions/runs/51983616668

- 200,000 synthetic products, 3 warmups, 20 measured iterations per read scenario.
- Prisma 7 and Prisma 8 results were compared in interleaved rotating order.
- All five read scenarios passed exact response parity.
- The benchmark ran only on a disposable PostgreSQL 16 database; its latency values are not production SLOs.
- This is a historical single-run result. The latest workflow is configured to perform three independent 200k repetitions and capture paired write-cost/WAL measurements; do not treat those results as verified until that workflow completes.

### Baseline comparison (no experimental indexes)

| Scenario | Prisma 7 P50 | Prisma 8 P50 | Interpretation |
|---|---:|---:|---|
| Category page | 40.16 ms | 26.39 ms | Prisma 8 ~1.52x faster |
| Discounted-price sort | 42.25 ms | 38.60 ms | Prisma 8 ~1.09x faster |
| Discount-percent sort | 40.33 ms | 40.28 ms | effectively equal |
| Title search | 58.48 ms | 60.21 ms | Prisma 8 ~3% slower |
| Brand search | 44.80 ms | 47.86 ms | Prisma 8 ~7% slower |

### With temporary candidate indexes

These indexes existed only in the benchmark database and were dropped during cleanup. The measurements compare both clients with the same indexes in place.

| Scenario | Prisma 7 P50 | Prisma 8 P50 | Interpretation |
|---|---:|---:|---|
| Category page | 9.61 ms | 10.35 ms | Prisma 8 ~8% slower |
| Discounted-price sort | 29.12 ms | 17.77 ms | Prisma 8 ~1.64x faster |
| Discount-percent sort | 32.93 ms | 23.33 ms | Prisma 8 ~1.41x faster |
| Title search | 42.30 ms | 44.51 ms | Prisma 8 ~5% slower |
| Brand search | 10.65 ms | 12.36 ms | Prisma 8 ~16% slower |

The index experiment suggests the strongest candidate is the category-scoped discounted-price ordering index. The discount-percent expression index also improved the isolated sort workload. Neither index is approved for the application schema yet: compare repeated read P95, insert/update/delete latency, WAL volume, index storage, representative selectivity, and the query plans before proposing additive migrations.

### Concurrent and mixed-load findings

- Read-only concurrency was exercised at 1, 4, 8, 16, and 32 workers, with category page, discounted-price sort, and title search workloads.
- Mixed read/write contention was exercised at 4, 8, and 16 readers while one writer performed 12 sequential updates against a benchmark-owned product.
- Prisma 8 did not show a consistent win at higher concurrency. At 32 readers, category-page P50 was 68.24 ms on Prisma 8 versus 51.91 ms on Prisma 7; discounted-sort P50 was 236.82 ms versus 141.98 ms. Title search was broadly similar (672.07 ms versus 597.20 ms).
- The single-query category-relation candidate was slower than the legacy query for title and brand search and should not be adopted in its current form.
- PostgreSQL connection telemetry reported session counts and database wait events, not client-side Prisma pool queue time. In this CI run the PostgreSQL max_connections setting was 100; this synthetic profile is not a basis for increasing production pool limits.
- A separate integration test ran eight simultaneous customer checkouts against four available units. It passed with exactly four successful reservations and four rejected checkouts, preserving failed carts and avoiding oversell.

## Current repeated-benchmark protocol

The workflow now runs three independent repetitions of the 200k benchmark against the same disposable CI database. Each repetition:
- re-creates uniquely prefixed fixtures and removes them in a finally cleanup path;
- measures the five read scenarios with interleaved rotating engine order;
- records EXPLAIN (ANALYZE, BUFFERS) plans before and after temporary candidate indexes;
- measures read concurrency at 1/4/8/16/32 workers and mixed read/write contention at 4/8/16 readers;
- captures PostgreSQL session/wait telemetry while explicitly distinguishing it from client-side Prisma pool queueing;
- measures 500-row insert/update/delete throughput and latency before and after the five experimental indexes;
- records paired pg_stat_wal byte deltas, per-index storage and usage counters, and Product heap/index footprint.

WAL is a cluster-wide counter. It is interpretable only in this isolated CI database and as the paired before/after comparison within each repetition. The 500-row write test is synthetic and should not be extrapolated to production volume.

## Next experiments

1. Aggregate all three repetitions by scenario and engine; compare median P50/P95 and throughput, and flag high run-to-run variance before making a decision.
2. Reject any candidate index that produces only marginal read gains while materially increasing write latency, WAL bytes, or index footprint. Keep any accepted index proposal as a separate additive migration with an explicit rollback plan.
3. Investigate title/brand ILIKE plans separately. Compare selective and broad search terms, trigram selectivity, and category predicate interaction; do not adopt the current single-query relation candidate.
4. Add explicit client-pool queue instrumentation if needed; pg_stat_activity wait events alone cannot measure requests waiting inside the Prisma client pool.
5. Benchmark carts with 1, 5, 10 and 25 items under 1/4/8/16 concurrent writers; record Serializable retries, conflict rate, read/write P95, and correctness.
6. Benchmark order/stock reservation with 1, 3, 5 and 10 line items under competing purchases of the same SKU/color; assert no negative stock, no oversell, no partial orders, and correct cart clearing.
7. Benchmark customer order history at 10/100/1000 orders and compare current full response with a proposed cursor-paginated contract.

## Acceptance gates for any optimization

- Existing unit, integration, and PostgreSQL concurrency suites pass.
- Exact response parity for unchanged API contracts.
- No stock oversell, negative stock, duplicate payment/order side effects, or partial transaction commits.
- Repeated benchmark runs show a material P95/throughput improvement without unacceptable write latency or index/storage cost.
- Any schema change is additive, separately reviewed, and applied only after explicit deployment approval.

## Current decision

Keep Prisma 8 isolated. Historical 200k measurements show targeted wins in selected read scenarios but no consistent high-concurrency advantage. Do not merge the Prisma 8 migration or add production indexes based on a single synthetic run. The next decision must use the three-run comparison, write amplification, WAL and storage evidence together.

## Cart write contention — integration coverage

A dedicated PostgreSQL integration test, `back-end/tests/cartStockContention.integration.js`, exercises 16 simultaneous add-to-cart requests for one customer and one product with stock 8. It verifies:

- persisted cart quantity never exceeds product stock;
- only one cart line exists for the unique (cart, product, color) key;
- persisted quantity equals the number of successful requests;
- add-to-cart does not mutate inventory, because inventory is reserved only at checkout.

The test is guarded by `RUN_DB_INTEGRATION_TESTS=1`, requires `NODE_ENV=test`, and refuses any database other than loopback `persoona_test`.

## Checkout stock contention — integration coverage

A dedicated PostgreSQL integration test, `back-end/tests/checkoutStockContention.integration.js`, exercises eight simultaneous customer checkouts against four available units of one SKU/color. It verifies exactly four successful orders, four rejected checkouts, zero remaining product/color stock, and that only failed customers retain their cart items. It is guarded by `RUN_DB_INTEGRATION_TESTS=1`, requires `NODE_ENV=test`, and refuses any database other than loopback `persoona_test`.

## Experimental index footprint and write amplification

The disposable benchmark records each experimental Product index's byte size and PostgreSQL usage counters (`idx_scan`, `idx_tup_read`, and `idx_tup_fetch`), plus the Product heap and aggregate index footprint. It also runs a paired write workload before and after creating the five experimental indexes. Each phase inserts 500 benchmark-owned products, updates all 500 across indexed search/sort fields, and deletes all 500. It records insert/update/delete latency and throughput plus the `pg_stat_wal.wal_bytes` delta. Each independent repetition emits its own paired result.

Interpretation constraints:
- WAL bytes are cluster-wide PostgreSQL counters, so they are meaningful only in this isolated CI database and as a paired before/after comparison in the same run.
- The write workload is intentionally small and synthetic; it does not represent production write volume or guarantee the same index selectivity.
- No production index migration should be proposed from this alone. Compare all three repetitions, storage footprint, read P95, and write latency together; reject indexes that trade a marginal read improvement for disproportionate write/WAL/storage cost.


## Multi-item checkout contention — integration coverage

A dedicated PostgreSQL integration test, `back-end/tests/multiItemCheckoutContention.integration.js`, exercises eight concurrent customers, each with a two-line cart spanning two different products and color-stock records. Each SKU/color starts with four units. It verifies exactly four complete orders succeed and four fail, both product and color inventories reach zero without oversell, every committed order contains both lines, failed carts retain both original lines, and successful carts are cleared.

Fixture creation is deliberately sequential and each created product ID is registered for cleanup immediately. This prevents a partially-created fixture from being orphaned if the next fixture creation fails. The test is restricted to loopback `persoona_test` with `NODE_ENV=test` and `RUN_DB_INTEGRATION_TESTS=1`.

The test proves atomic multi-SKU behavior under contention; it does not yet measure latency or retry distributions for cart sizes 1/5/10/25. Those measurements remain a separate benchmark task.


## Checkout latency probe by cart size

The integration suite now includes `back-end/tests/checkoutCartSizeBenchmark.integration.js`. On the disposable PostgreSQL CI database it measures complete checkout execution for carts containing 1, 5, 10, and 25 distinct product/color lines. Each fixture has one unit of product and color stock, and the test verifies the resulting order contains every line and every unit is reserved exactly once.

The probe emits per-size elapsed milliseconds as diagnostic telemetry. It intentionally has no hard latency threshold: shared CI timing is noisy, and these samples are useful for identifying scaling shape, not making production SLO claims. It is guarded by `NODE_ENV=test`, loopback host, and the dedicated `persoona_test` database, and removes all created orders, notifications, users, cart rows, stock rows, products, and shipping method in cleanup.


## Concurrent checkout cart-size matrix

The integration suite now includes `back-end/tests/checkoutCartContentionMatrix.integration.js`, which runs four simultaneous customers against shared stock for carts containing 5, 10, and 25 distinct product/color lines. Each SKU starts with stock for exactly two complete orders. For every cart size, the test expects exactly two complete orders and two rejected checkouts, verifies every product and color stock reaches zero without oversell, and confirms every rejected customer retains all original cart lines.

The test reports elapsed time and order-line throughput as diagnostic CI telemetry, not production performance claims. Fixtures are isolated to loopback `persoona_test` under `NODE_ENV=test`; cleanup discovers any committed orders by test user IDs so partial failures are also cleaned.


## Atomic rollback when a later cart line is unavailable

A separate integration test, `back-end/tests/checkoutAtomicRollback.integration.js`, covers the failure mode where the first cart line can be reserved but a later line has no inventory. It asserts that the serializable checkout transaction restores the earlier product and color reservation, creates no order, and preserves every cart line. This complements the successful contention matrix: together they cover both competing reservations and mid-transaction business failure. The test is diagnostic and runs only against the loopback disposable `persoona_test` database.


## Structured checkout transaction retry telemetry

The serializable transaction helper now accepts an optional `onRetry` diagnostic callback. It reports attempt number, next attempt, configured attempt limit, linear backoff delay, and the original conflict object to an observer. Observer exceptions are deliberately isolated and cannot alter transaction correctness. It rejects invalid callback types, and emits no retry event for non-retryable failures or the terminal exhausted attempt.

Customer checkout now emits a structured `[DB_TX_RETRY]` warning with operation name, attempt counters, delay, and conflict code. It intentionally excludes customer IDs, order IDs, cart contents, and raw error messages. This gives CI/staging/production logs an observable retry signal without changing isolation level, retry count, or stock semantics. The helper's unit tests cover telemetry ordering, retry exhaustion boundaries, and observer failure isolation.


## Expanded checkout contention matrix (4/8/16 customers)

The checkout integration matrix now runs nine isolated scenarios: cart sizes 5, 10, and 25 lines crossed with 4, 8, and 16 simultaneous customers. Each scenario gives every SKU and color the same capacity of half the competing customers, so the expected result is deterministic: exactly half the checkouts commit and the rest fail without overselling. Assertions verify all-or-nothing order lines, zero remaining product/color stock, and full cart retention for failed customers. Latency is recorded as diagnostic output only; it is not a CI timing gate or a production SLO.

The matrix uses a dedicated shipping method and uniquely named fixtures in the loopback-only disposable `persoona_test` database. Cleanup discovers orders by fixture users before deleting related audit records, notifications, payments, carts, addresses, users, stock rows, products, and the shipping method.

## Benchmark artifact format

Each of the three 200k benchmark repetitions is now written directly by Node to a standalone JSON artifact. The workflow parses each artifact immediately and prints a compact integrity summary (fixture count, scenario count, concurrency profile count, and mixed-load profile count). This avoids treating npm/tee console output as JSON and makes subsequent machine comparison reliable.


## Extended checkout and benchmark evidence matrix

The disposable PostgreSQL checkout contention matrix now covers cart sizes of 5, 10, and 25 lines against 4, 8, 16, and 32 simultaneous customers (12 scenarios). Each SKU has inventory for exactly half the concurrent customers. Assertions cover complete-or-no-order behavior, product and color stock invariants, and preservation of every failed cart line. Timing is diagnostic only and is not a production SLO.

The Prisma 7/8 benchmark workflow aggregates three independent 200,000-fixture runs into `prisma8-product-benchmark-aggregate.json`. The report includes repeated baseline/indexed latency distributions, category-relation candidate latency, query-plan execution measurements, concurrency and mixed read/write latency/throughput, experimental index footprint, write amplification, and exact WAL counters. Aggregation validates expected scenario/profile counts and request totals before producing the report. Experimental indexes and fixtures remain confined to the disposable CI benchmark database.
