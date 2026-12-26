import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

const repetitions = Number(process.env.BENCH_REPETITIONS || 3);
const files = Array.from({ length: repetitions }, (_, index) =>
  `prisma8-product-benchmark-run-${index + 1}.json`
);
const runs = await Promise.all(files.map(async (file) => {
  const parsed = JSON.parse(await readFile(file, "utf8"));
  assert.equal(parsed.fixtures, 200000, `${file}: expected 200000 fixtures`);
  assert.equal(parsed.timings?.length, 5, `${file}: expected five baseline scenarios`);
  assert.equal(parsed.indexedTimings?.length, 5, `${file}: expected five indexed scenarios`);
  assert.equal(parsed.concurrencyResults?.length, 45, `${file}: expected 45 concurrency profiles`);
  assert.equal(parsed.mixedReadWriteResults?.length, 18, `${file}: expected 18 mixed-load profiles`);
  assert.equal(parsed.categoryRelationTimings?.length, 3, `${file}: expected three category relation candidates`);
  assert.equal(parsed.queryPlans?.length, 5, `${file}: expected five baseline query plans`);
  assert.equal(parsed.indexedQueryPlans?.length, 5, `${file}: expected five indexed query plans`);
  assert.equal(parsed.experimentalIndexStorage?.length, 5, `${file}: expected five experimental index storage records`);
  assert.ok(parsed.timings.every((row) => row.parity === "exact"), `${file}: response parity failed`);
  assert.ok(parsed.concurrencyResults.every((row) => row.requests === row.concurrency * 8), `${file}: concurrency request count mismatch`);
  assert.ok(parsed.mixedReadWriteResults.every((row) => row.writeRequests === 12), `${file}: mixed write request count mismatch`);
  return parsed;
}));

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const range = (values) => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  return {
    min: Number(low.toFixed(2)),
    max: Number(high.toFixed(2)),
    spreadPctOfMedian: median(values) === 0 ? null : Number(((high - low) / median(values) * 100).toFixed(2)),
  };
};
const aggregate = (rows, keyFields, metricFields) => {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFields.map((field) => row[field]).join("|");
    if (!groups.has(key)) groups.set(key, { dimensions: Object.fromEntries(keyFields.map((field) => [field, row[field]])), values: Object.fromEntries(metricFields.map((field) => [field, []])) });
    for (const field of metricFields) {
      const value = field.split(".").reduce((value, part) => value?.[part], row);
      if (Number.isFinite(Number(value))) groups.get(key).values[field].push(Number(value));
    }
  }
  return [...groups.values()].map(({ dimensions, values }) => ({
    ...dimensions,
    ...Object.fromEntries(Object.entries(values).map(([field, samples]) => [field, {
      median: Number(median(samples).toFixed(2)),
      ...range(samples),
      repetitions: samples.length,
    }])),
  }));
};

const flatten = (field) => runs.flatMap((run, repetition) =>
  (run[field] || []).map((row) => ({ ...row, repetition: repetition + 1 }))
);
const baseline = flatten("timings").flatMap((row) => [
  { scenario: row.scenario, engine: "prisma7", p50Ms: row.legacy.p50Ms, p95Ms: row.legacy.p95Ms, repetition: row.repetition },
  { scenario: row.scenario, engine: "prisma8", p50Ms: row.prisma8.p50Ms, p95Ms: row.prisma8.p95Ms, repetition: row.repetition },
]);
const indexed = flatten("indexedTimings").flatMap((row) => [
  { scenario: row.scenario, engine: "prisma7", p50Ms: row.legacy.p50Ms, p95Ms: row.legacy.p95Ms, repetition: row.repetition },
  { scenario: row.scenario, engine: "prisma8", p50Ms: row.prisma8.p50Ms, p95Ms: row.prisma8.p95Ms, repetition: row.repetition },
]);
const concurrency = flatten("concurrencyResults");
const mixed = flatten("mixedReadWriteResults");
const categoryRelation = flatten("categoryRelationTimings").flatMap((row) => [
  { scenario: row.scenario, engine: "prisma7", p50Ms: row.legacy.p50Ms, p95Ms: row.legacy.p95Ms, repetition: row.repetition },
  { scenario: row.scenario, engine: "singleQueryCandidate", p50Ms: row.singleQueryCandidate.p50Ms, p95Ms: row.singleQueryCandidate.p95Ms, repetition: row.repetition },
]);
const plans = runs.flatMap((run, repetition) => [
  ...run.queryPlans.map((row) => ({ ...row, phase: "baseline", repetition: repetition + 1 })),
  ...run.indexedQueryPlans.map((row) => ({ ...row, phase: "with_experimental_indexes", repetition: repetition + 1 })),
]);
const indexStorage = runs.flatMap((run, repetition) => run.experimentalIndexStorage.map((row) => ({
  ...row,
  repetition: repetition + 1,
  sizeBytes: Number(row.size_bytes),
  scans: Number(row.idx_scan),
  tuplesRead: Number(row.idx_tup_read),
  tuplesFetched: Number(row.idx_tup_fetch),
})));
const writes = runs.flatMap((run, repetition) => [
  { phase: "without_experimental_indexes", repetition: repetition + 1, ...run.writeAmplification.withoutExperimentalIndexes },
  { phase: "with_experimental_indexes", repetition: repetition + 1, ...run.writeAmplification.withExperimentalIndexes },
]);

const report = {
  benchmark: "persoona-prisma7-vs-prisma8-repeated-comparison",
  repetitions: runs.length,
  fixturesPerRepetition: 200000,
  generatedAt: new Date().toISOString(),
  responseParity: "exact in all baseline scenarios and repetitions",
  baselineReadLatency: aggregate(baseline, ["scenario", "engine"], ["p50Ms", "p95Ms"]),
  indexedReadLatency: aggregate(indexed, ["scenario", "engine"], ["p50Ms", "p95Ms"]),
  categoryRelationCandidateLatency: aggregate(categoryRelation, ["scenario", "engine"], ["p50Ms", "p95Ms"]),
  queryPlanExecution: aggregate(plans, ["phase", "name"], ["planningTimeMs", "executionTimeMs"]),
  experimentalIndexFootprint: aggregate(indexStorage, ["index_name"], ["sizeBytes", "scans", "tuplesRead", "tuplesFetched"]),
  readConcurrency: aggregate(concurrency, ["scenario", "engine", "concurrency"], ["latency.p50Ms", "latency.p95Ms", "throughputPerSecond", "connectionTelemetry.totalSessions.peak", "connectionTelemetry.databaseWaitSessions.peak", "connectionTelemetry.lockWaitSessions.peak"]),
  mixedReadWrite: aggregate(mixed, ["scenario", "engine", "readConcurrency"], ["readLatency.p50Ms", "readLatency.p95Ms", "writeLatency.p50Ms", "writeLatency.p95Ms", "totalThroughputPerSecond"]),
  writeAmplification: aggregate(writes, ["phase"], ["insertMs", "updateMs", "deleteMs", "walBytesPerChangedRow"]),
  productRelationStorage: runs.map((run, repetition) => ({ repetition: repetition + 1, ...run.benchmarkRelationStorage[0] })),
  walBytesByRepetition: writes.map(({ phase, repetition, walBytes }) => ({ phase, repetition, walBytes: String(walBytes) })),
  interpretation: [
    "Each value is the median across independent full benchmark repetitions; min/max and spread are shown to expose run-to-run variance.",
    "Do not compare absolute latency across different CI hosts or infer production SLOs from synthetic data.",
    "PostgreSQL session telemetry does not measure requests queued inside the application connection pool.",
    "Reject index candidates whose read gains are not repeatable or are outweighed by write latency, WAL, or storage costs.",
    "Prisma 8 adoption requires route-level compatibility, operational validation, and explicit approval; this report alone is not an approval."
  ]
};
await writeFile("prisma8-product-benchmark-aggregate.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  repetitions: report.repetitions,
  baselineRows: report.baselineReadLatency.length,
  indexedRows: report.indexedReadLatency.length,
  queryPlanRows: report.queryPlanExecution.length,
  indexFootprintRows: report.experimentalIndexFootprint.length,
  concurrencyRows: report.readConcurrency.length,
  mixedRows: report.mixedReadWrite.length,
  writeRows: report.writeAmplification.length,
  output: "prisma8-product-benchmark-aggregate.json"
}, null, 2));
