import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as migrationInventoryModule from "./migrate-staging-candidate-database.mjs";
import {
  parsePostgresMajor,
  parseRestoreSummary,
  parseRestoreMigrationHistory,
  EXPECTED_MIGRATIONS,
  EXPECTED_RELEASE_MIGRATIONS,
  SUPPORTED_RESTORE_MIGRATION_COUNTS,
  SUPPORTED_RELEASE_MIGRATION_COUNTS,
} from "./restore-test-staging-database.mjs";

test("restore helper imports crypto before generating its isolated port", () => {
  const script = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/restore-test-staging-database.mjs"), "utf8");
  assert.match(script, /import crypto from "node:crypto"/);
  assert.match(script, /crypto\.randomInt/);
});

test("restore rehearsal requires matching PostgreSQL major versions", () => {
  assert.equal(parsePostgresMajor("initdb (PostgreSQL) 16.16"), 16);
  assert.equal(parsePostgresMajor("postgres (PostgreSQL) 16.16"), 16);
  assert.equal(parsePostgresMajor("pg_restore (PostgreSQL) 16.16"), 16);
  assert.throws(() => parsePostgresMajor("not a PostgreSQL version"));
});

test("restore rehearsal accepts only exact 62-, 64- or 65-migration database histories", () => {
  assert.equal(EXPECTED_MIGRATIONS, 62);
  assert.equal(EXPECTED_RELEASE_MIGRATIONS, 64);
  assert.deepEqual(SUPPORTED_RESTORE_MIGRATION_COUNTS, [62, 64, 65]);
  assert.deepEqual(SUPPORTED_RELEASE_MIGRATION_COUNTS, [64, 65]);
  assert.deepEqual(parseRestoreSummary("87|62\n"), { tableCount:87, migrationCount:62 });
  assert.deepEqual(parseRestoreSummary("87|64\n"), { tableCount:87, migrationCount:64 });
  assert.deepEqual(parseRestoreSummary("87|65\n"), { tableCount:87, migrationCount:65 });
  assert.throws(() => parseRestoreSummary("0|62"));
  assert.throws(() => parseRestoreSummary("87|61"));
  assert.throws(() => parseRestoreSummary("87|63"));
  assert.throws(() => parseRestoreSummary("87|66"));
  assert.throws(() => parseRestoreSummary("87|not-a-number"));
});

test("isolated restore plans the original 62-to-64 release from exact migration checksums", () => {
  const candidateMigrations = migrationInventoryModule.readMigrationFiles(
    path.resolve(process.cwd(), "back-end"),
  );
  const releaseMigrations = new Map(
    [...candidateMigrations.entries()].filter(
      ([name]) => name !== migrationInventoryModule.REFUNDED_STATUS_MIGRATION,
    ),
  );
  assert.equal(releaseMigrations.size, 64);
  const rows = [...releaseMigrations.entries()].map(([migration_name, checksum]) => ({
    migration_name,
    checksum,
    finished_at: true,
    rolled_back_at: false,
  }));
  const pendingNames = migrationInventoryModule.EXPECTED_NEW_PENDING_MIGRATIONS;
  const baselineRows = rows.filter(row => !pendingNames.includes(row.migration_name));

  assert.deepEqual(
    parseRestoreMigrationHistory(JSON.stringify(baselineRows), releaseMigrations, true, false),
    { appliedCount:62, action:"APPLY_TWO_REVIEWED_MIGRATIONS" },
  );
  assert.deepEqual(
    parseRestoreMigrationHistory(JSON.stringify(rows), releaseMigrations, true, false),
    { appliedCount:64, action:"VERIFY_ALREADY_MIGRATED" },
  );

  const mismatch = rows.map(row => ({...row}));
  mismatch[0].checksum = "0".repeat(64);
  assert.throws(
    () => parseRestoreMigrationHistory(JSON.stringify(mismatch), releaseMigrations, true, false),
    /checksum-clean history/,
  );
  assert.throws(
    () => parseRestoreMigrationHistory(JSON.stringify(rows), releaseMigrations, false, false),
    /checksum-clean history/,
  );
  const unknown = [...rows, {
    migration_name:"20261230150000_unknown_migration",
    checksum:"f".repeat(64),
    finished_at:true,
    rolled_back_at:false,
  }];
  assert.throws(
    () => parseRestoreMigrationHistory(JSON.stringify(unknown), releaseMigrations, true, false),
    /checksum-clean history/,
  );
});

test("PR96 restore rehearsal recognizes the exact 64-to-65 REFUNDED enum transition", () => {
  const refundedMigrations = migrationInventoryModule.readMigrationFiles(
    path.resolve(process.cwd(), "back-end"),
  );
  const baseMigrations = new Map(
    [...refundedMigrations.entries()].filter(
      ([name]) => name !== migrationInventoryModule.REFUNDED_STATUS_MIGRATION,
    ),
  );
  assert.equal(baseMigrations.size, 64);
  assert.equal(refundedMigrations.size, 65);
  const baseRows = [...baseMigrations.entries()].map(([migration_name, checksum]) => ({
    migration_name,
    checksum,
    finished_at: true,
    rolled_back_at: false,
  }));

  assert.deepEqual(
    parseRestoreMigrationHistory(JSON.stringify(baseRows), refundedMigrations, true, false),
    { appliedCount:64, action:"APPLY_REFUNDED_ENUM_MIGRATION" },
  );

  const completeRows = [...refundedMigrations.entries()].map(([migration_name, checksum]) => ({
    migration_name,
    checksum,
    finished_at: true,
    rolled_back_at: false,
  }));
  assert.deepEqual(
    parseRestoreMigrationHistory(JSON.stringify(completeRows), refundedMigrations, true, true),
    { appliedCount:65, action:"VERIFY_ALREADY_MIGRATED" },
  );

  assert.throws(
    () => parseRestoreMigrationHistory(JSON.stringify(baseRows), refundedMigrations, true, true),
    /exact checksum-matched baseline/,
  );
  assert.throws(
    () => parseRestoreMigrationHistory(JSON.stringify(completeRows), refundedMigrations, true, false),
    /exact checksum-matched baseline/,
  );
});

test("reads the Staging API environment using the NUL delimiter from /proc", () => {
  const script = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/restore-test-staging-database.mjs"), "utf8");
  assert.ok(script.includes('raw.toString("utf8").split("\\0")'));
  assert.ok(!script.includes('raw.toString("utf8").split("\\\\0")'));
});

test("restore rehearsal is isolated from live Staging and Production targets", () => {
  const script=fs.readFileSync(path.resolve(process.cwd(),".github/scripts/restore-test-staging-database.mjs"),"utf8");
  const privateIo=fs.readFileSync(path.resolve(process.cwd(),".github/scripts/private-file-io.mjs"),"utf8");
  assert.match(script,/listen_addresses=''/);
  assert.match(script,/unix_socket_directories/);
  assert.match(script,/--auth-host=reject/);
  assert.match(script,/BEGIN TRANSACTION READ ONLY/);
  assert.match(script,/transaction_read_only/);
  assert.match(script,/persoona_staging/);
  assert.match(script,/persoona_app/);
  assert.match(script,/--exit-on-error/);
  assert.match(script,/database-restore-rehearsal\.json/);
  assert.match(script,/readMigrationFiles\(release\.backendRoot\)/);
  assert.match(script,/SUPPORTED_RELEASE_MIGRATION_COUNTS\.includes/);
  assert.match(script,/refundedStatusEnumOutput/);
  assert.match(script,/targetReleaseMigrationCount: releaseMigrations\.size/);
  assert.match(script,/resolveStagingReleaseContext/);
  assert.match(script,/validateActiveStagingApiLocation/);
  assert.match(script,/manifest\.release\?\.sourceCommit !== expectedCommit/);
  assert.match(script,/manifest\.sourceCommit !== expectedCommit/);
  assert.match(script,/temporaryClusterRemoved: true/);
  assert.match(script,/hashPrivateRegularFile\(dumpPath/);
  assert.match(script,/readPrivateRegularFile\(manifestPath/);
  assert.match(script,/writeNewPrivateFile\(evidencePath/);
  assert.doesNotMatch(script,/lstatSync\(manifestPath\)|existsSync\(evidencePath\)/);
  assert.match(privateIo,/O_NOFOLLOW/);
  assert.match(privateIo,/O_EXCL/);
  assert.match(script,/createRequire/);
  assert.doesNotMatch(script,/systemctl["\s,]+(?:restart|stop|start|reload)/i);
  assert.doesNotMatch(script,/nginx\s+-s\s+reload|prisma\s+migrate|prisma\s+db\s+push/i);
  assert.doesNotMatch(script, /console\.(?:log|error)\([^)]*(?:DATABASE_URL|connectionString|password)/i);
});
