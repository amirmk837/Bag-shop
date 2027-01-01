#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseStagingDatabaseUrl } from "./inspect-staging-database.mjs";
import { assertPrivateDirectory, hashPrivateRegularFile, readPrivateRegularFile } from "./private-file-io.mjs";
import {
  resolveStagingReleaseContext,
  validateActiveStagingApiLocation,
} from "./staging-release-context.mjs";

const SERVICE = "persoona-staging-api.service";

const EXPECTED_DATABASE = "persoona_staging";
const PRODUCTION_ROLE = "persoona_app";
const REQUIRED_RUNTIME = {
  NODE_ENV: "production",
  STAGING_ENVIRONMENT: "true",
  PORT: "5001",
  ZARINPAL_SANDBOX: "true",
  ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
  PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback",
};
export const TARGET_MIGRATION_SQL = new Map([
  [
    "20261228180500_add_provider_confirmed_unpaid_audit_action",
    'ALTER TYPE "AdminAuditAction"\nADD VALUE IF NOT EXISTS \'PAYMENT_PROVIDER_CONFIRMED_UNPAID\';\n',
  ],
  [
    "20261229100000_add_checkout_payment_attempt",
    String.raw`CREATE TYPE "CheckoutPaymentAttemptStatus" AS ENUM (
  'CREATED', 'REQUESTING', 'REQUESTED', 'PAID', 'FAILED', 'CANCELLED', 'NEEDS_REVIEW'
);

CREATE TABLE "CheckoutPaymentAttempt" (
  "id" SERIAL NOT NULL,
  "userId" INTEGER,
  "provider" TEXT NOT NULL DEFAULT 'ZARINPAL',
  "status" "CheckoutPaymentAttemptStatus" NOT NULL DEFAULT 'CREATED',
  "amountRial" INTEGER NOT NULL,
  "idempotencyKey" VARCHAR(80) NOT NULL,
  "requestFingerprint" CHAR(64) NOT NULL,
  "checkoutSnapshotEncrypted" TEXT NOT NULL,
  "merchantIdSnapshotEncrypted" TEXT,
  "providerEnvironment" "PaymentGatewayEnvironment",
  "authority" TEXT,
  "refId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CheckoutPaymentAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CheckoutPaymentAttempt_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

ALTER TABLE "Payment" ADD COLUMN "checkoutAttemptId" INTEGER;

CREATE UNIQUE INDEX "CheckoutPaymentAttempt_idempotencyKey_key" ON "CheckoutPaymentAttempt"("idempotencyKey");
CREATE UNIQUE INDEX "CheckoutPaymentAttempt_authority_key" ON "CheckoutPaymentAttempt"("authority");
CREATE UNIQUE INDEX "CheckoutPaymentAttempt_refId_key" ON "CheckoutPaymentAttempt"("refId");
CREATE INDEX "CheckoutPaymentAttempt_userId_status_createdAt_idx" ON "CheckoutPaymentAttempt"("userId", "status", "createdAt");
CREATE INDEX "CheckoutPaymentAttempt_status_createdAt_idx" ON "CheckoutPaymentAttempt"("status", "createdAt");
CREATE UNIQUE INDEX "Payment_checkoutAttemptId_key" ON "Payment"("checkoutAttemptId");

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_checkoutAttemptId_fkey"
  FOREIGN KEY ("checkoutAttemptId") REFERENCES "CheckoutPaymentAttempt"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
`,
  ],
  [
    "20261229130000_add_bank_transfer_checkout_after_review",
    String.raw`ALTER TABLE "CheckoutPaymentAttempt"
  ADD COLUMN "bankTransferAccountId" INTEGER,
  ADD COLUMN "bankTransferBankNameSnapshot" VARCHAR(80),
  ADD COLUMN "bankTransferAccountHolderSnapshot" VARCHAR(120),
  ADD COLUMN "bankTransferCardNumberSnapshot" VARCHAR(19);

CREATE INDEX "CheckoutPaymentAttempt_bankTransferAccountId_idx"
  ON "CheckoutPaymentAttempt"("bankTransferAccountId");

ALTER TABLE "CheckoutPaymentAttempt"
  ADD CONSTRAINT "CheckoutPaymentAttempt_bankTransferAccountId_fkey"
  FOREIGN KEY ("bankTransferAccountId") REFERENCES "BankTransferAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BankTransferCheckoutSubmission" (
  "id" SERIAL NOT NULL,
  "checkoutAttemptId" INTEGER NOT NULL,
  "accountId" INTEGER,
  "bankNameSnapshot" VARCHAR(80) NOT NULL,
  "accountHolderSnapshot" VARCHAR(120) NOT NULL,
  "cardNumberSnapshot" VARCHAR(19) NOT NULL,
  "receiptStorageKey" VARCHAR(180) NOT NULL,
  "receiptMimeType" VARCHAR(40) NOT NULL,
  "receiptSize" INTEGER NOT NULL,
  "receiptSha256" CHAR(64) NOT NULL,
  "status" "BankTransferReviewStatus" NOT NULL DEFAULT 'PENDING',
  "customerNote" VARCHAR(500),
  "rejectionReason" VARCHAR(500),
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BankTransferCheckoutSubmission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BankTransferCheckoutSubmission_checkoutAttemptId_key"
  ON "BankTransferCheckoutSubmission"("checkoutAttemptId");
CREATE UNIQUE INDEX "BankTransferCheckoutSubmission_receiptStorageKey_key"
  ON "BankTransferCheckoutSubmission"("receiptStorageKey");
CREATE INDEX "BankTransferCheckoutSubmission_status_createdAt_idx"
  ON "BankTransferCheckoutSubmission"("status", "createdAt");

ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_checkoutAttemptId_fkey"
  FOREIGN KEY ("checkoutAttemptId") REFERENCES "CheckoutPaymentAttempt"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "BankTransferAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
`,
  ],
  [
    "20270101134500_add_refunded_checkout_attempt_status",
    'ALTER TYPE "CheckoutPaymentAttemptStatus" ADD VALUE \'REFUNDED\';\\n',
  ],
]);
export const REFUNDED_STATUS_MIGRATION = "20270101134500_add_refunded_checkout_attempt_status";
export const TARGET_MIGRATIONS = [...TARGET_MIGRATION_SQL.keys()].sort();
export const BASE_TARGET_MIGRATIONS = TARGET_MIGRATIONS.filter(
  (name) => name !== REFUNDED_STATUS_MIGRATION,
);
export const EXPECTED_PRE_APPLIED_MIGRATIONS = [
  "20261228180500_add_provider_confirmed_unpaid_audit_action",
];
export const EXPECTED_NEW_PENDING_MIGRATIONS = [
  "20261229100000_add_checkout_payment_attempt",
  "20261229130000_add_bank_transfer_checkout_after_review",
];
export const EXPECTED_PRE_MIGRATION_COUNT = 62;
export const EXPECTED_POST_MIGRATION_COUNT = 64;
export const EXPECTED_REFUNDED_MIGRATION_COUNT = 65;

function fail(message) {
  throw new Error(message);
}

function safeCommand(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: options.timeout ?? 10000,
    cwd: options.cwd,
    env: options.env,
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function getServiceSnapshot() {
  const activeState = safeCommand("systemctl", ["show", SERVICE, "--property=ActiveState", "--value"]);
  const pidText = safeCommand("systemctl", ["show", SERVICE, "--property=MainPID", "--value"]);
  const serviceUser = safeCommand("systemctl", ["show", SERVICE, "--property=User", "--value"]);
  const workingDirectory = safeCommand("systemctl", ["show", SERVICE, "--property=WorkingDirectory", "--value"]);
  if (activeState !== "active" || !/^[1-9][0-9]*$/.test(pidText)) {
    fail("Staging API service is not active with a valid process identity.");
  }
  if (serviceUser !== "deploy") fail("Staging API service must run as the dedicated deploy account.");
  const pid = Number(pidText);
  const processCwd = fs.realpathSync("/proc/" + pid + "/cwd");
  const activeSlot = validateActiveStagingApiLocation({ workingDirectory, processCwd });
  return { pid, processCwd, activeSlot };
}

function readServiceEnvironment(pid) {
  const raw = fs.readFileSync("/proc/" + pid + "/environ");
  const allowed = new Set([...Object.keys(REQUIRED_RUNTIME), "DATABASE_URL"]);
  const environment = {};
  for (const entry of raw.toString("utf8").split("\0")) {
    const index = entry.indexOf("=");
    if (index <= 0) continue;
    const key = entry.slice(0, index);
    if (allowed.has(key)) environment[key] = entry.slice(index + 1);
  }
  const mismatches = Object.entries(REQUIRED_RUNTIME)
    .filter(([key, expected]) => environment[key] !== expected)
    .map(([key]) => key);
  if (mismatches.length) fail("Staging runtime allowlist check failed.");
  return environment;
}

function readDatabaseIdentityFile(tempDirectory) {
  const file = path.join(tempDirectory, "staging-database-identity");
  let content;
  try {
    content = readPrivateRegularFile(file, {
      expectedUid: process.getuid(),
      expectedMode: 0o600,
      maxBytes: 1024,
    }).toString("utf8");
  } catch {
    fail("Independent Staging database identity file is missing or unsafe.");
  }
  const [host, role, ...extra] = content.split(/\r?\n/);
  if (!host?.trim() || !role?.trim() || extra.some((value) => value.trim())) {
    fail("Independent Staging database identity pins are incomplete.");
  }
  return { host: host.trim(), role: role.trim() };
}

export function readMigrationFiles(backendRoot) {
  if (typeof backendRoot !== "string" || !path.isAbsolute(backendRoot)) {
    fail("An explicit immutable Staging release backend is required for migration inventory.");
  }
  const directory = path.join(backendRoot, "prisma", "migrations");
  const result = new Map();
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const file = path.join(directory, entry.name, "migration.sql");
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) fail("A Candidate Prisma migration is not a regular file.");
      const bytes = fs.readFileSync(fd);
      result.set(entry.name, crypto.createHash("sha256").update(bytes).digest("hex"));
      const expectedSql = TARGET_MIGRATION_SQL.get(entry.name);
      if (expectedSql !== undefined && bytes.toString("utf8") !== expectedSql) {
        fail("A pinned Candidate migration differs from its exact reviewed additive SQL snapshot: " + entry.name);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  const hasRefundedStatusMigration = result.has(REFUNDED_STATUS_MIGRATION);
  const supportedInventory =
    (result.size === EXPECTED_POST_MIGRATION_COUNT && !hasRefundedStatusMigration) ||
    (result.size === EXPECTED_REFUNDED_MIGRATION_COUNT && hasRefundedStatusMigration);
  if (!supportedInventory || BASE_TARGET_MIGRATIONS.some((name) => !result.has(name))) {
    fail("Candidate migration inventory is not the exact supported 64- or 65-migration release set.");
  }
  const lockFile = fs.readFileSync(path.join(directory, "migration_lock.toml"), "utf8");
  if (!/^\s*provider\s*=\s*"postgresql"\s*$/m.test(lockFile)) {
    fail("Candidate Prisma migration provider is not PostgreSQL.");
  }
  return result;
}

export function reconcileMigrationHistory(candidateMigrations, rows) {
  const applied = new Map();
  const failed = [];
  const duplicate = [];
  const databaseOnly = [];
  const mismatched = [];

  for (const row of rows) {
    if (row.rolled_back_at) continue;
    if (!row.finished_at) {
      failed.push(row.migration_name);
      continue;
    }
    const current = applied.get(row.migration_name) ?? [];
    current.push(row);
    applied.set(row.migration_name, current);
  }
  for (const [name, migrationRows] of applied) {
    if (migrationRows.length > 1) duplicate.push(name);
    const expected = candidateMigrations.get(name);
    if (!expected) {
      databaseOnly.push(name);
      continue;
    }
    if (migrationRows.some((row) => String(row.checksum ?? "").toLowerCase() !== expected)) {
      mismatched.push(name);
    }
  }
  const pending = [...candidateMigrations.keys()].filter((name) => !applied.has(name)).sort();
  return {
    appliedCount: applied.size,
    failed: failed.sort(),
    duplicate: duplicate.sort(),
    databaseOnly: databaseOnly.sort(),
    mismatched: mismatched.sort(),
    pending,
    ok: failed.length === 0 && duplicate.length === 0 && databaseOnly.length === 0 && mismatched.length === 0,
  };
}

export function planStagingMigration(
  history,
  auditEnumValuePresent,
  refundedStatusEnumValuePresent,
  candidateMigrationCount,
) {
  if (!history || history.ok !== true || auditEnumValuePresent !== true ||
      typeof refundedStatusEnumValuePresent !== "boolean") {
    fail("Staging migration plan requires checksum-clean history and exact enum inspection.");
  }

  const pending = Array.isArray(history.pending) ? [...history.pending].sort() : [];
  const basePending = [...EXPECTED_NEW_PENDING_MIGRATIONS].sort();

  if (candidateMigrationCount === EXPECTED_POST_MIGRATION_COUNT) {
    if (refundedStatusEnumValuePresent) {
      fail("The 64-migration Candidate must not include the REFUNDED enum value.");
    }
    if (history.appliedCount === EXPECTED_PRE_MIGRATION_COUNT &&
        JSON.stringify(pending) === JSON.stringify(basePending)) {
      return "APPLY_TWO_REVIEWED_MIGRATIONS";
    }
    if (history.appliedCount === EXPECTED_POST_MIGRATION_COUNT && pending.length === 0) {
      return "VERIFY_ALREADY_MIGRATED";
    }
  }

  if (candidateMigrationCount === EXPECTED_REFUNDED_MIGRATION_COUNT) {
    if (history.appliedCount === EXPECTED_POST_MIGRATION_COUNT &&
        JSON.stringify(pending) === JSON.stringify([REFUNDED_STATUS_MIGRATION]) &&
        !refundedStatusEnumValuePresent) {
      return "APPLY_REFUNDED_ENUM_MIGRATION";
    }
    if (history.appliedCount === EXPECTED_REFUNDED_MIGRATION_COUNT &&
        pending.length === 0 &&
        refundedStatusEnumValuePresent) {
      return "VERIFY_ALREADY_MIGRATED";
    }
  }

  fail("Staging database is not the exact checksum-matched baseline for this 64- or 65-migration Candidate.");
}

function createReadOnlyClient(connectionString, backendRoot) {
  const releaseRequire = createRequire(path.join(backendRoot, "package.json"));
  const { Client } = releaseRequire("pg");
  return new Client({
    connectionString,
    connectionTimeoutMillis: 8000,
    statement_timeout: 8000,
    query_timeout: 10000,
  });
}

async function inspectDatabase(connectionString, candidateMigrations, backendRoot) {
  const client = createReadOnlyClient(connectionString, backendRoot);
  let opened = false;
  try {
    await client.connect();
    await client.query("BEGIN TRANSACTION READ ONLY");
    opened = true;
    const identity = await client.query(
      "SELECT current_database() AS database_name, current_user AS role_name, " +
      "current_setting('transaction_read_only') AS transaction_read_only"
    );
    const row = identity.rows[0] ?? {};
    if (row.database_name !== EXPECTED_DATABASE || row.role_name === PRODUCTION_ROLE ||
        row.transaction_read_only !== "on") {
      fail("Connected database identity is not the dedicated read-only Staging database.");
    }
    const migrationRows = await client.query(
      'SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at'
    );
    const history = reconcileMigrationHistory(candidateMigrations, migrationRows.rows);
    const enumValue = await client.query(
      "SELECT EXISTS (" +
      "SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid " +
      "WHERE t.typname = 'AdminAuditAction' AND e.enumlabel = 'PAYMENT_PROVIDER_CONFIRMED_UNPAID'" +
      ") AS present"
    );
    const refundedStatusEnumValue = await client.query(
      "SELECT EXISTS (" +
      "SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid " +
      "WHERE t.typname = 'CheckoutPaymentAttemptStatus' AND e.enumlabel = 'REFUNDED'" +
      ") AS present"
    );
    await client.query("ROLLBACK");
    opened = false;
    return {
      identity: { databaseName: row.database_name, roleName: row.role_name },
      history,
      enumValuePresent: enumValue.rows[0]?.present === true,
      refundedStatusEnumValuePresent: refundedStatusEnumValue.rows[0]?.present === true,
    };
  } finally {
    if (opened) {
      try { await client.query("ROLLBACK"); } catch {}
    }
    try { await client.end(); } catch {}
  }
}

function verifyRecentBackup(backupPath, expectedCommit) {
  const uid = process.getuid?.();
  if (!Number.isInteger(uid) || uid < 0) fail("Staging backup ownership cannot be verified.");
  const root = path.join(os.homedir(), "persoona-staging-backups");
  try {
    assertPrivateDirectory(root, { expectedUid: uid, expectedMode: 0o700 });
    assertPrivateDirectory(backupPath, { expectedUid: uid, expectedMode: 0o700 });
  } catch {
    fail("Fresh Staging backup directory is missing or unsafe.");
  }
  const resolvedRoot = fs.realpathSync(root);
  const resolved = fs.realpathSync(backupPath);
  if (
    resolvedRoot !== path.resolve(root) ||
    path.dirname(resolved) !== resolvedRoot ||
    !path.basename(resolved).startsWith("persoona-staging-backup-")
  ) {
    fail("Backup path is outside the private Staging backup directory.");
  }

  const manifestPath = path.join(resolved, "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readPrivateRegularFile(manifestPath, {
      expectedUid: uid,
      expectedMode: 0o600,
      maxBytes: 1024 * 1024,
    }).toString("utf8"));
  } catch {
    fail("Fresh Staging backup manifest is missing or unsafe.");
  }

  const createdAt = Date.parse(manifest.createdAt);
  if (
    manifest.environment !== "STAGING_ONLY" ||
    manifest.sourceCommit !== expectedCommit ||
    manifest.release?.sourceCommit !== expectedCommit ||
    manifest.release?.immutable !== true ||
    manifest.database?.name !== EXPECTED_DATABASE ||
    manifest.database?.roleIdentityVerified !== true ||
    manifest.database?.hostIdentityIndependentlyPinned !== true ||
    !Number.isFinite(createdAt) ||
    Date.now() - createdAt > 20 * 60 * 1000 ||
    createdAt > Date.now() + 5 * 60 * 1000
  ) {
    fail("Fresh Staging backup manifest does not match the approved migration target.");
  }

  const dumpEntry = manifest.files?.["staging-database.dump"];
  if (!Number.isSafeInteger(dumpEntry?.bytes) || dumpEntry.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(dumpEntry?.sha256 || "")) {
    fail("Fresh Staging database dump manifest entry is invalid.");
  }
  let dumpSha256;
  try {
    dumpSha256 = hashPrivateRegularFile(path.join(resolved, "staging-database.dump"), {
      expectedUid: uid,
      expectedMode: 0o600,
      expectedSize: dumpEntry.bytes,
    });
  } catch {
    fail("Fresh Staging database dump is missing or unsafe.");
  }
  if (dumpSha256 !== dumpEntry.sha256) {
    fail("Fresh Staging database dump checksum does not match the protected manifest.");
  }
}

function runPrismaMigration(databaseUrl, backendRoot) {
  const prismaBin = path.join(backendRoot, "node_modules", ".bin", "prisma");
  if (!fs.existsSync(prismaBin)) fail("Candidate Prisma CLI is unavailable.");
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    NODE_ENV: "production",
    STAGING_ENVIRONMENT: "true",
    PORT: "5001",
    ZARINPAL_SANDBOX: "true",
    ZARINPAL_LIVE_PAYMENTS_ALLOWED: "false",
    PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback",
  };
  try {
    execFileSync(prismaBin, ["migrate", "deploy", "--schema", "prisma/schema.prisma"], {
      cwd: backendRoot,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (error) {
    // Prisma output can contain connection details. Never echo stdout/stderr.
    fail("Prisma migrate deploy failed; connection details were withheld (" + (error?.name || "Error") + ").");
  }
}

export async function executeStagingMigration({ tempDirectory, expectedCommit, backupPath }) {
  if (process.getuid?.() === 0 || safeCommand("id", ["-un"]) !== "deploy") {
    fail("Staging migration must run as the dedicated non-root deploy account.");
  }
  if (!/^[0-9a-f]{40}$/.test(expectedCommit || "")) fail("Expected Candidate commit is invalid.");
  const tempReal = fs.realpathSync(tempDirectory);
  if (!/^\/tmp\/persoona-staging-diagnostics\.[A-Za-z0-9]+$/.test(tempReal)) {
    fail("Temporary migration directory is outside the approved Staging prefix.");
  }

  const release = resolveStagingReleaseContext({
    releaseRoot: process.env.PERSOONA_STAGING_RELEASE_ROOT,
    releaseSha: process.env.PERSOONA_STAGING_RELEASE_SHA,
  });
  if (release.releaseSha !== expectedCommit) {
    fail("The selected immutable release SHA differs from the requested migration commit.");
  }

  const serviceBefore = getServiceSnapshot();
  const serviceEnvironment = readServiceEnvironment(serviceBefore.pid);
  const identityPins = readDatabaseIdentityFile(tempReal);
  const target = parseStagingDatabaseUrl(serviceEnvironment.DATABASE_URL, {
    host: identityPins.host,
    roleName: identityPins.role,
  });
  if (!target.ok) fail("Active Staging DATABASE_URL does not match the independent Staging host/role identity pins.");

  verifyRecentBackup(backupPath, expectedCommit);
  const migrations = readMigrationFiles(release.backendRoot);
  const before = await inspectDatabase(target.connectionString, migrations, release.backendRoot);
  if (before.identity.databaseName !== EXPECTED_DATABASE || before.identity.roleName !== identityPins.role) {
    fail("The connected PostgreSQL database identity differs from the exact Staging pins.");
  }
  const candidateMigrationCount = migrations.size;
  const migrationPlan = planStagingMigration(
    before.history,
    before.enumValuePresent,
    before.refundedStatusEnumValuePresent,
    candidateMigrationCount,
  );
  if (
    migrationPlan === "APPLY_TWO_REVIEWED_MIGRATIONS" ||
    migrationPlan === "APPLY_REFUNDED_ENUM_MIGRATION"
  ) {
    runPrismaMigration(serviceEnvironment.DATABASE_URL, release.backendRoot);
  } else if (migrationPlan === "VERIFY_ALREADY_MIGRATED") {
    console.log(
      "STAGING_MIGRATION_ACTION=SKIP; exact " + candidateMigrationCount +
      "/" + candidateMigrationCount + " release migration history is already applied.",
    );
  } else {
    fail("Staging migration planner returned an unsupported action.");
  }

  const after = await inspectDatabase(target.connectionString, migrations, release.backendRoot);
  const expectsRefundedStatus = migrations.has(REFUNDED_STATUS_MIGRATION);
  if (!after.history.ok || after.history.appliedCount !== candidateMigrationCount ||
      after.history.pending.length !== 0 || after.history.failed.length !== 0 ||
      !after.enumValuePresent ||
      after.refundedStatusEnumValuePresent !== expectsRefundedStatus) {
    fail("Post-migration read-only verification did not confirm the complete Candidate migration set and enum state.");
  }

  const serviceAfter = getServiceSnapshot();
  if (serviceAfter.pid !== serviceBefore.pid || serviceAfter.processCwd !== serviceBefore.processCwd) {
    fail("Staging API process identity changed during database migration.");
  }

  console.log(migrationPlan === "VERIFY_ALREADY_MIGRATED"
    ? "STAGING_DATABASE_MIGRATION=PASS; exact immutable-release migration history revalidated without rerunning Prisma."
    : "STAGING_DATABASE_MIGRATION=PASS; exact reviewed immutable-release additive Prisma migration(s) applied.");
  console.log("STAGING_DATABASE_IDENTITY=PASS; dedicated Staging database and pinned non-Production role verified.");
  console.log("STAGING_MIGRATION_HISTORY=PASS; " + candidateMigrationCount + "/" + candidateMigrationCount + " immutable-release migrations applied with matching checksums.");
  console.log("STAGING_ACTIVE_API_SLOT=" + serviceBefore.activeSlot.slot + "; active API PID/CWD remained unchanged.");
  console.log("STAGING_PAYMENT_AUDIT_ENUM=PASS; provider-confirmed-unpaid action is present.");
  console.log("STAGING_REFUNDED_STATUS_ENUM=" + (expectsRefundedStatus ? "PASS" : "NOT_REQUIRED") + "; Candidate schema and PostgreSQL enum state match.");
  console.log("STAGING_API_UNTOUCHED=PASS; active API PID/CWD unchanged.");
  console.log("NO_DB_PUSH=PASS; NO_RESET=PASS; NO_MANUAL_SQL=PASS; NO_NGINX_RELOAD=PASS; PRODUCTION_UNTOUCHED=PASS.");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await executeStagingMigration({
      tempDirectory: process.argv[2],
      expectedCommit: process.argv[3],
      backupPath: process.argv[4],
    });
  } catch (error) {
    console.error("STAGING_DATABASE_MIGRATION=FAIL; " + (error?.message || "Staging migration failed."));
    process.exitCode = 1;
  }
}
