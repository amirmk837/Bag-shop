import test from "node:test";
import assert from "node:assert/strict";
import {
  validateRestoreEvidence,
  REQUIRED_MIGRATIONS,
  REQUIRED_RELEASE_MIGRATIONS,
  REQUIRED_RELEASE_MIGRATION_COUNTS,
  REQUIRED_MIGRATION_COUNTS,
} from "./verify-staging-restore-evidence.mjs";

test("restore evidence supports reviewed 64- and 65-migration Candidate releases", () => {
  assert.equal(REQUIRED_RELEASE_MIGRATIONS, 64);
  assert.equal(REQUIRED_MIGRATIONS, 62);
  assert.deepEqual(REQUIRED_RELEASE_MIGRATION_COUNTS, [64, 65]);
  assert.deepEqual(REQUIRED_MIGRATION_COUNTS, [62, 64, 65]);
});

const valid = {
  version: 1,
  status: "PASS",
  environment: "STAGING_ONLY",
  testedAt: "2026-12-28T10:00:00.000Z",
  sourceBackupDirectory: "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
  sourceCommit: "c".repeat(40),
  sourceReleaseRoot: "/var/www/persoona-staging-releases/" + "c".repeat(40),
  stagingDatabase: "persoona_staging",
  stagingDatabaseAccess: "READ_ONLY",
  isolatedRestoreTarget: "local-postgresql-unix-socket",
  networkListener: "disabled",
  postgresMajorVersion: 16,
  restoredPublicTables: 31,
  restoredAppliedMigrations: 62,
  restoredMigrationHistoryVerified: true,
  restoreMigrationAction: "APPLY_TWO_REVIEWED_MIGRATIONS",
  targetReleaseMigrationCount: 64,
  temporaryClusterStopped: true,
  temporaryClusterRemoved: true,
};

test("restore evidence validates the isolated 62-to-64 pre-migration rehearsal", () => {
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);
});

test("restore evidence validates the isolated already-migrated 64-to-64 rehearsal", () => {
  const alreadyMigrated = {
    ...valid,
    restoredAppliedMigrations: 64,
    restoreMigrationAction: "VERIFY_ALREADY_MIGRATED",
  };
  assert.equal(validateRestoreEvidence(alreadyMigrated, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);
});

test("restore evidence validates PR96 64-to-65 and already-migrated 65-to-65 rehearsals", () => {
  const applyRefundedMigration = {
    ...valid,
    restoredAppliedMigrations: 64,
    restoreMigrationAction: "APPLY_REFUNDED_ENUM_MIGRATION",
    targetReleaseMigrationCount: 65,
  };
  assert.equal(validateRestoreEvidence(applyRefundedMigration, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);

  const alreadyRefundedMigration = {
    ...applyRefundedMigration,
    restoredAppliedMigrations: 65,
    restoreMigrationAction: "VERIFY_ALREADY_MIGRATED",
  };
  assert.equal(validateRestoreEvidence(alreadyRefundedMigration, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);
});

test("restore evidence rejects inconsistent database and target migration states", () => {
  for (const patch of [
    { environment: "PRODUCTION" },
    { stagingDatabase: "persoona" },
    { stagingDatabaseAccess: "READ_WRITE" },
    { networkListener: "enabled" },
    { restoredAppliedMigrations: 61 },
    { restoredAppliedMigrations: 63 },
    { restoredAppliedMigrations: 66 },
    { restoredAppliedMigrations: 65, targetReleaseMigrationCount: 64 },
    { restoredAppliedMigrations: 62, targetReleaseMigrationCount: 65 },
    { restoredAppliedMigrations: 64, targetReleaseMigrationCount: 65, restoreMigrationAction: "VERIFY_ALREADY_MIGRATED" },
    { restoredAppliedMigrations: 65, targetReleaseMigrationCount: 65, restoreMigrationAction: "APPLY_REFUNDED_ENUM_MIGRATION" },
    { targetReleaseMigrationCount: 66 },
    { targetReleaseMigrationCount: 63 },
    { restoredMigrationHistoryVerified: false },
    { sourceCommit: "not-a-commit-sha" },
    { sourceReleaseRoot: "/var/www/persoona-staging-candidate" },
    { temporaryClusterStopped: false },
    { temporaryClusterRemoved: false },
    { sourceBackupDirectory: "other-backup" },
  ]) {
    assert.equal(
      validateRestoreEvidence({ ...valid, ...patch }, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")),
      false,
    );
  }
});

test("restore evidence expires after seven days and rejects future timestamps", () => {
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2027-01-05T12:00:00Z")), false);
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2026-12-27T00:00:00Z")), false);
});
