#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPrivateDirectory,
  writeNewPrivateFile,
} from "./private-file-io.mjs";
import {
  readMigrationFiles,
} from "./migrate-staging-candidate-database.mjs";
import {
  resolveStagingReleaseContext,
} from "./staging-release-context.mjs";
import {
  expectedNewMigrations,
} from "./verify-staging-migration-evidence.mjs";

const BACKUP_DIRECTORY_PATTERN =
  /^persoona-staging-backup-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}-[0-9a-f]{6}$/;

export function buildStagingMigrationEvidence({
  backupName,
  releaseSha,
  releaseRoot,
  migrations,
  now = Date.now(),
} = {}) {
  if (!BACKUP_DIRECTORY_PATTERN.test(backupName || "")) {
    throw new Error("Staging backup directory name is invalid.");
  }
  if (!/^[0-9a-f]{40}$/.test(releaseSha || "")) {
    throw new Error("Candidate release SHA is invalid.");
  }
  if (releaseRoot !== path.join("/var/www/persoona-staging-releases", releaseSha)) {
    throw new Error("Candidate release root does not match the exact release SHA.");
  }

  const migrationsToRecord = expectedNewMigrations(migrations);
  return {
    version: 1,
    environment: "STAGING_ONLY",
    releaseSha,
    backupDirectory: backupName,
    appliedMigrationCount: migrations.size,
    migrations: migrationsToRecord,
    appliedAt: new Date(now).toISOString(),
  };
}

export function recordStagingMigrationEvidence({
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
    throw new Error("Migration evidence creation must run as the Staging deploy account.");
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

  const migrations = readMigrationFiles(release.backendRoot);
  const marker = buildStagingMigrationEvidence({
    backupName: path.basename(resolvedBackupPath),
    releaseSha: release.releaseSha,
    releaseRoot: release.releaseRoot,
    migrations,
    now,
  });
  const markerPath = path.join(resolvedBackupPath, "staging-migration-applied.json");
  writeNewPrivateFile(markerPath, JSON.stringify(marker, null, 2) + "\n", {
    expectedUid,
    mode: 0o600,
  });

  return {
    releaseSha: release.releaseSha,
    migrationCount: migrations.size,
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const result = recordStagingMigrationEvidence({
      backupDirectory: process.argv[2],
      expectedCommit: process.argv[3],
    });
    console.log(
      "STAGING_MIGRATION_EVIDENCE=RECORDED; " +
      result.migrationCount + "/" + result.migrationCount +
      "; private no-follow create; mode=0600.",
    );
  } catch {
    console.error("STAGING_MIGRATION_EVIDENCE=FAIL; private evidence details withheld.");
    process.exitCode = 1;
  }
}
