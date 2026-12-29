import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  parseStagingDatabaseUrl,
  reconcileMigrationHistory,
  summarizePaymentSandboxSettings,
  summarizeBankTransferAccounts
} from "./inspect-staging-database.mjs";

const scriptPath = fileURLToPath(new URL("./inspect-staging-database.mjs", import.meta.url));
const script = fs.readFileSync(scriptPath, "utf8");

test("requires independent Staging host and role pins before accepting a PostgreSQL URL", () => {
  const valid = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@staging-db.example.internal:5432/persoona_staging?schema=public",
    { host: "staging-db.example.internal", roleName: "persoona_staging_app" }
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.databaseName, "persoona_staging");
  assert.equal(valid.configuredHostMatchesIndependentPin, true);
  assert.equal(valid.configuredRoleMatchesIndependentPin, true);
  assert.equal(new URL(valid.connectionString).searchParams.has("schema"), false);

  const missingPins = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@staging-db.example.internal:5432/persoona_staging"
  );
  assert.equal(missingPins.ok, false);
  assert.match(missingPins.reason, /no connection was attempted/);

  const hostMismatch = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@production-db.example.internal:5432/persoona_staging",
    { host: "staging-db.example.internal", roleName: "persoona_staging_app" }
  );
  assert.equal(hostMismatch.ok, false);
  assert.match(hostMismatch.reason, /host does not match/);
  assert.match(hostMismatch.reason, /no connection was attempted/);

  const roleMismatch = parseStagingDatabaseUrl(
    "postgresql://persoona_app:private-value@staging-db.example.internal:5432/persoona_staging",
    { host: "staging-db.example.internal", roleName: "persoona_staging_app" }
  );
  assert.equal(roleMismatch.ok, false);
  assert.match(roleMismatch.reason, /role does not match/);
  assert.match(roleMismatch.reason, /no connection was attempted/);

  const productionDatabase = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@staging-db.example.internal:5432/persoona",
    { host: "staging-db.example.internal", roleName: "persoona_staging_app" }
  );
  assert.equal(productionDatabase.ok, false);
  assert.match(productionDatabase.reason, /no connection was attempted/);

  const productionRolePin = parseStagingDatabaseUrl(
    "postgresql://persoona_app:private-value@staging-db.example.internal:5432/persoona_staging",
    { host: "staging-db.example.internal", roleName: "persoona_app" }
  );
  assert.equal(productionRolePin.ok, false);
  assert.match(productionRolePin.reason, /no connection was attempted/);

  const otherSchema = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@staging-db.example.internal:5432/persoona_staging?schema=tenant",
    { host: "staging-db.example.internal", roleName: "persoona_staging_app" }
  );
  assert.equal(otherSchema.ok, false);
  assert.match(otherSchema.reason, /no connection was attempted/);

  const invalidHostPin = parseStagingDatabaseUrl(
    "postgresql://persoona_staging_app:private-value@staging-db.example.internal:5432/persoona_staging",
    { host: "staging-db.example.internal;touch /tmp/pwned", roleName: "persoona_staging_app" }
  );
  assert.equal(invalidHostPin.ok, false);
  assert.match(invalidHostPin.reason, /no connection was attempted/);
});

test("rejects missing, malformed and non-PostgreSQL database URLs without echoing values", () => {
  const identity = {
    host: "staging-db.example.internal",
    roleName: "persoona_staging_app"
  };
  const missingUrl = parseStagingDatabaseUrl("", identity);
  assert.equal(missingUrl.ok, false);
  assert.match(missingUrl.reason, /DATABASE_URL/);

  for (const value of [
    "not-a-url",
    "mysql://role:secret@staging-db.example.internal/persoona_staging"
  ]) {
    const result = parseStagingDatabaseUrl(value, identity);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes("secret"), false);
  }
});

test("matches applied Staging migration checksums and reports unapplied Candidate migrations", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)],
    ["20260102000000_new", "b".repeat(64)]
  ]);
  const database = [{
    migration_name: "20260101000000_existing",
    checksum: "a".repeat(64),
    finished_at: new Date("2026-01-01T00:00:00.000Z"),
    rolled_back_at: null
  }];

  const result = reconcileMigrationHistory(candidate, database);
  assert.equal(result.ok, false, "Unapplied Candidate migrations must block Staging readiness.");
  assert.equal(result.appliedCount, 1);
  assert.equal(result.checksumMatchedCount, 1);
  assert.deepEqual(result.pendingNames, ["20260102000000_new"]);
  assert.deepEqual(result.databaseOnlyNames, []);
  assert.deepEqual(result.checksumMismatchNames, []);
});

test("blocks checksum mismatch, DB-only history, unfinished and duplicate active migrations", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)]
  ]);
  const database = [
    {
      migration_name: "20260101000000_existing",
      checksum: "c".repeat(64),
      finished_at: new Date("2026-01-01T00:00:00.000Z"),
      rolled_back_at: null
    },
    {
      migration_name: "20260102000000_db_only",
      checksum: "d".repeat(64),
      finished_at: new Date("2026-01-02T00:00:00.000Z"),
      rolled_back_at: null
    },
    {
      migration_name: "20260103000000_unfinished",
      checksum: "e".repeat(64),
      finished_at: null,
      rolled_back_at: null
    },
    {
      migration_name: "20260101000000_existing",
      checksum: "a".repeat(64),
      finished_at: new Date("2026-01-03T00:00:00.000Z"),
      rolled_back_at: null
    }
  ];

  const result = reconcileMigrationHistory(candidate, database);
  assert.equal(result.ok, false);
  assert.deepEqual(result.checksumMismatchNames, ["20260101000000_existing"]);
  assert.deepEqual(result.databaseOnlyNames, ["20260102000000_db_only"]);
  assert.deepEqual(result.failedNames, ["20260103000000_unfinished"]);
  assert.deepEqual(result.duplicateActiveNames, ["20260101000000_existing"]);
});

test("ignores rolled-back history rows when identifying the currently applied migration", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)]
  ]);
  const result = reconcileMigrationHistory(candidate, [{
    migration_name: "20260101000000_existing",
    checksum: "b".repeat(64),
    finished_at: null,
    rolled_back_at: new Date("2026-01-02T00:00:00.000Z")
  }]);

  assert.equal(result.ok, false, "A rolled-back Candidate migration remains pending.");
  assert.equal(result.rolledBackCount, 1);
  assert.deepEqual(result.pendingNames, ["20260101000000_existing"]);
});

test("Sandbox payment database readiness requires encrypted Merchant ID and exact Staging isolation", () => {
  const ready = summarizePaymentSandboxSettings({
    provider: "ZARINPAL",
    environment: "SANDBOX",
    encrypted_merchant_present: true,
    callback_matches: true,
    enabled: true
  });
  assert.equal(ready.ready, true);

  for (const override of [
    { provider: "OTHER" },
    { environment: "PRODUCTION" },
    { encrypted_merchant_present: false },
    { callback_matches: false },
    { enabled: false }
  ]) {
    const result = summarizePaymentSandboxSettings({
      provider: "ZARINPAL",
      environment: "SANDBOX",
      encrypted_merchant_present: true,
      callback_matches: true,
      enabled: true,
      ...override
    });
    assert.equal(result.ready, false);
  }

  const missing = summarizePaymentSandboxSettings(null);
  assert.equal(missing.settingsRowPresent, false);
  assert.equal(missing.ready, false);
});

test("database inspection is read-only and does not print or log connection details", () => {
  assert.match(script, /BEGIN TRANSACTION READ ONLY/);
  assert.match(script, /rolcreatedb AS can_create_database/);
  assert.match(script, /isolated restore-test database/);
  assert.match(script, /SET LOCAL statement_timeout/);
  assert.match(script, /ROLLBACK/);
  assert.match(script, /DATABASE_URL/);
  assert.match(script, /connection details and secret values are withheld/);
  assert.doesNotMatch(script, /\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|ALTER\s+TABLE|CREATE\s+TABLE|GRANT\s+|REVOKE\s+)/i);
  assert.doesNotMatch(script, /console\.(log|error)\([^)]*(?:rawDatabaseUrl|connectionString|password|DATABASE_URL)/i);
});


test("reports complete Staging migration parity only when every Candidate migration is applied", () => {
  const candidate = new Map([["20260101000000_existing", "a".repeat(64)]]);
  const database = [{ migration_name: "20260101000000_existing", checksum: "a".repeat(64), finished_at: new Date(), rolled_back_at: null }];
  const result = reconcileMigrationHistory(candidate, database);
  assert.equal(result.ok, true);
  assert.deepEqual(result.pendingNames, []);
});


test("bank-transfer readiness reports active account counts without exposing account details", () => {
  const ready = summarizeBankTransferAccounts({ total_count: 2, active_count: 1 });
  assert.equal(ready.ready, true);
  assert.equal(ready.totalCount, 2);
  assert.equal(ready.activeCount, 1);

  const noneActive = summarizeBankTransferAccounts({ total_count: 3, active_count: 0 });
  assert.equal(noneActive.ready, false);
  assert.equal(noneActive.totalCount, 3);

  const missing = summarizeBankTransferAccounts(null);
  assert.equal(missing.ready, false);
  assert.equal(missing.valid, false);
});
