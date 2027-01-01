#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseStagingDatabaseUrl } from "./inspect-staging-database.mjs";
import { validateBackupManifest } from "./verify-staging-backup.mjs";
import {
  readMigrationFiles,
  reconcileMigrationHistory,
  planStagingMigration,
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
} from "./migrate-staging-candidate-database.mjs";
import { assertPrivateDirectory, hashPrivateRegularFile, readPrivateRegularFile, writeNewPrivateFile } from "./private-file-io.mjs";
import {
  resolveStagingReleaseContext,
  validateActiveStagingApiLocation,
} from "./staging-release-context.mjs";

const SERVICE = "persoona-staging-api.service";
const BACKUP_ROOT = path.join(os.homedir(), "persoona-staging-backups");
const EXPECTED_DATABASE = "persoona_staging";
export const EXPECTED_RELEASE_MIGRATIONS = EXPECTED_POST_MIGRATION_COUNT;
export const SUPPORTED_RELEASE_MIGRATION_COUNTS = Object.freeze([
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
]);
export const EXPECTED_MIGRATIONS = EXPECTED_PRE_MIGRATION_COUNT;
export const SUPPORTED_RESTORE_MIGRATION_COUNTS = Object.freeze([
  EXPECTED_PRE_MIGRATION_COUNT,
  EXPECTED_POST_MIGRATION_COUNT,
  EXPECTED_REFUNDED_MIGRATION_COUNT,
]);

export function parsePostgresMajor(versionText) {
  const match = String(versionText || "").match(/PostgreSQL\)?\s+(\d+)\./i);
  if (!match) throw new Error("PostgreSQL version could not be parsed.");
  return Number(match[1]);
}

export function parseRestoreSummary(output) {
  const parts = String(output || "").trim().split("|");
  if (parts.length !== 2 || !parts.every(value => /^\d+$/.test(value))) {
    throw new Error("Restored database summary is invalid.");
  }
  const tableCount = Number(parts[0]);
  const migrationCount = Number(parts[1]);
  if (tableCount < 1 || !SUPPORTED_RESTORE_MIGRATION_COUNTS.includes(migrationCount)) {
    throw new Error("Restored database schema or migration history is incomplete.");
  }
  return { tableCount, migrationCount };
}

export function parseRestoreMigrationHistory(
  output,
  candidateMigrations,
  auditEnumValuePresent,
  refundedStatusEnumValuePresent,
) {
  let rows;
  try {
    rows = JSON.parse(String(output || ""));
  } catch {
    throw new Error("Restored migration history is not valid JSON.");
  }
  if (!Array.isArray(rows)) throw new Error("Restored migration history must be an array.");
  const history = reconcileMigrationHistory(candidateMigrations, rows);
  const action = planStagingMigration(
    history,
    auditEnumValuePresent,
    refundedStatusEnumValuePresent,
    candidateMigrations.size,
  );
  return { appliedCount: history.appliedCount, action };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: options.env ?? process.env,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: options.timeout ?? 120000,
    maxBuffer: 8 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    throw new Error("Isolated PostgreSQL restore command failed: " + command);
  }
  return result.stdout ?? "";
}

function versionOf(command) {
  return execFileSync(command, ["--version"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000
  }).trim();
}


function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function readServiceEnvironment() {
  const activeState = execFileSync(
    "systemctl", ["show", SERVICE, "--property=ActiveState", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();
  const pidText = execFileSync(
    "systemctl", ["show", SERVICE, "--property=MainPID", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();
  const serviceUser = execFileSync(
    "systemctl", ["show", SERVICE, "--property=User", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();
  const workingDirectory = execFileSync(
    "systemctl", ["show", SERVICE, "--property=WorkingDirectory", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();
  if (activeState !== "active" || !/^[1-9][0-9]*$/.test(pidText) || serviceUser !== "deploy") {
    throw new Error("Staging API process identity is not valid.");
  }

  const pid = Number(pidText);
  const processCwd = fs.realpathSync("/proc/" + pid + "/cwd");
  const activeSlot = validateActiveStagingApiLocation({ workingDirectory, processCwd });
  const raw = fs.readFileSync("/proc/" + pid + "/environ");
  const values = {};
  for (const item of raw.toString("utf8").split("\0")) {
    const splitAt = item.indexOf("=");
    if (splitAt <= 0) continue;
    const key = item.slice(0, splitAt);
    if (key === "DATABASE_URL") values.DATABASE_URL = item.slice(splitAt + 1);
  }
  return { ...values, activeSlot, pid, processCwd };
}

async function inspectLiveStagingDatabase(connectionString, backendRoot) {
  const parsed = parseStagingDatabaseUrl(connectionString, {
    host: process.env.STAGING_EXPECTED_DATABASE_HOST,
    roleName: process.env.STAGING_EXPECTED_DATABASE_ROLE
  });
  if (!parsed.ok) throw new Error("Staging database identity could not be independently verified.");

  const releaseRequire = createRequire(path.join(backendRoot, "package.json"));
  const { Client } = releaseRequire("pg");
  const client = new Client({
    connectionString: parsed.connectionString,
    connectionTimeoutMillis: 8000,
    statement_timeout: 8000,
    query_timeout: 10000
  });

  let transactionOpen = false;
  try {
    await client.connect();
    await client.query("BEGIN TRANSACTION READ ONLY");
    transactionOpen = true;
    const result = await client.query(
      "SELECT current_database() AS database_name, current_user AS role_name, " +
      "current_setting('transaction_read_only') AS transaction_read_only, " +
      "current_setting('server_version_num') AS server_version_num, " +
      "pg_database_size(current_database())::text AS database_size_bytes"
    );
    const row = result.rows[0] ?? {};
    if (
      row.database_name !== EXPECTED_DATABASE ||
      row.role_name !== process.env.STAGING_EXPECTED_DATABASE_ROLE ||
      row.role_name === "persoona_app" ||
      row.transaction_read_only !== "on"
    ) {
      throw new Error("Read-only Staging database identity verification failed.");
    }
    await client.query("ROLLBACK");
    transactionOpen = false;
    return {
      majorVersion: Math.floor(Number(row.server_version_num) / 10000),
      databaseSizeBytes: Number(row.database_size_bytes)
    };
  } finally {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch {}
    }
    try { await client.end(); } catch {}
  }
}

function findLatestBackup(expectedCommit) {
  if (!/^[0-9a-f]{40}$/.test(expectedCommit || "")) {
    throw new Error("Immutable Staging release commit cannot be verified.");
  }
  const uid = process.getuid?.();
  if (!Number.isInteger(uid) || uid < 0) {
    throw new Error("Staging backup ownership cannot be verified.");
  }
  assertPrivateDirectory(BACKUP_ROOT, { expectedUid: uid, expectedMode: 0o700 });

  const candidates = fs.readdirSync(BACKUP_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith("persoona-staging-backup-"))
    .map(entry => {
      const full = path.join(BACKUP_ROOT, entry.name);
      const stat = assertPrivateDirectory(full, { expectedUid: uid, expectedMode: 0o700 });
      return { name: entry.name, full, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (candidates.length === 0) throw new Error("No protected Staging database backup exists.");
  const backup = candidates[0];
  const manifestPath = path.join(backup.full, "manifest.json");
  const manifest = JSON.parse(readPrivateRegularFile(manifestPath, {
    expectedUid: uid,
    expectedMode: 0o600,
    maxBytes: 1024 * 1024
  }).toString("utf8"));
  const validation = validateBackupManifest(manifest, backup.name, backup.full);
  if (!validation.ok) throw new Error("Staging backup manifest is not valid.");
  if (manifest.sourceCommit !== expectedCommit ||
      manifest.release?.sourceCommit !== expectedCommit ||
      manifest.release?.immutable !== true) {
    throw new Error("Latest Staging backup is not bound to the exact immutable release.");
  }

  const dumpPath = path.join(backup.full, "staging-database.dump");
  const expectedDumpBytes = manifest.files["staging-database.dump"].bytes;
  const dumpSha256 = hashPrivateRegularFile(dumpPath, {
    expectedUid: uid,
    expectedMode: 0o600,
    expectedSize: expectedDumpBytes
  });
  if (dumpSha256 !== manifest.files["staging-database.dump"].sha256) {
    throw new Error("Staging database dump checksum does not match the protected backup manifest.");
  }
  return { ...backup, manifest, dumpPath, dumpBytes: expectedDumpBytes };
}

async function main() {
  const executionUser = execFileSync("id", ["-un"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000
  }).trim();
  if (process.getuid?.() === 0 || executionUser !== "deploy") {
    throw new Error("Database restore rehearsal must run as non-root Staging deploy.");
  }

  const release = resolveStagingReleaseContext({
    releaseRoot: process.env.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: process.env.PERSOONA_STAGING_RELEASE_SHA,
  });
  const releaseMigrations = readMigrationFiles(release.backendRoot);
  if (!SUPPORTED_RELEASE_MIGRATION_COUNTS.includes(releaseMigrations.size)) {
    throw new Error("Immutable release migration inventory is not an exact reviewed 64- or 65-migration set.");
  }

  const liveEnvironment = readServiceEnvironment();
  if (!liveEnvironment.DATABASE_URL) throw new Error("Staging database connection is unavailable.");
  const liveDatabase = await inspectLiveStagingDatabase(liveEnvironment.DATABASE_URL, release.backendRoot);
  const backup = findLatestBackup(release.releaseSha);

  const initdbVersion = versionOf("initdb");
  const postgresVersion = versionOf("postgres");
  const restoreVersion = versionOf("pg_restore");
  const majorVersions = [
    parsePostgresMajor(initdbVersion),
    parsePostgresMajor(postgresVersion),
    parsePostgresMajor(restoreVersion)
  ];
  if (majorVersions.some(version => version !== liveDatabase.majorVersion)) {
    throw new Error("Local PostgreSQL tooling major version differs from the Staging database.");
  }

  const backupRootStat = fs.statfsSync(BACKUP_ROOT);
  const freeBytes = Number(backupRootStat.bavail) * Number(backupRootStat.bsize);
  const minimumFreeBytes = Math.max(
    liveDatabase.databaseSizeBytes * 2 + backup.dumpBytes,
    1024 * 1024 * 1024
  );
  if (freeBytes < minimumFreeBytes) {
    throw new Error("Insufficient free space for an isolated database restore rehearsal.");
  }

  const databaseName = "persoona_restore_test";
  const port = 42000 + crypto.randomInt(0, 18000);
  const tempRoot = fs.mkdtempSync(path.join(BACKUP_ROOT, ".db-restore-check-"));
  fs.chmodSync(tempRoot, 0o700);
  const dataDirectory = path.join(tempRoot, "data");
  const socketDirectory = path.join(tempRoot, "socket");
  const logFile = path.join(tempRoot, "postgres.log");
  fs.mkdirSync(socketDirectory, { mode: 0o700 });
  fs.chmodSync(socketDirectory, 0o700);

  let started = false;
  let stopped = false;
  let cleanupAllowed = true;
  let restoreSummary = null;

  try {
    run("initdb", [
      "--no-instructions",
      "--encoding=UTF8",
      "--no-locale",
      "--auth-local=trust",
      "--auth-host=reject",
      "--username=deploy",
      "-D", dataDirectory
    ], { timeout: 180000 });

    const startupOptions =
      "-c listen_addresses='' -c port=" + port +
      " -c unix_socket_directories=" + shellQuote(socketDirectory) +
      " -c max_connections=12";
    run("pg_ctl", [
      "-D", dataDirectory,
      "-l", logFile,
      "-o", startupOptions,
      "-w", "start",
      "-t", "60"
    ], { timeout: 90000 });
    started = true;

    const localEnv = {
      ...process.env,
      PGHOST: socketDirectory,
      PGPORT: String(port),
      PGUSER: "deploy",
      PGCONNECT_TIMEOUT: "10"
    };

    run("createdb", [
      "--no-password",
      "--host", socketDirectory,
      "--port", String(port),
      "--username", "deploy",
      databaseName
    ], { env: localEnv, timeout: 30000 });

    run("pg_restore", [
      "--exit-on-error",
      "--no-owner",
      "--no-acl",
      "--dbname", databaseName,
      backup.dumpPath
    ], { env: localEnv, timeout: 20 * 60 * 1000 });

    const query =
      "SELECT (SELECT COUNT(*) FROM information_schema.tables " +
      "WHERE table_schema='public' AND table_type='BASE TABLE')::text || '|' || " +
      "(SELECT COUNT(*) FROM public.\"_prisma_migrations\" " +
      "WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::text";
    const summaryOutput = run("psql", [
      "--no-psqlrc",
      "--no-align",
      "--tuples-only",
      "--quiet",
      "--set", "ON_ERROR_STOP=1",
      "--host", socketDirectory,
      "--port", String(port),
      "--username", "deploy",
      "--dbname", databaseName,
      "--command", query
    ], { env: localEnv, timeout: 30000 });
    restoreSummary = parseRestoreSummary(summaryOutput);

    const historyQuery =
      "SELECT COALESCE(json_agg(json_build_object(" +
      "'migration_name', migration_name, 'checksum', checksum, " +
      "'finished_at', finished_at IS NOT NULL, 'rolled_back_at', rolled_back_at IS NOT NULL" +
      ") ORDER BY started_at), '[]'::json)::text " +
      'FROM public."_prisma_migrations"';
    const historyOutput = run("psql", [
      "--no-psqlrc", "--no-align", "--tuples-only", "--quiet",
      "--set", "ON_ERROR_STOP=1",
      "--host", socketDirectory, "--port", String(port),
      "--username", "deploy", "--dbname", databaseName,
      "--command", historyQuery
    ], { env: localEnv, timeout: 30000 });

    const enumOutput = run("psql", [
      "--no-psqlrc", "--no-align", "--tuples-only", "--quiet",
      "--set", "ON_ERROR_STOP=1",
      "--host", socketDirectory, "--port", String(port),
      "--username", "deploy", "--dbname", databaseName,
      "--command",
      "SELECT EXISTS (SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid " +
      "WHERE t.typname='AdminAuditAction' AND e.enumlabel='PAYMENT_PROVIDER_CONFIRMED_UNPAID')"
    ], { env: localEnv, timeout: 30000 });
    const refundedStatusEnumOutput = run("psql", [
      "--no-psqlrc", "--no-align", "--tuples-only", "--quiet",
      "--set", "ON_ERROR_STOP=1",
      "--host", socketDirectory, "--port", String(port),
      "--username", "deploy", "--dbname", databaseName,
      "--command",
      "SELECT EXISTS (SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid " +
      "WHERE t.typname='CheckoutPaymentAttemptStatus' AND e.enumlabel='REFUNDED')"
    ], { env: localEnv, timeout: 30000 });
    const restoreHistory = parseRestoreMigrationHistory(
      historyOutput,
      releaseMigrations,
      enumOutput.trim() === "t",
      refundedStatusEnumOutput.trim() === "t",
    );
    if (restoreHistory.appliedCount !== restoreSummary.migrationCount) {
      throw new Error("Restored migration count differs from the checksum-verified migration history.");
    }
    restoreSummary = {
      ...restoreSummary,
      migrationPlan: restoreHistory.action,
      targetReleaseMigrationCount: releaseMigrations.size,
    };
  } finally {
    const pidFile = path.join(dataDirectory, "postmaster.pid");
    if (started || fs.existsSync(pidFile)) {
      try {
        run("pg_ctl", [
          "-D", dataDirectory,
          "-m", "fast",
          "-w", "stop",
          "-t", "60"
        ], { timeout: 90000 });
        stopped = true;
      } catch {
        cleanupAllowed = false;
      }
    } else {
      stopped = true;
    }

    if (cleanupAllowed && stopped) {
      const resolvedRoot = fs.realpathSync(BACKUP_ROOT);
      const resolvedTemp = fs.realpathSync(tempRoot);
      if (resolvedTemp.startsWith(resolvedRoot + "/.db-restore-check-")) {
        fs.rmSync(resolvedTemp, { recursive: true, force: true });
        console.log("DATABASE_RESTORE_TEMP_CLEANUP=PASS");
      } else {
        throw new Error("Database restore temporary directory failed its cleanup path guard.");
      }
    } else {
      console.error("DATABASE_RESTORE_TEMP_CLEANUP=BLOCKED; temporary PostgreSQL shutdown requires operator review.");
      throw new Error("Temporary PostgreSQL server did not stop cleanly.");
    }
  }

  if (!restoreSummary) throw new Error("Database restore result was not verified.");
  const evidence = {
    version: 1,
    status: "PASS",
    environment: "STAGING_ONLY",
    testedAt: new Date().toISOString(),
    sourceBackupDirectory: backup.name,
    sourceCommit: backup.manifest.sourceCommit,
    sourceReleaseRoot: release.releaseRoot,
    stagingDatabase: EXPECTED_DATABASE,
    stagingDatabaseAccess: "READ_ONLY",
    isolatedRestoreTarget: "local-postgresql-unix-socket",
    networkListener: "disabled",
    postgresMajorVersion: liveDatabase.majorVersion,
    restoredPublicTables: restoreSummary.tableCount,
    restoredAppliedMigrations: restoreSummary.migrationCount,
    restoredMigrationHistoryVerified: true,
    restoreMigrationAction: restoreSummary.migrationPlan,
    targetReleaseMigrationCount: restoreSummary.targetReleaseMigrationCount,
    temporaryClusterStopped: true,
    temporaryClusterRemoved: true
  };
  const evidencePath = path.join(backup.full, "database-restore-rehearsal.json");
  writeNewPrivateFile(evidencePath, JSON.stringify(evidence, null, 2) + "\n", {
    expectedUid: process.getuid(),
    mode: 0o600
  });

  console.log("DATABASE_RESTORE_REHEARSAL=PASS");
  console.log("RESTORE_TARGET=isolated-local-postgresql; major=" + liveDatabase.majorVersion);
  console.log("RESTORED_PUBLIC_TABLES=" + restoreSummary.tableCount);
  console.log("RESTORED_APPLIED_MIGRATIONS=" + restoreSummary.migrationCount);
  console.log("RESTORED_MIGRATION_HISTORY=PASS; checksums match immutable release; action=" + restoreSummary.migrationPlan);
  console.log("DATABASE_RESTORE_EVIDENCE=RECORDED; private mode=0600");
  console.log("STAGING_ACTIVE_API_SLOT=" + liveEnvironment.activeSlot.slot + "; active API was not restarted.");
  console.log("STAGING_DATABASE_ACCESS=READ_ONLY; no writes were sent to the Staging database.");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch {
    console.error("DATABASE_RESTORE_REHEARSAL=FAILED; backup details and connection information were withheld.");
    process.exitCode = 1;
  }
}
