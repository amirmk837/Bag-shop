import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  resolveReleaseTarget,
  validateReleaseBuildEnvironment,
  buildReleaseMarker,
  mapReleaseUploads,
} from "./prepare-staging-release.mjs";

const sha = "a".repeat(40);

test("release preparation derives only the SHA-addressed Staging release path", () => {
  const valid = resolveReleaseTarget(sha);
  assert.equal(valid.releaseRoot, "/var/www/persoona-staging-releases/" + sha);
  assert.equal(valid.backendRoot, valid.releaseRoot + "/back-end");
  assert.equal(valid.frontendDistRoot, valid.releaseRoot + "/front-end/dist");

  assert.throws(() => resolveReleaseTarget("a".repeat(39)), /full 40-character/);
  assert.throws(() => resolveReleaseTarget("a".repeat(40), "/var/www/persoona"), /allowlist/);

  const temp = path.join("/tmp", "persoona-release-test-unit");
  const testTarget = resolveReleaseTarget(sha, temp);
  assert.equal(testTarget.releaseRoot, path.join(temp, sha));
});

test("release preparation requires Staging-only Sandbox runtime flags", () => {
  const expected = {
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
  };
  assert.deepEqual(validateReleaseBuildEnvironment(expected), { ok: true, mismatches: [] });
  assert.equal(validateReleaseBuildEnvironment({ ...expected, ZARINPAL_SANDBOX: "false" }).ok, false);
  assert.equal(validateReleaseBuildEnvironment({ ...expected, ZARINPAL_LIVE_PAYMENTS_ALLOWED: "true" }).ok, false);
  assert.equal(validateReleaseBuildEnvironment({ ...expected, STAGING_ENVIRONMENT: "false" }).ok, false);
});

test("immutable release marker pins commit, bundle checksum, Staging origins and Sandbox policy", () => {
  const marker = buildReleaseMarker({
    sourceCommit: sha,
    releaseRoot: "/var/www/persoona-staging-releases/" + sha,
    viteConfigBlobSha: "b".repeat(40),
    sourceBundleSha256: "c".repeat(64),
    nodeVersion: "v24.24.0",
    npmVersion: "11.8.0",
    preparedAt: "2026-12-29T12:00:00.000Z",
  });
  assert.equal(marker.status, "PREPARED");
  assert.equal(marker.immutable, true);
  assert.equal(marker.sourceCommit, sha);
  assert.equal(marker.databaseName, "persoona_staging");
  assert.equal(marker.frontend.siteOrigin, "https://staging.persoona.ir");
  assert.equal(marker.frontend.apiOrigin, "https://staging-api.persoona.ir/api");
  assert.equal(marker.frontend.paymentFlowReady, true);
  assert.equal(marker.frontend.serverLivePaymentsAllowed, false);
  assert.throws(() => buildReleaseMarker({
    sourceCommit: sha,
    releaseRoot: "/var/www/persoona-staging-releases/" + sha,
    viteConfigBlobSha: "bad",
    sourceBundleSha256: "c".repeat(64),
    nodeVersion: "v24.24.0",
    npmVersion: "11.8.0",
    preparedAt: "2026-12-29T12:00:00.000Z",
  }), /source identity/);
});

test("release preparation is inactive-slot-only and builds Prisma plus Staging frontend before writing marker", () => {
  const script = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/prepare-staging-release.mjs"), "utf8");
  for (const required of [
    "STAGING_RELEASES_ROOT",
    'from "./staging-release-context.mjs"',
    "source.bundle",
    '["init", release.releaseRoot]',
    '["fetch", "--no-tags", bundlePath, "refs/heads/staging-release-source"]',
    '["checkout", "--detach", expectedSha]',
    '["rev-parse", "HEAD"]',
    '["ci", "--include=dev", "--no-audit", "--no-fund"]',
    '"generate", "--schema", "prisma/schema.prisma"',
    '"build:staging"',
    "VITE_API_URL: STAGING_API_ORIGIN",
    "VITE_SITE_ORIGIN: STAGING_SITE_ORIGIN",
    'VITE_PAYMENT_FLOW_READY: "true"',
    "public",
    "uploads",
    "symlinkSync(liveUploadRoot, uploadPath",
    "mapReleaseUploads",
    "renameSync(uploadPath, preservedUploadPath)",
    "uploads-preserved",
    ".persoona-release.json",
    "sourceBundleSha256",
    "sealReleaseTree(release.releaseRoot)",
    "mode & 0o777 & ~0o222",
    "ZARINPAL_LIVE_PAYMENTS_ALLOWED",
    "2 * 1024 * 1024 * 1024",
  ]) {
    assert.ok(script.includes(required), "Missing release preparation guard: " + required);
  }
  for (const forbidden of [
    "systemctl restart",
    "systemctl reload",
    "nginx -s reload",
    "prisma migrate",
    "prisma db push",
    "migrate reset",
    "dropdb",
    "createdb",
    "/var/www/persoona/",
    "zarinpal_sandbox=false",
  ]) {
    assert.equal(script.includes(forbidden), false, "Release preparation must not perform active operations: " + forbidden);
  }
});


test("release upload mapping preserves the Git-seeded upload tree and links only the persistent Staging store", () => {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "persoona-upload-map-"));
  const backendRoot = path.join(root, "backend");
  const publicRoot = path.join(backendRoot, "public");
  const uploadPath = path.join(publicRoot, "uploads");
  const liveUploadRoot = path.join(root, "live-uploads");
  try {
    fs.mkdirSync(uploadPath, { recursive: true });
    fs.mkdirSync(liveUploadRoot);
    fs.writeFileSync(path.join(uploadPath, "legacy.webp"), "legacy-source");
    fs.writeFileSync(path.join(liveUploadRoot, "current.webp"), "live-source");
    const liveBefore = fs.statSync(liveUploadRoot);

    const result = mapReleaseUploads({ backendRoot, liveUploadRoot, expectedUid: process.getuid() });

    assert.equal(fs.readFileSync(path.join(result.preservedUploadPath, "legacy.webp"), "utf8"), "legacy-source");
    assert.equal(fs.realpathSync(uploadPath), fs.realpathSync(liveUploadRoot));
    assert.equal(fs.statSync(uploadPath).ino, liveBefore.ino);
    assert.equal(fs.readFileSync(path.join(uploadPath, "current.webp"), "utf8"), "live-source");
    assert.equal(fs.existsSync(path.join(uploadPath, "legacy.webp")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
