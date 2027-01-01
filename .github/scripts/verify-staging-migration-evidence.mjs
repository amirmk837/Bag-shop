#!/usr/bin/env node
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPrivateDirectory,
  readPrivateRegularFile,
} from "./private-file-io.mjs";
import {
  readMigrationFiles,
  REFUNDED_STATUS_MIGRATION,
  BASE_TARGET_MIGRATIONS,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";
import {
  resolveStagingReleaseContext,
  STAGING_RELEASES_ROOT,
} from "./staging-release-context.mjs";

const BACKUP_DIRECTORY_PATTERN =
  /^persoona-staging-backup-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}-[0-9a-f]{6}$/;
const MAX_EVIDENCE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export function expectedNewMigrations(migrations) {
  if (!(migrations instanceof Map)) {
    throw new Error("Candidate migration inventory is invalid.");
  }

  if (
    migrations.size === EXPECTED_POST_MIGRATION_COUNT &&
    BASE_TARGET_MIGRATIONS.every((name) => migrations.has(name)) &&
    !migrations.has(REFUNDED_STATUS_MIGRATION) &&
    migrations.has("20261229100000_add_checkout_payment_attempt") &&
    migrations.has("20261229130000_add_bank_transfer_checkout_after_review")
  ) {
    return [
      "20261229100000_add_checkout_payment_attempt",
      "20261229130000_add_bank_transfer_checkout_after_review",
    ];
  }

  if (
    migrations.size === EXPECTED_REFUNDED_MIGRATION_COUNT &&
    BASE_TARGET_MIGRATIONS.every((name) => migrations.has(name)) &&
    migrations.has(REFUNDED_STATUS_MIGRATION)
  ) {
    return [REFUNDED_STATUS_MIGRATION];
  }

  throw new Error(
    "Candidate migration inventory is not an exact supported 64- or 65-migration release.",
  );
}

export function validateStagingMigrationEvidence(
  marker,
  {
    backupName,
    releaseSha,
    releaseRoot,
    migrations,
    now = Date.now(),
  } = {},
) {
  if (!marker || typeof marker !== "object" || Array.isArray(marker)) {
    return false;
  }
  if (!BACKUP_DIRECTORY_PATTERN.test(backupName || "")) return false;
  if (!/^[0-9a-f]{40}$/.test(releaseSha || "")) return false;
  if (releaseRoot !== path.join(STAGING_RELEASES_ROOT, releaseSha)) return false;

  let expectedMigrations;
  try {
    expectedMigrations = expectedNewMigrations(migrations);
  } catch {
    return false;
  }

  if (
    marker.version !== 1 ||
    marker.environment !== "STAGING_ONLY" ||
    marker.releaseSha !== releaseSha ||
    marker.backupDirectory !== backupName ||
    marker.appliedMigrationCount !== migrations.size ||
    !Array.isArray(marker.migrations) ||
    JSON.stringify(marker.migrations) !== JSON.stringify(expectedMigrations)
  ) {
    return false;
  }

  const appliedAt = Date.parse(marker.appliedAt);
  if (
    !Number.isFinite(appliedAt) ||
    appliedAt > now + MAX_FUTURE_SKEW_MS ||
    now - appliedAt > MAX_EVIDENCE_AGE_MS
  ) {
    return false;
  }

  return true;
}

export function verifyStagingMigrationEvidence({
  backupDirectory,
  expectedCommit,
  environment = process.env,
  homeDirectory = os.homedir(),
  now = Date.now(),
} = {}) {
  let executionUser = "";
  try {
    executionUser = execFileSync("id", ["-un"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new Error("Migration evidence execution identity could not be verified.");
  }
  if (
    process.getuid?.() === 0 ||
    typeof process.getuid !== "function" ||
    process.getuid() < 0 ||
    executionUser !== "deploy"
  ) {
    throw new Error("Migration evidence verification must run as the Staging deploy account.");
  }
  if (!/^[0-9a-f]{40}$/.test(expectedCommit || "")) {
    throw new Error("Expected Candidate commit is invalid.");
  }

  const release = resolveStagingReleaseContext({
    releaseRoot: environment.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: environment.PERSOONA_STAGING_RELEASE_SHA,
  });
  if (release.releaseSha !== expectedCommit) {
    throw new Error("Migration evidence release SHA does not match the requested Candidate.");
  }

  const backupRoot = path.join(homeDirectory, "persoona-staging-backups");
  const resolvedBackupPath = path.resolve(backupDirectory || "");
  if (
    path.dirname(resolvedBackupPath) !== backupRoot ||
    !BACKUP_DIRECTORY_PATTERN.test(path.basename(resolvedBackupPath)) ||
    fs.realpathSync(resolvedBackupPath) !== resolvedBackupPath
  ) {
    throw new Error("Migration evidence backup path is outside its exact private Staging directory.");
  }

  const expectedUid = process.getuid();
  assertPrivateDirectory(backupRoot, { expectedUid, expectedMode: 0o700 });
  assertPrivateDirectory(resolvedBackupPath, { expectedUid, expectedMode: 0o700 });

  const markerPath = path.join(resolvedBackupPath, "staging-migration-applied.json");
  const markerBytes = readPrivateRegularFile(markerPath, {
    expectedUid,
    expectedMode: 0o600,
    maxBytes: 64 * 1024,
  });

  let marker;
  try {
    marker = JSON.parse(markerBytes.toString("utf8"));
  } catch {
    throw new Error("Migration evidence marker is not valid JSON.");
  }

  const migrations = readMigrationFiles(release.backendRoot);
  const valid = validateStagingMigrationEvidence(marker, {
    backupName: path.basename(resolvedBackupPath),
    releaseSha: release.releaseSha,
    releaseRoot: release.releaseRoot,
    migrations,
    now,
  });
  if (!valid) {
    throw new Error("Migration evidence does not match the exact Candidate release and migration inventory.");
  }

  return {
    releaseSha: release.releaseSha,
    migrationCount: migrations.size,
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const result = verifyStagingMigrationEvidence({
      backupDirectory: process.argv[2],
      expectedCommit: process.argv[3],
    });
    console.log(
      "STAGING_MIGRATION_EVIDENCE=PASS; " +
      result.migrationCount + "/" + result.migrationCount +
      "; exact release, private marker and migration inventory verified.",
    );
  } catch {
    console.error("STAGING_MIGRATION_EVIDENCE=FAIL; private evidence details withheld.");
    process.exitCode = 1;
  }
}
