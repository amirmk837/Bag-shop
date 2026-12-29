#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

export const STAGING_RELEASES_ROOT = "/var/www/persoona-staging-releases";
export const STAGING_API_CURRENT_LINK = "/var/www/persoona-staging-api-current";
export const STAGING_WEB_CURRENT_LINK = "/var/www/persoona-staging-web-current";
export const STAGING_LIVE_BACKEND = "/var/www/persoona-staging/back-end";
export const STAGING_CANDIDATE_BACKEND = "/var/www/persoona-staging-candidate/back-end";

function fail(message) {
  throw new Error(message);
}

function requireDirectory(directory, label) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail(label + " must be a real directory, not a symlink.");
  const real = fs.realpathSync(directory);
  if (real !== path.resolve(directory)) fail(label + " path is redirected.");
  return real;
}

function requireRegularFile(filePath, label, maxBytes = 1024 * 1024) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) {
    fail(label + " must be a bounded regular file, not a symlink.");
  }
  return fs.readFileSync(filePath, "utf8");
}

export function validateReleaseSha(value) {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

/**
 * Resolves a fully prepared immutable Staging release.
 *
 * The target is deliberately explicit: no fallback to Live or Candidate is
 * allowed. A release must have the exact SHA as its directory name and in
 * its private preparation marker before operational helpers may use it.
 */
export function resolveStagingReleaseContext(input = process.env, options = {}) {
  const releasesRoot = path.resolve(options.releasesRoot ?? input.PERSOONA_STAGING_RELEASES_ROOT ?? STAGING_RELEASES_ROOT);
  const releaseSha = input.releaseSha ?? input.PERSOONA_STAGING_RELEASE_SHA;
  const suppliedRoot = input.releaseRoot ?? input.PERSOONA_STAGING_RELEASE_ROOT;

  if (!validateReleaseSha(releaseSha)) fail("An exact 40-character Staging release SHA is required.");
  if (typeof suppliedRoot !== "string" || suppliedRoot.length === 0) fail("An explicit Staging release root is required.");

  const releaseRoot = path.resolve(suppliedRoot);
  const expectedRoot = path.join(releasesRoot, releaseSha);
  if (releaseRoot !== expectedRoot || path.dirname(releaseRoot) !== releasesRoot) {
    fail("Staging release root does not match the SHA-pinned release allowlist.");
  }
  requireDirectory(releasesRoot, "Staging releases root");
  requireDirectory(releaseRoot, "Staging release root");

  const backendRoot = path.join(releaseRoot, "back-end");
  const frontendRoot = path.join(releaseRoot, "front-end");
  const frontendDistRoot = path.join(frontendRoot, "dist");
  requireDirectory(backendRoot, "Staging release backend");
  requireDirectory(frontendRoot, "Staging release frontend");
  requireDirectory(frontendDistRoot, "Staging release frontend build");

  const packagePath = path.join(backendRoot, "package.json");
  const schemaPath = path.join(backendRoot, "prisma", "schema.prisma");
  const migrationsRoot = path.join(backendRoot, "prisma", "migrations");
  requireRegularFile(packagePath, "Staging backend package manifest");
  requireRegularFile(schemaPath, "Staging Prisma schema");
  requireDirectory(migrationsRoot, "Staging Prisma migrations");
  requireRegularFile(path.join(migrationsRoot, "migration_lock.toml"), "Staging Prisma migration lock");

  const markerPath = path.join(releaseRoot, ".persoona-release.json");
  const marker = JSON.parse(requireRegularFile(markerPath, "Staging release preparation marker", 16 * 1024));
  if (
    marker?.version !== 1 ||
    marker?.status !== "PREPARED" ||
    marker?.immutable !== true ||
    marker?.sourceCommit !== releaseSha ||
    marker?.backendDirectory !== "back-end" ||
    marker?.frontendBuildDirectory !== "front-end/dist"
  ) {
    fail("Staging release preparation marker does not prove the exact immutable release.");
  }

  return Object.freeze({
    releaseSha,
    releaseRoot,
    backendRoot,
    frontendRoot,
    frontendDistRoot,
    markerPath,
    marker,
  });
}

/**
 * Accepts only known Staging API slots. The active API process may remain on
 * the old Live/Candidate slot during preparation and database migration, or
 * run from a SHA-named immutable release after an API pointer switch.
 */
export function validateActiveStagingApiLocation({ workingDirectory, processCwd }, options = {}) {
  if (typeof workingDirectory !== "string" || typeof processCwd !== "string") {
    fail("Staging API service location metadata is incomplete.");
  }

  const liveBackend = options.liveBackend ?? STAGING_LIVE_BACKEND;
  const candidateBackend = options.candidateBackend ?? STAGING_CANDIDATE_BACKEND;
  const apiCurrentLink = options.apiCurrentLink ?? STAGING_API_CURRENT_LINK;
  const releasesRoot = options.releasesRoot ?? STAGING_RELEASES_ROOT;
  const allowedWorkingDirectories = new Set([
    liveBackend,
    candidateBackend,
    apiCurrentLink,
  ]);
  if (!allowedWorkingDirectories.has(workingDirectory)) {
    fail("Staging API systemd WorkingDirectory is outside the approved Staging slots.");
  }

  const resolvedCwd = path.resolve(processCwd);
  if (resolvedCwd === liveBackend || resolvedCwd === candidateBackend) {
    if (path.resolve(workingDirectory) !== resolvedCwd) {
      fail("Staging API process CWD does not match its configured fixed slot.");
    }
    return { slot: resolvedCwd === liveBackend ? "LIVE" : "CANDIDATE", processCwd: resolvedCwd };
  }

  const escapedRoot = String(releasesRoot).replace(/[.*+?^${}()|[\]\\]/g, "\\  if (resolvedCwd === STAGING_LIVE_BACKEND || resolvedCwd === STAGING_CANDIDATE_BACKEND) {
    if (path.resolve(workingDirectory) !== resolvedCwd) {
      fail("Staging API process CWD does not match its configured fixed slot.");
    }
    return { slot: resolvedCwd === STAGING_LIVE_BACKEND ? "LIVE" : "CANDIDATE", processCwd: resolvedCwd };
  }

  const releaseMatch = resolvedCwd.match(/^\/var\/www\/persoona-staging-releases\/([0-9a-f]{40})\/back-end$/);");
  const releaseMatch = resolvedCwd.match(new RegExp("^" + escapedRoot + "/([0-9a-f]{40})/back-end$"));
  if (!releaseMatch) fail("Staging API process is not running from an approved Staging backend.");
  if (workingDirectory === apiCurrentLink) {
    const pointerTarget = fs.realpathSync(apiCurrentLink);
    if (pointerTarget !== resolvedCwd) fail("Staging API current pointer does not match the active process CWD.");
  } else if (path.resolve(workingDirectory) !== resolvedCwd) {
    fail("Staging API process CWD does not match its configured release slot.");
  }
  return { slot: "RELEASE", releaseSha: releaseMatch[1], processCwd: resolvedCwd };
}
