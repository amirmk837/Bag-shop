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

## 200k product benchmark — CI run 77

Run: https://github.com/amirmk837/Bag-shop/actions/runs/51983616668

- 200,000 synthetic products, 3 warmups, 20 measured iterations per read scenario.
- Prisma 7 and Prisma 8 results were compared in interleaved rotating order.
- All five read scenarios passed exact response parity.
- The benchmark ran only on a disposable PostgreSQL 16 database; its latency values are not production SLOs.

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

The index experiment suggests the strongest candidate is the category-scoped discounted-price ordering index. The discount-percent expression index also improved the isolated sort workload. Neither index is approved for the application schema yet: measure insert/update overhead, index storage, representative selectivity, and repeated P95 before proposing additive migrations.

### Concurrent and mixed-load findings

- Read-only concurrency was exercised at 1, 4, 8, 16, and 32 workers, with category page, discounted-price sort, and title search workloads.
- Mixed read/write contention was exercised at 4, 8, and 16 readers while one writer performed 12 sequential updates against a benchmark-owned product.
- Prisma 8 did not show a consistent win at higher concurrency. At 32 readers, category-page P50 was 68.24 ms on Prisma 8 versus 51.91 ms on Prisma 7; discounted-sort P50 was 236.82 ms versus 141.98 ms. Title search was broadly similar (672.07 ms versus 597.20 ms).
- The single-query category-relation candidate was slower than the legacy query for title and brand search and should not be adopted in its current form.
- PostgreSQL connection telemetry reported session counts and database wait events, not client-side Prisma pool queue time. In this CI run the PostgreSQL max_connections setting was 100; this synthetic profile is not a basis for increasing production pool limits.
- A separate integration test ran eight simultaneous customer checkouts against four available units. It passed with exactly four successful reservations and four rejected checkouts, preserving failed carts and avoiding oversell.

## Next experiments

1. Repeat the 200k benchmark at least three times and compare median P50/P95, not a single CI run.
2. Capture per-index bytes and PostgreSQL usage counters for the five disposable experimental indexes. The benchmark now emits index size, scans, tuples read/fetched, and Product table/index footprint. This quantifies storage, but does not yet measure write amplification; that remains a separate gate before any migration.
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

Keep Prisma 8 isolated. The 200k benchmark shows targeted wins in selected read scenarios but no consistent high-concurrency advantage. Do not merge the Prisma 8 migration or add production indexes based on one synthetic run. The next decision should be driven by repeated benchmarks and index write-cost measurements.


## Cart write contention — added integration coverage

A dedicated PostgreSQL integration test, `back-end/tests/cartStockContention.integration.js`, now exercises 16 simultaneous add-to-cart requests for one customer and one product with stock 8. It verifies:

- persisted cart quantity never exceeds product stock;
- only one cart line exists for the unique (cart, product, color) key;
- persisted quantity equals the number of successful requests;
- add-to-cart does not mutate inventory, because inventory is reserved only at checkout.

The test is guarded by `RUN_DB_INTEGRATION_TESTS=1`, requires `NODE_ENV=test`, and refuses any database other than loopback `persoona_test`. It is included automatically by the existing integration-test glob. CI validation is pending for the commit that introduced it.


### Experimental index footprint telemetry

The disposable benchmark now records each experimental Product index's byte size and PostgreSQL usage counters (`idx_scan`, `idx_tup_read`, and `idx_tup_fetch`), plus the Product heap and aggregate index footprint. These measurements are emitted in each repetition artifact after the indexes are built and analyzed. They are descriptive storage/usage evidence only: they do not measure write amplification, WAL volume, or production storage. A separate controlled write benchmark is still required before proposing any index migration.


### Experimental index write amplification and WAL measurement

The disposable 200k benchmark now runs a paired write workload both before and after creating the five experimental indexes. Each phase inserts 500 benchmark-owned products, updates all 500 across indexed search/sort fields, and deletes all 500. It records insert/update/delete latency and throughput plus the `pg_stat_wal.wal_bytes` delta. Each of the three independent 200k repetitions emits its own paired result.

Interpretation constraints:
- WAL bytes are cluster-wide PostgreSQL counters, so they are meaningful only in this isolated CI database and as a paired before/after comparison in the same run.
- The write workload is intentionally small and synthetic; it does not represent production write volume or guarantee the same index selectivity.
- No production index migration should be proposed from this alone. Compare all three repetitions, storage footprint, read P95, and write latency together; reject indexes that trade a marginal read improvement for disproportionate write/WAL/storage cost.
