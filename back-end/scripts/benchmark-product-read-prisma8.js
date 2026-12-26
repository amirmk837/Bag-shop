import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Client } from "pg";
import { Prisma } from "../src/generated/prisma/client.ts";

if (process.env.RUN_PRISMA8_BENCHMARK !== "1") {
  console.error("Refusing to run: set RUN_PRISMA8_BENCHMARK=1 explicitly.");
  process.exit(2);
}

const databaseUrl = new URL(process.env.DATABASE_URL || "");
if (!["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname)) {
  throw new Error("Benchmark is restricted to a loopback PostgreSQL database.");
}
if (databaseUrl.pathname !== "/persoona_benchmark") {
  throw new Error("Benchmark requires the dedicated /persoona_benchmark database.");
}

const [{ default: prisma }, legacy, { db }, pilot, categoryRelation] = await Promise.all([
  import("../src/config/prisma.js"),
  import("../src/services/product.service.js"),
  import("../src/prisma/db.ts"),
  import("../src/services/productList.prisma8.service.js"),
  import("../src/services/productCategoryRelation.experiment.service.js"),
]);

const suffix = randomUUID().replaceAll("-", "");
const prefix = `P8BENCH-${suffix}`;
const iterations = Math.min(50, Math.max(5, Number(process.env.BENCH_ITERATIONS) || 15));
const warmups = 3;
const batchSize = 500;
const totalFixtures = Math.min(200000, Math.max(1000, Number(process.env.BENCH_FIXTURES) || 2000));
const categoryIds = [];
const telemetryClient = new Client({ connectionString: process.env.DATABASE_URL, application_name: "persoona-prisma8-benchmark-monitor" });
const cleanupCategoryIds = [];
const timings = [];

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
};
const summarize = (values) => ({
  p50Ms: Number(percentile(values, 0.50).toFixed(2)),
  p95Ms: Number(percentile(values, 0.95).toFixed(2)),
  minMs: Number(Math.min(...values).toFixed(2)),
  maxMs: Number(Math.max(...values).toFixed(2)),
});
const normalize = (value) => {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  }
  return value;
};
const measure = async (fn) => {
  const samples = [];
  for (let i = 0; i < warmups; i += 1) await fn();
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
};

const measureCompared = async (entries) => {
  const samples = Object.fromEntries(entries.map(([name]) => [name, []]));
  for (let round = 0; round < warmups; round += 1) {
    const offset = round % entries.length;
    for (let index = 0; index < entries.length; index += 1) {
      const [name, query] = entries[(index + offset) % entries.length];
      await query();
    }
  }
  for (let round = 0; round < iterations; round += 1) {
    const offset = round % entries.length;
    for (let index = 0; index < entries.length; index += 1) {
      const [name, query] = entries[(index + offset) % entries.length];
      const start = performance.now();
      await query();
      samples[name].push(performance.now() - start);
    }
  }
  return Object.fromEntries(entries.map(([name]) => [name, summarize(samples[name])]));
};

const captureConnectionTelemetry = async (task) => {
  const samples = [];
  let sampling = false;
  const sample = async () => {
    if (sampling) return;
    sampling = true;
    try {
      const result = await telemetryClient.query("SELECT count(*)::int AS total, count(*) FILTER (WHERE state = 'active')::int AS active, count(*) FILTER (WHERE state = 'idle')::int AS idle, count(*) FILTER (WHERE wait_event_type IS NOT NULL)::int AS waiting, count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_waiting, current_setting('max_connections')::int AS max_connections FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND application_name <> 'persoona-prisma8-benchmark-monitor'");
      samples.push(result.rows[0]);
    } finally { sampling = false; }
  };
  await sample();
  const interval = setInterval(() => { void sample().catch((error) => console.error("Connection telemetry sample failed:", error.message)); }, 50);
  let result;
  let taskError;
  try { result = await task(); } catch (error) { taskError = error; }
  finally { clearInterval(interval); await sample(); }
  if (taskError) throw taskError;
  const values = (key) => samples.map((row) => Number(row[key]));
  const average = (items) => items.length ? Number((items.reduce((sum, value) => sum + value, 0) / items.length).toFixed(2)) : 0;
  return { sampleIntervalMs: 50, sampleCount: samples.length, maxConnections: Number(samples[0]?.max_connections || 0), totalSessions: { peak: Math.max(0, ...values("total")), average: average(values("total")) }, activeSessions: { peak: Math.max(0, ...values("active")), average: average(values("active")) }, idleSessions: { peak: Math.max(0, ...values("idle")), average: average(values("idle")) }, databaseWaitSessions: { peak: Math.max(0, ...values("waiting")), average: average(values("waiting")) }, lockWaitSessions: { peak: Math.max(0, ...values("lock_waiting")), average: average(values("lock_waiting")) }, note: "Database wait events are not the same as client-side pool queueing." };
};
const measureIndexWriteCost = async (label, categoryId) => {
  const writePrefix = `P8WRITE-${suffix}-${label}-`;
  const rows = Array.from({ length: 500 }, (_, index) => ({
    productCode: `${writePrefix}${index}`,
    title: `Write amplification fixture ${label} ${index}`,
    brand: "Persoona write benchmark",
    count: 10,
    price: BigInt(150000 + index),
    discountedPrice: BigInt(120000 + index),
    categoryId,
    images: [],
  }));
  const walBefore = await prisma.$queryRaw`SELECT wal_bytes::text AS wal_bytes FROM pg_stat_wal`;
  const insertStarted = performance.now();
  await prisma.product.createMany({ data: rows });
  const insertMs = performance.now() - insertStarted;
  const updateStarted = performance.now();
  const updated = await prisma.product.updateMany({
    where: { productCode: { startsWith: writePrefix } },
    data: {
      title: `Updated write amplification fixture ${label}`,
      brand: "Persoona updated write benchmark",
      price: 250000n,
      discountedPrice: 190000n,
    },
  });
  const updateMs = performance.now() - updateStarted;
  assert.equal(updated.count, rows.length, `Expected all ${rows.length} write fixtures to update in ${label}`);
  const deleteStarted = performance.now();
  const deleted = await prisma.product.deleteMany({ where: { productCode: { startsWith: writePrefix } } });
  const deleteMs = performance.now() - deleteStarted;
  assert.equal(deleted.count, rows.length, `Expected all ${rows.length} write fixtures to delete in ${label}`);
  const walAfter = await prisma.$queryRaw`SELECT wal_bytes::text AS wal_bytes FROM pg_stat_wal`;
  const walBytes = (BigInt(walAfter[0].wal_bytes) - BigInt(walBefore[0].wal_bytes)).toString();
  return {
    phase: label,
    rowsPerOperation: rows.length,
    insertMs: Number(insertMs.toFixed(2)),
    updateMs: Number(updateMs.toFixed(2)),
    deleteMs: Number(deleteMs.toFixed(2)),
    insertRowsPerSecond: Number((rows.length / (insertMs / 1000)).toFixed(2)),
    updateRowsPerSecond: Number((rows.length / (updateMs / 1000)).toFixed(2)),
    deleteRowsPerSecond: Number((rows.length / (deleteMs / 1000)).toFixed(2)),
    walBytes: walBytes,
    walBytesPerChangedRow: Number((Number(walBytes) / (rows.length * 3)).toFixed(2)),
    note: "WAL delta is cluster-wide pg_stat_wal telemetry from an isolated CI database; interpret only alongside the paired before/after-index phase.",
  };
};

const explain = async (name, query) => {
  const rows = await prisma.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`);
  const root = rows[0]?.["QUERY PLAN"]?.[0];
  if (!root) throw new Error(`PostgreSQL returned no EXPLAIN plan for ${name}`);
  return {
    name,
    planningTimeMs: root["Planning Time"],
    executionTimeMs: root["Execution Time"],
    plan: root.Plan,
  };
};

try {
  await telemetryClient.connect();
  const parent = await prisma.category.create({
    data: { name: `Prisma8 benchmark ${suffix}`, slug: `p8-bench-parent-${suffix}`, sortOrder: 1 },
    select: { id: true, slug: true },
  });
  categoryIds.push(parent.id);
  cleanupCategoryIds.push(parent.id);
  const child = await prisma.category.create({
    data: { name: `Prisma8 benchmark child ${suffix}`, slug: `p8-bench-child-${suffix}`, parentId: parent.id, sortOrder: 1 },
    select: { id: true },
  });
  categoryIds.push(child.id);
  cleanupCategoryIds.push(child.id);
  const outside = await prisma.category.create({
    data: { name: `Prisma8 benchmark outside ${suffix}`, slug: `p8-bench-outside-${suffix}`, sortOrder: 2 },
    select: { id: true },
  });
  cleanupCategoryIds.push(outside.id);

  for (let offset = 0; offset < totalFixtures; offset += batchSize) {
    const length = Math.min(batchSize, totalFixtures - offset);
    const rows = Array.from({ length }, (_, index) => {
      const n = offset + index;
      const price = BigInt(100000 + (n % 900000));
      const hasDiscount = n % 4 !== 0;
      const discount = hasDiscount ? price - BigInt(1000 + (n % 70000)) : null;
      return {
        productCode: `${prefix}-${n}`,
        title: n % 10 === 0 ? `Needle-${suffix} Benchmark item ${n}` : `Benchmark item ${n} ${suffix}`,
        brand: n % 50 === 0 ? "Needle Brand" : (n % 2 ? "Persoona Bench Brand" : "Generic Bench Brand"),
        count: 10,
        price,
        discountedPrice: discount,
        categoryId: n % 5 === 0 ? (n % 2 ? child.id : parent.id) : outside.id,
        images: [],
      };
    });
    await prisma.product.createMany({ data: rows });
  }

  const scenarios = [
    { name: "category_page", filters: { categorySlug: parent.slug, page: 1, limit: 24 } },
    { name: "discounted_price_sort", filters: { categorySlug: parent.slug, discountedOnly: true, sortBy: "discountedPrice", sortOrder: "desc", page: 1, limit: 24 } },
    { name: "discount_percent_sort", filters: { categorySlug: parent.slug, discountedOnly: true, sortBy: "discountPercent", sortOrder: "desc", page: 1, limit: 24 } },
    { name: "title_search", filters: { categorySlug: parent.slug, search: `Needle-${suffix}`, searchField: "title", page: 1, limit: 24 } },
    { name: "brand_search", filters: { categorySlug: parent.slug, search: "Needle Brand", searchField: "brand", page: 1, limit: 24 } },
  ];

  for (const scenario of scenarios) {
    const [legacyResult, prisma8Result] = await Promise.all([
      legacy.getProducts(scenario.filters),
      pilot.getProductsWithPrisma8(scenario.filters),
    ]);
    assert.deepEqual(
      normalize(prisma8Result),
      normalize(legacyResult),
      `Prisma 8 result mismatch for benchmark scenario: ${scenario.name}`,
    );

    const compared = await measureCompared([
      ["legacy", () => legacy.getProducts(scenario.filters)],
      ["prisma8", () => pilot.getProductsWithPrisma8(scenario.filters)],
    ]);
    const legacyStats = compared.legacy;
    const prisma8Stats = compared.prisma8;
    timings.push({
      scenario: scenario.name,
      parity: "exact",
      legacy: legacyStats,
      prisma8: prisma8Stats,
      p50Speedup: Number((legacyStats.p50Ms / prisma8Stats.p50Ms).toFixed(2)),
      measurement: "interleaved-rotating-order",
    });
  }

  const searchTitle = `%Needle-${suffix}%`;
  const searchBrand = "%Needle Brand%";
  const queryPlans = await Promise.all([
    explain("category_page", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) ORDER BY p."id" ASC LIMIT 24`),
    explain("discounted_price_sort", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."discountedPrice" IS NOT NULL ORDER BY p."discountedPrice" DESC, p."id" ASC LIMIT 24`),
    explain("discount_percent_sort", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."discountedPrice" IS NOT NULL ORDER BY (p."price" - p."discountedPrice")::numeric / p."price" DESC, p."id" ASC LIMIT 24`),
    explain("title_search", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."title" ILIKE ${searchTitle} ORDER BY p."id" ASC LIMIT 24`),
    explain("brand_search", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."brand" ILIKE ${searchBrand} ORDER BY p."id" ASC LIMIT 24`),
  ]);
  const indexes = await prisma.$queryRaw`
    SELECT tablename, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public' AND tablename IN ('Product', 'Category')
    ORDER BY tablename, indexname
  `;

  const writeCostWithoutExperimentalIndexes = await measureIndexWriteCost("without_experimental_indexes", parent.id);

  // Experimental indexes are created only in the disposable benchmark database.
  await prisma.$executeRawUnsafe("CREATE EXTENSION IF NOT EXISTS pg_trgm");
  const benchmarkIndexes = [
    'CREATE INDEX "Product_p8bench_category_id_idx" ON "Product" ("categoryId", "id" ASC)',
    'CREATE INDEX "Product_p8bench_category_discounted_idx" ON "Product" ("categoryId", "discountedPrice" DESC, "id" ASC) WHERE "discountedPrice" IS NOT NULL',
    'CREATE INDEX "Product_p8bench_discount_percent_idx" ON "Product" ("categoryId", (((("price" - "discountedPrice")::numeric / "price"::numeric))) DESC, "id" ASC) WHERE "discountedPrice" IS NOT NULL',
    'CREATE INDEX "Product_p8bench_title_trgm_idx" ON "Product" USING GIN ("title" gin_trgm_ops)',
    'CREATE INDEX "Product_p8bench_brand_trgm_idx" ON "Product" USING GIN ("brand" gin_trgm_ops)',
  ];
  try {
    for (const statement of benchmarkIndexes) await prisma.$executeRawUnsafe(statement);
    await prisma.$executeRawUnsafe('ANALYZE "Product"');
  } catch (error) {
    for (const name of ["Product_p8bench_category_id_idx", "Product_p8bench_category_discounted_idx", "Product_p8bench_discount_percent_idx", "Product_p8bench_title_trgm_idx", "Product_p8bench_brand_trgm_idx"]) {
      await prisma.$executeRawUnsafe('DROP INDEX IF EXISTS "' + name + '"').catch(() => {});
    }
    throw error;
  }

  const writeCostWithExperimentalIndexes = await measureIndexWriteCost("with_experimental_indexes", parent.id);
  const experimentalIndexStorage = await prisma.$queryRaw`
    SELECT
      indexrelid::regclass::text AS index_name,
      pg_size_pretty(pg_relation_size(indexrelid)) AS size_pretty,
      pg_relation_size(indexrelid)::text AS size_bytes,
      idx_scan::text AS idx_scan,
      idx_tup_read::text AS idx_tup_read,
      idx_tup_fetch::text AS idx_tup_fetch
    FROM pg_stat_user_indexes
    WHERE schemaname = 'public'
      AND indexrelid::regclass::text IN (
        '"Product_p8bench_category_id_idx"',
        '"Product_p8bench_category_discounted_idx"',
        '"Product_p8bench_discount_percent_idx"',
        '"Product_p8bench_title_trgm_idx"',
        '"Product_p8bench_brand_trgm_idx"'
      )
    ORDER BY pg_relation_size(indexrelid) DESC
  `;
  const benchmarkRelationStorage = await prisma.$queryRaw`
    SELECT
      pg_size_pretty(pg_relation_size('"Product"'::regclass)) AS product_table_size_pretty,
      pg_relation_size('"Product"'::regclass)::text AS product_table_size_bytes,
      pg_size_pretty(pg_indexes_size('"Product"'::regclass)) AS all_product_indexes_size_pretty,
      pg_indexes_size('"Product"'::regclass)::text AS all_product_indexes_size_bytes
  `;

  const indexedQueryPlans = await Promise.all([
    explain("category_page", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) ORDER BY p."id" ASC LIMIT 24`),
    explain("discounted_price_sort", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."discountedPrice" IS NOT NULL ORDER BY p."discountedPrice" DESC, p."id" ASC LIMIT 24`),
    explain("discount_percent_sort", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."discountedPrice" IS NOT NULL ORDER BY (p."price" - p."discountedPrice")::numeric / p."price"::numeric DESC, p."id" ASC LIMIT 24`),
    explain("title_search", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."title" ILIKE ${searchTitle} ORDER BY p."id" ASC LIMIT 24`),
    explain("brand_search", Prisma.sql`SELECT p."id" FROM "Product" p WHERE p."categoryId" IN (${Prisma.join(categoryIds)}) AND p."brand" ILIKE ${searchBrand} ORDER BY p."id" ASC LIMIT 24`),
  ]);

  const indexedTimings = [];
  const categoryRelationTimings = [];
  for (const scenario of scenarios) {
    const engines = [
      ["legacy", () => legacy.getProducts(scenario.filters)],
      ["prisma8", () => pilot.getProductsWithPrisma8(scenario.filters)],
    ];
    if (["category_page", "title_search", "brand_search"].includes(scenario.name)) {
      const [expected, candidate] = await Promise.all([
        legacy.getProducts(scenario.filters),
        categoryRelation.getProductsWithCategoryRelation(scenario.filters),
      ]);
      assert.deepEqual(normalize(candidate), normalize(expected), `Category relation candidate parity: ${scenario.name}`);
      engines.push(["singleQueryCandidate", () => categoryRelation.getProductsWithCategoryRelation(scenario.filters)]);
    }
    const compared = await measureCompared(engines);
    const legacyStats = compared.legacy;
    const prisma8Stats = compared.prisma8;
    if (compared.singleQueryCandidate) {
      categoryRelationTimings.push({
        scenario: scenario.name,
        legacy: legacyStats,
        singleQueryCandidate: compared.singleQueryCandidate,
        p50Speedup: Number((legacyStats.p50Ms / compared.singleQueryCandidate.p50Ms).toFixed(2)),
        measurement: "interleaved-rotating-order",
      });
    }
    indexedTimings.push({
      scenario: scenario.name,
      legacy: legacyStats,
      prisma8: prisma8Stats,
      p50Speedup: Number((legacyStats.p50Ms / prisma8Stats.p50Ms).toFixed(2)),
      measurement: "interleaved-rotating-order",
    });
  }

  const concurrencyResults = [];
  const loadScenarios = scenarios.filter(({ name }) =>
    ["category_page", "discounted_price_sort", "title_search"].includes(name)
  );
  for (const concurrency of [1, 4, 8, 16, 32]) {
    for (const [scenarioIndex, scenario] of loadScenarios.entries()) {
      const engines = [
        ["prisma7", () => legacy.getProducts(scenario.filters)],
        ["prisma8", () => pilot.getProductsWithPrisma8(scenario.filters)],
        ["category_relation", () => categoryRelation.getProductsWithCategoryRelation(scenario.filters)],
      ];
      const engineOffset = (concurrency + scenarioIndex) % engines.length;
      const orderedEngines = engines.slice(engineOffset).concat(engines.slice(0, engineOffset));
      for (const [engine, query] of orderedEngines) {
        const samples = [];
        const startedAt = performance.now();
        const connectionTelemetry = await captureConnectionTelemetry(async () => {
          await Promise.all(Array.from({ length: concurrency }, async () => {
            for (let request = 0; request < 8; request += 1) {
              const start = performance.now();
              await query();
              samples.push(performance.now() - start);
            }
          }));
        });
        const elapsedMs = performance.now() - startedAt;
        concurrencyResults.push({
          scenario: scenario.name,
          engine,
          concurrency,
          requests: samples.length,
          throughputPerSecond: Number((samples.length / (elapsedMs / 1000)).toFixed(2)),
          latency: summarize(samples),
          connectionTelemetry,
        });
      }
    }
  }

  // Mixed read/write contention on benchmark-owned fixtures only.
  const mixedReadWriteResults = [];
  const mixedScenarios = scenarios.filter(({ name }) => ["category_page", "title_search"].includes(name));
  const mixedEngines = [
    ["prisma7", (filters) => legacy.getProducts(filters)],
    ["prisma8", (filters) => pilot.getProductsWithPrisma8(filters)],
    ["category_relation", (filters) => categoryRelation.getProductsWithCategoryRelation(filters)],
  ];
  for (const concurrency of [4, 8, 16]) {
    for (const scenario of mixedScenarios) {
      const offset = (concurrency + mixedScenarios.indexOf(scenario)) % mixedEngines.length;
      const orderedEngines = mixedEngines.slice(offset).concat(mixedEngines.slice(0, offset));
      for (const [engine, read] of orderedEngines) {
        const readSamples = [];
        const writeSamples = [];
        let writeSequence = 0;
        const startedAt = performance.now();
        const connectionTelemetry = await captureConnectionTelemetry(async () => {
          await Promise.all([
            ...Array.from({ length: concurrency }, async () => {
              for (let request = 0; request < 12; request += 1) {
                const start = performance.now();
                await read(scenario.filters);
                readSamples.push(performance.now() - start);
              }
            }),
            (async () => {
              for (let write = 0; write < 12; write += 1) {
                const start = performance.now();
                await prisma.product.update({
                  where: { productCode: `${prefix}-0` },
                  data: { description: `mixed-load-${writeSequence += 1}` },
                  select: { id: true },
                });
                writeSamples.push(performance.now() - start);
              }
            })(),
          ]);
        });
        const elapsedMs = performance.now() - startedAt;
        mixedReadWriteResults.push({
          scenario: scenario.name,
          engine,
          readConcurrency: concurrency,
          readRequests: readSamples.length,
          writeRequests: writeSamples.length,
          totalThroughputPerSecond: Number(((readSamples.length + writeSamples.length) / (elapsedMs / 1000)).toFixed(2)),
          elapsedMs: Number(elapsedMs.toFixed(2)),
          readLatency: summarize(readSamples),
          writeLatency: summarize(writeSamples),
          writeRatio: "1 writer / 12 writes per run",
          connectionTelemetry,
        });
      }
    }
  }

  console.log(JSON.stringify({
    benchmark: "persoona-prisma7-vs-prisma8-product-read",
    database: "persoona_benchmark",
    fixtures: totalFixtures,
    warmups,
    iterations,
    generatedAt: new Date().toISOString(),
    timings,
    queryPlans,
    indexedQueryPlans,
    indexedTimings,
    categoryRelationTimings,
    concurrencyResults,
    mixedReadWriteResults,
    indexes,
    experimentalIndexes: benchmarkIndexes,
    writeAmplification: { withoutExperimentalIndexes: writeCostWithoutExperimentalIndexes, withExperimentalIndexes: writeCostWithExperimentalIndexes },
    experimentalIndexStorage,
    benchmarkRelationStorage,
    note: "Run on the same host and database settings; compare repeated runs. Timing comparisons use interleaved calls with rotating engine order to reduce cache/order bias. This includes isolated mixed read/write contention against benchmark-owned fixtures only; it is a local benchmark, not a production performance claim.",
  }, null, 2));
} finally {
  for (const name of ["Product_p8bench_category_id_idx", "Product_p8bench_category_discounted_idx", "Product_p8bench_discount_percent_idx", "Product_p8bench_title_trgm_idx", "Product_p8bench_brand_trgm_idx"]) {
    await prisma.$executeRawUnsafe('DROP INDEX IF EXISTS "' + name + '"' ).catch(() => {});
  }
  await prisma.product.deleteMany({ where: { productCode: { startsWith: prefix } } });
  for (const categoryId of cleanupCategoryIds.reverse()) {
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }
  await Promise.all([db.close(), prisma.$disconnect(), telemetryClient.end().catch(() => {})]);
}
