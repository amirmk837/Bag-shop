import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  reconcileMigrationHistory,
  TARGET_MIGRATION_SQL,
  TARGET_MIGRATIONS,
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
  Array.from({ length: EXPECTED_PRE_MIGRATION_COUNT }, (_, index) => {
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

test("Staging migration runner pins the exact three reviewed pending additive migrations", () => {
  assert.deepEqual(TARGET_MIGRATIONS, [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.equal(EXPECTED_PRE_MIGRATION_COUNT, 61);
  assert.equal(EXPECTED_POST_MIGRATION_COUNT, 64);
  assert.equal(migrations.size, 64);

  const migrationRoot = path.resolve(root, "back-end/prisma/migrations");
  for (const [name, sql] of TARGET_MIGRATION_SQL) {
    const actual = fs.readFileSync(path.join(migrationRoot, name, "migration.sql"), "utf8");
    assert.equal(actual, sql, name + " must exactly match its reviewed SQL snapshot");
  }
});

test("Staging preflight accepts exactly the three reviewed pending migrations and no others", () => {
  const result = reconcileMigrationHistory(
    migrations,
    rowsFor(migrations, TARGET_MIGRATIONS),
  );
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, EXPECTED_PRE_MIGRATION_COUNT);
  assert.deepEqual(result.pending, TARGET_MIGRATIONS);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.duplicate, []);
  assert.deepEqual(result.databaseOnly, []);
  assert.deepEqual(result.mismatched, []);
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
    rowsFor(withFourth, [...TARGET_MIGRATIONS, fourthName]),
  );
  assert.deepEqual(result.pending, [...TARGET_MIGRATIONS, fourthName].sort());

  const mismatchRows = rowsFor(migrations, TARGET_MIGRATIONS);
  mismatchRows[0] = { ...mismatchRows[0], checksum: "0".repeat(64) };
  result = reconcileMigrationHistory(migrations, mismatchRows);
  assert.ok(result.mismatched.length);

  const unknownRows = rowsFor(migrations, TARGET_MIGRATIONS);
  unknownRows.push({
    migration_name: "20261228000000_unknown_database_migration",
    checksum: "a".repeat(64),
    finished_at: new Date(),
    rolled_back_at: null,
  });
  result = reconcileMigrationHistory(migrations, unknownRows);
  assert.deepEqual(result.databaseOnly, ["20261228000000_unknown_database_migration"]);

  const unfinishedRows = rowsFor(migrations, TARGET_MIGRATIONS);
  unfinishedRows.push({
    migration_name: "20261228000001_unfinished_migration",
    checksum: "b".repeat(64),
    finished_at: null,
    rolled_back_at: null,
  });
  result = reconcileMigrationHistory(migrations, unfinishedRows);
  assert.deepEqual(result.failed, ["20261228000001_unfinished_migration"]);

  const duplicateRows = rowsFor(migrations, TARGET_MIGRATIONS);
  duplicateRows.push({ ...duplicateRows[0] });
  result = reconcileMigrationHistory(migrations, duplicateRows);
  assert.ok(result.duplicate.length);
});

test("Staging migration runner is pinned to Staging, the deploy role, a fresh backup and additive Prisma deploy", () => {
  assert.ok(script.includes('const CANDIDATE_ROOT = "/var/www/persoona-staging-candidate"'));
  assert.ok(script.includes('const LIVE_BACKEND = "/var/www/persoona-staging/back-end"'));
  assert.match(script, /SERVICE = "persoona-staging-api\\.service"/);
  assert.match(script, /EXPECTED_DATABASE = "persoona_staging"/);
  assert.match(script, /PRODUCTION_ROLE = "persoona_app"/);
  assert.match(script, /TARGET_MIGRATION_SQL = new Map/);
  assert.match(script, /20261228180500_add_provider_confirmed_unpaid_audit_action/);
  assert.match(script, /20261229100000_add_checkout_payment_attempt/);
  assert.match(script, /20261229130000_add_bank_transfer_checkout_after_review/);
  assert.match(script, /EXPECTED_PRE_MIGRATION_COUNT = 61/);
  assert.match(script, /EXPECTED_POST_MIGRATION_COUNT = 64/);
  assert.match(script, /parseStagingDatabaseUrl/);
  assert.match(script, /host: identityPins\\.host/);
  assert.match(script, /roleName: identityPins\\.role/);
  assert.match(script, /verifyRecentBackup\\(backupPath, expectedCommit\\)/);
  assert.match(script, /\\[\"migrate\", \"deploy\", \"--schema\", \"prisma\\/schema\\.prisma\"\\]/);
  assert.match(script, /transaction_read_only/);
  assert.match(script, /processCwd !== LIVE_BACKEND/);
  assert.match(script, /serviceAfter\\.pid !== serviceBefore\\.pid/);
  assert.ok(script.includes("64/64 Candidate migrations applied with matching checksums"));
  assert.doesNotMatch(script, /prisma[\" ]+db[\" ]+push|migrate[\" ]+reset|DROP DATABASE|DROP TYPE|forceOverride/);
  assert.doesNotMatch(script, /\\/var\\/www\\/persoona(\\/|[\" ]|$)/);
  assert.doesNotMatch(script, /persoona-api\\.service/);
  assert.doesNotMatch(script, /systemctl[\" ]+restart|nginx[\" ]+-s[\" ]+reload/);
});

test("exact migration marker refreshes the inactive Candidate first, backs up, migrates, then re-inspects", () => {
  assert.match(workflow, /STAGING_MIGRATION_TRIGGER:/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-MIGRATION/);
  assert.match(workflow, /migrate-staging-candidate-database\\.mjs/);
  assert.match(workflow, /backup-staging-data\\.mjs/);
  assert.match(workflow, /verify-staging-backup\\.mjs/);
  assert.match(workflow, /STAGING_BACKUP_SOURCE_SHA="\\$expected_commit"/);
  assert.match(workflow, /Exact Staging migration marker confirmed/);
  assert.match(workflow, /CANDIDATE_BACKEND_REFRESH_TRIGGER/);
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
