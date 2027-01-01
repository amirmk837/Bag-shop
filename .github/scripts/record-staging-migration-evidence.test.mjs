import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildStagingMigrationEvidence,
} from "./record-staging-migration-evidence.mjs";
import {
  BASE_TARGET_MIGRATIONS,
  REFUNDED_STATUS_MIGRATION,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";

const releaseSha = "a".repeat(40);
const releaseRoot = path.join("/var/www/persoona-staging-releases", releaseSha);
const backupName = "persoona-staging-backup-20270101T120000Z-123456789abc-a1b2c3";
const now = Date.parse("2027-01-01T12:30:00.000Z");

function inventory(count, includeRefunded) {
  const migrations = new Map(
    Array.from(
      { length: count - BASE_TARGET_MIGRATIONS.length - (includeRefunded ? 1 : 0) },
      (_, index) => [
        "20260101000000_record_test_" + String(index + 1).padStart(3, "0"),
        "b".repeat(64),
      ],
    ),
  );
  for (const name of BASE_TARGET_MIGRATIONS) migrations.set(name, "c".repeat(64));
  if (includeRefunded) migrations.set(REFUNDED_STATUS_MIGRATION, "d".repeat(64));
  return migrations;
}

test("migration evidence writer records only the two new additive migrations for a 64-migration release", () => {
  const migrations = inventory(EXPECTED_POST_MIGRATION_COUNT, false);
  const marker = buildStagingMigrationEvidence({
    backupName,
    releaseSha,
    releaseRoot,
    migrations,
    now,
  });
  assert.deepEqual(marker, {
    version: 1,
    environment: "STAGING_ONLY",
    releaseSha,
    backupDirectory: backupName,
    appliedMigrationCount: 64,
    migrations: [
      "20261229100000_add_checkout_payment_attempt",
      "20261229130000_add_bank_transfer_checkout_after_review",
    ],
    appliedAt: new Date(now).toISOString(),
  });
});

test("migration evidence writer records only REFUNDED for the 65-migration PR96 release", () => {
  const migrations = inventory(EXPECTED_REFUNDED_MIGRATION_COUNT, true);
  const marker = buildStagingMigrationEvidence({
    backupName,
    releaseSha,
    releaseRoot,
    migrations,
    now,
  });
  assert.equal(marker.appliedMigrationCount, 65);
  assert.deepEqual(marker.migrations, [REFUNDED_STATUS_MIGRATION]);
});

test("migration evidence writer rejects invalid backup names, SHAs, roots and migration inventories", () => {
  const migrations = inventory(EXPECTED_REFUNDED_MIGRATION_COUNT, true);
  for (const patch of [
    { backupName: "../unsafe-backup" },
    { releaseSha: "not-a-sha" },
    { releaseRoot: "/var/www/persoona" },
    { migrations: new Map() },
    { migrations: inventory(64, true) },
    { migrations: inventory(65, false) },
  ]) {
    assert.throws(() => buildStagingMigrationEvidence({
      backupName,
      releaseSha,
      releaseRoot,
      migrations,
      now,
      ...patch,
    }));
  }
});

test("evidence writer uses private no-follow directories and exclusive 0600 file creation", () => {
  const script = fs.readFileSync(
    path.resolve(process.cwd(), ".github/scripts/record-staging-migration-evidence.mjs"),
    "utf8",
  );
  assert.match(script, /assertPrivateDirectory/);
  assert.match(script, /writeNewPrivateFile/);
  assert.match(script, /mode:\s*0o600/);
  assert.match(script, /expectedMode:\s*0o700/);
  assert.match(script, /executionUser !== "deploy"/);
  assert.match(script, /readMigrationFiles\(release\.backendRoot\)/);
  assert.match(script, /expectedNewMigrations\(migrations\)/);
  assert.doesNotMatch(script, /fs\.writeFileSync/);
  assert.doesNotMatch(script, /fs\.lstatSync\(markerPath/);
});
