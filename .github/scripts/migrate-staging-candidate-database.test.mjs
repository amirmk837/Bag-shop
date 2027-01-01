import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import {
  reconcileMigrationHistory,
  planStagingMigration,
  readMigrationFiles,
  TARGET_MIGRATION_SQL,
  TARGET_MIGRATIONS,
  BASE_TARGET_MIGRATIONS,
  REFUNDED_STATUS_MIGRATION,
  EXPECTED_PRE_APPLIED_MIGRATIONS,
  EXPECTED_NEW_PENDING_MIGRATIONS,
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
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

const baseMigrations = new Map(
  Array.from(
    { length: EXPECTED_PRE_MIGRATION_COUNT - EXPECTED_PRE_APPLIED_MIGRATIONS.length },
    (_, index) => {
      const name = "20260101000000_migration_" + String(index + 1).padStart(3, "0");
      return [name, (index + 1).toString(16).padStart(64, "0")];
    },
  ),
);
for (const name of BASE_TARGET_MIGRATIONS) {
  baseMigrations.set(name, (baseMigrations.size + 1).toString(16).padStart(64, "0"));
}
const refundedMigrations = new Map(baseMigrations);
refundedMigrations.set(REFUNDED_STATUS_MIGRATION, "f".repeat(64));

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

test("Staging migrator pins all three baseline migrations and the exact PR96 REFUNDED migration SQL", () => {
  assert.deepEqual(TARGET_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
    "20270101134500_add_refunded_checkout_attempt_status",
  ]);
  assert.deepEqual(BASE_TARGET_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.equal(REFUNDED_STATUS_MIGRATION, "20270101134500_add_refunded_checkout_attempt_status");
  assert.deepEqual(EXPECTED_PRE_APPLIED_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
  ]);
  assert.deepEqual(EXPECTED_NEW_PENDING_MIGRATIONS, [
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.equal(EXPECTED_PRE_MIGRATION_COUNT, 62);
  assert.equal(EXPECTED_POST_MIGRATION_COUNT, 64);
  assert.equal(EXPECTED_REFUNDED_MIGRATION_COUNT, 65);
  assert.equal(baseMigrations.size, 64);
  assert.equal(refundedMigrations.size, 65);

  const migrationRoot = path.resolve(root, "back-end/prisma/migrations");
  for (const [name, sql] of TARGET_MIGRATION_SQL) {
    if (name === REFUNDED_STATUS_MIGRATION) {
      assert.equal(
        sql,
        'ALTER TYPE "CheckoutPaymentAttemptStatus" ADD VALUE \'REFUNDED\';\n',
      );
      continue;
    }
    const actual = fs.readFileSync(path.join(migrationRoot, name, "migration.sql"), "utf8");
    assert.equal(actual, sql, name + " must exactly match its reviewed SQL snapshot");
  }
});

test("Staging inventory accepts the unchanged main release and the exact additional PR96 migration only", () => {
  const actual = readMigrationFiles(path.resolve(root, "back-end"));
  assert.equal(actual.size, EXPECTED_POST_MIGRATION_COUNT);
  assert.equal(actual.has(REFUNDED_STATUS_MIGRATION), false);
  assert.ok(BASE_TARGET_MIGRATIONS.every((name) => actual.has(name)));
  assert.equal(
    TARGET_MIGRATION_SQL.get(REFUNDED_STATUS_MIGRATION),
    'ALTER TYPE "CheckoutPaymentAttemptStatus" ADD VALUE \'REFUNDED\';\n',
  );
});

test("Staging inventory accepts the exact 65-file PR96 migration set and rejects no pinned SQL changes", () => {
  const temporaryBackend = fs.mkdtempSync(
    path.join(os.tmpdir(), "persoona-staging-migrations-test-"),
  );
  try {
    const sourceMigrations = path.resolve(root, "back-end/prisma/migrations");
    const targetMigrations = path.join(temporaryBackend, "prisma", "migrations");
    fs.cpSync(sourceMigrations, targetMigrations, { recursive: true });

    const refundDirectory = path.join(targetMigrations, REFUNDED_STATUS_MIGRATION);
    fs.mkdirSync(refundDirectory);
    fs.writeFileSync(
      path.join(refundDirectory, "migration.sql"),
      TARGET_MIGRATION_SQL.get(REFUNDED_STATUS_MIGRATION),
      { flag: "wx" },
    );

    const accepted = readMigrationFiles(temporaryBackend);
    assert.equal(accepted.size, EXPECTED_REFUNDED_MIGRATION_COUNT);
    assert.ok(accepted.has(REFUNDED_STATUS_MIGRATION));

    fs.writeFileSync(
      path.join(refundDirectory, "migration.sql"),
      "ALTER TYPE \"CheckoutPaymentAttemptStatus\" ADD VALUE 'UNREVIEWED';\n",
    );
    assert.throws(
      () => readMigrationFiles(temporaryBackend),
      /exact reviewed additive SQL snapshot/,
    );
  } finally {
    fs.rmSync(temporaryBackend, { recursive: true, force: true });
  }
});

test("Staging preflight accepts the exact 62-migration baseline with two approved migrations pending", () => {
  const result = reconcileMigrationHistory(
    baseMigrations,
    rowsFor(baseMigrations, EXPECTED_NEW_PENDING_MIGRATIONS),
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_PRE_MIGRATION_COUNT);
  assert.deepEqual(result.pending, EXPECTED_NEW_PENDING_MIGRATIONS);
  assert.ok(EXPECTED_PRE_APPLIED_MIGRATIONS.every((name) => !result.pending.includes(name)));
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.duplicate, []);
  assert.deepEqual(result.databaseOnly, []);
  assert.deepEqual(result.mismatched, []);
  assert.equal(
    planStagingMigration(result, true, false, EXPECTED_POST_MIGRATION_COUNT),
    "APPLY_TWO_REVIEWED_MIGRATIONS",
  );
});

test("PR96 preflight accepts only the exact 64-to-65 REFUNDED migration transition", () => {
  const result = reconcileMigrationHistory(
    refundedMigrations,
    rowsFor(refundedMigrations, [REFUNDED_STATUS_MIGRATION]),
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_POST_MIGRATION_COUNT);
  assert.deepEqual(result.pending, [REFUNDED_STATUS_MIGRATION]);
  assert.equal(
    planStagingMigration(result, true, false, EXPECTED_REFUNDED_MIGRATION_COUNT),
    "APPLY_REFUNDED_ENUM_MIGRATION",
  );

  const applied = reconcileMigrationHistory(refundedMigrations, rowsFor(refundedMigrations));
  assert.equal(applied.appliedCount, EXPECTED_REFUNDED_MIGRATION_COUNT);
  assert.deepEqual(applied.pending, []);
  assert.equal(
    planStagingMigration(applied, true, true, EXPECTED_REFUNDED_MIGRATION_COUNT),
    "VERIFY_ALREADY_MIGRATED",
  );
});

test("post-deploy 64- and 65-migration Staging histories must be complete and checksum-identical", () => {
  const base = reconcileMigrationHistory(baseMigrations, rowsFor(baseMigrations));
  assert.equal(base.ok, true);
  assert.equal(base.appliedCount, EXPECTED_POST_MIGRATION_COUNT);
  assert.deepEqual(base.pending, []);
  assert.equal(
    planStagingMigration(base, true, false, EXPECTED_POST_MIGRATION_COUNT),
    "VERIFY_ALREADY_MIGRATED",
  );

  const refunded = reconcileMigrationHistory(refundedMigrations, rowsFor(refundedMigrations));
  assert.equal(refunded.ok, true);
  assert.equal(refunded.appliedCount, EXPECTED_REFUNDED_MIGRATION_COUNT);
  assert.deepEqual(refunded.pending, []);
  assert.equal(
    planStagingMigration(refunded, true, true, EXPECTED_REFUNDED_MIGRATION_COUNT),
    "VERIFY_ALREADY_MIGRATED",
  );
});

test("preflight rejects missing baseline migrations, unknown names, checksum mismatches, duplicates and unfinished rows", () => {
  const missingAuditRows = rowsFor(
    baseMigrations,
    [...EXPECTED_PRE_APPLIED_MIGRATIONS, ...EXPECTED_NEW_PENDING_MIGRATIONS],
  );
  const missingAudit = reconcileMigrationHistory(baseMigrations, missingAuditRows);
  assert.equal(missingAudit.appliedCount, EXPECTED_PRE_MIGRATION_COUNT - 1);
  assert.notDeepEqual(missingAudit.pending, EXPECTED_NEW_PENDING_MIGRATIONS);
  assert.throws(
    () => planStagingMigration(missingAudit, true, false, EXPECTED_POST_MIGRATION_COUNT),
    /exact checksum-matched baseline/,
  );

  const mismatchRows = rowsFor(baseMigrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  mismatchRows[0] = { ...mismatchRows[0], checksum: "0".repeat(64) };
  const mismatch = reconcileMigrationHistory(baseMigrations, mismatchRows);
  assert.ok(mismatch.mismatched.length);

  const unknownRows = rowsFor(baseMigrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  unknownRows.push({
    migration_name: "20261228000000_unknown_database_migration",
    checksum: "a".repeat(64),
    finished_at: new Date(),
    rolled_back_at: null,
  });
  assert.deepEqual(
    reconcileMigrationHistory(baseMigrations, unknownRows).databaseOnly,
    ["20261228000000_unknown_database_migration"],
  );

  const unfinishedRows = rowsFor(baseMigrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  unfinishedRows.push({
    migration_name: "20261228000001_unfinished_migration",
    checksum: "b".repeat(64),
    finished_at: null,
    rolled_back_at: null,
  });
  assert.deepEqual(
    reconcileMigrationHistory(baseMigrations, unfinishedRows).failed,
    ["20261228000001_unfinished_migration"],
  );

  const duplicateRows = rowsFor(baseMigrations, EXPECTED_NEW_PENDING_MIGRATIONS);
  duplicateRows.push({ ...duplicateRows[0] });
  assert.ok(reconcileMigrationHistory(baseMigrations, duplicateRows).duplicate.length);
});

test("migration planner rejects partial histories and inconsistent PostgreSQL enum states", () => {
  const partialRows = rowsFor(baseMigrations, [EXPECTED_NEW_PENDING_MIGRATIONS[1]]);
  const partial = reconcileMigrationHistory(baseMigrations, partialRows);
  assert.throws(
    () => planStagingMigration(partial, true, false, EXPECTED_POST_MIGRATION_COUNT),
    /exact checksum-matched baseline/,
  );

  const clean64 = reconcileMigrationHistory(baseMigrations, rowsFor(baseMigrations));
  assert.throws(
    () => planStagingMigration(clean64, false, false, EXPECTED_POST_MIGRATION_COUNT),
    /checksum-clean history/,
  );
  assert.throws(
    () => planStagingMigration(clean64, true, true, EXPECTED_POST_MIGRATION_COUNT),
    /REFUNDED enum value/,
  );

  const pending65 = reconcileMigrationHistory(
    refundedMigrations,
    rowsFor(refundedMigrations, [REFUNDED_STATUS_MIGRATION]),
  );
  assert.throws(
    () => planStagingMigration(pending65, true, true, EXPECTED_REFUNDED_MIGRATION_COUNT),
    /exact checksum-matched baseline/,
  );
  const applied65 = reconcileMigrationHistory(refundedMigrations, rowsFor(refundedMigrations));
  assert.throws(
    () => planStagingMigration(applied65, true, false, EXPECTED_REFUNDED_MIGRATION_COUNT),
    /exact checksum-matched baseline/,
  );
  assert.throws(
    () => planStagingMigration(clean64, true, false, 63),
    /exact checksum-matched baseline/,
  );
});

test("Staging migrator is pinned to the Staging service, independent DB identity, recent backup and Prisma migrate deploy", () => {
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
    "20270101134500_add_refunded_checkout_attempt_status",
    "EXPECTED_PRE_MIGRATION_COUNT = 62",
    "EXPECTED_POST_MIGRATION_COUNT = 64",
    "EXPECTED_REFUNDED_MIGRATION_COUNT = 65",
    "EXPECTED_PRE_APPLIED_MIGRATIONS",
    "EXPECTED_NEW_PENDING_MIGRATIONS",
    "refundedStatusEnumValuePresent",
    "planStagingMigration(",
    "APPLY_REFUNDED_ENUM_MIGRATION",
    "VERIFY_ALREADY_MIGRATED",
    "parseStagingDatabaseUrl",
    "host: identityPins.host",
    "roleName: identityPins.role",
    "verifyRecentBackup(backupPath, expectedCommit)",
    '["migrate", "deploy", "--schema", "prisma/schema.prisma"]',
    "transaction_read_only",
    "serviceAfter.pid !== serviceBefore.pid",
    "serviceAfter.processCwd !== serviceBefore.processCwd",
    "after.refundedStatusEnumValuePresent !== expectsRefundedStatus",
  ];
  for (const fragment of required) {
    assert.ok(script.includes(fragment), "Missing pinned Staging migration guard: " + fragment);
  }
  for (const forbidden of [
    "prisma db push", "migrate reset", "DROP DATABASE", "DROP TYPE",
    "/var/www/persoona/", "persoona-api.service",
    "systemctl restart", "systemctl reload", "nginx -s reload",
  ]) {
    assert.equal(script.includes(forbidden), false, "Forbidden Staging migration behavior present: " + forbidden);
  }
});

test("legacy Staging Candidate migration path remains separately marker-gated", () => {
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
    assert.ok(workflow.includes(required), "Missing guarded legacy Staging migration workflow element: " + required);
  }
  assert.ok(
    workflow.indexOf("refresh-staging-candidate-backend.sh") <
    workflow.indexOf('node "$tmp/migrate-staging-candidate-database.mjs"'),
    "Legacy Candidate source must be synchronized before the migration runner executes."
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
