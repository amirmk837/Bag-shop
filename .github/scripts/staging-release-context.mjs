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
 * Resolves a fully prepared immutable Staging release. The target is explicit:
 * no fallback to Live or Candidate is allowed. A release must have the exact
 * SHA as its directory name and in its preparation marker.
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

  requireRegularFile(path.join(backendRoot, "package.json"), "Staging backend package manifest");
  requireRegularFile(path.join(backendRoot, "prisma", "schema.prisma"), "Staging Prisma schema");
  const migrationsRoot = path.join(backendRoot, "prisma", "migrations");
  requireDirectory(migrationsRoot, "Staging Prisma migrations");
  requireRegularFile(path.join(migrationsRoot, "migration_lock.toml"), "Staging Prisma migration lock");

  const markerPath = path.join(releaseRoot, ".persoona-release.json");
  const marker = JSON.parse(requireRegularFile(markerPath, "Staging release preparation marker", 16 * 1024));
  if (
    marker?.version !== 1 ||
    marker?.status !== "PREPARED" ||
    marker?.immutable !== true ||
    marker?.sourceCommit !== releaseSha ||
    marker?.releaseRoot !== releaseRoot ||
    marker?.databaseName !== "persoona_staging" ||
    marker?.backendDirectory !== "back-end" ||
    marker?.frontendBuildDirectory !== "front-end/dist" ||
    !/^[0-9a-f]{64}$/.test(marker?.sourceBundleSha256 || "") ||
    !/^[0-9a-f]{40}$/.test(marker?.frontend?.viteConfigBlobSha || "") ||
    marker?.frontend?.siteOrigin !== "https://staging.persoona.ir" ||
    marker?.frontend?.apiOrigin !== "https://staging-api.persoona.ir/api" ||
    marker?.frontend?.paymentFlowReady !== true ||
    marker?.frontend?.serverLivePaymentsAllowed !== false
  ) {
    fail("Staging release preparation marker does not prove the exact immutable Sandbox release.");
  }

  const buildMarkerPath = path.join(frontendDistRoot, "persoona-staging-build.json");
  const buildMarker = JSON.parse(requireRegularFile(buildMarkerPath, "Staging frontend build marker", 64 * 1024));
  if (
    buildMarker?.schemaVersion !== 1 ||
    buildMarker?.environment !== "STAGING" ||
    buildMarker?.sourceCommit !== releaseSha ||
    buildMarker?.viteConfigBlobSha !== marker.frontend.viteConfigBlobSha ||
    buildMarker?.siteOrigin !== marker.frontend.siteOrigin ||
    buildMarker?.apiOrigin !== marker.frontend.apiOrigin ||
    buildMarker?.paymentFlowReady !== true ||
    buildMarker?.serverLivePaymentsAllowed !== false
  ) {
    fail("Staging frontend build marker does not match the immutable Sandbox release.");
  }

  return Object.freeze({
    releaseSha,
    releaseRoot,
    backendRoot,
    frontendRoot,
    frontendDistRoot,
    markerPath,
    marker,
    buildMarker,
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

  const liveBackend = path.resolve(options.liveBackend ?? STAGING_LIVE_BACKEND);
  const candidateBackend = path.resolve(options.candidateBackend ?? STAGING_CANDIDATE_BACKEND);
  const apiCurrentLink = options.apiCurrentLink ?? STAGING_API_CURRENT_LINK;
  const releasesRoot = path.resolve(options.releasesRoot ?? STAGING_RELEASES_ROOT);
  const allowedWorkingDirectories = new Set([liveBackend, candidateBackend, apiCurrentLink]);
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

  const releasePrefix = releasesRoot + path.sep;
  if (!resolvedCwd.startsWith(releasePrefix)) fail("Staging API process is not running from an approved Staging backend.");
  const relative = resolvedCwd.slice(releasePrefix.length).split(path.sep);
  if (relative.length !== 2 || !validateReleaseSha(relative[0]) || relative[1] !== "back-end") {
    fail("Staging API release process path is not a SHA-pinned backend.");
  }

  if (workingDirectory === apiCurrentLink) {
    const pointerTarget = fs.realpathSync(apiCurrentLink);
    if (pointerTarget !== resolvedCwd) fail("Staging API current pointer does not match the active process CWD.");
  } else if (path.resolve(workingDirectory) !== resolvedCwd) {
    fail("Staging API process CWD does not match its configured release slot.");
  }
  return { slot: "RELEASE", releaseSha: relative[0], processCwd: resolvedCwd };
}
