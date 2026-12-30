import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildPgEnvironment, buildPgDumpArgs, validateStagingRuntime } from "./backup-staging-data.mjs";
import { resolveCandidateArchiveSource } from "./verify-staging-backup.mjs";

test("Staging backup refuses non-Staging runtime or enabled live payments", () => {
  const good = {
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
    PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback"
  };
  assert.equal(validateStagingRuntime(good).ok, true);
  assert.equal(validateStagingRuntime({ ...good, ZARINPAL_SANDBOX: "false" }).ok, false);
  assert.equal(validateStagingRuntime({ ...good, ZARINPAL_LIVE_PAYMENTS_ALLOWED: "true" }).ok, false);
  assert.equal(validateStagingRuntime({ ...good, PAYMENT_CALLBACK_URL: "https://persoona.ir/api/payments/callback" }).ok, false);
});

test("PostgreSQL backup environment keeps credentials out of process arguments", () => {
  const env = buildPgEnvironment(
    "postgresql://staging_role:very-secret%21@staging-db.example.internal:5432/persoona_staging?schema=public&sslmode=require"
  );
  assert.equal(env.PGHOST, "staging-db.example.internal");
  assert.equal(env.PGPORT, "5432");
  assert.equal(env.PGDATABASE, "persoona_staging");
  assert.equal(env.PGUSER, "staging_role");
  assert.equal(env.PGPASSWORD, "very-secret!");
  assert.equal(env.PGSSLMODE, "require");

  const args = buildPgDumpArgs("/home/deploy/persoona-staging-backups/staging-database.dump");
  assert.ok(args.includes("--no-password"));
  assert.ok(args.includes("--format=custom"));
  assert.equal(args.some((value) => value.includes("very-secret")), false);
  assert.equal(args.some((value) => value.startsWith("postgresql://")), false);
});

test("backup helper is restricted to Staging paths and private non-root backups", () => {
  const script = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/backup-staging-data.mjs"), "utf8");
  assert.match(script, /\/var\/www\/persoona-staging\/back-end\/public\/uploads/);
  assert.match(script, /\/var\/www\/persoona-staging-candidate\/back-end\/public\/uploads/);
  assert.match(script, /resolveCandidateArchiveSource/);
  assert.match(script, /resolveStagingReleaseContext/);
  assert.match(script, /PERSOONA_STAGING_RELEASE_ROOT/);
  assert.match(script, /release\.releaseSha/);
  assert.match(script, /candidateArchiveSource\.sourceRoot/);
  assert.match(script, /candidateArchiveSource\.kind/);
  assert.match(script, /candidateBefore\.length !== 30/);
  assert.match(script, /uploads-preserved/);
  assert.doesNotMatch(script, /snapshotDirectory\(CANDIDATE_UPLOAD_ROOT\)/);
  assert.match(script, /STAGING_DATA_BACKUP=FAILED; phase=/);
  assert.match(script, /backupPhase/);
  assert.match(script, /os\.homedir\(\)/);
  assert.match(script, /persoona-staging-backups/);
  assert.match(script, /process\.getuid\?\.\(\) === 0/);
  assert.match(script, /process\.umask\(0o077\)/);
  assert.match(script, /fs\.mkdirSync\(backupDirectory, \{ mode: 0o700 \}\)/);
  assert.match(script, /fs\.chmodSync\(destinationFile, 0o600\)/);
  assert.match(script, /pg_restore/);
  assert.match(script, /--list/);
  assert.match(script, /restoreRehearsal/);
  assert.match(script, /release: \{/);
  assert.doesNotMatch(script, /STAGING_BACKUP_SOURCE_SHA \?\? "manual"/);
  assert.match(script, /staging-api-systemd-unit\.txt/);
  assert.match(script, /nginx-effective-config\.txt/);
  assert.match(script, /safeCommand\("sudo", \["-n", "\/usr\/sbin\/nginx", "-T"\], true\)/);
  assert.doesNotMatch(script, /systemctl["\s,]+(?:restart|stop|start|reload)/i);
  assert.doesNotMatch(script, /prisma\s+migrate|prisma\s+db\s+push|CREATE DATABASE|DROP DATABASE|INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM/i);
  assert.doesNotMatch(script, /console\.(?:log|error)\([^)]*(?:DATABASE_URL|PGPASSWORD|connectionString|password)/i);
});


test("Candidate backup archives the preserved 30-file tree and rejects an unapproved symlink", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-candidate-backup-test-"));
  const live = path.join(temp, "live", "uploads");
  const candidate = path.join(temp, "candidate", "public", "uploads");
  const preserved = path.join(temp, "candidate", "public", "uploads-preserved");
  const run = path.join(preserved, "20261228T140058Z-5774a6");
  const source = path.join(run, "uploads");

  try {
    fs.mkdirSync(live, { recursive: true });
    fs.mkdirSync(path.dirname(candidate), { recursive: true });
    fs.mkdirSync(source, { recursive: true });
    for (let index = 1; index <= 30; index += 1) {
      fs.writeFileSync(path.join(source, "candidate-" + index + ".webp"), "candidate-" + index);
    }
    fs.symlinkSync(live, candidate, "dir");

    const resolved = resolveCandidateArchiveSource(candidate, live, preserved);
    assert.deepEqual(resolved, { sourceRoot: source, kind: "preserved-candidate-directory" });
    assert.equal(fs.readdirSync(resolved.sourceRoot).length, 30);

    fs.unlinkSync(candidate);
    const wrongTarget = path.join(temp, "wrong", "uploads");
    fs.mkdirSync(wrongTarget, { recursive: true });
    fs.symlinkSync(wrongTarget, candidate, "dir");
    assert.throws(
      () => resolveCandidateArchiveSource(candidate, live, preserved),
      /does not resolve to the approved Live Staging store/,
    );

    fs.unlinkSync(candidate);
    fs.symlinkSync(live, candidate, "dir");
    const ambiguous = path.join(preserved, "20261228T140059Z-5774a7", "uploads");
    fs.mkdirSync(ambiguous, { recursive: true });
    assert.throws(
      () => resolveCandidateArchiveSource(candidate, live, preserved),
      /ambiguous or invalid/,
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
