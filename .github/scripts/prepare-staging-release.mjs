#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  STAGING_RELEASES_ROOT,
  validateReleaseSha,
} from "./staging-release-context.mjs";

const EXPECTED_NODE_MAJOR = 24;
const LIVE_UPLOAD_ROOT = "/var/www/persoona-staging/back-end/public/uploads";
const STAGING_SITE_ORIGIN = "https://staging.persoona.ir";
const STAGING_API_ORIGIN = "https://staging-api.persoona.ir/api";
const STAGING_DATABASE_NAME = "persoona_staging";
const GENERATION_DATABASE_URL = "postgresql://release_codegen:non-secret@127.0.0.1:5432/persoona_staging";

function fail(message) {
  throw new Error(message);
}

export function resolveReleaseTarget(expectedSha, releasesRoot = STAGING_RELEASES_ROOT) {
  if (!validateReleaseSha(expectedSha)) fail("Release source must be a full 40-character commit SHA.");
  const root = path.resolve(releasesRoot);
  if (root !== STAGING_RELEASES_ROOT && !root.startsWith(path.join(os.tmpdir(), "persoona-release-test-"))) {
    fail("Release root is outside the Staging release allowlist.");
  }
  return {
    releasesRoot: root,
    releaseRoot: path.join(root, expectedSha),
    backendRoot: path.join(root, expectedSha, "back-end"),
    frontendRoot: path.join(root, expectedSha, "front-end"),
    frontendDistRoot: path.join(root, expectedSha, "front-end", "dist"),
  };
}

export function validateReleaseBuildEnvironment(env) {
  const expected = {
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
  };
  const mismatches = Object.entries(expected)
    .filter(([key, value]) => env?.[key] !== value)
    .map(([key]) => key);
  return { ok: mismatches.length === 0, mismatches };
}

export function buildReleaseMarker({ sourceCommit, releaseRoot, viteConfigBlobSha, sourceBundleSha256, nodeVersion, npmVersion, preparedAt }) {
  if (!validateReleaseSha(sourceCommit) || !/^[0-9a-f]{40}$/.test(viteConfigBlobSha || "")) {
    fail("Release marker source identity is invalid.");
  }
  if (!/^[0-9a-f]{64}$/.test(sourceBundleSha256 || "")) {
    fail("Release source bundle checksum is invalid.");
  }
  return {
    version: 1,
    status: "PREPARED",
    immutable: true,
    sourceCommit,
    releaseRoot,
    backendDirectory: "back-end",
    frontendBuildDirectory: "front-end/dist",
    databaseName: STAGING_DATABASE_NAME,
    frontend: {
      siteOrigin: STAGING_SITE_ORIGIN,
      apiOrigin: STAGING_API_ORIGIN,
      paymentFlowReady: true,
      serverLivePaymentsAllowed: false,
      viteConfigBlobSha,
    },
    sourceBundleSha256,
    runtime: { nodeVersion, npmVersion },
    preparedAt,
  };
}

function requireRealDirectory(directory, label, expectedUid) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      (expectedUid !== undefined && stat.uid !== expectedUid)) {
    fail(label + " must be a real directory owned by the Staging deploy account.");
  }
  if (fs.realpathSync(directory) !== path.resolve(directory)) fail(label + " path is redirected.");
  return stat;
}

function requireRegularFile(filePath, label, expectedUid, maxBytes = 2 * 1024 * 1024 * 1024) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== expectedUid || stat.size > maxBytes) {
    fail(label + " must be a bounded regular file owned by the Staging deploy account.");
  }
  return stat;
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function run(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: options.timeout ?? 20 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch (error) {
    const safeCommand = command === "git" && Array.isArray(args)
      ? "git " + args.slice(0, 2).join(" ")
      : command;
    const exitStatus = Number.isInteger(error?.status) ? "; exit=" + error.status : "";
    const signal = typeof error?.signal === "string" ? "; signal=" + error.signal : "";
    fail("Inactive Staging release preparation command failed: " + safeCommand +
      " (" + (error?.name || "Error") + exitStatus + signal +
      "). Command output and environment values were withheld.");
  }
}

function sealReleaseTree(root) {
  function walk(current) {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        walk(path.join(current, entry.name));
      }
      fs.chmodSync(current, stat.mode & 0o777 & ~0o222);
      return;
    }
    if (stat.isFile()) {
      fs.chmodSync(current, stat.mode & 0o777 & ~0o222);
      return;
    }
    fail("Release tree contains an unsupported filesystem entry.");
  }
  walk(root);
}

function restoreWritableForCleanup(root) {
  if (!fs.existsSync(root)) return;
  function walk(current) {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      fs.chmodSync(current, (stat.mode & 0o777) | 0o700);
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        walk(path.join(current, entry.name));
      }
    } else if (stat.isFile()) {
      fs.chmodSync(current, (stat.mode & 0o777) | 0o600);
    }
  }
  walk(root);
}

export function mapReleaseUploads({ backendRoot, liveUploadRoot, expectedUid = process.getuid() }) {
  const publicRoot = path.join(backendRoot, "public");
  requireRealDirectory(publicRoot, "Release public directory", expectedUid);

  const liveStat = requireRealDirectory(liveUploadRoot, "Persistent Staging uploads", expectedUid);
  fs.accessSync(liveUploadRoot, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);

  const uploadPath = path.join(publicRoot, "uploads");
  const uploadStat = requireRealDirectory(uploadPath, "Release source uploads", expectedUid);
  function validatePreservedTree(current) {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || stat.uid !== expectedUid) {
      fail("Release source uploads contain an unsafe or foreign-owned filesystem entry.");
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        validatePreservedTree(path.join(current, entry.name));
      }
      return;
    }
    if (!stat.isFile()) fail("Release source uploads contain an unsupported filesystem entry.");
  }
  validatePreservedTree(uploadPath);
  const preservedRoot = path.join(publicRoot, "uploads-preserved");
  const preservedUploadPath = path.join(preservedRoot, "source-snapshot");

  if (fs.existsSync(preservedRoot) || fs.existsSync(preservedUploadPath)) {
    fail("Release uploads preservation destination already exists; refusing to overwrite source files.");
  }

  // The Git source tree contains legacy upload files. Preserve that complete
  // tree inside this immutable release before mapping the runtime path to the
  // separately validated persistent Staging upload store.
  fs.mkdirSync(preservedRoot, { mode: 0o755 });
  fs.renameSync(uploadPath, preservedUploadPath);

  try {
    fs.symlinkSync(liveUploadRoot, uploadPath, "dir");
    if (fs.realpathSync(uploadPath) !== fs.realpathSync(liveUploadRoot)) {
      fail("Release uploads symlink does not resolve to the validated persistent Staging directory.");
    }
    const mappedStat = fs.statSync(uploadPath);
    if (mappedStat.ino !== liveStat.ino || mappedStat.dev !== liveStat.dev) {
      fail("Release uploads symlink does not preserve the exact Staging upload directory identity.");
    }
    if (!fs.lstatSync(preservedUploadPath).isDirectory() ||
        fs.lstatSync(preservedUploadPath).isSymbolicLink() ||
        fs.statSync(preservedUploadPath).ino !== uploadStat.ino) {
      fail("Original release uploads were not preserved intact before persistent mapping.");
    }
    return { preservedUploadPath };
  } catch (error) {
    // Restore the original checkout tree if mapping fails; never remove its
    // contents and never mutate the live persistent upload directory.
    try {
      if (fs.existsSync(uploadPath) && fs.lstatSync(uploadPath).isSymbolicLink()) fs.unlinkSync(uploadPath);
      if (!fs.existsSync(uploadPath) && fs.existsSync(preservedUploadPath)) {
        fs.renameSync(preservedUploadPath, uploadPath);
      }
      if (fs.existsSync(preservedRoot) && fs.readdirSync(preservedRoot).length === 0) fs.rmdirSync(preservedRoot);
    } catch {
      fail("Persistent uploads mapping failed and the original release upload tree could not be restored safely.");
    }
    throw error;
  }
}

function validateBuildTree(frontendDistRoot, releaseSha) {
  const indexPath = path.join(frontendDistRoot, "index.html");
  const markerPath = path.join(frontendDistRoot, "persoona-staging-build.json");
  const indexStat = fs.lstatSync(indexPath);
  if (!indexStat.isFile() || indexStat.isSymbolicLink()) fail("Staging release frontend index.html is missing or unsafe.");
  const assetRoot = path.join(frontendDistRoot, "assets");
  requireRealDirectory(assetRoot, "Staging frontend assets directory", process.getuid());
  const assets = fs.readdirSync(assetRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile()).length;
  if (assets < 1) fail("Staging release frontend bundle contains no static assets.");
  requireRegularFile(markerPath, "Staging frontend build marker", process.getuid(), 64 * 1024);
  const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
  if (
    marker.schemaVersion !== 1 ||
    marker.environment !== "STAGING" ||
    marker.sourceCommit !== releaseSha ||
    marker.siteOrigin !== STAGING_SITE_ORIGIN ||
    marker.apiOrigin !== STAGING_API_ORIGIN ||
    marker.paymentFlowReady !== true ||
    marker.serverLivePaymentsAllowed !== false
  ) {
    fail("Staging frontend build metadata does not match the exact Sandbox release.");
  }
  return { assets, marker };
}

export async function prepareStagingRelease({
  tempDirectory,
  expectedSha,
  releasesRoot = STAGING_RELEASES_ROOT,
  liveUploadRoot = LIVE_UPLOAD_ROOT,
  env = process.env,
} = {}) {
  const executionUser = run("id", ["-un"]);
  if (process.getuid?.() === 0 || executionUser !== "deploy") {
    fail("Release preparation must run as the dedicated non-root Staging deploy account.");
  }
  const runtime = validateReleaseBuildEnvironment(env);
  if (!runtime.ok) fail("Staging Sandbox runtime allowlist check failed.");

  const nodeVersion = run("node", ["--version"]);
  const nodeMajor = Number(nodeVersion.replace(/^v/, "").split(".")[0]);
  if (nodeMajor !== EXPECTED_NODE_MAJOR) fail("Staging release preparation requires the reviewed Node.js major version.");

  const release = resolveReleaseTarget(expectedSha, releasesRoot);
  const releasesParent = path.dirname(release.releasesRoot);
  requireRealDirectory(releasesParent, "Staging releases parent");
  if (!fs.existsSync(release.releasesRoot)) fs.mkdirSync(release.releasesRoot, { mode: 0o755 });
  requireRealDirectory(release.releasesRoot, "Staging releases root", process.getuid());
  fs.accessSync(release.releasesRoot, fs.constants.W_OK | fs.constants.X_OK);
  const disk = fs.statfsSync(release.releasesRoot);
  const freeBytes = Number(disk.bavail) * Number(disk.bsize);
  if (!Number.isFinite(freeBytes) || freeBytes < 2 * 1024 * 1024 * 1024) {
    fail("At least 2 GiB of free space is required for a separate immutable Staging release build.");
  }

  const tempReal = fs.realpathSync(tempDirectory);
  if (!/^\/tmp\/persoona-staging-release\.[A-Za-z0-9]+$/.test(tempReal)) {
    fail("Release source temporary directory is outside the approved Staging prefix.");
  }
  const bundlePath = path.join(tempReal, "source.bundle");
  requireRegularFile(bundlePath, "Git source bundle", process.getuid());
  const bundleSha256 = await hashFile(bundlePath);

  const uploadsStat = requireRealDirectory(liveUploadRoot, "Persistent Staging uploads", process.getuid());
  fs.accessSync(liveUploadRoot, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);

  if (fs.existsSync(release.releaseRoot) || fs.lstatSync(release.releasesRoot).isSymbolicLink()) {
    fail("The SHA-addressed Staging release already exists or is redirected; releases are never overwritten.");
  }

  let created = false;
  let completed = false;
  try {
    fs.mkdirSync(release.releaseRoot, { mode: 0o755 });
    created = true;

    // `git bundle verify` needs a repository context to check prerequisites.
    // Initialize the isolated, empty release repository first, then verify the
    // complete bundle against that repository before fetching any objects.
    run("git", ["init", release.releaseRoot]);
    run("git", ["bundle", "verify", bundlePath], { cwd: release.releaseRoot });
    run("git", ["fetch", "--no-tags", bundlePath, "refs/heads/staging-release-source"], { cwd: release.releaseRoot });
    run("git", ["checkout", "--detach", expectedSha], { cwd: release.releaseRoot });
    const checkedOutSha = run("git", ["rev-parse", "HEAD"], { cwd: release.releaseRoot });
    if (checkedOutSha !== expectedSha) fail("Prepared Git worktree does not match the requested full commit SHA.");
    run("git", ["fsck", "--no-reflogs", "--connectivity-only"], { cwd: release.releaseRoot });

    requireRegularFile(path.join(release.backendRoot, "package-lock.json"), "Backend package lock", process.getuid());
    requireRegularFile(path.join(release.frontendRoot, "package-lock.json"), "Frontend package lock", process.getuid());
    requireRegularFile(path.join(release.backendRoot, "prisma", "schema.prisma"), "Prisma schema", process.getuid());
    requireRegularFile(path.join(release.frontendRoot, "vite.config.js"), "Vite configuration", process.getuid());

    const uploadMapping = mapReleaseUploads({
      backendRoot: release.backendRoot,
      liveUploadRoot,
      expectedUid: process.getuid(),
    });
    if (uploadsStat.ino !== fs.statSync(path.join(release.backendRoot, "public", "uploads")).ino ||
        uploadsStat.dev !== fs.statSync(path.join(release.backendRoot, "public", "uploads")).dev) {
      fail("Release uploads mapping does not preserve the exact Staging upload directory identity.");
    }
    console.log("STAGING_RELEASE_UPLOADS_PRESERVED=" + path.relative(release.releaseRoot, uploadMapping.preservedUploadPath));

    const commandEnv = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? os.homedir(),
      LANG: process.env.LANG ?? "C.UTF-8",
      CI: "true",
      NODE_ENV: "production",
      DATABASE_URL: GENERATION_DATABASE_URL,
      npm_config_update_notifier: "false",
      npm_config_fund: "false",
      npm_config_audit: "false",
    };
    run("npm", ["ci", "--include=dev", "--no-audit", "--no-fund"], {
      cwd: release.backendRoot, env: commandEnv,
    });
    run(path.join(release.backendRoot, "node_modules", ".bin", "prisma"), [
      "generate", "--schema", "prisma/schema.prisma",
    ], { cwd: release.backendRoot, env: commandEnv });
    run("npm", ["ci", "--include=dev", "--no-audit", "--no-fund"], {
      cwd: release.frontendRoot, env: commandEnv,
    });

    run("npm", ["run", "build:staging"], {
      cwd: release.frontendRoot,
      env: {
        ...commandEnv,
        VITE_API_URL: STAGING_API_ORIGIN,
        VITE_SITE_ORIGIN: STAGING_SITE_ORIGIN,
        VITE_PAYMENT_FLOW_READY: "true",
      },
    });

    const viteConfigBlobSha = run("git", [
      "rev-parse", expectedSha + ":front-end/vite.config.js",
    ], { cwd: release.releaseRoot });
    const frontendBuild = {
      schemaVersion: 1,
      environment: "STAGING",
      sourceCommit: expectedSha,
      viteConfigBlobSha,
      apiOrigin: STAGING_API_ORIGIN,
      siteOrigin: STAGING_SITE_ORIGIN,
      paymentFlowReady: true,
      serverLivePaymentsAllowed: false,
    };
    const buildMarkerPath = path.join(release.frontendDistRoot, "persoona-staging-build.json");
    fs.writeFileSync(buildMarkerPath, JSON.stringify(frontendBuild) + "\n", { mode: 0o644, flag: "wx" });
    const buildCheck = validateBuildTree(release.frontendDistRoot, expectedSha);
    const npmVersion = run("npm", ["--version"]);

    const preparedAt = new Date().toISOString();
    const marker = buildReleaseMarker({
      sourceCommit: expectedSha,
      releaseRoot: release.releaseRoot,
      viteConfigBlobSha,
      sourceBundleSha256: bundleSha256,
      nodeVersion,
      npmVersion,
      preparedAt,
    });
    const markerPath = path.join(release.releaseRoot, ".persoona-release.json");
    fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2) + "\n", { mode: 0o600, flag: "wx" });

    const backendStatus = fs.statSync(release.backendRoot);
    const frontendStatus = fs.statSync(release.frontendRoot);
    if (!backendStatus.isDirectory() || !frontendStatus.isDirectory()) fail("Prepared release directory verification failed.");
    sealReleaseTree(release.releaseRoot);
    completed = true;
    console.log("STAGING_RELEASE_PREPARATION=PASS");
    console.log("STAGING_RELEASE_SHA=" + expectedSha);
    console.log("STAGING_RELEASE_FRONTEND_ASSETS=" + buildCheck.assets);
    console.log("STAGING_RELEASE_UPLOADS=PASS; persistent directory identity preserved");
    console.log("STAGING_RELEASE_SANDBOX=PASS; live payments disabled");
    console.log("STAGING_RELEASE_IMMUTABLE_MARKER=PASS");
    console.log("STAGING_RELEASE_ROOT=" + release.releaseRoot);
    return marker;
  } finally {
    if (created && !completed) {
      const resolvedRoot = fs.realpathSync(release.releasesRoot);
      const resolvedRelease = fs.realpathSync(release.releaseRoot);
      if (path.dirname(resolvedRelease) === resolvedRoot && path.basename(resolvedRelease) === expectedSha) {
        restoreWritableForCleanup(resolvedRelease);
        fs.rmSync(resolvedRelease, { recursive: true, force: true });
      }
    }
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await prepareStagingRelease({
      tempDirectory: process.argv[2],
      expectedSha: process.argv[3],
    });
  } catch (error) {
    console.error("STAGING_RELEASE_PREPARATION=FAILED; " + (error?.message || "Release preparation failed."));
    process.exitCode = 1;
  }
}
