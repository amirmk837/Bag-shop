#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isIP } from "node:net";

const EXPECTED_STAGING_DATABASE = "persoona_staging";
const KNOWN_PRODUCTION_ROLE = "persoona_app";

export function parseStagingDatabaseUrl(rawUrl, expectedIdentity = {}) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return { ok: false, reason: "DATABASE_URL is not present in the active service environment" };
  }

  const expectedHostRaw = expectedIdentity.host ?? "";
  const expectedRole = expectedIdentity.roleName ?? "";

  // These identity pins must come from separately configured repository
  // secrets, not from DATABASE_URL itself. Missing pins fail closed before
  // any PostgreSQL network connection is attempted.
  if (!expectedHostRaw || !expectedRole) {
    return {
      ok: false,
      reason: "independent Staging database host and role identity pins are not configured; no connection was attempted"
    };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a valid PostgreSQL URL" };
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return { ok: false, reason: "DATABASE_URL is not a PostgreSQL connection URL" };
  }

  let databaseName;
  let roleName;
  try {
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    roleName = decodeURIComponent(parsed.username);
  } catch {
    return { ok: false, reason: "DATABASE_URL contains invalid encoded identity fields" };
  }

  let actualHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  let expectedHost = String(expectedHostRaw).trim().toLowerCase().replace(/^\[|\]$/g, "");
  actualHost = actualHost.replace(/\.$/, "");
  expectedHost = expectedHost.replace(/\.$/, "");

  const isValidHost = (host) => {
    if (!host || /[^a-z0-9.:-]/i.test(host) || host.includes("..")) return false;
    if (isIP(host) !== 0) return true;
    if (host.length > 253 || host.startsWith(".") || host.endsWith(".")) return false;
    return host.split(".").every((label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
    );
  };

  if (!isValidHost(expectedHost)) {
    return {
      ok: false,
      reason: "independent Staging database host pin is missing or invalid; no connection was attempted"
    };
  }
  if (actualHost !== expectedHost) {
    return {
      ok: false,
      reason: "DATABASE_URL host does not match the independently pinned Staging database host; no connection was attempted"
    };
  }

  if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/.test(expectedRole)) {
    return {
      ok: false,
      reason: "independent Staging database role pin is missing or invalid; no connection was attempted"
    };
  }
  if (databaseName !== EXPECTED_STAGING_DATABASE) {
    return { ok: false, reason: "configured database name is not the dedicated Staging database; no connection was attempted" };
  }
  if (
    !roleName ||
    roleName === KNOWN_PRODUCTION_ROLE ||
    roleName !== expectedRole
  ) {
    return {
      ok: false,
      reason: "DATABASE_URL role does not match the independently pinned non-Production Staging role; no connection was attempted"
    };
  }

  const configuredSchema = parsed.searchParams.get("schema");
  if (configuredSchema && configuredSchema !== "public") {
    return { ok: false, reason: "configured database schema is not the expected public schema; no connection was attempted" };
  }

  // The Prisma-only schema query parameter is not a libpq option. Verify it
  // is public, then remove only that parameter for node-postgres connection.
  const pgUrl = new URL(rawUrl);
  pgUrl.searchParams.delete("schema");

  return {
    ok: true,
    connectionString: pgUrl.toString(),
    databaseName,
    connectionRoleName: roleName,
    configuredHostMatchesIndependentPin: true,
    configuredRoleMatchesIndependentPin: true
  };
}

export function reconcileMigrationHistory(candidateMigrations, databaseRows) {
  const activeApplied = new Map();
  const failedRows = [];
  let rolledBackCount = 0;

  for (const row of databaseRows) {
    if (row.rolled_back_at) {
      rolledBackCount += 1;
      continue;
    }
    if (!row.finished_at) {
      failedRows.push(row.migration_name);
      continue;
    }
    const current = activeApplied.get(row.migration_name) ?? [];
    current.push(row);
    activeApplied.set(row.migration_name, current);
  }

  const checksumMatchedNames = [];
  const checksumMismatchNames = [];
  const databaseOnlyNames = [];
  const duplicateActiveNames = [];

  for (const [migrationName, rows] of activeApplied.entries()) {
    if (rows.length > 1) duplicateActiveNames.push(migrationName);

    const candidateChecksum = candidateMigrations.get(migrationName);
    if (!candidateChecksum) {
      databaseOnlyNames.push(migrationName);
      continue;
    }

    for (const row of rows) {
      if (String(row.checksum ?? "").toLowerCase() === candidateChecksum) {
        checksumMatchedNames.push(migrationName);
      } else {
        checksumMismatchNames.push(migrationName);
      }
    }
  }

  const pendingNames = [...candidateMigrations.keys()]
    .filter((name) => !activeApplied.has(name))
    .sort();

  return {
    candidateCount: candidateMigrations.size,
    databaseRowCount: databaseRows.length,
    appliedCount: activeApplied.size,
    rolledBackCount,
    failedNames: failedRows.sort(),
    checksumMatchedCount: checksumMatchedNames.length,
    checksumMismatchNames: [...new Set(checksumMismatchNames)].sort(),
    databaseOnlyNames: databaseOnlyNames.sort(),
    duplicateActiveNames: duplicateActiveNames.sort(),
    pendingNames,
    ok:
      failedRows.length === 0 &&
      pendingNames.length === 0 &&
      checksumMismatchNames.length === 0 &&
      databaseOnlyNames.length === 0 &&
      duplicateActiveNames.length === 0
  };
}

export function summarizeBankTransferAccounts(row) {
  const totalCount = Number(row?.total_count);
  const activeCount = Number(row?.active_count);
  const valid = Number.isSafeInteger(totalCount) &&
    Number.isSafeInteger(activeCount) &&
    totalCount >= 0 &&
    activeCount >= 0 &&
    activeCount <= totalCount;
  return {
    valid,
    totalCount: valid ? totalCount : 0,
    activeCount: valid ? activeCount : 0,
    ready: valid && activeCount > 0
  };
}

export function summarizePaymentSandboxSettings(row) {
  const checks = {
    settingsRowPresent: Boolean(row),
    providerIsZarinpal: row?.provider === "ZARINPAL",
    sandboxEnvironment: row?.environment === "SANDBOX",
    encryptedMerchantPresent: row?.encrypted_merchant_present === true,
    stagingCallbackMatches: row?.callback_matches === true,
    enabled: row?.enabled === true
  };
  return { ...checks, ready: Object.values(checks).every(Boolean) };
}

function getServiceMainPid(serviceName) {
  const output = execFileSync(
    "systemctl",
    ["show", serviceName, "--property=MainPID", "--value"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }
  ).trim();

  if (!/^[1-9][0-9]*$/.test(output)) {
    throw new Error("active Staging service PID is unavailable");
  }
  return output;
}

function readDatabaseUrlFromProcess(pid) {
  const raw = fs.readFileSync("/proc/" + pid + "/environ");
  const entry = raw.toString("utf8").split("\0").find((item) => item.startsWith("DATABASE_URL="));
  if (!entry) return "";
  return entry.slice("DATABASE_URL=".length);
}

function collectCandidateMigrations(appDir) {
  const migrationsDir = path.join(appDir, "back-end", "prisma", "migrations");
  const entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
  const result = new Map();

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const migrationFile = path.join(migrationsDir, entry.name, "migration.sql");
    let migrationFd;

    try {
      // Open the file once with O_NOFOLLOW, then validate and hash that same
      // file descriptor. This avoids a lstat/readFile time-of-check race and
      // refuses a symlink substituted between validation and reading.
      migrationFd = fs.openSync(
        migrationFile,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
      );
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      if (error?.code === "ELOOP") {
        throw new Error("Candidate migration file must not be a symbolic link");
      }
      throw error;
    }

    try {
      const stat = fs.fstatSync(migrationFd);
      if (!stat.isFile()) {
        throw new Error("Candidate migration file is not a regular file");
      }

      const checksum = createHash("sha256")
        .update(fs.readFileSync(migrationFd))
        .digest("hex");
      result.set(entry.name, checksum);
    } finally {
      fs.closeSync(migrationFd);
    }
  }

  return result;
}

export async function inspectStagingDatabase(options = {}) {
  const serviceName = options.serviceName ?? "persoona-staging-api";
  const appDir = options.appDir ?? "/var/www/persoona-staging-candidate";

  let pid;
  let rawDatabaseUrl;
  try {
    pid = getServiceMainPid(serviceName);
    rawDatabaseUrl = readDatabaseUrlFromProcess(pid);
  } catch {
    console.log("BLOCKED: unable to read the active Staging service identity or its database environment.");
    return 1;
  }

  const target = parseStagingDatabaseUrl(rawDatabaseUrl, {
    host: options.expectedHost ?? process.env.STAGING_EXPECTED_DATABASE_HOST,
    roleName: options.expectedRoleName ?? process.env.STAGING_EXPECTED_DATABASE_ROLE
  });
  if (!target.ok) {
    console.log("BLOCKED: " + target.reason + ".");
    return 1;
  }

  let candidateMigrations;
  let Client;
  try {
    candidateMigrations = collectCandidateMigrations(appDir);
    const candidateRequire = createRequire(path.join(appDir, "back-end", "package.json"));
    ({ Client } = candidateRequire("pg"));
  } catch {
    console.log("BLOCKED: Candidate migration files or the PostgreSQL driver are unavailable; no database query was made.");
    return 1;
  }

  const client = new Client({
    connectionString: target.connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
    query_timeout: 7000
  });

  let transactionOpen = false;
  try {
    await client.connect();
    await client.query("BEGIN TRANSACTION READ ONLY");
    transactionOpen = true;
    await client.query("SET LOCAL statement_timeout = '5s'");

    const identityResult = await client.query(
      "SELECT current_database() AS database_name, current_user AS role_name, current_setting('transaction_read_only') AS transaction_read_only"
    );
    const identity = identityResult.rows[0] ?? {};

    if (
      identity.database_name !== EXPECTED_STAGING_DATABASE ||
      identity.role_name !== target.connectionRoleName ||
      identity.transaction_read_only !== "on"
    ) {
      console.log("BLOCKED: connected database identity or read-only transaction does not satisfy the Staging safety checks.");
      return 1;
    }

    const privilegeResult = await client.query(
      "SELECT rolcreatedb AS can_create_database FROM pg_roles WHERE rolname = current_user"
    );
    const canCreateDatabase = privilegeResult.rows[0]?.can_create_database === true;
    console.log(
      "Staging database role can create an isolated restore-test database: " +
      (canCreateDatabase ? "YES" : "NO") + "."
    );

    const tableResult = await client.query(
      "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present"
    );
    if (tableResult.rows[0]?.present !== true) {
      console.log("BLOCKED: public._prisma_migrations is not present in the dedicated Staging database.");
      return 1;
    }

    const paymentTableResult = await client.query(
      'SELECT to_regclass(\'public."PaymentSettings"\') IS NOT NULL AS present'
    );
    if (paymentTableResult.rows[0]?.present === true) {
      const paymentSettingsResult = await client.query(
        'SELECT provider, environment::text AS environment, ' +
        'COALESCE("merchantIdCiphertext" IS NOT NULL AND "merchantIdCiphertext" <> \'\', false) AS encrypted_merchant_present, ' +
        'COALESCE("callbackUrl" = $1, false) AS callback_matches, ' +
        'COALESCE("isEnabled", false) AS enabled ' +
        'FROM public."PaymentSettings" WHERE id = 1',
        ["https://staging-api.persoona.ir/api/payments/callback"]
      );
      const paymentSummary = summarizePaymentSandboxSettings(paymentSettingsResult.rows[0] ?? null);
      console.log(
        "Sandbox payment database configuration: " + (paymentSummary.ready ? "READY" : "NOT READY") +
        "; settings_row=" + paymentSummary.settingsRowPresent +
        "; provider=" + paymentSummary.providerIsZarinpal +
        "; sandbox_environment=" + paymentSummary.sandboxEnvironment +
        "; encrypted_merchant_present=" + paymentSummary.encryptedMerchantPresent +
        "; staging_callback_matches=" + paymentSummary.stagingCallbackMatches +
        "; enabled=" + paymentSummary.enabled + "."
      );
      if (!paymentSummary.ready) {
        const missing = Object.entries(paymentSummary)
          .filter(([key, value]) => key !== "ready" && value !== true)
          .map(([key]) => key);
        console.log("Sandbox payment database configuration needs attention: " + missing.join(", ") + ". Merchant ID contents were not selected or printed.");
      }
    } else {
      console.log("Sandbox payment database configuration: NOT READY; PaymentSettings table is missing.");
    }

    const bankTransferTableResult = await client.query(
      'SELECT to_regclass(\'public."BankTransferAccount"\') IS NOT NULL AS present'
    );
    if (bankTransferTableResult.rows[0]?.present === true) {
      const bankTransferAccountsResult = await client.query(
        'SELECT COUNT(*)::int AS total_count, ' +
        'COUNT(*) FILTER (WHERE "isActive" = true)::int AS active_count ' +
        'FROM public."BankTransferAccount"'
      );
      const bankTransferSummary = summarizeBankTransferAccounts(bankTransferAccountsResult.rows[0] ?? null);
      console.log(
        "Bank-transfer account configuration: " + (bankTransferSummary.ready ? "READY" : "NOT READY") +
        "; total_accounts=" + bankTransferSummary.totalCount +
        "; active_accounts=" + bankTransferSummary.activeCount +
        "; card numbers and account-holder names were not selected."
      );
      if (!bankTransferSummary.valid) {
        console.log("Bank-transfer account metadata is invalid; no account details were selected.");
      }
    } else {
      console.log("Bank-transfer account configuration: NOT READY; BankTransferAccount table is missing.");
    }

    const historyResult = await client.query(
      'SELECT migration_name, checksum, finished_at, rolled_back_at FROM public."_prisma_migrations" ORDER BY migration_name, started_at'
    );
    const summary = reconcileMigrationHistory(candidateMigrations, historyResult.rows);

    console.log("Staging database identity: PASS (dedicated database name; role differs from known Production role).");
    console.log("Database transaction mode: READ ONLY.");
    console.log(
      "Migration history: candidate files=" + summary.candidateCount +
      "; database rows=" + summary.databaseRowCount +
      "; applied=" + summary.appliedCount +
      "; checksum matched=" + summary.checksumMatchedCount +
      "; rolled back=" + summary.rolledBackCount +
      "; pending Candidate migrations=" + summary.pendingNames.length +
      "; DB-only applied=" + summary.databaseOnlyNames.length +
      "; checksum mismatches=" + summary.checksumMismatchNames.length +
      "; unfinished/failed=" + summary.failedNames.length +
      "; duplicate active rows=" + summary.duplicateActiveNames.length + "."
    );

    if (summary.pendingNames.length > 0) {
      console.log("PENDING Candidate migrations (not applied by this diagnostic): " + summary.pendingNames.join(", "));
    }
    if (summary.databaseOnlyNames.length > 0) {
      console.log("BLOCKED DB-only migration names: " + summary.databaseOnlyNames.join(", "));
    }
    if (summary.checksumMismatchNames.length > 0) {
      console.log("BLOCKED checksum mismatch migration names: " + summary.checksumMismatchNames.join(", "));
    }
    if (summary.failedNames.length > 0) {
      console.log("BLOCKED unfinished/failed migration names: " + summary.failedNames.join(", "));
    }
    if (summary.duplicateActiveNames.length > 0) {
      console.log("BLOCKED duplicate active migration names: " + summary.duplicateActiveNames.join(", "));
    }

    if (!summary.ok) {
      console.log("BLOCKED: Staging migration history does not match the Candidate migration files.");
      return 1;
    }

    if (summary.pendingNames.length > 0) {
      console.log("PENDING: Candidate migration files are not recorded as applied; review them before any separately approved migration operation.");
    } else {
      console.log("PASS: all Candidate migration files are recorded as applied with matching checksums.");
    }
    console.log("No migration, schema change, data write, or backup operation was performed.");
    return 0;
  } catch {
    // Do not surface driver error text: some PostgreSQL errors can include
    // connection details. Database URL, host, user and password are withheld.
    console.log("BLOCKED: read-only Staging database inspection failed; connection details and secret values are withheld.");
    return 1;
  } finally {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Closing the read-only connection remains the final cleanup fallback.
      }
    }
    try {
      await client.end();
    } catch {
      // No connection detail is logged.
    }
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const serviceName = process.env.STAGING_API_SERVICE ?? "persoona-staging-api";
  const appDir = process.env.STAGING_APP_DIR ?? "/var/www/persoona-staging-candidate";
  process.exitCode = await inspectStagingDatabase({ serviceName, appDir });
}
