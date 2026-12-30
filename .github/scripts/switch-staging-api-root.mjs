#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveStagingReleaseContext,
  validateActiveStagingApiLocation,
  validateReleaseSha,
} from "./staging-release-context.mjs";

export const API_SWITCH_PATHS = Object.freeze({
  releasesRoot: "/var/www/persoona-staging-releases",
  liveUploadRoot: "/var/www/persoona-staging/back-end/public/uploads",
  apiCurrentLink: "/var/www/persoona-staging-api-current",
  liveBackend: "/var/www/persoona-staging/back-end",
  candidateBackend: "/var/www/persoona-staging-candidate/back-end",
  service: "persoona-staging-api.service",
  nodeBinary: "/usr/bin/node",
  dropInDirectory: "/etc/systemd/system/persoona-staging-api.service.d",
  releaseDropIn: "/etc/systemd/system/persoona-staging-api.service.d/zz-persoona-staging-release.conf",
  snapshotRoot: "/var/backups/persoona-staging-release-switch/api",
  apiHost: "staging-api.persoona.ir",
  apiUrl: "https://staging-api.persoona.ir/",
  productsUrl: "https://staging-api.persoona.ir/api/products",
});

const SNAPSHOT_ID = /^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}$/;

function fail(message) {
  throw new Error(message);
}

export function resolveApiReleaseTarget(sha, paths = API_SWITCH_PATHS) {
  if (!validateReleaseSha(sha)) fail("API release switch requires a full 40-character commit SHA.");
  return {
    sha,
    releaseRoot: path.join(paths.releasesRoot, sha),
    backendRoot: path.join(paths.releasesRoot, sha, "back-end"),
  };
}

export function validateApiServiceSnapshot(state, paths = API_SWITCH_PATHS, fsImpl = fs, options = {}) {
  if (!state || state.activeState !== "active" || state.user !== "deploy" ||
      !/^[1-9][0-9]*$/.test(String(state.pid)) ||
      typeof state.workingDirectory !== "string" ||
      typeof state.processCwd !== "string") {
    fail("Current Staging API service identity is incomplete or inactive.");
  }
  const requiredEnvironment = {
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
    PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback",
  };
  if (!state.environment || Object.entries(requiredEnvironment).some(([key, value]) => state.environment[key] !== value)) {
    fail("Current Staging API environment is not explicitly pinned to the Sandbox-only configuration.");
  }
  if (options.requireReleaseEntrypoint === true) {
    const expectedEntrypoint = path.join(paths.apiCurrentLink, "server.js");
    if (!Array.isArray(state.processArgv) ||
        state.processArgv.length !== 2 ||
        state.processArgv[0] !== paths.nodeBinary ||
        state.processArgv[1] !== expectedEntrypoint) {
      fail("Active Staging API process is not executing server.js through the exact release pointer.");
    }
    const resolvedEntrypoint = fsImpl.realpathSync(expectedEntrypoint);
    const expectedResolvedEntrypoint = path.join(path.resolve(state.processCwd), "server.js");
    if (resolvedEntrypoint !== expectedResolvedEntrypoint) {
      fail("Active Staging API entrypoint does not resolve inside its immutable release CWD.");
    }
    const entryStat = fsImpl.lstatSync(resolvedEntrypoint);
    if (!entryStat.isFile() || entryStat.isSymbolicLink()) {
      fail("Active Staging API release entrypoint is not a regular file.");
    }
  }
  return validateActiveStagingApiLocation({
    workingDirectory: state.workingDirectory,
    processCwd: state.processCwd,
  }, {
    liveBackend: paths.liveBackend,
    candidateBackend: paths.candidateBackend,
    apiCurrentLink: paths.apiCurrentLink,
    releasesRoot: paths.releasesRoot,
  });
}

export function buildApiReleaseDropIn(paths = API_SWITCH_PATHS) {
  return [
    "[Service]",
    "WorkingDirectory=" + paths.apiCurrentLink,
    "ExecStart=",
    "ExecStart=" + paths.nodeBinary + " " + path.join(paths.apiCurrentLink, "server.js"),
    "",
  ].join("\n");
}

export function validateApiSwitchSnapshot(snapshot, snapshotId, paths = API_SWITCH_PATHS) {
  if (!SNAPSHOT_ID.test(snapshotId || "") ||
      snapshot?.version !== 1 ||
      snapshot?.environment !== "STAGING_ONLY" ||
      snapshot?.snapshotId !== snapshotId ||
      !validateReleaseSha(snapshot?.activatedReleaseSha) ||
      !validateReleaseSha(snapshot?.previousReleaseSha) && snapshot?.previousReleaseSha !== null ||
      typeof snapshot?.previousPointerExisted !== "boolean" ||
      typeof snapshot?.previousWorkingDirectory !== "string" ||
      typeof snapshot?.previousProcessCwd !== "string" ||
      !Array.isArray(snapshot?.previousProcessArgv) ||
      snapshot.previousProcessArgv.length !== 2 ||
      snapshot.previousProcessArgv.some((argument) => typeof argument !== "string" || argument.length > 4096) ||
      typeof snapshot?.previousReleaseDropInExisted !== "boolean" ||
      snapshot?.apiCurrentLink !== paths.apiCurrentLink ||
      snapshot?.releaseDropIn !== paths.releaseDropIn ||
      snapshot?.service !== paths.service) {
    fail("API release rollback snapshot is invalid or does not match the fixed Staging allowlist.");
  }
  if (snapshot.previousPointerExisted) {
    if (!validateReleaseSha(snapshot.previousReleaseSha)) fail("API rollback snapshot prior release SHA is invalid.");
    const expected = path.join(paths.releasesRoot, snapshot.previousReleaseSha, "back-end");
    if (snapshot.previousPointerTarget !== expected ||
        snapshot.previousProcessCwd !== expected ||
        snapshot.previousWorkingDirectory !== paths.apiCurrentLink) {
      fail("API rollback snapshot contains an unapproved prior pointer target.");
    }
  } else if (snapshot.previousPointerTarget !== null || snapshot.previousReleaseSha !== null ||
      snapshot.previousWorkingDirectory === paths.apiCurrentLink) {
    fail("API rollback snapshot incorrectly describes a prior pointer.");
  }
  return snapshot;
}

export function atomicReplaceSymlink(linkPath, targetPath, fsImpl = fs) {
  const parent = path.dirname(linkPath);
  const temporary = path.join(parent, ".persoona-api-current-" + crypto.randomBytes(8).toString("hex"));
  try {
    fsImpl.symlinkSync(targetPath, temporary, "dir");
    fsImpl.renameSync(temporary, linkPath);
  } finally {
    try { fsImpl.unlinkSync(temporary); } catch {}
  }
}

function ensureRealDirectory(directory, label, fsImpl = fs) {
  const stat = fsImpl.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      fsImpl.realpathSync(directory) !== path.resolve(directory)) {
    fail(label + " must be a real, non-symbolic directory.");
  }
  return stat;
}

function readPointer(linkPath, paths, fsImpl = fs) {
  try {
    const stat = fsImpl.lstatSync(linkPath);
    if (!stat.isSymbolicLink()) fail("API current pointer exists but is not a symbolic link.");
    const raw = fsImpl.readlinkSync(linkPath);
    const resolved = path.resolve(path.dirname(linkPath), raw);
    if (resolved !== path.join(paths.releasesRoot, path.basename(path.dirname(resolved)), "back-end")) {
      fail("API current pointer does not target a versioned Staging release backend.");
    }
    const sha = path.basename(path.dirname(resolved));
    if (!validateReleaseSha(sha) || fsImpl.realpathSync(linkPath) !== resolved) {
      fail("API current pointer target is not an approved immutable release.");
    }
    return { existed: true, target: resolved, sha };
  } catch (error) {
    if (error?.code === "ENOENT") return { existed: false, target: null, sha: null };
    throw error;
  }
}

function atomicWriteFile(filePath, content, mode = 0o644, fsImpl = fs) {
  const parent = path.dirname(filePath);
  const temporary = path.join(parent, ".persoona-release-dropin-" + crypto.randomBytes(8).toString("hex"));
  try {
    fsImpl.writeFileSync(temporary, content, { mode, flag: "wx" });
    fsImpl.chmodSync(temporary, mode);
    fsImpl.renameSync(temporary, filePath);
  } finally {
    try { fsImpl.unlinkSync(temporary); } catch {}
  }
}

function defaultRun(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  }).trim();
}

function defaultInspectState(paths = API_SWITCH_PATHS) {
  const get = (property) => defaultRun("/usr/bin/systemctl", [
    "show", paths.service, "--property=" + property, "--value",
  ]);
  const activeState = get("ActiveState");
  const pid = get("MainPID");
  const user = get("User");
  const workingDirectory = get("WorkingDirectory");
  const processCwd = /^[1-9][0-9]*$/.test(pid)
    ? fs.realpathSync("/proc/" + pid + "/cwd")
    : "";
  const processArgv = /^[1-9][0-9]*$/.test(pid)
    ? fs.readFileSync("/proc/" + pid + "/cmdline").toString("utf8").split("\0").filter(Boolean).slice(0, 2)
    : [];
  const environment = {};
  if (processCwd && fs.existsSync("/proc/" + pid + "/environ")) {
    const raw = fs.readFileSync("/proc/" + pid + "/environ").toString("utf8");
    const allowed = new Set([
      "NODE_ENV", "STAGING_ENVIRONMENT", "PORT", "ZARINPAL_SANDBOX",
      "ZARINPAL_LIVE_PAYMENTS_ALLOWED", "PAYMENT_CALLBACK_URL",
    ]);
    for (const entry of raw.split("\0")) {
      const splitAt = entry.indexOf("=");
      if (splitAt <= 0) continue;
      const key = entry.slice(0, splitAt);
      if (allowed.has(key)) environment[key] = entry.slice(splitAt + 1);
    }
  }
  return { activeState, pid, user, workingDirectory, processCwd, processArgv, environment };
}

function defaultRestart(paths = API_SWITCH_PATHS) {
  defaultRun("/usr/bin/systemctl", ["daemon-reload"]);
  defaultRun("/usr/bin/systemctl", ["restart", paths.service]);
}

export async function waitForStagingApiHealth({
  healthCheck,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  attempts = 30,
  intervalMs = 1000,
} = {}) {
  if (typeof healthCheck !== "function") fail("Staging API readiness requires a health-check function.");
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 120) {
    fail("Staging API readiness attempts must be between 1 and 120.");
  }
  if (!Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 10000) {
    fail("Staging API readiness interval must be between 0 and 10000 milliseconds.");
  }

  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      healthCheck();
      return { attempts: attempt };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await wait(intervalMs);
    }
  }
  fail("Staging API did not become HTTP-ready after " + attempts + " attempts: " +
    (lastError?.message || "health check failed"));
}

function defaultHealthCheck(paths = API_SWITCH_PATHS) {
  const curl = (url, output, json = false) => {
    const status = defaultRun("/usr/bin/curl", [
      "--silent", "--show-error", "--fail", "--connect-timeout", "1", "--max-time", "5",
      "--resolve", paths.apiHost + ":443:127.0.0.1",
      "-o", output, "-w", "%{http_code}", url,
    ]);
    if (status !== "200") fail("Staging API health endpoint did not return HTTP 200.");
    if (json) JSON.parse(fs.readFileSync(output, "utf8"));
  };
  const temp = fs.mkdtempSync("/tmp/persoona-api-health.");
  try {
    curl(paths.apiUrl, path.join(temp, "root.txt"));
    if (fs.readFileSync(path.join(temp, "root.txt"), "utf8") !== "Backend is working!") {
      fail("Staging API root response did not match the expected health body.");
    }
    curl(paths.productsUrl, path.join(temp, "products.json"), true);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function createSnapshot({ snapshotRoot, snapshot, fsImpl = fs }) {
  const parentRoot = path.dirname(snapshotRoot);
  if (!fsImpl.existsSync(parentRoot)) fsImpl.mkdirSync(parentRoot, { recursive: false, mode: 0o700 });
  const parentStat = ensureRealDirectory(parentRoot, "API switch snapshot parent", fsImpl);
  if (parentStat.uid !== process.getuid() || (parentStat.mode & 0o077) !== 0) {
    fail("API switch snapshot parent must be private to the executing privileged identity.");
  }
  if (!fsImpl.existsSync(snapshotRoot)) fsImpl.mkdirSync(snapshotRoot, { recursive: false, mode: 0o700 });
  const rootStat = ensureRealDirectory(snapshotRoot, "API switch snapshot root", fsImpl);
  if (rootStat.uid !== process.getuid() || (rootStat.mode & 0o077) !== 0) {
    fail("API switch snapshot root must be private to the executing privileged identity.");
  }
  const snapshotDirectory = path.join(snapshotRoot, snapshot.snapshotId);
  fsImpl.mkdirSync(snapshotDirectory, { mode: 0o700 });
  fsImpl.writeFileSync(
    path.join(snapshotDirectory, "snapshot.json"),
    JSON.stringify(snapshot, null, 2) + "\n",
    { mode: 0o600, flag: "wx" },
  );
  fsImpl.chmodSync(path.join(snapshotDirectory, "snapshot.json"), 0o600);
  return snapshotDirectory;
}

function readSnapshot(snapshotRoot, snapshotId, paths = API_SWITCH_PATHS, fsImpl = fs) {
  if (!SNAPSHOT_ID.test(snapshotId || "")) fail("API rollback snapshot identifier is malformed.");
  const root = path.resolve(snapshotRoot);
  ensureRealDirectory(root, "API switch snapshot root", fsImpl);
  const directory = path.join(root, snapshotId);
  ensureRealDirectory(directory, "API switch snapshot directory", fsImpl);
  const file = path.join(directory, "snapshot.json");
  const noFollow = fsImpl.constants?.O_NOFOLLOW;
  if (!Number.isInteger(noFollow) || noFollow === 0) {
    fail("API rollback snapshot validation requires O_NOFOLLOW support.");
  }

  let fd;
  try {
    fd = fsImpl.openSync(file, fsImpl.constants.O_RDONLY | noFollow);
  } catch {
    fail("API rollback snapshot metadata is missing or unsafe.");
  }

  let raw;
  try {
    const before = fsImpl.fstatSync(fd, { bigint: true });
    if (
      !before.isFile() ||
      before.nlink !== 1n ||
      before.size > 64n * 1024n ||
      (before.mode & 0o777n) !== 0o600n
    ) {
      fail("API rollback snapshot metadata is missing or unsafe.");
    }
    raw = fsImpl.readFileSync(fd, "utf8");
    const after = fsImpl.fstatSync(fd, { bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.uid !== after.uid ||
      before.gid !== after.gid ||
      before.mode !== after.mode ||
      before.nlink !== after.nlink ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      BigInt(Buffer.byteLength(raw, "utf8")) !== before.size
    ) {
      fail("API rollback snapshot metadata changed while it was being read.");
    }
  } finally {
    fsImpl.closeSync(fd);
  }

  const snapshot = JSON.parse(raw);
  return validateApiSwitchSnapshot(snapshot, snapshotId, paths);
}

export async function activateStagingApiRelease({
  releaseSha,
  paths = API_SWITCH_PATHS,
  fsImpl = fs,
  inspectState = () => defaultInspectState(paths),
  restart = () => defaultRestart(paths),
  healthCheck = () => defaultHealthCheck(paths),
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => new Date(),
  attempts = 30,
  healthAttempts = 30,
  healthIntervalMs = 1000,
} = {}) {
  const release = resolveApiReleaseTarget(releaseSha, paths);
  ensureRealDirectory(paths.releasesRoot, "Staging releases root", fsImpl);
  const marker = resolveStagingReleaseContext({
    releaseRoot: release.releaseRoot,
    releaseSha,
  }, { releasesRoot: paths.releasesRoot, liveUploadRoot: paths.liveUploadRoot });
  if (marker.backendRoot !== release.backendRoot) fail("API release backend root differs from its pinned release.");
  ensureRealDirectory(paths.dropInDirectory, "Staging API systemd drop-in directory", fsImpl);
  let priorReleaseDropInExisted = false;
  try {
    const dropInStat = fsImpl.lstatSync(paths.releaseDropIn);
    if (!dropInStat.isFile() || dropInStat.isSymbolicLink() ||
        fsImpl.readFileSync(paths.releaseDropIn, "utf8") !== buildApiReleaseDropIn(paths)) {
      fail("An existing API release drop-in differs from the exact approved content.");
    }
    priorReleaseDropInExisted = true;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  ensureRealDirectory(path.dirname(paths.apiCurrentLink), "Staging API pointer parent", fsImpl);
  const targetStat = ensureRealDirectory(release.backendRoot, "Target Staging API backend", fsImpl);
  if ((targetStat.mode & 0o222) !== 0) fail("Target Staging API backend is not sealed read-only.");

  const previous = inspectState();
  const previousSlot = validateApiServiceSnapshot(previous, paths, fsImpl);
  const previousPointer = readPointer(paths.apiCurrentLink, paths, fsImpl);
  if (previousPointer.existed) {
    if (!priorReleaseDropInExisted ||
        previous.processCwd !== previousPointer.target ||
        previous.workingDirectory !== paths.apiCurrentLink) {
      fail("Existing API current pointer/drop-in does not match the currently serving process.");
    }
  } else if (previous.workingDirectory === paths.apiCurrentLink || priorReleaseDropInExisted) {
    fail("API systemd release pointer/drop-in exists without a validated prior release pointer.");
  }
  healthCheck();

  const snapshotId = now().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z") +
    "-" + crypto.randomBytes(6).toString("hex");
  const snapshot = {
    version: 1,
    environment: "STAGING_ONLY",
    snapshotId,
    createdAt: now().toISOString(),
    service: paths.service,
    apiCurrentLink: paths.apiCurrentLink,
    releaseDropIn: paths.releaseDropIn,
    activatedReleaseSha: releaseSha,
    previousReleaseSha: previousPointer.sha,
    previousPointerExisted: previousPointer.existed,
    previousPointerTarget: previousPointer.target,
    previousWorkingDirectory: previous.workingDirectory,
    previousProcessCwd: previous.processCwd,
    previousProcessId: Number(previous.pid),
    previousProcessArgv: previous.processArgv,
    previousApiSlot: previousSlot.slot,
    previousReleaseDropInExisted: priorReleaseDropInExisted,
  };
  const snapshotDirectory = createSnapshot({ snapshotRoot: paths.snapshotRoot, snapshot, fsImpl });

  let pointerChanged = false;
  let dropInChanged = false;
  try {
    atomicReplaceSymlink(paths.apiCurrentLink, release.backendRoot, fsImpl);
    pointerChanged = true;
    if (!priorReleaseDropInExisted) {
      atomicWriteFile(paths.releaseDropIn, buildApiReleaseDropIn(paths), 0o644, fsImpl);
      dropInChanged = true;
    }
    restart();

    let active = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const current = inspectState();
      if (current.activeState === "active") {
        validateApiServiceSnapshot(current, paths, fsImpl, { requireReleaseEntrypoint: true });
        if (String(current.pid) !== String(previous.pid) &&
            current.workingDirectory === paths.apiCurrentLink &&
            current.processCwd === release.backendRoot &&
          current.processArgv?.[0] === paths.nodeBinary &&
          current.processArgv?.[1] === path.join(paths.apiCurrentLink, "server.js")) {
          active = true;
          break;
        }
      }
      await wait(1000);
    }
    if (!active) fail("New Staging API process did not start from the exact immutable release.");
    await waitForStagingApiHealth({ healthCheck, wait, attempts: healthAttempts, intervalMs: healthIntervalMs });
    return { status: "PASS", snapshotId, releaseSha, apiSlot: "RELEASE", processCwd: release.backendRoot };
  } catch (error) {
    try {
      if (dropInChanged && fsImpl.existsSync(paths.releaseDropIn)) fsImpl.unlinkSync(paths.releaseDropIn);
      if (pointerChanged) {
        if (previousPointer.existed) {
          atomicReplaceSymlink(paths.apiCurrentLink, previousPointer.target, fsImpl);
        } else if (fsImpl.existsSync(paths.apiCurrentLink)) {
          fsImpl.unlinkSync(paths.apiCurrentLink);
        }
      }
      restart();
      const restored = inspectState();
      if (restored.activeState !== "active" ||
          restored.processCwd !== previous.processCwd ||
          restored.workingDirectory !== previous.workingDirectory) {
        fail("Previous Staging API process identity was not restored.");
      }
      await waitForStagingApiHealth({ healthCheck, wait, attempts: healthAttempts, intervalMs: healthIntervalMs });
    } catch (rollbackError) {
      fail("API release switch failed and automatic rollback could not be verified; retain snapshot " + snapshotId +
        ". Activation: " + (error?.message || "unknown failure") +
        ". Rollback: " + (rollbackError?.message || "unknown failure") + ".");
    }
    fail("API release switch failed; previous Staging API process was restored. Snapshot: " + snapshotId + ". " + (error?.message || "Unknown error"));
  }
}

export async function rollbackStagingApiRelease({
  snapshotId,
  paths = API_SWITCH_PATHS,
  fsImpl = fs,
  inspectState = () => defaultInspectState(paths),
  restart = () => defaultRestart(paths),
  healthCheck = () => defaultHealthCheck(paths),
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  healthAttempts = 30,
  healthIntervalMs = 1000,
} = {}) {
  const snapshot = readSnapshot(paths.snapshotRoot, snapshotId, paths, fsImpl);
  const current = inspectState();
  if (current.activeState !== "active" || current.user !== "deploy" ||
      current.workingDirectory !== paths.apiCurrentLink ||
      current.processCwd !== path.join(paths.releasesRoot, snapshot.activatedReleaseSha, "back-end") ||
      !fsImpl.existsSync(paths.apiCurrentLink) ||
      fsImpl.realpathSync(paths.apiCurrentLink) !== current.processCwd) {
    fail("API rollback refused because the active process is not the release recorded by this snapshot.");
  }
  validateApiServiceSnapshot(current, paths, fsImpl, { requireReleaseEntrypoint: true });

  const currentDropIn = fsImpl.existsSync(paths.releaseDropIn)
    ? fsImpl.readFileSync(paths.releaseDropIn, "utf8")
    : null;
  if (currentDropIn !== buildApiReleaseDropIn(paths)) {
    fail("API rollback refused because the release-specific systemd drop-in changed after activation.");
  }
  if (snapshot.previousPointerExisted) {
    atomicReplaceSymlink(paths.apiCurrentLink, snapshot.previousPointerTarget, fsImpl);
  } else if (fsImpl.existsSync(paths.apiCurrentLink)) {
    fsImpl.unlinkSync(paths.apiCurrentLink);
  }
  if (!snapshot.previousReleaseDropInExisted && fsImpl.existsSync(paths.releaseDropIn)) {
    fsImpl.unlinkSync(paths.releaseDropIn);
  }
  restart();

  const restored = inspectState();
  if (restored.activeState !== "active" ||
      restored.workingDirectory !== snapshot.previousWorkingDirectory ||
      restored.processCwd !== snapshot.previousProcessCwd ||
      JSON.stringify(restored.processArgv) !== JSON.stringify(snapshot.previousProcessArgv)) {
    fail("Previous Staging API systemd identity did not return after rollback.");
  }
  await waitForStagingApiHealth({ healthCheck, wait, attempts: healthAttempts, intervalMs: healthIntervalMs });
  return { status: "ROLLBACK_PASS", snapshotId, restoredWorkingDirectory: restored.workingDirectory, restoredProcessCwd: restored.processCwd };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    if (process.getuid?.() !== 0 || process.env.SUDO_USER !== "deploy") {
      fail("Invoke only as root through the restricted Staging deploy sudo rule.");
    }
    const [action, value] = process.argv.slice(2);
    let result;
    if (action === "activate" && process.argv.length === 4) {
      result = await activateStagingApiRelease({ releaseSha: value });
    } else if (action === "rollback" && process.argv.length === 4) {
      result = await rollbackStagingApiRelease({ snapshotId: value });
    } else {
      fail("Expected exactly: activate <full-release-sha> OR rollback <snapshot-id>.");
    }
    console.log("STAGING_API_RELEASE_SWITCH=" + result.status);
    console.log("STAGING_API_RELEASE_SNAPSHOT=" + result.snapshotId);
    console.log("STAGING_API_RELEASE_SHA=" + (result.releaseSha || "restored"));
  } catch (error) {
    console.error("STAGING_API_RELEASE_SWITCH=FAILED; " + (error?.message || "Operation failed."));
    process.exitCode = 1;
  }
}
