# Persoona database capacity review (read-only assessment)

Date: 2026-12-26

## Scope and safety

This is a code/schema review of the development branch, not a production database inspection. No production or staging credentials, database queries, schema changes, or deployments are involved. All recommendations below are hypotheses until validated against representative EXPLAIN (ANALYZE, BUFFERS) plans and load tests on a disposable PostgreSQL database.

## Findings from current application code

### Product catalogue

- The Product model currently has no explicit secondary indexes in the Prisma schema. Its primary key and unique productCode index still exist.
- The common product list path filters by categoryId, may filter discountedPrice IS NOT NULL, and orders by id. This makes (categoryId, id) a candidate index, but only EXPLAIN at realistic selectivity can establish whether it helps.
- Discounted sorting uses an expression over price and discountedPrice. The existing experiment has already evaluated a partial expression index candidate; it must remain experimental until write cost, storage, and query-plan improvements are compared.
- Case-insensitive substring searches use ILIKE/contains. Trigram GIN indexes are candidates only for selective terms and must be measured for both read benefit and write amplification.
- The legacy unpaginated product list behavior can return every matching product with category and color stock relations. API callers should be audited before changing compatibility behavior.

### Cart reads and writes

- getCart loads all cart items and product image/price/stock fields. This is reasonable for ordinary small carts, but cart-size limits and query latency should be measured.
- addCartItem uses a Serializable transaction, reads product/color stock, reads the existing cart item, then writes and reloads the full cart. Correctness is prioritized; benchmark contention and retry rates before considering a narrower response query.
- CartItem has a unique index on (cartId, productId, color), which supports its composite lookup. The separate productId index supports product-centric cleanup.

### Order creation and stock reservation

- Order creation reads the address, shipping method and cart inside a Serializable transaction.
- Stock reservation currently loops over cart items and performs a color-stock existence check, conditional color decrement (when applicable), and conditional product decrement for each item.
- This is a correctness-first pattern. With larger carts it can create multiple sequential round trips and extend transaction duration. Any batching proposal must preserve conditional decrements, serializable retry handling, and all-or-nothing rollback.
- Order listing for a customer currently returns all matching orders and nested order items, plus the latest payment. Pagination is a potential scalability improvement, but changing its response contract requires frontend/admin/customer API compatibility review.

## Candidate experiments (no schema change yet)

1. Compare product list plans for category-only, category + discounted, title ILIKE, brand ILIKE, and discount expression sorting at 5k/20k/100k/200k fixtures.
2. Compare candidate (categoryId, id) B-tree and selective trigram indexes against no-index baselines on the same disposable database; record read P50/P95, insert/update cost, index size, and selected plan nodes.
3. Benchmark carts with 1, 5, 10 and 25 items under 1/4/8/16 concurrent writers; record Serializable retries, conflict rate, read/write P95, and correctness.
4. Benchmark order/stock reservation with 1, 3, 5 and 10 line items under competing purchases of the same SKU/color; assert no negative stock, no oversell, no partial orders, and correct cart clearing.
5. Benchmark customer order history at 10/100/1000 orders and compare current full response with a proposed cursor-paginated contract in an isolated branch.
6. Profile connection-pool saturation only after the request concurrency tests are stable; avoid raising pool max based solely on a synthetic CI result.

## Acceptance gates for any optimization

- Existing unit, integration, and PostgreSQL concurrency suites pass.
- Exact response parity for unchanged API contracts.
- No stock oversell, negative stock, duplicate payment/order side effects, or partial transaction commits.
- Repeated benchmark runs show a material improvement in P95/throughput without unacceptable write latency or index/storage cost.
- Any schema change is additive, separately reviewed, and applied only after explicit deployment approval.

## Current decision

Do not merge Prisma 8 solely for performance. The 100k interleaved comparison showed no consistent material read advantage. Keep Prisma 8 and query/index candidates isolated until the 200k and mixed read/write results are available.
