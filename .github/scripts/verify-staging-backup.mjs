#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BACKUP_ROOT = path.join(os.homedir(), "persoona-staging-backups");
const EXPECTED_DATABASE = "persoona_staging";
const REQUIRED_FILES = [
  "staging-database.dump",
  "staging-database-restore-list.txt",
  "live-uploads.tar.gz",
  "candidate-uploads.tar.gz",
  "staging-api-systemd-unit.txt",
  "nginx-effective-config.txt"
];

export function validateBackupManifest(manifest, directoryName, backupDirectory) {
  if (!manifest || manifest.environment !== "STAGING_ONLY") return { ok:false, reason:"environment" };
  if (!/^[0-9a-f]{40}$/.test(manifest.sourceCommit || "")) return { ok:false, reason:"source_commit" };
  if (!directoryName.startsWith("persoona-staging-backup-") ||
      !directoryName.includes("-" + manifest.sourceCommit.slice(0,12) + "-")) {
    return { ok:false, reason:"directory_name" };
  }
  if (manifest.location !== backupDirectory) return { ok:false, reason:"directory_location" };
  if (manifest.database?.name !== EXPECTED_DATABASE ||
      manifest.database?.roleIdentityVerified !== true ||
      manifest.database?.hostIdentityIndependentlyPinned !== true ||
      !Number.isInteger(manifest.database?.restoreListEntries) ||
      manifest.database.restoreListEntries < 1 ||
      manifest.database?.serviceRoleCanCreateDatabase !== false ||
      !String(manifest.database?.restoreRehearsal || "").startsWith("BLOCKED")) {
    return { ok:false, reason:"database_metadata" };
  }
  if (manifest.rollbackConfiguration?.systemdUnitSnapshot !== "PASS" ||
      manifest.rollbackConfiguration?.nginxEffectiveConfigurationSnapshot !== "PASS") {
    return { ok:false, reason:"rollback_metadata" };
  }
  if (manifest.uploads?.liveSnapshotStable !== true ||
      manifest.uploads?.candidateSnapshotStable !== true ||
      !Number.isInteger(manifest.uploads?.live?.fileCount) ||
      !Number.isInteger(manifest.uploads?.candidate?.fileCount) ||
      manifest.uploads.live.fileCount < 0 ||
      manifest.uploads.candidate.fileCount < 0) {
    return { ok:false, reason:"upload_metadata" };
  }

  const entries = Object.keys(manifest.files || {}).sort();
  if (JSON.stringify(entries) !== JSON.stringify([...REQUIRED_FILES].sort())) {
    return { ok:false, reason:"file_manifest" };
  }
  for (const name of REQUIRED_FILES) {
    const item = manifest.files[name];
    if (!item || !Number.isSafeInteger(item.bytes) || item.bytes <= 0 ||
        !/^[0-9a-f]{64}$/.test(item.sha256 || "")) {
      return { ok:false, reason:"file_entry" };
    }
  }
  for (const [uploadKey, archiveName] of [
    ["live","live-uploads.tar.gz"],
    ["candidate","candidate-uploads.tar.gz"]
  ]) {
    const archive = manifest.uploads[uploadKey]?.archive;
    if (archive?.bytes !== manifest.files[archiveName].bytes ||
        archive?.sha256 !== manifest.files[archiveName].sha256) {
      return { ok:false, reason:"upload_archive_reference" };
    }
  }
  return { ok:true };
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function requirePrivateOwnedFile(filePath, expectedUid) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== expectedUid ||
      (stat.mode & 0o777) !== 0o600) {
    throw new Error("Backup file ownership, type, or permissions are invalid.");
  }
  return stat;
}

function runArchiveListing(command, args) {
  try {
    return execFileSync(command, args, {
      encoding:"utf8",
      stdio:["ignore","pipe","ignore"],
      timeout:120000,
      maxBuffer:64*1024*1024
    });
  } catch {
    throw new Error("Backup archive structural verification failed.");
  }
}

async function verifyLatestBackup() {
  if (!fs.existsSync(BACKUP_ROOT)) {
    console.log("BACKUP_VERIFY_STATUS=NO_BACKUP_PRESENT");
    return;
  }
  const uid = process.getuid?.();
  const rootStat = fs.lstatSync(BACKUP_ROOT);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || rootStat.uid !== uid ||
      (rootStat.mode & 0o777) !== 0o700) {
    throw new Error("Private backup root ownership or permissions are invalid.");
  }

  const candidates = fs.readdirSync(BACKUP_ROOT, {withFileTypes:true})
    .filter(entry => entry.isDirectory() && entry.name.startsWith("persoona-staging-backup-"))
    .map(entry => {
      const full = path.join(BACKUP_ROOT, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700) {
        throw new Error("Backup directory ownership or permissions are invalid.");
      }
      return { name:entry.name, full, mtimeMs:stat.mtimeMs };
    })
    .sort((a,b)=>b.mtimeMs-a.mtimeMs);

  if (candidates.length === 0) {
    console.log("BACKUP_VERIFY_STATUS=NO_BACKUP_PRESENT");
    return;
  }

  const latest = candidates[0];
  const manifestPath = path.join(latest.full, "manifest.json");
  requirePrivateOwnedFile(manifestPath, uid);
  const manifest = JSON.parse(fs.readFileSync(manifestPath,"utf8"));
  const validation = validateBackupManifest(manifest,latest.name,latest.full);
  if (!validation.ok) throw new Error("Latest Staging backup manifest is incomplete or inconsistent.");

  for (const name of REQUIRED_FILES) {
    const filePath = path.join(latest.full,name);
    const stat = requirePrivateOwnedFile(filePath,uid);
    const expected = manifest.files[name];
    if (stat.size !== expected.bytes || await hashFile(filePath) !== expected.sha256) {
      throw new Error("Staging backup file size or SHA-256 verification failed.");
    }
  }

  const restoreListing = runArchiveListing("pg_restore",["--list",path.join(latest.full,"staging-database.dump")]);
  const restoreEntries = restoreListing.split(/\r?\n/).filter(line=>line && !line.startsWith(";")).length;
  if (restoreEntries !== manifest.database.restoreListEntries) {
    throw new Error("Staging database archive TOC count differs from the backup manifest.");
  }

  for (const name of ["live-uploads.tar.gz","candidate-uploads.tar.gz"]) {
    const listing = runArchiveListing("tar",["-tzf",path.join(latest.full,name)]);
    const paths = listing.split(/\r?\n/).filter(Boolean);
    if (paths.length === 0 || paths.some(item=>item.startsWith("/") || item.split("/").includes(".."))) {
      throw new Error("Upload archive contains an empty or unsafe path list.");
    }
  }

  console.log("BACKUP_VERIFY_STATUS=PASS");
  console.log("BACKUP_DIRECTORY_NAME="+latest.name);
  console.log("BACKUP_FILES_SHA256=PASS; files="+REQUIRED_FILES.length);
  console.log("DATABASE_ARCHIVE_STRUCTURE=PASS; TOC entries="+restoreEntries);
  console.log("LIVE_UPLOAD_ARCHIVE_STRUCTURE=PASS; files="+manifest.uploads.live.fileCount);
  console.log("CANDIDATE_UPLOAD_ARCHIVE_STRUCTURE=PASS; files="+manifest.uploads.candidate.fileCount);
  console.log("PRIVATE_PERMISSIONS=PASS; directories=0700; files=0600");
  console.log("DATABASE_RESTORE_REHEARSAL=NOT_RUN; Staging role lacks CREATEDB.");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await verifyLatestBackup();
  } catch {
    console.error("BACKUP_VERIFY_STATUS=FAILED; backup details and private paths were withheld.");
    process.exitCode = 1;
  }
}
