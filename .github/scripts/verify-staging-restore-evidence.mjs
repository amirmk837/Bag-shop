#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { assertPrivateDirectory, readPrivateRegularFile } from "./private-file-io.mjs";
import {
  readMigrationFiles,
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";
import { resolveStagingReleaseContext } from "./staging-release-context.mjs";

export const REQUIRED_MIGRATIONS = EXPECTED_PRE_MIGRATION_COUNT;
export const REQUIRED_RELEASE_MIGRATIONS = EXPECTED_POST_MIGRATION_COUNT;
export const REQUIRED_RELEASE_MIGRATION_COUNTS = Object.freeze([
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
]);
export const REQUIRED_MIGRATION_COUNTS = Object.freeze([
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
]);
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function validateRestoreEvidence(evidence, backupName, now = Date.now()) {
  if (!evidence || evidence.version !== 1 || evidence.status !== "PASS") return false;
  if (evidence.environment !== "STAGING_ONLY") return false;
  if (evidence.sourceBackupDirectory !== backupName) return false;
  if (!/^[0-9a-f]{40}$/.test(evidence.sourceCommit || "")) return false;
  if (evidence.sourceReleaseRoot !== "/var/www/persoona-staging-releases/" + evidence.sourceCommit) return false;
  if (evidence.stagingDatabase !== "persoona_staging") return false;
  if (evidence.stagingDatabaseAccess !== "READ_ONLY") return false;
  if (evidence.isolatedRestoreTarget !== "local-postgresql-unix-socket") return false;
  if (evidence.networkListener !== "disabled") return false;
  if (evidence.postgresMajorVersion !== 16) return false;
  if (!Number.isInteger(evidence.restoredPublicTables) || evidence.restoredPublicTables < 1) return false;
  if (!REQUIRED_MIGRATION_COUNTS.includes(evidence.restoredAppliedMigrations)) return false;
  if (!REQUIRED_RELEASE_MIGRATION_COUNTS.includes(evidence.targetReleaseMigrationCount)) return false;
  if (evidence.restoredMigrationHistoryVerified !== true) return false;

  const expectedActions = new Map([
    [EXPECTED_POST_MIGRATION_COUNT + ":" + EXPECTED_PRE_MIGRATION_COUNT, "APPLY_TWO_REVIEWED_MIGRATIONS"],
    [EXPECTED_POST_MIGRATION_COUNT + ":" + EXPECTED_POST_MIGRATION_COUNT, "VERIFY_ALREADY_MIGRATED"],
    [EXPECTED_REFUNDED_MIGRATION_COUNT + ":" + EXPECTED_POST_MIGRATION_COUNT, "APPLY_REFUNDED_ENUM_MIGRATION"],
    [EXPECTED_REFUNDED_MIGRATION_COUNT + ":" + EXPECTED_REFUNDED_MIGRATION_COUNT, "VERIFY_ALREADY_MIGRATED"],
  ]);
  const expectedMigrationAction = expectedActions.get(
    evidence.targetReleaseMigrationCount + ":" + evidence.restoredAppliedMigrations,
  );
  if (!expectedMigrationAction || evidence.restoreMigrationAction !== expectedMigrationAction) return false;
  if (evidence.temporaryClusterStopped !== true || evidence.temporaryClusterRemoved !== true) return false;
  const testedAt = Date.parse(evidence.testedAt);
  if (!Number.isFinite(testedAt) || testedAt > now + 5 * 60 * 1000 || now - testedAt > MAX_AGE_MS) return false;
  return true;
}

async function main() {
  const backupDirectory = process.argv[2];
  const home = os.homedir();
  const expectedRoot = path.join(home, "persoona-staging-backups");
  if (!backupDirectory || path.dirname(path.resolve(backupDirectory)) !== expectedRoot) {
    throw new Error("Backup path rejected.");
  }
  const realBackup = fs.realpathSync(backupDirectory);
  if (realBackup !== path.resolve(backupDirectory)) throw new Error("Backup directory redirected.");
  assertPrivateDirectory(realBackup, {
    expectedUid: process.getuid(),
    expectedMode: 0o700
  });
  const evidencePath = path.join(realBackup, "database-restore-rehearsal.json");
  const release = resolveStagingReleaseContext({
    releaseRoot: process.env.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: process.env.PERSOONA_STAGING_RELEASE_SHA,
  });
  const releaseMigrations = readMigrationFiles(release.backendRoot);
  if (!REQUIRED_RELEASE_MIGRATION_COUNTS.includes(releaseMigrations.size)) {
    throw new Error("Immutable release migration inventory does not match an exact reviewed 64- or 65-migration release.");
  }
  const candidateHead = release.releaseSha;

  const evidence = JSON.parse(readPrivateRegularFile(evidencePath, {
    expectedUid: process.getuid(),
    expectedMode: 0o600,
    maxBytes: 64 * 1024
  }).toString("utf8"));
  if (evidence.sourceCommit !== candidateHead ||
      evidence.sourceReleaseRoot !== process.env.PERSOONA_STAGING_RELEASE_ROOT ||
      !validateRestoreEvidence(evidence, path.basename(realBackup))) {
    throw new Error("Restore evidence content rejected.");
  }
  console.log("DATABASE_RESTORE_EVIDENCE=PASS");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch {
    console.error("DATABASE_RESTORE_EVIDENCE=FAIL; private evidence details withheld");
    process.exitCode = 1;
  }
}
