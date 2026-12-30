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

test("pre-migration backup restore must reproduce the 62-migration Staging baseline", () => {
  assert.equal(EXPECTED_MIGRATIONS, 62);
  assert.equal(EXPECTED_RELEASE_MIGRATIONS, 64);
  assert.deepEqual(parseRestoreSummary("87|62\n"), { tableCount:87, migrationCount:62 });
  assert.throws(() => parseRestoreSummary("0|62"));
  assert.throws(() => parseRestoreSummary("87|61"));
  assert.throws(() => parseRestoreSummary("87|64"));
  assert.throws(() => parseRestoreSummary("87|not-a-number"));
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
  assert.doesNotMatch(script,/console\.(?:log|error)\([^)]*(?:DATABASE_URL|connectionString|password)/i);
});
