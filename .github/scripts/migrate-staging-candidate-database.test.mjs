import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  reconcileMigrationHistory,
  planStagingMigration,
  TARGET_MIGRATION_SQL,
  TARGET_MIGRATIONS,
  EXPECTED_PRE_APPLIED_MIGRATIONS,
  EXPECTED_NEW_PENDING_MIGRATIONS,
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";

const root = process.cwd();
const script = fs.readFileSync(
  path.resolve(root, ".github/scripts/migrate-staging-candidate-database.mjs"),
  "utf8",
);
const workflow = fs.readFileSync(
  path.resolve(root, ".github/workflows/staging-runtime-diagnostics.yml"),
  "utf8",
);

const migrations = new Map(
  Array.from({ length: EXPECTED_PRE_MIGRATION_COUNT - EXPECTED_PRE_APPLIED_MIGRATIONS.length }, (_, index) => {
    const name = "20260101000000_migration_" + String(index + 1).padStart(3, "0");
    return [name, (index + 1).toString(16).padStart(64, "0")];
  }),
);
for (const name of TARGET_MIGRATIONS) {
  migrations.set(name, (migrations.size + 1).toString(16).padStart(64, "0"));
}

const rowsFor = (map, excluded = []) => [...map.entries()]
  .filter(([name]) => !excluded.includes(name))
  .map(([migration_name, checksum]) => ({
    migration_name,
    checksum,
    finished_at: new Date("2026-12-01T00:00:00.000Z"),
    rolled_back_at: null,
  }));

test("Staging migration evidence is read through no-follow private file descriptors", () => {
  assert.match(script, /assertPrivateDirectory, hashPrivateRegularFile, readPrivateRegularFile/);
  assert.match(script, /readPrivateRegularFile\(file/);
  assert.match(script, /readPrivateRegularFile\(manifestPath/);
  assert.match(script, /hashPrivateRegularFile\(path\.join\(resolved, "staging-database\.dump"\)/);
  assert.match(script, /expectedSize: dumpEntry\.bytes/);
  assert.doesNotMatch(script, /fs\.lstatSync\(manifestPath\)/);
  assert.doesNotMatch(script, /fs\.readFileSync\(manifestPath/);
});

test("Staging migration runner pins three SQL snapshots: one already applied and two new pending additive migrations", () => {
  assert.deepEqual(TARGET_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.deepEqual(EXPECTED_PRE_APPLIED_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
  ]);
  assert.deepEqual(EXPECTED_NEW_PENDING_MIGRATIONS, [
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.equal(EXPECTED_PRE_MIGRATION_COUNT, 62);
  assert.equal(EXPECTED_POST_MIGRATION_COUNT, 64);
  assert.equal(migrations.size, 64);

  const migrationRoot = path.resolve(root, "back-end/prisma/migrations");
  for (const [name, sql] of TARGET_MIGRATION_SQL) {
    const actual = fs.readFileSync(path.join(migrationRoot, name, "migration.sql"), "utf8");
    assert.equal(actual, sql, name + " must exactly match its reviewed SQL snapshot");
  }
});

test("Staging preflight accepts 62 matching applied migrations and exactly the two new migrations pending", () => {
  const result = reconcileMigrationHistory(
    migrations,
    rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS),
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_PRE_MIGRATION_COUNT);
  assert.deepEqual(result.pending, EXPECTED_NEW_PENDING_MIGRATIONS);
  assert.ok(EXPECTED_PRE_APPLIED_MIGRATIONS.every((name) => !result.pending.includes(name)));
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.duplicate, []);
  assert.deepEqual(result.databaseOnly, []);
  assert.deepEqual(result.mismatched, []);
});

test("Staging preflight rejects a missing previously applied audit-enum migration", () => {
  const result = reconcileMigrationHistory(
    migrations,
    rowsFor(migrations, [...EXPECTED_PRE_APPLIED_MIGRATIONS, ...EXPECTED_NEW_PENDING_MIGRATIONS]),
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_PRE_MIGRATION_COUNT - 1);
  assert.deepEqual(result.pending, [
    ...EXPECTED_PRE_APPLIED_MIGRATIONS,
    ...EXPECTED_NEW_PENDING_MIGRATIONS,
  ].sort());
  assert.notDeepEqual(result.pending, EXPECTED_NEW_PENDING_MIGRATIONS);
});

test("post-deploy Staging history must be complete and checksum-identical", () => {
  const result = reconcileMigrationHistory(migrations, rowsFor(migrations));
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_POST_MIGRATION_COUNT);
  assert.deepEqual(result.pending, []);
});

test("preflight rejects a fourth pending migration, unknown migration, checksum mismatch, duplicate or unfinished row", () => {
  const fourthName = "20261229140000_unreviewed_migration";
  const withFourth = new Map(migrations);
  withFourth.set(fourthName, "f".repeat(64));
  let result = reconcileMigrationHistory(
    withFourth,
    rowsFor(withFourth, [...EXPECTED_NEW_PENDING_MIGRATIONS, fourthName]),
  );
  assert.deepEqual(result.pending, [...EXPECTED_NEW_PENDING_MIGRATIONS, fourthName].sort());

  const mismatchRows = rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  mismatchRows[0] = { ...mismatchRows[0], checksum: "0".repeat(64) };
  result = reconcileMigrationHistory(migrations, mismatchRows);
  assert.ok(result.mismatched.length);

  const unknownRows = rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  unknownRows.push({
    migration_name: "20261228000000_unknown_database_migration",
    checksum: "a".repeat(64),
    finished_at: new Date(),
    rolled_back_at: null,
  });
  result = reconcileMigrationHistory(migrations, unknownRows);
  assert.deepEqual(result.databaseOnly, ["20261228000000_unknown_database_migration"]);

  const unfinishedRows = rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  unfinishedRows.push({
    migration_name: "20261228000001_unfinished_migration",
    checksum: "b".repeat(64),
    finished_at: null,
    rolled_back_at: null,
  });
  result = reconcileMigrationHistory(migrations, unfinishedRows);
  assert.deepEqual(result.failed, ["20261228000001_unfinished_migration"]);

  const duplicateRows = rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  duplicateRows.push({ ...duplicateRows[0] });
  result = reconcileMigrationHistory(migrations, duplicateRows);
  assert.ok(result.duplicate.length);
});


test("migration planner supports exact 62-plus-two baseline and exact already-applied 64-of-64 state", () => {
  const pendingHistory = reconcileMigrationHistory(
    migrations,
    rowsFor(migrations, EXPECTED_NEW_PENDING_MIGRATIONS),
  );
  assert.equal(planStagingMigration(pendingHistory, true), "APPLY_TWO_REVIEWED_MIGRATIONS");

  const appliedHistory = reconcileMigrationHistory(migrations, rowsFor(migrations));
  assert.equal(appliedHistory.appliedCount, EXPECTED_POST_MIGRATION_COUNT);
  assert.deepEqual(appliedHistory.pending, []);
  assert.equal(planStagingMigration(appliedHistory, true), "VERIFY_ALREADY_MIGRATED");
});

test("migration planner rejects partial, unknown, mismatched, failed or enum-incomplete histories", () => {
  const partialRows = rowsFor(migrations, [EXPECTED_NEW_PENDING_MIGRATIONS[1]]);
  const partial = reconcileMigrationHistory(migrations, partialRows);
  assert.throws(() => planStagingMigration(partial, true), /neither the exact 62-migration baseline nor the exact checksum-matched 64-migration release state/);

  const unknownRows = rowsFor(migrations);
  unknownRows.push({
    migration_name: "20261230150000_unknown_database_migration",
    checksum: "a".repeat(64),
    finished_at: new Date(),
    rolled_back_at: null,
  });
  const unknown = reconcileMigrationHistory(migrations, unknownRows);
  assert.throws(() => planStagingMigration(unknown, true), /checksum-clean history/);

  const mismatchRows = rowsFor(migrations);
  mismatchRows[0] = { ...mismatchRows[0], checksum: "0".repeat(64) };
  const mismatch = reconcileMigrationHistory(migrations, mismatchRows);
  assert.throws(() => planStagingMigration(mismatch, true), /checksum-clean history/);

  const clean = reconcileMigrationHistory(migrations, rowsFor(migrations));
  assert.throws(() => planStagingMigration(clean, false), /checksum-clean history/);
});

test("Staging migration runner is pinned to Staging, the deploy role, a fresh backup and additive Prisma deploy", () => {
  const required = [
    'SERVICE = "persoona-staging-api.service"',
    'EXPECTED_DATABASE = "persoona_staging"',
    'PRODUCTION_ROLE = "persoona_app"',
    "resolveStagingReleaseContext",
    "validateActiveStagingApiLocation",
    "PERSOONA_STAGING_RELEASE_ROOT",
    "release.releaseSha !== expectedCommit",
    "readMigrationFiles(release.backendRoot)",
    "TARGET_MIGRATION_SQL = new Map",
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
    "EXPECTED_PRE_MIGRATION_COUNT = 62",
    "EXPECTED_PRE_APPLIED_MIGRATIONS",
    "EXPECTED_NEW_PENDING_MIGRATIONS",
    "before.enumValuePresent !== true",
    "EXPECTED_POST_MIGRATION_COUNT = 64",
    "planStagingMigration(before.history, before.enumValuePresent)",
    "VERIFY_ALREADY_MIGRATED",
    "STAGING_MIGRATION_ACTION=SKIP; exact 64/64 release migration history is already applied.",
    "parseStagingDatabaseUrl",
    "host: identityPins.host",
    "roleName: identityPins.role",
    "verifyRecentBackup(backupPath, expectedCommit)",
    '["migrate", "deploy", "--schema", "prisma/schema.prisma"]',
    "transaction_read_only",
    "serviceAfter.pid !== serviceBefore.pid",
    "serviceAfter.processCwd !== serviceBefore.processCwd",
    "64/64 immutable-release migrations applied with matching checksums",
  ];
  for (const fragment of required) {
    assert.ok(script.includes(fragment), "Missing pinned Staging migration guard: " + fragment);
  }
  assert.ok(
    script.indexOf('if (migrationPlan === "APPLY_TWO_REVIEWED_MIGRATIONS")') <
    script.indexOf("runPrismaMigration(serviceEnvironment.DATABASE_URL, release.backendRoot)"),
    "Prisma deploy must execute only in the exact 62-plus-two pending state."
  );
  for (const forbidden of [
    "prisma db push", "migrate reset", "DROP DATABASE", "DROP TYPE",
    "forceOverride", "/var/www/persoona/", "persoona-api.service",
    "systemctl restart", "systemctl reload", "nginx -s reload",
  ]) {
    assert.equal(script.includes(forbidden), false, "Forbidden Staging migration behavior present: " + forbidden);
  }
});

test("exact migration marker refreshes the inactive Candidate first, backs up, migrates, then re-inspects", () => {
  for (const required of [
    "STAGING_MIGRATION_TRIGGER:",
    "RUN-STAGING-CANDIDATE-MIGRATION",
    "migrate-staging-candidate-database.mjs",
    "backup-staging-data.mjs",
    "verify-staging-backup.mjs",
    "export STAGING_BACKUP_SOURCE_SHA=",
    "Exact Staging migration marker confirmed",
    "CANDIDATE_BACKEND_REFRESH_TRIGGER",
  ]) {
    assert.ok(workflow.includes(required), "Missing guarded migration workflow element: " + required);
  }
  assert.ok(
    workflow.indexOf("refresh-staging-candidate-backend.sh") <
    workflow.indexOf('node "$tmp/migrate-staging-candidate-database.mjs"'),
    "Candidate source must be synchronized before the migration runner executes."
  );
  assert.ok(
    workflow.indexOf('node "$tmp/backup-staging-data.mjs"') <
    workflow.indexOf('node "$tmp/migrate-staging-candidate-database.mjs"'),
    "A fresh verified Staging backup must precede migrate deploy."
  );
  assert.ok(
    workflow.indexOf("migrate-staging-candidate-database.mjs") <
    workflow.indexOf("<<'REMOTE_DIAGNOSTICS'"),
    "Read-only exact-head diagnostics must validate the database after migration."
  );
});
