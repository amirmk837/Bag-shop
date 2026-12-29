#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveStagingReleaseContext } from "./staging-release-context.mjs";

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
  const expectedReleaseRoot = path.join("/var/www/persoona-staging-releases", manifest.sourceCommit);
  if (
    manifest.release?.sourceCommit !== manifest.sourceCommit ||
    manifest.release?.immutable !== true ||
    manifest.release?.releaseRoot !== expectedReleaseRoot ||
    manifest.release?.backendRoot !== path.join(expectedReleaseRoot, "back-end") ||
    manifest.release?.frontendDistRoot !== path.join(expectedReleaseRoot, "front-end", "dist")
  ) {
    return { ok:false, reason:"release_metadata" };
  }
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

export function sameFileSnapshot(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function resolveCandidateArchiveSource(candidateUploadRoot, liveUploadRoot, preservedRoot) {
  const candidateStat = fs.lstatSync(candidateUploadRoot);
  if (!candidateStat.isSymbolicLink()) {
    if (!candidateStat.isDirectory()) throw new Error("Candidate upload root is not a directory or an approved symlink.");
    return { sourceRoot:candidateUploadRoot, kind:"candidate-directory" };
  }

  if (
    fs.readlinkSync(candidateUploadRoot) !== liveUploadRoot ||
    fs.realpathSync(candidateUploadRoot) !== fs.realpathSync(liveUploadRoot)
  ) {
    throw new Error("Candidate uploads symlink does not resolve to the approved Live Staging store.");
  }

  const preservedStat = fs.lstatSync(preservedRoot);
  if (!preservedStat.isDirectory() || preservedStat.isSymbolicLink()) {
    throw new Error("Preserved Candidate uploads root is missing or unsafe.");
  }
  const entries = fs.readdirSync(preservedRoot, {withFileTypes:true});
  if (
    entries.length !== 1 ||
    !entries[0].isDirectory() ||
    !/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$/.test(entries[0].name)
  ) {
    throw new Error("Preserved Candidate upload snapshot directory is ambiguous or invalid.");
  }

  const sourceRoot = path.join(preservedRoot, entries[0].name, "uploads");
  const sourceStat = fs.lstatSync(sourceRoot);
  if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) {
    throw new Error("Preserved Candidate upload source is not a real directory.");
  }
  return { sourceRoot, kind:"preserved-candidate-directory" };
}

async function snapshotDirectory(root) {
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error("Upload restore-test root is not a real directory.");
  }
  const files = [];
  async function walk(current, relative) {
    const entries = fs.readdirSync(current, {withFileTypes:true})
      .sort((a,b)=>a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(current,entry.name);
      const rel = relative ? relative + "/" + entry.name : entry.name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) throw new Error("Upload restore-test contains a symbolic link.");
      if (stat.isDirectory()) await walk(absolute,rel);
      else if (stat.isFile()) files.push({path:rel,size:stat.size,sha256:await hashFile(absolute)});
      else throw new Error("Upload restore-test contains a non-regular filesystem entry.");
    }
  }
  await walk(root,"");
  return files;
}

async function restoreAndCompareUploads(archivePath, sourceRoot, backupDirectory, expectedCount) {
  const sourceBefore = await snapshotDirectory(sourceRoot);
  if (sourceBefore.length !== expectedCount) {
    throw new Error("Current Staging upload source count differs from the protected snapshot.");
  }

  const temporary = path.join(
    backupDirectory,
    ".restore-check-" + crypto.randomBytes(6).toString("hex")
  );
  if (!temporary.startsWith(backupDirectory + "/.restore-check-") || fs.existsSync(temporary)) {
    throw new Error("Upload restore-test path failed its guard.");
  }
  fs.mkdirSync(temporary,{mode:0o700});
  try {
    try {
      execFileSync("tar",["-xzf",archivePath,"-C",temporary],{
        stdio:["ignore","ignore","ignore"],timeout:120000
      });
    } catch {
      throw new Error("Upload archive extraction failed.");
    }
    const restoredRoot=path.join(temporary,"uploads");
    const restored=await snapshotDirectory(restoredRoot);
    const sourceAfter=await snapshotDirectory(sourceRoot);
    if (!sameFileSnapshot(sourceBefore,sourceAfter) ||
        !sameFileSnapshot(sourceBefore,restored)) {
      throw new Error("Upload archive restore did not reproduce the unchanged Staging source tree.");
    }
    return restored.length;
  } finally {
    const resolvedBackup=fs.realpathSync(backupDirectory);
    const resolvedTemporary=fs.realpathSync(temporary);
    if (resolvedTemporary.startsWith(resolvedBackup + "/.restore-check-")) {
      fs.rmSync(resolvedTemporary,{recursive:true,force:true});
    }
  }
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
  const hasReleaseRoot = Boolean(process.env.PERSOONA_STAGING_RELEASE_ROOT);
  const hasReleaseSha = Boolean(process.env.PERSOONA_STAGING_RELEASE_SHA);
  if (hasReleaseRoot !== hasReleaseSha) {
    throw new Error("Both immutable Staging release identity values must be supplied together.");
  }
  const release = hasReleaseRoot ? resolveStagingReleaseContext({
    releaseRoot: process.env.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: process.env.PERSOONA_STAGING_RELEASE_SHA,
  }) : null;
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
  if (!validation.ok || (release && manifest.sourceCommit !== release.releaseSha)) {
    throw new Error("Latest Staging backup manifest is incomplete or is not bound to the exact immutable release.");
  }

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
    if (paths.length === 0 || paths.some(item=>item.startsWith("/") ||
        item.split("/").includes("..") || !(item === "uploads" || item.startsWith("uploads/")))) {
      throw new Error("Upload archive contains an empty or unsafe path list.");
    }
  }

  const liveRestored=await restoreAndCompareUploads(
    path.join(latest.full,"live-uploads.tar.gz"),
    "/var/www/persoona-staging/back-end/public/uploads",
    latest.full,
    manifest.uploads.live.fileCount
  );
  const candidateArchiveSource = resolveCandidateArchiveSource(
    "/var/www/persoona-staging-candidate/back-end/public/uploads",
    "/var/www/persoona-staging/back-end/public/uploads",
    "/var/www/persoona-staging-candidate/back-end/public/uploads-preserved"
  );
  const candidateRestored=await restoreAndCompareUploads(
    path.join(latest.full,"candidate-uploads.tar.gz"),
    candidateArchiveSource.sourceRoot,
    latest.full,
    manifest.uploads.candidate.fileCount
  );

  console.log("BACKUP_VERIFY_STATUS=PASS");
  console.log("BACKUP_DIRECTORY_NAME="+latest.name);
  console.log("BACKUP_FILES_SHA256=PASS; files="+REQUIRED_FILES.length);
  console.log("DATABASE_ARCHIVE_STRUCTURE=PASS; TOC entries="+restoreEntries);
  console.log("LIVE_UPLOAD_ARCHIVE_STRUCTURE=PASS; files="+manifest.uploads.live.fileCount);
  console.log("CANDIDATE_UPLOAD_ARCHIVE_STRUCTURE=PASS; files="+manifest.uploads.candidate.fileCount);
  console.log("CANDIDATE_UPLOAD_ARCHIVE_SOURCE="+candidateArchiveSource.kind);
  console.log("UPLOAD_RESTORE_REHEARSAL=PASS; Live files="+liveRestored+"; Candidate files="+candidateRestored);
  console.log("RESTORE_TEST_TEMP_CLEANUP=PASS; source upload trees unchanged");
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
