import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
import {
  resolveStagingReleaseContext,
  validateActiveStagingApiLocation,
  validateReleaseSha,
} from "./staging-release-context.mjs";

function makeWritableForCleanup(root) {
  function visit(current) {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      fs.chmodSync(current, 0o755);
      for (const entry of fs.readdirSync(current)) visit(path.join(current, entry));
    } else if (stat.isFile()) {
      fs.chmodSync(current, 0o644);
    }
  }
  visit(root);
}

function makeRelease(root, sha) {
  const releaseRoot = path.join(root, sha);
  const backend = path.join(releaseRoot, "back-end");
  const migrations = path.join(backend, "prisma", "migrations");
  const publicRoot = path.join(backend, "public");
  const liveUploads = path.join(root, "persistent-uploads");
  const frontendRoot = path.join(releaseRoot, "front-end");
  const frontendDist = path.join(frontendRoot, "dist");
  fs.mkdirSync(migrations, { recursive: true });
  fs.mkdirSync(publicRoot, { recursive: true });
  fs.mkdirSync(liveUploads, { recursive: true });
  fs.symlinkSync(liveUploads, path.join(publicRoot, "uploads"), "dir");
  fs.mkdirSync(frontendDist, { recursive: true });
  fs.writeFileSync(path.join(backend, "package.json"), "{}\n");
  fs.writeFileSync(path.join(backend, "prisma", "schema.prisma"), "datasource db {}\n");
  fs.writeFileSync(path.join(migrations, "migration_lock.toml"), 'provider = "postgresql"\n');

  const viteConfigBlobSha = "f".repeat(40);
  const buildMarker = {
    schemaVersion: 1,
    environment: "STAGING",
    sourceCommit: sha,
    viteConfigBlobSha,
    siteOrigin: "https://staging.persoona.ir",
    apiOrigin: "https://staging-api.persoona.ir/api",
    paymentFlowReady: true,
    serverLivePaymentsAllowed: false,
  };
  fs.writeFileSync(path.join(frontendDist, "persoona-staging-build.json"), JSON.stringify(buildMarker) + "\n");
  fs.writeFileSync(path.join(releaseRoot, ".persoona-release.json"), JSON.stringify({
    version: 1,
    status: "PREPARED",
    immutable: true,
    sourceCommit: sha,
    releaseRoot,
    databaseName: "persoona_staging",
    backendDirectory: "back-end",
    frontendBuildDirectory: "front-end/dist",
    sourceBundleSha256: "a".repeat(64),
    frontend: {
      siteOrigin: "https://staging.persoona.ir",
      apiOrigin: "https://staging-api.persoona.ir/api",
      paymentFlowReady: true,
      serverLivePaymentsAllowed: false,
      viteConfigBlobSha,
    },
  }) + "\n");
  for (const directory of [releaseRoot, backend, path.join(backend, "prisma"), migrations, publicRoot, frontendRoot, frontendDist]) {
    fs.chmodSync(directory, 0o555);
  }
  for (const file of [
    path.join(backend, "package.json"),
    path.join(backend, "prisma", "schema.prisma"),
    path.join(migrations, "migration_lock.toml"),
    path.join(frontendDist, "persoona-staging-build.json"),
    path.join(releaseRoot, ".persoona-release.json"),
  ]) fs.chmodSync(file, 0o444);
  return releaseRoot;
}

test("release metadata is opened without following symlinks and checked on one descriptor", () => {
  const source = fs.readFileSync(path.resolve(root, ".github/scripts/staging-release-context.mjs"), "utf8");
  assert.match(source, /fs\.openSync\(filePath, fs\.constants\.O_RDONLY \| noFollow\)/);
  assert.match(source, /fs\.fstatSync\(fd, \{ bigint: true \}\)/);
  assert.match(source, /fs\.readFileSync\(fd, "utf8"\)/);
  assert.match(source, /before\.ctimeNs !== after\.ctimeNs/);
  assert.doesNotMatch(source, /fs\.lstatSync\(filePath\)/);
  assert.doesNotMatch(source, /fs\.readFileSync\(filePath, "utf8"\)/);
});

test("release resolver accepts only an exact, prepared SHA directory", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-context-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "a".repeat(40);
  const releaseRoot = makeRelease(temp, sha);

  const resolved = resolveStagingReleaseContext({
    releaseSha: sha,
    releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") });

  assert.equal(resolved.releaseSha, sha);
  assert.equal(resolved.releaseRoot, releaseRoot);
  assert.equal(resolved.backendRoot, path.join(releaseRoot, "back-end"));
  assert.equal(resolved.frontendDistRoot, path.join(releaseRoot, "front-end", "dist"));
  assert.equal(resolved.marker.immutable, true);
});

test("release resolver refuses an in-tree symlink for a regular release marker", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-marker-symlink-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "e".repeat(40);
  const releaseRoot = makeRelease(temp, sha);
  const markerPath = path.join(releaseRoot, ".persoona-release.json");
  const markerContent = fs.readFileSync(markerPath, "utf8");
  const alternate = path.join(releaseRoot, "alternate-marker.json");

  fs.chmodSync(releaseRoot, 0o755);
  fs.writeFileSync(alternate, markerContent);
  fs.chmodSync(alternate, 0o444);
  fs.unlinkSync(markerPath);
  fs.symlinkSync(alternate, markerPath, "file");
  fs.chmodSync(releaseRoot, 0o555);

  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha,
    releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") }), /bounded regular file|O_NOFOLLOW/);
});

test("release resolver rejects absent, malformed, mismatched, or non-immutable release metadata", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-invalid-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "b".repeat(40);
  const releaseRoot = makeRelease(temp, sha);

  assert.equal(validateReleaseSha("b".repeat(39)), false);
  assert.throws(() => resolveStagingReleaseContext({}, { releasesRoot: temp }), /exact 40-character/);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: "c".repeat(40),
    releaseRoot,
  }, { releasesRoot: temp }), /SHA-pinned/);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha,
    releaseRoot: path.join(temp, "elsewhere", sha),
  }, { releasesRoot: temp }), /SHA-pinned/);

  fs.chmodSync(path.join(releaseRoot, ".persoona-release.json"), 0o644);
  fs.writeFileSync(path.join(releaseRoot, ".persoona-release.json"), JSON.stringify({
    version: 1, status: "PREPARED", immutable: false, sourceCommit: sha,
    backendDirectory: "back-end", frontendBuildDirectory: "front-end/dist",
  }));
  fs.chmodSync(path.join(releaseRoot, ".persoona-release.json"), 0o444);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha, releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") }), /does not prove/);
});

test("release resolver rejects a frontend build marker with a different source or live-payment flag", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-build-mismatch-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "c".repeat(40);
  const releaseRoot = makeRelease(temp, sha);
  const buildPath = path.join(releaseRoot, "front-end", "dist", "persoona-staging-build.json");
  const marker = JSON.parse(fs.readFileSync(buildPath, "utf8"));
  marker.serverLivePaymentsAllowed = true;
  fs.chmodSync(buildPath, 0o644);
  fs.writeFileSync(buildPath, JSON.stringify(marker));
  fs.chmodSync(buildPath, 0o444);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha, releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") }), /frontend build marker/);
});

test("release resolver rejects writable files and uploads symlinks outside persistent Staging storage", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-tree-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "9".repeat(40);
  const releaseRoot = makeRelease(temp, sha);
  const migrationsFile = path.join(releaseRoot, "back-end", "prisma", "migrations", "migration_lock.toml");
  fs.chmodSync(migrationsFile, 0o644);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha, releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") }), /writable regular file/);
  fs.chmodSync(migrationsFile, 0o444);

  const uploads = path.join(releaseRoot, "back-end", "public", "uploads");
  fs.chmodSync(path.dirname(uploads), 0o755);
  fs.unlinkSync(uploads);
  const outside = path.join(temp, "outside-uploads");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, uploads, "dir");
  fs.chmodSync(path.dirname(uploads), 0o555);
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha, releaseRoot,
  }, { releasesRoot: temp, liveUploadRoot: path.join(temp, "persistent-uploads") }), /persistent Staging storage/);
});

test("release resolver rejects symlinked release directories", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-release-symlink-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "d".repeat(40);
  const actualRoot = makeRelease(path.join(temp, "actual"), sha);
  const releasesRoot = path.join(temp, "releases");
  fs.mkdirSync(releasesRoot);
  fs.symlinkSync(actualRoot, path.join(releasesRoot, sha), "dir");
  assert.throws(() => resolveStagingReleaseContext({
    releaseSha: sha,
    releaseRoot: path.join(releasesRoot, sha),
  }, { releasesRoot, liveUploadRoot: path.join(temp, "actual", "persistent-uploads") }), /real directory/);
});

test("active API location recognises the existing Live and Candidate slots", () => {
  const live = "/var/www/persoona-staging/back-end";
  const candidate = "/var/www/persoona-staging-candidate/back-end";
  assert.equal(validateActiveStagingApiLocation({
    workingDirectory: live, processCwd: live,
  }).slot, "LIVE");
  assert.equal(validateActiveStagingApiLocation({
    workingDirectory: candidate, processCwd: candidate,
  }).slot, "CANDIDATE");
  assert.throws(() => validateActiveStagingApiLocation({
    workingDirectory: live, processCwd: "/var/www/persoona/back-end",
  }), /not running from an approved/);
});

test("active API location verifies the API current symlink and exact release SHA", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-api-slot-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sha = "e".repeat(40);
  const backend = path.join(temp, sha, "back-end");
  fs.mkdirSync(backend, { recursive: true });
  const pointer = path.join(temp, "api-current");
  fs.symlinkSync(backend, pointer, "dir");

  const result = validateActiveStagingApiLocation({
    workingDirectory: pointer,
    processCwd: backend,
  }, {
    releasesRoot: temp,
    apiCurrentLink: pointer,
    liveBackend: path.join(temp, "live", "back-end"),
    candidateBackend: path.join(temp, "candidate", "back-end"),
  });
  assert.equal(result.slot, "RELEASE");
  assert.equal(result.releaseSha, sha);
  assert.throws(() => validateActiveStagingApiLocation({
    workingDirectory: pointer,
    processCwd: path.join(temp, "f".repeat(40), "back-end"),
  }, {
    releasesRoot: temp,
    apiCurrentLink: pointer,
    liveBackend: path.join(temp, "live", "back-end"),
    candidateBackend: path.join(temp, "candidate", "back-end"),
  }), /pointer does not match/);
});
