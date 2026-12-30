import test from "node:test";
import assert from "node:assert/strict";
import { validateRestoreEvidence, REQUIRED_MIGRATIONS, REQUIRED_RELEASE_MIGRATIONS, REQUIRED_MIGRATION_COUNTS } from "./verify-staging-restore-evidence.mjs";

test("release inventory uses 64 migrations and restore evidence supports only exact 62 or 64 histories", () => {
  assert.equal(REQUIRED_RELEASE_MIGRATIONS, 64);
  assert.equal(REQUIRED_MIGRATIONS, 62);
  assert.deepEqual(REQUIRED_MIGRATION_COUNTS, [62, 64]);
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
  temporaryClusterStopped: true,
  temporaryClusterRemoved: true,
};

test("restore evidence validates the isolated 62-migration pre-migration rehearsal", () => {
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);
});

test("restore evidence validates the isolated 64-migration already-migrated rehearsal", () => {
  const alreadyMigrated = {
    ...valid,
    restoredAppliedMigrations: 64,
    restoreMigrationAction: "VERIFY_ALREADY_MIGRATED",
  };
  assert.equal(validateRestoreEvidence(alreadyMigrated, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), true);
});

test("restore evidence rejects wrong environment, database, migrations or cluster cleanup", () => {
  for (const patch of [
    { environment: "PRODUCTION" },
    { stagingDatabase: "persoona" },
    { stagingDatabaseAccess: "READ_WRITE" },
    { networkListener: "enabled" },
    { restoredAppliedMigrations: 61 },
    { restoredAppliedMigrations: 63 },
    { restoredAppliedMigrations: 65 },
    { restoredAppliedMigrations: 64 },
    { restoredAppliedMigrations: 64, restoreMigrationAction: "APPLY_TWO_REVIEWED_MIGRATIONS" },
    { restoredMigrationHistoryVerified: false },
    { sourceCommit: "not-a-commit-sha" },
    { sourceReleaseRoot: "/var/www/persoona-staging-candidate" },
    { temporaryClusterStopped: false },
    { temporaryClusterRemoved: false },
    { sourceBackupDirectory: "other-backup" },
  ]) {
    assert.equal(validateRestoreEvidence({ ...valid, ...patch }, valid.sourceBackupDirectory, Date.parse("2026-12-28T12:00:00Z")), false);
  }
});

test("restore evidence expires after seven days and rejects future timestamps", () => {
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2027-01-05T12:00:00Z")), false);
  assert.equal(validateRestoreEvidence(valid, valid.sourceBackupDirectory, Date.parse("2026-12-27T00:00:00Z")), false);
});
