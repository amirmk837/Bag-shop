import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  activateStagingApiRelease,
  rollbackStagingApiRelease,
  atomicReplaceSymlink,
  buildApiReleaseDropIn,
  validateApiSwitchSnapshot,
  waitForStagingApiHealth,
} from "./switch-staging-api-root.mjs";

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

function makeFixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-api-switch-"));
  t.after(() => {
    makeWritableForCleanup(temp);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const sharedUploads = path.join(temp, "persistent-uploads");
  fs.mkdirSync(sharedUploads, { recursive: true });
  const sandboxEnvironment = {
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
    PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback",
  };
  const paths = {
    releasesRoot: path.join(temp, "releases"),
    liveUploadRoot: sharedUploads,
    apiCurrentLink: path.join(temp, "api-current"),
    nodeBinary: "/usr/bin/node",
    liveBackend: path.join(temp, "live", "back-end"),
    candidateBackend: path.join(temp, "candidate", "back-end"),
    service: "persoona-staging-api.service",
    dropInDirectory: path.join(temp, "systemd", "service.d"),
    releaseDropIn: path.join(temp, "systemd", "service.d", "zz-persoona-staging-release.conf"),
    snapshotRoot: path.join(temp, "backups", "api"),
    apiHost: "staging-api.persoona.ir",
    apiUrl: "https://staging-api.persoona.ir/",
    productsUrl: "https://staging-api.persoona.ir/api/products",
  };
  fs.mkdirSync(paths.releasesRoot, { recursive: true });
  fs.mkdirSync(paths.liveBackend, { recursive: true });
  fs.mkdirSync(paths.candidateBackend, { recursive: true });
  fs.mkdirSync(paths.dropInDirectory, { recursive: true });
  const shaA = "a".repeat(40);
  const shaB = "b".repeat(40);
  const createRelease = (sha) => {
    const root = path.join(paths.releasesRoot, sha);
    const backend = path.join(root, "back-end");
    const migrations = path.join(backend, "prisma", "migrations");
    const publicRoot = path.join(backend, "public");
    const frontendRoot = path.join(root, "front-end");
    const frontend = path.join(frontendRoot, "dist");
    fs.mkdirSync(migrations, { recursive: true });
    fs.mkdirSync(publicRoot, { recursive: true });
    fs.symlinkSync(sharedUploads, path.join(publicRoot, "uploads"), "dir");
    fs.mkdirSync(frontend, { recursive: true });
    fs.writeFileSync(path.join(backend, "package.json"), "{}\n");
    fs.writeFileSync(path.join(backend, "server.js"), "console.log('release server');\n");
    fs.writeFileSync(path.join(backend, "prisma", "schema.prisma"), "datasource db {}\n");
    fs.writeFileSync(path.join(migrations, "migration_lock.toml"), 'provider = "postgresql"\n');
    const viteConfigBlobSha = "f".repeat(40);
    fs.writeFileSync(path.join(frontend, "persoona-staging-build.json"), JSON.stringify({
      schemaVersion: 1, environment: "STAGING", sourceCommit: sha, viteConfigBlobSha,
      siteOrigin: "https://staging.persoona.ir",
      apiOrigin: "https://staging-api.persoona.ir/api",
      paymentFlowReady: true, serverLivePaymentsAllowed: false,
    }));
    fs.writeFileSync(path.join(frontend, "index.html"), "<html></html>");
    fs.writeFileSync(path.join(root, ".persoona-release.json"), JSON.stringify({
      version: 1, status: "PREPARED", immutable: true, sourceCommit: sha,
      releaseRoot: root, databaseName: "persoona_staging",
      backendDirectory: "back-end", frontendBuildDirectory: "front-end/dist",
      sourceBundleSha256: "c".repeat(64),
      frontend: {
        siteOrigin: "https://staging.persoona.ir",
        apiOrigin: "https://staging-api.persoona.ir/api",
        paymentFlowReady: true, serverLivePaymentsAllowed: false,
        viteConfigBlobSha,
      },
    }));
    for (const dir of [root, backend, path.join(backend, "prisma"), migrations, publicRoot, frontendRoot, frontend]) {
      fs.chmodSync(dir, 0o555);
    }
    for (const file of [
      path.join(backend, "package.json"), path.join(backend, "server.js"), path.join(backend, "prisma", "schema.prisma"),
      path.join(migrations, "migration_lock.toml"),
      path.join(frontend, "persoona-staging-build.json"), path.join(frontend, "index.html"),
      path.join(root, ".persoona-release.json"),
    ]) fs.chmodSync(file, 0o444);
    return { root, backend };
  };
  const releaseA = createRelease(shaA);
  const releaseB = createRelease(shaB);
  let state = {
    activeState: "active", pid: "1001", user: "deploy",
    workingDirectory: paths.candidateBackend, processCwd: paths.candidateBackend,
    processArgv: [paths.nodeBinary, path.join(paths.candidateBackend, "server.js")],
    environment: sandboxEnvironment,
  };
  let restartCount = 0;
  const inspectState = () => ({ ...state });
  const restart = () => {
    restartCount += 1;
    if (fs.existsSync(paths.releaseDropIn) && fs.existsSync(paths.apiCurrentLink)) {
      state = {
        activeState: "active", pid: String(1001 + restartCount), user: "deploy",
        workingDirectory: paths.apiCurrentLink,
        processCwd: fs.realpathSync(paths.apiCurrentLink),
        processArgv: [paths.nodeBinary, path.join(paths.apiCurrentLink, "server.js")],
        environment: sandboxEnvironment,
      };
    } else {
      state = {
        activeState: "active", pid: String(1001 + restartCount), user: "deploy",
        workingDirectory: paths.candidateBackend, processCwd: paths.candidateBackend,
        processArgv: [paths.nodeBinary, path.join(paths.candidateBackend, "server.js")],
        environment: sandboxEnvironment,
      };
    }
  };
  return { paths, shaA, shaB, releaseA, releaseB, inspectState, restart, getState: () => state };
}

test("API release activation uses a fixed systemd pointer and returns a rollback snapshot", async (t) => {
  const f = makeFixture(t);
  const result = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:00:00.000Z"),
  });
  assert.equal(result.status, "PASS");
  assert.equal(result.releaseSha, f.shaA);
  assert.equal(result.processCwd, f.releaseA.backend);
  assert.equal(fs.realpathSync(f.paths.apiCurrentLink), f.releaseA.backend);
  assert.equal(fs.readFileSync(f.paths.releaseDropIn, "utf8"), buildApiReleaseDropIn(f.paths));
  assert.ok(fs.readFileSync(f.paths.releaseDropIn, "utf8").includes(
    "ExecStart=\nExecStart=/usr/bin/node " + path.join(f.paths.apiCurrentLink, "server.js")
  ));
  assert.deepEqual(f.getState().processArgv, [f.paths.nodeBinary, path.join(f.paths.apiCurrentLink, "server.js")]);
  assert.equal(f.getState().workingDirectory, f.paths.apiCurrentLink);
  const saved = JSON.parse(fs.readFileSync(path.join(f.paths.snapshotRoot, result.snapshotId, "snapshot.json"), "utf8"));
  assert.equal(saved.previousProcessCwd, f.paths.candidateBackend);
  assert.equal(saved.previousPointerExisted, false);
});

test("API rollback restores the original Candidate slot and removes the first-use pointer/drop-in", async (t) => {
  const f = makeFixture(t);
  const active = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:01:00.000Z"),
  });
  const result = await rollbackStagingApiRelease({
    snapshotId: active.snapshotId, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
  });
  assert.equal(result.status, "ROLLBACK_PASS");
  assert.equal(f.getState().workingDirectory, f.paths.candidateBackend);
  assert.equal(fs.existsSync(f.paths.apiCurrentLink), false);
  assert.equal(fs.existsSync(f.paths.releaseDropIn), false);
});

test("a later API release switch snapshots and can restore the previous immutable release", async (t) => {
  const f = makeFixture(t);
  const first = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:02:00.000Z"),
  });
  const second = await activateStagingApiRelease({
    releaseSha: f.shaB, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:03:00.000Z"),
  });
  assert.equal(fs.realpathSync(f.paths.apiCurrentLink), f.releaseB.backend);
  const saved = JSON.parse(fs.readFileSync(path.join(f.paths.snapshotRoot, second.snapshotId, "snapshot.json"), "utf8"));
  assert.equal(saved.previousPointerExisted, true);
  assert.equal(saved.previousReleaseSha, f.shaA);
  const rolled = await rollbackStagingApiRelease({
    snapshotId: second.snapshotId, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
  });
  assert.equal(rolled.status, "ROLLBACK_PASS");
  assert.equal(fs.realpathSync(f.paths.apiCurrentLink), f.releaseA.backend);
  assert.equal(f.getState().processCwd, f.releaseA.backend);
  assert.ok(first.snapshotId);
});

test("API activation waits for HTTP readiness instead of rolling back a starting Node process", async (t) => {
  const f = makeFixture(t);
  let healthCount = 0;
  const waits = [];
  const result = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart,
    healthCheck: () => {
      healthCount += 1;
      if (healthCount === 2 || healthCount === 3) throw new Error("API listener is not ready yet");
    },
    wait: async (ms) => waits.push(ms),
    now: () => new Date("2026-12-29T18:04:00.000Z"),
  });
  assert.equal(result.status, "PASS");
  assert.equal(healthCount, 4); // one preflight plus three post-start readiness checks
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(f.getState().processCwd, f.releaseA.backend);
});

test("API activation restores the old API after the new process never becomes HTTP-ready", async (t) => {
  const f = makeFixture(t);
  let healthCount = 0;
  const waits = [];
  await assert.rejects(() => activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart,
    healthCheck: () => {
      healthCount += 1;
      if (healthCount === 2 || healthCount === 3) throw new Error("synthetic API startup failure");
    },
    wait: async (ms) => waits.push(ms),
    healthAttempts: 2,
    now: () => new Date("2026-12-29T18:04:00.000Z"),
  }), /previous Staging API process was restored/);
  assert.equal(healthCount, 4); // failed release checks, then successful rollback readiness
  assert.deepEqual(waits, [1000]);
  assert.equal(f.getState().processCwd, f.paths.candidateBackend);
  assert.equal(fs.existsSync(f.paths.apiCurrentLink), false);
  assert.equal(fs.existsSync(f.paths.releaseDropIn), false);
});

test("manual API rollback waits for the restored process to become HTTP-ready", async (t) => {
  const f = makeFixture(t);
  const active = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:04:05.000Z"),
  });
  let healthCount = 0;
  const waits = [];
  const rolled = await rollbackStagingApiRelease({
    snapshotId: active.snapshotId, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart,
    healthCheck: () => {
      healthCount += 1;
      if (healthCount < 3) throw new Error("restored API is still starting");
    },
    wait: async (ms) => waits.push(ms),
  });
  assert.equal(rolled.status, "ROLLBACK_PASS");
  assert.equal(healthCount, 3);
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(f.getState().processCwd, f.paths.candidateBackend);
});

test("API activation refuses a non-Sandbox current runtime before changing any pointer", async (t) => {
  const f = makeFixture(t);
  f.getState().environment.ZARINPAL_SANDBOX = "false";
  await assert.rejects(() => activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:04:30.000Z"),
  }), /Sandbox-only/);
  assert.equal(fs.existsSync(f.paths.apiCurrentLink), false);
  assert.equal(fs.existsSync(f.paths.releaseDropIn), false);
  assert.equal(fs.existsSync(f.paths.snapshotRoot), false);
});

test("API activation rolls back if systemd does not execute server.js through the release pointer", async (t) => {
  const f = makeFixture(t);
  let restartCount = 0;
  const restart = () => {
    f.restart();
    restartCount += 1;
    if (restartCount === 1) {
      f.getState().processArgv = [f.paths.nodeBinary, path.join(f.paths.candidateBackend, "server.js")];
    }
  };
  await assert.rejects(() => activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:04:40.000Z"),
  }), /previous Staging API process was restored/);
  assert.equal(f.getState().processCwd, f.paths.candidateBackend);
  assert.deepEqual(f.getState().processArgv, [f.paths.nodeBinary, path.join(f.paths.candidateBackend, "server.js")]);
  assert.equal(fs.existsSync(f.paths.apiCurrentLink), false);
  assert.equal(fs.existsSync(f.paths.releaseDropIn), false);
});

test("API activation rolls back if the restarted process does not retain Sandbox environment", async (t) => {
  const f = makeFixture(t);
  let restartCount = 0;
  const restart = () => {
    f.restart();
    restartCount += 1;
    if (restartCount === 1) f.getState().environment.ZARINPAL_LIVE_PAYMENTS_ALLOWED = "true";
  };
  await assert.rejects(() => activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:04:45.000Z"),
  }), /previous Staging API process was restored/);
  assert.equal(f.getState().processCwd, f.paths.candidateBackend);
  assert.equal(fs.existsSync(f.paths.apiCurrentLink), false);
  assert.equal(fs.existsSync(f.paths.releaseDropIn), false);
});

test("API rollback refuses symlinked snapshot metadata", async (t) => {
  const f = makeFixture(t);
  const active = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:04:55.000Z"),
  });
  const directory = path.join(f.paths.snapshotRoot, active.snapshotId);
  const file = path.join(directory, "snapshot.json");
  const copy = path.join(directory, "snapshot-copy.json");
  const original = fs.readFileSync(file, "utf8");

  fs.writeFileSync(copy, original, { mode: 0o600, flag: "wx" });
  fs.chmodSync(copy, 0o600);
  fs.chmodSync(directory, 0o755);
  fs.unlinkSync(file);
  fs.symlinkSync(copy, file, "file");
  fs.chmodSync(directory, 0o700);

  await assert.rejects(() => rollbackStagingApiRelease({
    snapshotId: active.snapshotId, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
  }), /API rollback snapshot metadata is missing or unsafe/);
  assert.equal(fs.realpathSync(f.paths.apiCurrentLink), f.releaseA.backend);
});

test("API rollback refuses a snapshot identifier/path mismatch and changed drop-in", async (t) => {
  const f = makeFixture(t);
  const active = await activateStagingApiRelease({
    releaseSha: f.shaA, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
    now: () => new Date("2026-12-29T18:05:00.000Z"),
  });
  assert.throws(() => validateApiSwitchSnapshot({
    version: 1, environment: "STAGING_ONLY", snapshotId: active.snapshotId,
    activatedReleaseSha: f.shaA, previousReleaseSha: null,
    previousPointerExisted: false, previousPointerTarget: null,
    previousWorkingDirectory: f.paths.candidateBackend,
    previousProcessCwd: f.paths.candidateBackend,
    previousProcessArgv: [f.paths.nodeBinary, path.join(f.paths.candidateBackend, "server.js")],
    previousReleaseDropInExisted: false,
    apiCurrentLink: "/bad", releaseDropIn: f.paths.releaseDropIn,
    service: f.paths.service,
  }, active.snapshotId, f.paths), /invalid or does not match/);
  fs.chmodSync(f.paths.releaseDropIn, 0o644);
  fs.writeFileSync(f.paths.releaseDropIn, "[Service]\nWorkingDirectory=/bad\n");
  await assert.rejects(() => rollbackStagingApiRelease({
    snapshotId: active.snapshotId, paths: f.paths,
    inspectState: f.inspectState, restart: f.restart, healthCheck: () => {},
  }), /drop-in changed/);
});

test("atomic API pointer replacement replaces only symlinks and refuses directories", (t) => {
  const f = makeFixture(t);
  const target = f.releaseA.backend;
  atomicReplaceSymlink(f.paths.apiCurrentLink, target);
  assert.equal(fs.realpathSync(f.paths.apiCurrentLink), target);
  fs.unlinkSync(f.paths.apiCurrentLink);
  fs.mkdirSync(f.paths.apiCurrentLink);
  assert.throws(() => atomicReplaceSymlink(f.paths.apiCurrentLink, target));
  assert.equal(fs.lstatSync(f.paths.apiCurrentLink).isDirectory(), true);
});
