#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseStagingDatabaseUrl } from "./inspect-staging-database.mjs";
import { resolveCandidateArchiveSource } from "./verify-staging-backup.mjs";
import { resolveStagingReleaseContext } from "./staging-release-context.mjs";

const SERVICE = "persoona-staging-api.service";
const LIVE_UPLOAD_ROOT = "/var/www/persoona-staging/back-end/public/uploads";
const CANDIDATE_UPLOAD_ROOT = "/var/www/persoona-staging-candidate/back-end/public/uploads";
const LEGACY_CANDIDATE_ROOT = "/var/www/persoona-staging-candidate";
const BACKUP_PARENT = path.join(os.homedir(), "persoona-staging-backups");
let backupPhase = "startup";
const EXPECTED_DB = "persoona_staging";
const REQUIRED_RUNTIME = {
  NODE_ENV: "production",
  STAGING_ENVIRONMENT: "true",
  PORT: "5001",
  ZARINPAL_SANDBOX: "true",
  ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
  PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback"
};

export function validateStagingRuntime(env) {
  const missingOrWrong = Object.entries(REQUIRED_RUNTIME)
    .filter(([key, expected]) => env?.[key] !== expected)
    .map(([key]) => key);
  return { ok: missingOrWrong.length === 0, missingOrWrong };
}

export function buildPgEnvironment(connectionString, baseEnv = {}) {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  const user = decodeURIComponent(url.username);
  if (!database || !user || !url.hostname) throw new Error("Database identity is incomplete.");

  const env = {
    ...baseEnv,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGDATABASE: database,
    PGUSER: user,
    PGPASSWORD: decodeURIComponent(url.password),
    PGCONNECT_TIMEOUT: "10"
  };

  const parameterMap = {
    sslmode: "PGSSLMODE",
    sslrootcert: "PGSSLROOTCERT",
    sslcert: "PGSSLCERT",
    sslkey: "PGSSLKEY",
    application_name: "PGAPPNAME",
    connect_timeout: "PGCONNECT_TIMEOUT"
  };
  for (const [parameter, variable] of Object.entries(parameterMap)) {
    const value = url.searchParams.get(parameter);
    if (value) env[variable] = value;
  }
  return env;
}

export function buildPgDumpArgs(outputFile) {
  return ["--no-password", "--format=custom", "--no-owner", "--no-acl", "--file=" + outputFile];
}

function getServiceEnvironment() {
  const pidText = execFileSync(
    "systemctl",
    ["show", SERVICE, "--property=MainPID", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();
  if (!/^[1-9][0-9]*$/.test(pidText)) throw new Error("Staging process is unavailable.");

  const raw = fs.readFileSync("/proc/" + pidText + "/environ");
  const values = {};
  for (const item of raw.toString("utf8").split("\0")) {
    const splitAt = item.indexOf("=");
    if (splitAt <= 0) continue;
    const key = item.slice(0, splitAt);
    if (Object.hasOwn(REQUIRED_RUNTIME, key) || key === "DATABASE_URL") {
      values[key] = item.slice(splitAt + 1);
    }
  }
  return values;
}

function hashFile(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

async function hashLargeFile(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function snapshotDirectory(root) {
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error("An upload root is not a real directory.");
  }
  const files = [];
  function walk(current, relative) {
    const entries = fs.readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      const rel = relative ? relative + "/" + entry.name : entry.name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) throw new Error("Upload tree contains a symbolic link.");
      if (stat.isDirectory()) walk(absolute, rel);
      else if (stat.isFile()) files.push({ path: rel, size: stat.size, sha256: hashFile(absolute) });
      else throw new Error("Upload tree contains a non-regular filesystem entry.");
    }
  }
  walk(root, "");
  return files;
}

function runTar(sourceDirectory, destinationFile) {
  const result = spawnSync(
    "tar",
    ["--numeric-owner", "--xattrs", "--acls", "--sort=name", "-czf", destinationFile,
      "-C", path.dirname(sourceDirectory), path.basename(sourceDirectory)],
    { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 120000 }
  );
  if (result.error || result.status !== 0) throw new Error("Upload archive creation failed.");
  fs.chmodSync(destinationFile, 0o600);
  const verify = spawnSync("tar", ["-tzf", destinationFile], {
    encoding: "utf8", stdio: "ignore", timeout: 120000
  });
  if (verify.error || verify.status !== 0) throw new Error("Upload archive integrity check failed.");
}

function inspectDatabase(connectionString, backendRoot) {
  const releaseRequire = createRequire(path.join(backendRoot, "package.json"));
  const { Client } = releaseRequire("pg");
  return (async () => {
    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 8000,
      statement_timeout: 8000,
      query_timeout: 10000
    });
    let opened = false;
    try {
      await client.connect();
      await client.query("BEGIN TRANSACTION READ ONLY");
      opened = true;
      const result = await client.query(
        "SELECT current_database() AS database_name, current_user AS role_name, " +
        "current_setting('transaction_read_only') AS transaction_read_only, " +
        "(SELECT rolcreatedb FROM pg_roles WHERE rolname = current_user) AS can_create_database, " +
        "pg_database_size(current_database())::text AS database_size_bytes"
      );
      const row = result.rows[0] ?? {};
      if (row.database_name !== EXPECTED_DB || row.transaction_read_only !== "on" || !row.role_name) {
        throw new Error("Connected database identity is not the dedicated read-only Staging target.");
      }
      await client.query("ROLLBACK");
      opened = false;
      return {
        databaseName: row.database_name,
        roleName: row.role_name,
        canCreateDatabase: row.can_create_database === true,
        databaseSizeBytes: Number(row.database_size_bytes)
      };
    } finally {
      if (opened) {
        try { await client.query("ROLLBACK"); } catch {}
      }
      try { await client.end(); } catch {}
    }
  })();
}

function runPgDump(env, outputFile, listingFile) {
  const dump = spawnSync("pg_dump", buildPgDumpArgs(outputFile), {
    env, encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 20 * 60 * 1000
  });
  if (dump.error || dump.status !== 0) throw new Error("Staging database dump failed; provider details were withheld.");
  if (!fs.statSync(outputFile).isFile() || fs.statSync(outputFile).size === 0) throw new Error("Staging database dump is empty.");
  fs.chmodSync(outputFile, 0o600);

  const listing = spawnSync("pg_restore", ["--list", outputFile], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120000, maxBuffer: 64 * 1024 * 1024
  });
  if (listing.error || listing.status !== 0 || !listing.stdout) throw new Error("Staging database archive verification failed.");
  fs.writeFileSync(listingFile, listing.stdout, { mode: 0o600, flag: "wx" });
  return listing.stdout.split(/\r?\n/).filter((line) => line && !line.startsWith(";")).length;
}

function safeCommand(command, args, optional = false) {
  const result = spawnSync(command, args, {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000, maxBuffer: 8 * 1024 * 1024
  });
  if (result.error || result.status !== 0 || !result.stdout) {
    if (optional) return null;
    throw new Error("Required Staging configuration snapshot failed.");
  }
  return result.stdout;
}

async function main() {
  process.umask(0o077);
  backupPhase = "verify_service_runtime";
  const executionUser = execFileSync("id", ["-un"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000
  }).trim();
  if (process.getuid?.() === 0 || executionUser !== "deploy") {
    throw new Error("Backup must run as the dedicated non-root Staging service account.");
  }

  const release = resolveStagingReleaseContext({
    releaseRoot: process.env.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: process.env.PERSOONA_STAGING_RELEASE_SHA,
  });
  const runtime = getServiceEnvironment();
  const runtimeCheck = validateStagingRuntime(runtime);
  if (!runtimeCheck.ok) throw new Error("Staging runtime isolation checks failed.");

  backupPhase = "verify_database_identity";
  const parsed = parseStagingDatabaseUrl(runtime.DATABASE_URL, {
    host: process.env.STAGING_EXPECTED_DATABASE_HOST,
    roleName: process.env.STAGING_EXPECTED_DATABASE_ROLE
  });
  if (!parsed.ok) throw new Error("Staging database identity could not be independently verified.");

  const pgEnv = buildPgEnvironment(parsed.connectionString, process.env);
  if (pgEnv.PGDATABASE !== EXPECTED_DB || pgEnv.PGUSER === "persoona_app" ||
      pgEnv.PGUSER !== process.env.STAGING_EXPECTED_DATABASE_ROLE) {
    throw new Error("Staging database target does not satisfy the independent identity pins.");
  }

  backupPhase = "inspect_read_only_database";
  const db = await inspectDatabase(parsed.connectionString, release.backendRoot);
  if (!Number.isFinite(db.databaseSizeBytes) || db.databaseSizeBytes <= 0) {
    throw new Error("Staging database size could not be established.");
  }

  const homeDirectory = os.homedir();
  const homeStat = fs.lstatSync(homeDirectory);
  if (!homeStat.isDirectory() || homeStat.isSymbolicLink() || homeStat.uid !== process.getuid()) {
    throw new Error("Dedicated Staging service-account home directory is not trusted.");
  }
  fs.accessSync(homeDirectory, fs.constants.W_OK | fs.constants.X_OK);
  if (!fs.existsSync(BACKUP_PARENT)) {
    fs.mkdirSync(BACKUP_PARENT, { mode: 0o700 });
  }
  const backupParentStat = fs.lstatSync(BACKUP_PARENT);
  if (!backupParentStat.isDirectory() || backupParentStat.isSymbolicLink() || backupParentStat.uid !== process.getuid()) {
    throw new Error("Private backup parent is not owned by the Staging service account.");
  }
  fs.chmodSync(BACKUP_PARENT, 0o700);
  fs.accessSync(BACKUP_PARENT, fs.constants.W_OK | fs.constants.X_OK);
  backupPhase = "verify_private_backup_storage";
  const fsInfo = fs.statfsSync(BACKUP_PARENT);
  const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
  backupPhase = "snapshot_upload_sources";
  const liveBefore = snapshotDirectory(LIVE_UPLOAD_ROOT);
  const candidateArchiveSource = resolveCandidateArchiveSource(
    CANDIDATE_UPLOAD_ROOT,
    LIVE_UPLOAD_ROOT,
    path.join(LEGACY_CANDIDATE_ROOT, "back-end", "public", "uploads-preserved")
  );
  const candidateBefore = snapshotDirectory(candidateArchiveSource.sourceRoot);
  if (candidateBefore.length !== 30) {
    throw new Error("Preserved Candidate upload source must contain exactly 30 regular files.");
  }
  const uploadBytes = [...liveBefore, ...candidateBefore].reduce((total, file) => total + file.size, 0);
  const requiredBytes = Math.ceil(db.databaseSizeBytes * 1.5) + uploadBytes + (512 * 1024 * 1024);
  if (freeBytes < requiredBytes) throw new Error("Staging backup disk-space safety threshold was not met.");

  const sourceSha = release.releaseSha;
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) throw new Error("Backup source revision is invalid.");

  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const backupDirectory = path.join(
    BACKUP_PARENT,
    "persoona-staging-backup-" + timestamp + "-" + sourceSha.slice(0, 12) + "-" + crypto.randomBytes(3).toString("hex")
  );
  if (!backupDirectory.startsWith(BACKUP_PARENT + "/persoona-staging-backup-")) throw new Error("Backup destination failed its path guard.");
  if (fs.existsSync(backupDirectory)) throw new Error("Backup destination already exists.");
  fs.mkdirSync(backupDirectory, { mode: 0o700 });
  fs.chmodSync(backupDirectory, 0o700);

  let success = false;
  try {
    const dumpPath = path.join(backupDirectory, "staging-database.dump");
    const restoreListPath = path.join(backupDirectory, "staging-database-restore-list.txt");
    backupPhase = "create_database_dump";
    const dumpEntries = runPgDump(pgEnv, dumpPath, restoreListPath);

    backupPhase = "archive_live_uploads";
    const liveArchive = path.join(backupDirectory, "live-uploads.tar.gz");
    runTar(LIVE_UPLOAD_ROOT, liveArchive);
    const liveAfter = snapshotDirectory(LIVE_UPLOAD_ROOT);
    if (JSON.stringify(liveBefore) !== JSON.stringify(liveAfter)) throw new Error("Live Staging uploads changed during their backup snapshot.");

    backupPhase = "archive_preserved_candidate_uploads";
    const candidateArchive = path.join(backupDirectory, "candidate-uploads.tar.gz");
    runTar(candidateArchiveSource.sourceRoot, candidateArchive);
    const candidateAfter = snapshotDirectory(candidateArchiveSource.sourceRoot);
    if (JSON.stringify(candidateBefore) !== JSON.stringify(candidateAfter)) throw new Error("Candidate uploads changed during their backup snapshot.");

    backupPhase = "snapshot_staging_configuration";
    const systemdText = safeCommand("systemctl", ["cat", SERVICE]);
    const systemdPath = path.join(backupDirectory, "staging-api-systemd-unit.txt");
    fs.writeFileSync(systemdPath, systemdText, { mode: 0o600, flag: "wx" });

    const nginxText = safeCommand("sudo", ["-n", "/usr/sbin/nginx", "-T"], true);
    let nginxSnapshot = "BLOCKED";
    if (nginxText && nginxText.includes("staging.persoona.ir") && nginxText.includes("staging-api.persoona.ir")) {
      const nginxPath = path.join(backupDirectory, "nginx-effective-config.txt");
      fs.writeFileSync(nginxPath, nginxText, { mode: 0o600, flag: "wx" });
      nginxSnapshot = "PASS";
    }

    const files = [
      "staging-database.dump",
      "staging-database-restore-list.txt",
      "live-uploads.tar.gz",
      "candidate-uploads.tar.gz",
      "staging-api-systemd-unit.txt"
    ];
    if (nginxSnapshot === "PASS") files.push("nginx-effective-config.txt");
    const checksums = {};
    for (const name of files) {
      const filePath = path.join(backupDirectory, name);
      checksums[name] = {
        bytes: fs.statSync(filePath).size,
        sha256: await hashLargeFile(filePath)
      };
    }

    backupPhase = "write_private_manifest";
    const manifest = {
      createdAt: new Date().toISOString(),
      sourceCommit: sourceSha,
      environment: "STAGING_ONLY",
      release: {
        sourceCommit: release.releaseSha,
        immutable: release.marker.immutable,
        releaseRoot: release.releaseRoot,
        backendRoot: release.backendRoot,
        frontendDistRoot: release.frontendDistRoot,
      },
      database: {
        name: EXPECTED_DB,
        roleIdentityVerified: true,
        hostIdentityIndependentlyPinned: true,
        dumpFormat: "PostgreSQL custom archive",
        restoreListEntries: dumpEntries,
        bytes: checksums["staging-database.dump"].bytes,
        checksum: checksums["staging-database.dump"].sha256,
        restoreRehearsal: db.canCreateDatabase
          ? "NOT_RUN — service role can create a database, but a separate approved scratch restore step is still required"
          : "BLOCKED — the Staging application role lacks CREATEDB; no restore was attempted",
        serviceRoleCanCreateDatabase: db.canCreateDatabase
      },
      uploads: {
        live: { fileCount: liveBefore.length, bytes: liveBefore.reduce((n, f) => n + f.size, 0), archive: checksums["live-uploads.tar.gz"] },
        candidate: { fileCount: candidateBefore.length, bytes: candidateBefore.reduce((n, f) => n + f.size, 0), sourceKind: candidateArchiveSource.kind, archive: checksums["candidate-uploads.tar.gz"] },
        liveSnapshotStable: true,
        candidateSnapshotStable: true
      },
      rollbackConfiguration: {
        systemdUnitSnapshot: "PASS",
        nginxEffectiveConfigurationSnapshot: nginxSnapshot
      },
      files: checksums,
      backupDirectoryPermissions: "0700",
      backupFilePermissions: "0600",
      location: backupDirectory
    };
    fs.writeFileSync(path.join(backupDirectory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", {
      mode: 0o600, flag: "wx"
    });
    success = true;

    console.log("STAGING_DATA_BACKUP=CREATED");
    console.log("DATABASE_DUMP=PASS; archive index entries=" + dumpEntries);
    console.log("LIVE_UPLOAD_ARCHIVE=PASS; files=" + liveBefore.length);
    console.log("CANDIDATE_UPLOAD_ARCHIVE=PASS; files=" + candidateBefore.length + "; source=" + candidateArchiveSource.kind);
    console.log("SYSTEMD_UNIT_SNAPSHOT=PASS");
    console.log("NGINX_EFFECTIVE_CONFIG_SNAPSHOT=" + nginxSnapshot);
    console.log("DATABASE_RESTORE_REHEARSAL=" + (db.canCreateDatabase ? "NOT_RUN" : "BLOCKED_ROLE_LACKS_CREATEDB"));
    console.log("BACKUP_DIRECTORY_NAME=" + path.basename(backupDirectory));
    console.log("BACKUP_DIRECTORY_MODE=0700; BACKUP_FILES_MODE=0600");
    console.log("No application service, Nginx configuration, database contents, or upload source files were changed.");
  } finally {
    if (!success) {
      const resolvedParent = fs.realpathSync(BACKUP_PARENT);
      const resolvedBackup = fs.realpathSync(backupDirectory);
      if (resolvedBackup.startsWith(resolvedParent + "/persoona-staging-backup-") &&
          fs.lstatSync(resolvedBackup).isDirectory()) {
        fs.rmSync(resolvedBackup, { recursive: true, force: true });
      }
    }
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch {
    console.error("STAGING_DATA_BACKUP=FAILED; phase=" + backupPhase + "; failure details and database credentials were withheld.");
    process.exitCode = 1;
  }
}
