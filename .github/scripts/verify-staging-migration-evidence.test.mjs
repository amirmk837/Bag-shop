import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  expectedNewMigrations,
  validateStagingMigrationEvidence,
} from "./verify-staging-migration-evidence.mjs";
import {
  REFUNDED_STATUS_MIGRATION,
  BASE_TARGET_MIGRATIONS,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";

const releaseSha = "a".repeat(40);
const releaseRoot = path.join("/var/www/persoona-staging-releases", releaseSha);
const backupName = "persoona-staging-backup-20270101T120000Z-123456789abc-a1b2c3";
const now = Date.parse("2027-01-01T12:30:00.000Z");

function createMigrationInventory(count, includeRefunded) {
  const migrations = new Map(
    Array.from({ length: count - BASE_TARGET_MIGRATIONS.length - (includeRefunded ? 1 : 0) }, (_, index) => [
      "20260101000000_staging_test_" + String(index + 1).padStart(3, "0"),
      String(index + 1).padStart(64, "0"),
    ]),
  );
  for (const name of BASE_TARGET_MIGRATIONS) {
    migrations.set(name, "b".repeat(64));
  }
  if (includeRefunded) migrations.set(REFUNDED_STATUS_MIGRATION, "c".repeat(64));
  return migrations;
}

const migration64 = createMigrationInventory(EXPECTED_POST_MIGRATION_COUNT, false);
const migration65 = createMigrationInventory(EXPECTED_REFUNDED_MIGRATION_COUNT, true);

function createMarker(migrations, newMigrations) {
  return {
    version: 1,
    environment: "STAGING_ONLY",
    releaseSha,
    backupDirectory: backupName,
    appliedMigrationCount: migrations.size,
    migrations: newMigrations,
    appliedAt: new Date(now).toISOString(),
  };
}

test("only exact 64- and 65-migration release inventories produce a migration marker list", () => {
  assert.deepEqual(expectedNewMigrations(migration64), [
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  assert.deepEqual(expectedNewMigrations(migration65), [
    REFUNDED_STATUS_MIGRATION,
  ]);
  assert.throws(() => expectedNewMigrations(new Map()), /exact supported 64- or 65-migration release/);
  const missingBaseline = new Map(migration65);
  const missingRequired = BASE_TARGET_MIGRATIONS[0];
  missingBaseline.delete(missingRequired);
  missingBaseline.set("20270102100000_unreviewed_migration", "d".repeat(64));
  assert.equal(missingBaseline.size, EXPECTED_REFUNDED_MIGRATION_COUNT);
  assert.throws(
    () => expectedNewMigrations(missingBaseline),
    /exact supported 64- or 65-migration release/,
  );
});

test("migration evidence accepts a private marker for the exact 64-migration release", () => {
  const marker = createMarker(
    migration64,
    [
      "20261229100000_add_checkout_payment_attempt",
      "20261229130000_add_bank_transfer_checkout_after_review",
    ],
  );
  assert.equal(validateStagingMigrationEvidence(marker, {
    backupName,
    releaseSha,
    releaseRoot,
    migrations: migration64,
    now,
  }), true);
});

test("migration evidence accepts a private marker for the exact PR96 65-migration release", () => {
  const marker = createMarker(migration65, [REFUNDED_STATUS_MIGRATION]);
  assert.equal(validateStagingMigrationEvidence(marker, {
    backupName,
    releaseSha,
    releaseRoot,
    migrations: migration65,
    now,
  }), true);
});

test("migration evidence rejects incorrect release identity, backup binding or migration names", () => {
  const valid64 = createMarker(migration64, [
    "20261229100000_add_checkout_payment_attempt",
    "20261229130000_add_bank_transfer_checkout_after_review",
  ]);
  const patches = [
    { version: 2 },
    { environment: "PRODUCTION" },
    { releaseSha: "b".repeat(40) },
    { backupDirectory: "other-backup" },
    { appliedMigrationCount: 65 },
    { migrations: ["20270101134500_add_refunded_checkout_attempt_status"] },
    { migrations: ["20261229100000_add_checkout_payment_attempt"] },
    { appliedAt: "not-a-date" },
  ];
  for (const patch of patches) {
    assert.equal(validateStagingMigrationEvidence({ ...valid64, ...patch }, {
      backupName,
      releaseSha,
      releaseRoot,
      migrations: migration64,
      now,
    }), false);
  }
  assert.equal(validateStagingMigrationEvidence(valid64, {
    backupName: "wrong-backup",
    releaseSha,
    releaseRoot,
    migrations: migration64,
    now,
  }), false);
  assert.equal(validateStagingMigrationEvidence(valid64, {
    backupName,
    releaseSha: "b".repeat(40),
    releaseRoot,
    migrations: migration64,
    now,
  }), false);
  assert.equal(validateStagingMigrationEvidence(valid64, {
    backupName,
    releaseSha,
    releaseRoot: "/var/www/persoona-staging-candidate",
    migrations: migration64,
    now,
  }), false);
});

test("migration evidence rejects inconsistent release inventories and stale or future timestamps", () => {
  const valid65 = createMarker(migration65, [REFUNDED_STATUS_MIGRATION]);
  for (const migrationCount of [63, 64, 66]) {
    const invalidInventory = new Map(migration65);
    const requiredNames = new Set([
      ...BASE_TARGET_MIGRATIONS,
      REFUNDED_STATUS_MIGRATION,
    ]);
    while (invalidInventory.size > migrationCount) {
      const removable = [...invalidInventory.keys()].find((name) => !requiredNames.has(name));
      invalidInventory.delete(removable);
    }
    while (invalidInventory.size < migrationCount) {
      invalidInventory.set(
        "20270102000000_unreviewed_" + invalidInventory.size,
        "d".repeat(64),
      );
    }
    assert.equal(validateStagingMigrationEvidence(valid65, {
      backupName,
      releaseSha,
      releaseRoot,
      migrations: invalidInventory,
      now,
    }), false);
  }

  for (const appliedAt of [
    new Date(now - 24 * 60 * 60 * 1000 - 1).toISOString(),
    new Date(now + 5 * 60 * 1000 + 1).toISOString(),
  ]) {
    assert.equal(validateStagingMigrationEvidence({
      ...valid65,
      appliedAt,
    }, {
      backupName,
      releaseSha,
      releaseRoot,
      migrations: migration65,
      now,
    }), false);
  }
});

test("verifier reads markers through no-follow private file I/O and verifies immutable release migrations", () => {
  const script = fs.readFileSync(
    path.resolve(process.cwd(), ".github/scripts/verify-staging-migration-evidence.mjs"),
    "utf8",
  );
  assert.match(script, /assertPrivateDirectory/);
  assert.match(script, /readPrivateRegularFile/);
  assert.match(script, /expectedMode:\s*0o600/);
  assert.match(script, /maxBytes:\s*64 \* 1024/);
  assert.match(script, /readMigrationFiles\(release\.backendRoot\)/);
  assert.match(script, /resolveStagingReleaseContext/);
  assert.match(script, /executionUser !== "deploy"/);
  assert.doesNotMatch(script, /fs\.readFileSync\(markerPath/);
  assert.doesNotMatch(script, /fs\.lstatSync\(markerPath/);
  assert.ok(fs.existsSync(path.resolve(process.cwd(), ".github/scripts/private-file-io.mjs")));
});
